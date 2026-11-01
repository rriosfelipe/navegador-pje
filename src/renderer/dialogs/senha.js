'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.bolhaSenha;
  const form = $('form');
  const usuario = $('usuario');
  const salvar = $('salvar');
  const nunca = $('nunca');
  let respondido = false;

  function responder(acao) {
    if (respondido || !api) return;
    respondido = true;
    api.responder(acao, usuario.value.trim());
  }

  function mostrar(dados) {
    const d = dados || {};
    const atualizar = !!d.atualizar;
    respondido = false;
    $('titulo').textContent = atualizar ? 'Atualizar senha?' : 'Salvar senha?';
    document.title = $('titulo').textContent;
    $('host').textContent = d.host || '';
    $('host').title = d.host || '';
    usuario.value = d.usuario || '';
    salvar.textContent = atualizar ? 'Atualizar' : 'Salvar';
    nunca.hidden = atualizar;

    // Reinicia a animação de entrada quando os dados são substituídos.
    for (const e of [form, $('bico')]) {
      e.hidden = false;
      e.style.animation = 'none';
      void e.offsetWidth;
      e.style.animation = '';
    }
    salvar.focus();
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); responder('salvar'); });
  nunca.addEventListener('click', () => responder('nunca'));
  $('fechar').addEventListener('click', () => responder('fechar'));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); responder('fechar'); }
  });

  if (api && typeof api.onDados === 'function') api.onDados(mostrar);
})();
