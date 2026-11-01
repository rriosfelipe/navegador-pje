'use strict';

// Mede a atividade do usuário nas páginas do PJe e informa o processo principal, que avisa
// antes de a sessão expirar por inatividade. Roda no mundo isolado e só no frame principal.

const { ipcRenderer } = require('electron');

const INTERVALO_MS = 30000;

function ehHostJus(host) {
  return host === 'jus.br' || host.endsWith('.jus.br');
}

if (location.protocol === 'https:' && ehHostJus(location.hostname) && window.top === window) {
  const visivel = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  function telaDeLogin() {
    const url = location.href.toLowerCase();
    if (url.includes('login.seam') || url.includes('/auth/realms/') || /\/login(\/|\?|#|$)/.test(location.pathname.toLowerCase())) {
      return true;
    }
    return [...document.querySelectorAll('input[type="password"]')].some(visivel);
  }

  function marcaPje() {
    const host = location.hostname.toLowerCase();
    const caminho = location.pathname.toLowerCase();
    return host.includes('pje') || caminho.includes('pje') || /^\/(primeirograu|segundograu|tst)(\/|$)/.test(caminho);
  }

  // O PJe 2 (pjekz) renova o token e sincroniza a sessão do PJe 1.x sozinho, por timer.
  const autoRenova = () => /^\/pjekz(\/|$)/i.test(location.pathname);

  const estado = () => ({
    autenticada: !!document.body && marcaPje() && !telaDeLogin(),
    autoRenova: autoRenova()
  });

  let ultimoEnvio = 0;
  let ultimoEstado = '';

  function enviar(forcar) {
    const agora = Date.now();
    const e = estado();
    const chave = `${e.autenticada}|${e.autoRenova}`;
    if (!forcar && chave === ultimoEstado && agora - ultimoEnvio < INTERVALO_MS) return;
    ultimoEnvio = agora;
    ultimoEstado = chave;
    ipcRenderer.send('sessao:atividade', { ts: agora, ...e });
  }

  // Borda de subida: a primeira atividade depois de um intervalo ocioso sai na hora.
  const atividade = () => enviar(false);
  const opcoes = { capture: true, passive: true };
  for (const tipo of ['mousemove', 'mousedown', 'keydown', 'click', 'wheel', 'scroll', 'touchstart']) {
    window.addEventListener(tipo, atividade, opcoes);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') atividade();
  });

  // Rotas de SPA e formulários de login montados depois do carregamento mudam o estado sem
  // atividade do usuário; só envia se o estado mudou.
  function conferirEstado() {
    const e = estado();
    if (`${e.autenticada}|${e.autoRenova}` !== ultimoEstado) {
      ultimoEstado = `${e.autenticada}|${e.autoRenova}`;
      ipcRenderer.send('sessao:estado', e);
    }
  }
  setInterval(conferirEstado, INTERVALO_MS);
  window.addEventListener('popstate', () => setTimeout(conferirEstado, 500));

  // O carregamento da página foi uma requisição ao servidor: conta como atividade.
  const iniciar = () => setTimeout(() => enviar(true), 800);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
}
