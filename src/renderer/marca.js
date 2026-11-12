'use strict';

// Páginas abertas como arquivo (barra do navegador e diálogos): a marca vem em ?marca= e a página
// pelo nome do arquivo (index.html vale pela pasta: "chrome"). As páginas pje:// recebem
// data-marca direto do processo principal.
(() => {
  const raiz = document.documentElement;
  const marca = new URLSearchParams(location.search).get('marca');
  if (marca && /^[a-z]+$/.test(marca) && marca !== 'pje') raiz.dataset.marca = marca;
  const partes = decodeURIComponent(location.pathname).replace(/\\/g, '/').split('/').filter(Boolean);
  const arquivo = (partes.pop() || '').replace(/\.html$/i, '');
  const pagina = arquivo === 'index' ? partes.pop() : arquivo;
  if (pagina && /^[a-z]+$/i.test(pagina)) raiz.dataset.pagina = pagina.toLowerCase();
})();
