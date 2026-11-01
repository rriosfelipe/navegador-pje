'use strict';

// Captura de login e preenchimento automático nas páginas http(s). Roda no mundo isolado:
// a página não enxerga este código nem as credenciais.

const { ipcRenderer } = require('electron');

if (location.protocol === 'https:' || location.protocol === 'http:') {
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

  function definirValor(el, valor) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  let credenciais = null;
  let preenchido = false;

  function preencher(cred) {
    const senha = camposSenha().find((s) => campoUsuario(s));
    if (!senha) return false;
    const usuario = campoUsuario(senha);
    if (usuario.value && usuario.value !== cred.usuario) return true;
    definirValor(usuario, cred.usuario);
    definirValor(senha, cred.senha);
    senha.style.backgroundColor = 'rgba(233, 87, 28, .08)';
    usuario.style.backgroundColor = 'rgba(233, 87, 28, .08)';
    ipcRenderer.send('senhas:usado', cred.id);
    return true;
  }

  async function tentarPreencher() {
    if (preenchido || !camposSenha().length) return;
    if (!credenciais) credenciais = await ipcRenderer.invoke('senhas:credenciais').catch(() => []);
    if (!credenciais.length) {
      preenchido = true;
      return;
    }
    if (preencher(credenciais[0])) preenchido = true;
  }

  const iniciar = () => {
    tentarPreencher();
    // Formulários montados depois do carregamento (Angular, RichFaces).
    const obs = new MutationObserver(() => tentarPreencher());
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 15000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
}
