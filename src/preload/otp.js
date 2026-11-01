'use strict';

// Detecta o campo do código de verificação em duas etapas e o preenche com o código do
// Authenticator (o processo principal lê o código). Roda no mundo isolado da página.

const { ipcRenderer } = require('electron');

if (location.protocol === 'https:' || location.hostname === 'localhost') {
  const NOMES = /(^|[^a-z])(otp|totp|2fa|mfa|token|codigo|code|verifica)/i;

  const visivel = (el) => !!el && !el.disabled && !el.readOnly && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden';

  function campoCodigo() {
    const campos = [...document.querySelectorAll('input')].filter((el) =>
      visivel(el) && /^(text|tel|number|password|)$/i.test(el.type || ''));
    // Telas de login com senha não são a etapa do código.
    if (campos.some((el) => el.type === 'password' && !NOMES.test(`${el.id} ${el.name}`))) return null;
    return campos.find((el) => el.autocomplete === 'one-time-code' ||
      NOMES.test(`${el.id} ${el.name} ${el.getAttribute('aria-label') || ''}`)) || null;
  }

  function definirValor(el, valor) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  let pedido = false;

  async function tentar() {
    if (pedido) return;
    const campo = campoCodigo();
    if (!campo || campo.value) return;
    pedido = true;
    const r = await ipcRenderer.invoke('otp:codigo').catch(() => null);
    if (!r || !r.codigo) return;
    if (campo.value) return;
    definirValor(campo, r.codigo);
    campo.style.backgroundColor = 'rgba(233, 87, 28, .08)';
    if (r.enviar && campo.form) {
      const botao = campo.form.querySelector('button[type="submit"], input[type="submit"]');
      setTimeout(() => (botao ? botao.click() : campo.form.requestSubmit()), 300);
    }
  }

  const iniciar = () => {
    tentar();
    const obs = new MutationObserver(() => tentar());
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 20000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
}
