'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.faixaSessao;
  const faixa = $('faixa');
  const texto = $('texto');
  const principal = $('principal');
  const dispensar = $('dispensar');
  let dados = null;
  let timer = null;

  function minutosRestantes() {
    return Math.max(0, Math.floor((Number(dados.expiraEm) - Date.now()) / 60000));
  }

  function textoComRotulo(antes, depois) {
    texto.replaceChildren(antes, Object.assign(document.createElement('strong'), { textContent: dados.rotulo || 'PJe' }), depois);
  }

  function desenhar() {
    const fase = dados.fase;
    faixa.dataset.fase = fase;
    principal.disabled = fase === 'renovando';
    if (fase === 'expirada') {
      texto.textContent = 'A sessão pode ter expirado. Recarregue a página para entrar novamente.';
      principal.textContent = 'Recarregar';
      dispensar.hidden = false;
    } else {
      const min = minutosRestantes();
      const quando = min < 1 ? 'em menos de 1 min' : `em ${min} min`;
      textoComRotulo('Sua sessão no ', ` vai expirar ${quando} por inatividade`);
      principal.textContent = fase === 'renovando' ? 'Renovando…' : 'Continuar conectado';
    }
    document.title = texto.textContent;
  }

  function mostrar(d) {
    const nova = !dados || faixa.hidden;
    const trocouFase = dados && dados.fase !== d.fase && d.fase === 'expirada';
    dados = d || {};
    faixa.hidden = false;
    desenhar();
    if (nova || trocouFase) {
      faixa.style.animation = 'none';
      void faixa.offsetWidth;
      faixa.style.animation = '';
    }
    clearInterval(timer);
    if (dados.fase === 'aviso') timer = setInterval(desenhar, 5000);
  }

  function responder(acao) {
    if (!api || !dados || (acao !== 'dispensar' && principal.disabled)) return;
    api.responder(acao);
  }

  principal.addEventListener('click', () => responder(dados && dados.fase === 'expirada' ? 'recarregar' : 'continuar'));
  dispensar.addEventListener('click', () => responder('dispensar'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); responder('dispensar'); }
  });

  if (api && typeof api.onDados === 'function') api.onDados(mostrar);
})();
