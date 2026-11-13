'use strict';

// Barra de localizar na página (src/main/busca.js).
(() => {
  const api = window.busca;
  const barra = document.getElementById('barra');
  const campo = document.getElementById('texto');
  const contagem = document.getElementById('contagem');
  const anterior = document.getElementById('anterior');
  const proxima = document.getElementById('proxima');
  let espera = null;

  function mostrar({ atual = 0, total = 0, limpar = false } = {}) {
    const temTexto = campo.value.length > 0;
    contagem.textContent = temTexto && !limpar ? `${total ? atual : 0} de ${total}` : '';
    if (temTexto && !limpar && total === 0) barra.dataset.vazio = '';
    else delete barra.dataset.vazio;
    anterior.disabled = proxima.disabled = !(total > 0) || limpar;
  }

  function procurar(avancar = true) {
    clearTimeout(espera);
    api.procurar(campo.value, avancar);
  }

  campo.addEventListener('input', () => {
    clearTimeout(espera);
    if (!campo.value) {
      api.procurar('', true);
      mostrar();
      return;
    }
    espera = setTimeout(() => api.procurar(campo.value, true), 120);
  });

  barra.addEventListener('submit', (e) => e.preventDefault());

  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      e.preventDefault();
      api.fechar();
    } else if (e.key === 'Enter' || e.key === 'F3') {
      e.preventDefault();
      procurar(!e.shiftKey);
    } else if (ctrl && !e.altKey && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      campo.focus();
      campo.select();
    } else if (ctrl && !e.altKey && (e.key === 'g' || e.key === 'G')) {
      e.preventDefault();
      procurar(!e.shiftKey);
    }
  });

  anterior.addEventListener('click', () => procurar(false));
  proxima.addEventListener('click', () => procurar(true));
  document.getElementById('fechar').addEventListener('click', () => api.fechar());

  api.onResultado((r) => mostrar(r));
  api.onFocar(({ texto } = {}) => {
    if (texto && !campo.value) {
      campo.value = texto;
      procurar(true);
    }
    campo.focus();
    campo.select();
  });

  mostrar();
})();
