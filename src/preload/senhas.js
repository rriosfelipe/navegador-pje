'use strict';

// Captura de login e preenchimento automático nas páginas do Judiciário: https em *.jus.br e
// *.gov.br (o login gov.br é uma das portas do PJe). Roda no mundo isolado: a página não
// enxerga este código nem as credenciais. O processo principal (src/main/senhas-ipc.js)
// confere a origem de novo; aqui só se evita trabalho fora do escopo. localhost entra para
// testes, liberado no main por PJE_OTP_TESTE=1.

const { ipcRenderer } = require('electron');

const host = location.hostname.toLowerCase();
const noEscopo = (location.protocol === 'https:' && /(^|\.)(jus|gov)\.br$/.test(host)) || host === 'localhost';

if (noEscopo) {
  const visivel = (el) => !!el && !el.disabled && !el.readOnly && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden';

  const camposSenha = (raiz = document) =>
    [...raiz.querySelectorAll('input[type="password"]')].filter(visivel);

  // Campo de usuário: o texto/email/tel visível imediatamente anterior ao campo de senha.
  function campoUsuario(senha) {
    const raiz = senha.form || document;
    const candidatos = [...raiz.querySelectorAll('input')].filter((el) =>
      visivel(el) && /^(text|email|tel|)$/i.test(el.type || '') && el !== senha);
    let escolhido = null;
    for (const el of candidatos) {
      if (el.compareDocumentPosition(senha) & Node.DOCUMENT_POSITION_FOLLOWING) escolhido = el;
    }
    return escolhido;
  }

  // Formulários de troca de senha têm dois ou mais campos de senha; não são login.
  function loginDoFormulario(raiz) {
    const senhas = camposSenha(raiz);
    if (senhas.length !== 1) return null;
    const senha = senhas[0];
    const usuario = campoUsuario(senha);
    return usuario ? { usuario, senha } : null;
  }

  let ultimoEnvio = 0;
  function capturar(raiz) {
    const login = loginDoFormulario(raiz);
    if (!login) return;
    const usuario = login.usuario.value.trim();
    const senha = login.senha.value;
    if (!usuario || !senha) return;
    const agora = Date.now();
    if (agora - ultimoEnvio < 1000) return;
    ultimoEnvio = agora;
    ipcRenderer.send('senhas:capturado', { usuario, senha });
  }

  document.addEventListener('submit', (e) => capturar(e.target), true);
  // Logins por AJAX (sem submit): Enter no campo de senha ou clique no botão do formulário.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'password') {
      capturar(e.target.form || document);
    }
  }, true);
  document.addEventListener('click', (e) => {
    const botao = e.target instanceof Element && e.target.closest('button, input[type="submit"], input[type="button"]');
    if (!botao) return;
    const raiz = botao.form || botao.closest('form');
    if (raiz && camposSenha(raiz).length) capturar(raiz);
  }, true);

  // ---- preenchimento ------------------------------------------------------------------------
  // Dois modos, escolhidos em "Senhas salvas" (aoAbrir, ligado por padrão):
  // - ao abrir: usuário e senha entram assim que o formulário aparece, como no Chrome;
  // - por gesto: só depois de um clique, toque ou Tab até o campo de usuário ou de senha. Um
  //   formulário escondido ou um script injetado na página não consegue colher a senha sozinho,
  //   e o foco automático da página não conta.

  function definirValor(el, valor) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  let credenciais = null;
  let preenchido = false;

  // -> { aoAbrir: boolean, entrar: boolean, lista: [{ id, usuario, senha }] }
  function obterCredenciais() {
    if (!credenciais) {
      credenciais = ipcRenderer.invoke('senhas:credenciais')
        .then((r) => (r && Array.isArray(r.lista) ? r : { aoAbrir: false, entrar: false, lista: [] }))
        .catch(() => ({ aoAbrir: false, entrar: false, lista: [] }));
    }
    return credenciais;
  }

  // Botão de envio do formulário de login: submit explícito ou o único botão do formulário.
  function botaoEntrar(form) {
    const explicito = form.querySelector('button[type="submit"], input[type="submit"]');
    if (explicito) return explicito;
    const botoes = [...form.querySelectorAll('button:not([type]), button[type="button"]')].filter(visivel);
    return botoes.length === 1 ? botoes[0] : null;
  }

  // Envia o login uma vez; o main só autoriza (entrar=true) se não houve envio automático
  // recente na mesma aba e origem, para uma senha errada não virar tentativas em sequência.
  function entrar(senha) {
    const form = senha.form;
    if (!form) return;
    ipcRenderer.send('senhas:enviado');
    setTimeout(() => {
      if (!senha.isConnected || !senha.value) return;
      const botao = botaoEntrar(form);
      if (botao) botao.click();
      else form.requestSubmit();
    }, 300);
  }

  function preencher(cred, senha, enviar) {
    const usuario = campoUsuario(senha);
    if (!usuario) return false;
    if (usuario.value && usuario.value !== cred.usuario) return true;
    const estavamVazios = !usuario.value && !senha.value;
    definirValor(usuario, cred.usuario);
    definirValor(senha, cred.senha);
    senha.style.backgroundColor = 'rgba(233, 87, 28, .08)';
    usuario.style.backgroundColor = 'rgba(233, 87, 28, .08)';
    ipcRenderer.send('senhas:usado', cred.id);
    if (enviar && estavamVazios) entrar(senha);
    return true;
  }

  const gestoDoUsuario = () => (navigator.userActivation ? navigator.userActivation.isActive : true);

  async function aoInteragir(e) {
    if (preenchido || !gestoDoUsuario()) return;
    const el = e.target;
    if (!(el instanceof HTMLInputElement)) return;
    const senha = camposSenha().find((s) => s === el || campoUsuario(s) === el);
    if (!senha) return;
    const { entrar: enviar, lista } = await obterCredenciais();
    if (!lista.length) {
      preenchido = true;
      return;
    }
    if (document.activeElement !== el) return;
    if (preencher(lista[0], senha, enviar)) preenchido = true;
  }

  // focusin cobre Tab e o clique que dá foco; click cobre o campo que a página já focou sozinha.
  document.addEventListener('focusin', aoInteragir, true);
  document.addEventListener('click', aoInteragir, true);

  // Modo "ao abrir": tenta assim que houver um formulário de login, inclusive os montados
  // depois do carregamento (Angular, RichFaces, Keycloak).
  async function tentarAoAbrir() {
    if (preenchido) return;
    const senha = camposSenha().find((s) => campoUsuario(s));
    if (!senha) return;
    const { aoAbrir, entrar: enviar, lista } = await obterCredenciais();
    if (!lista.length || !aoAbrir) {
      preenchido = !lista.length;
      return;
    }
    if (!preenchido && preencher(lista[0], senha, enviar)) preenchido = true;
  }

  const iniciar = () => {
    tentarAoAbrir();
    const obs = new MutationObserver(() => tentarAoAbrir());
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 15000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
}
