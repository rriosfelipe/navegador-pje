'use strict';

(() => {
  const api = window.pje;
  const $ = (id) => document.getElementById(id);
  const CHAVE_UF = 'pje.ultimaUF';
  const INTERVALO_OFFICE = 15000;
  const MAX_ATALHOS = 6;

  let favoritos = [];
  let recentes = [];
  let sugestoes = [];
  let indiceSugestao = -1;
  let tribunaisUF = [];
  let buscaSeq = 0;

  function el(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined && texto !== null) n.textContent = texto;
    return n;
  }

  const SVG = 'http://www.w3.org/2000/svg';
  function icone(d, classe, tamanho = 18) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String(tamanho));
    s.setAttribute('height', String(tamanho));
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    if (classe) p.setAttribute('class', classe);
    s.appendChild(p);
    return s;
  }
  const D_ESTRELA = 'M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z';
  const D_FECHAR = 'M7 7 L17 17 M17 7 L7 17';
  const D_SETA = 'M9 6l6 6-6 6';

  // Mesma paleta e hash (FNV-1a do hostname) de corDoGrupo em src/main/tabs.js,
  // para o cartão ter a cor do grupo de guias do tribunal.
  const PALETA = ['#1a73e8', '#d93025', '#f9ab00', '#188038', '#d01884', '#a142f4', '#007b83', '#5f6368'];
  function corDoLink(link) {
    let host = '';
    try { host = new URL(link).hostname.toLowerCase(); } catch { host = String(link || ''); }
    let h = 2166136261;
    for (const c of host) {
      h ^= c.codePointAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return PALETA[h % PALETA.length];
  }

  // "TRT 2 - 1º grau" -> { sigla: "TRT 2", grau: "1º grau" }
  function partesApelido(apelido) {
    const s = String(apelido || '').trim();
    const i = s.lastIndexOf(' - ');
    if (i > 0) return { sigla: s.slice(0, i).trim(), grau: s.slice(i + 3).trim() };
    return { sigla: s, grau: '' };
  }

  function iconeTribunal(tamanho) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String(tamanho));
    s.setAttribute('height', String(tamanho));
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    for (const d of ['M12 3.2 L20.5 7.6 H3.5 Z', 'M5.6 9.6h2.4v7H5.6z', 'M10.8 9.6h2.4v7h-2.4z', 'M16 9.6h2.4v7H16z', 'M3.5 18.4h17v2.2h-17z']) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'currentColor');
      s.appendChild(p);
    }
    return s;
  }

  function marcador(link, classe) {
    const m = el('span', classe || 'marcador');
    m.style.setProperty('--cor', corDoLink(link));
    m.setAttribute('aria-hidden', 'true');
    return m;
  }

  let avisoTimer = null;
  function avisar(msg) {
    const a = $('aviso');
    a.textContent = msg;
    a.classList.add('visivel');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('visivel'), 2600);
  }

  function normalizarTribunal(t, uf) {
    return {
      link: t.link || t.Link,
      apelido: t.apelido || t.Apelido || '',
      nome: t.nome || t.Nome || '',
      uf: t.uf || t.UF || uf || ''
    };
  }

  function ehFavorito(link) {
    return favoritos.some((f) => f.link === link);
  }

  // Tribunais sempre abrem em nova guia; a página inicial permanece aberta.
  function abrir(link) {
    if (!link) return;
    api.abrir(link, true).catch(() => avisar('Não foi possível abrir o endereço.'));
  }

  function ligarAbertura(no, obterLink) {
    no.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      abrir(obterLink());
    });
    no.addEventListener('auxclick', (e) => {
      if (e.button !== 1 || e.target.closest('button')) return;
      e.preventDefault();
      abrir(obterLink());
    });
    no.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    no.addEventListener('keydown', (e) => {
      if (e.target !== no) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        abrir(obterLink());
      }
    });
  }

  async function alternarFavorito(t) {
    try {
      if (ehFavorito(t.link)) {
        favoritos = await api.removerFavorito(t.link);
        avisar(`${t.apelido} removido dos favoritos.`);
      } else {
        favoritos = await api.adicionarFavorito(t);
        avisar(`${t.apelido} adicionado aos favoritos.`);
      }
    } catch {
      avisar('Não foi possível atualizar os favoritos.');
      return;
    }
    renderFavoritos();
  }

  function botaoEstrela(t) {
    const b = el('button', 'botao-icone');
    b.type = 'button';
    const fav = ehFavorito(t.link);
    b.setAttribute('aria-pressed', String(fav));
    const rotulo = fav ? `Remover ${t.apelido} dos favoritos` : `Adicionar ${t.apelido} aos favoritos`;
    b.title = rotulo;
    b.setAttribute('aria-label', rotulo);
    b.tabIndex = -1;
    b.appendChild(icone(D_ESTRELA, 'estrela'));
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      await alternarFavorito(t);
      renderSugestoes();
    });
    return b;
  }

  // ---------- Saudação ----------
  function atualizarSaudacao() {
    const h = new Date().getHours();
    $('saudacao').textContent = h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite';
  }

  // ---------- PJe Office ----------
  async function verificarOffice() {
    let st = { pjeoffice: false, detalhe: '' };
    try { st = await api.statusPjeOffice() || st; } catch { /* considera não detectado */ }
    const pilula = $('office-pilula');
    pilula.classList.toggle('ativo', !!st.pjeoffice);
    pilula.classList.toggle('inativo', !st.pjeoffice);
    $('office-texto').textContent = st.pjeoffice ? 'PJe Office ativo' : 'PJe Office não detectado';
    pilula.title = st.detalhe || '';
    $('office-dica').hidden = !!st.pjeoffice;
  }

  // ---------- Busca rápida ----------
  const busca = $('busca');
  const lista = $('sugestoes');

  function fecharSugestoes() {
    lista.hidden = true;
    busca.setAttribute('aria-expanded', 'false');
    busca.removeAttribute('aria-activedescendant');
    indiceSugestao = -1;
  }

  function marcarSugestao(i) {
    indiceSugestao = i;
    const itens = lista.querySelectorAll('.sugestao');
    itens.forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    if (i >= 0 && itens[i]) {
      busca.setAttribute('aria-activedescendant', itens[i].id);
      itens[i].scrollIntoView({ block: 'nearest' });
    } else {
      busca.removeAttribute('aria-activedescendant');
    }
  }

  function renderSugestoes() {
    lista.replaceChildren();
    if (!busca.value.trim()) { fecharSugestoes(); return; }
    if (!sugestoes.length) {
      lista.appendChild(el('li', 'sugestao-sem', 'Nenhum tribunal encontrado.'));
    }
    sugestoes.forEach((t, i) => {
      const li = el('li', 'sugestao');
      li.id = `sugestao-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === indiceSugestao));
      li.appendChild(marcador(t.link));
      const txt = el('span', 'sugestao-texto');
      txt.appendChild(el('span', 'sugestao-apelido', t.apelido));
      txt.appendChild(el('span', 'sugestao-nome', t.nome));
      li.title = t.link;
      li.appendChild(txt);
      if (t.uf) li.appendChild(el('span', 'uf', t.uf));
      li.appendChild(botaoEstrela(t));
      li.addEventListener('mousedown', (e) => { if (!e.target.closest('button')) e.preventDefault(); });
      li.addEventListener('mousemove', () => { if (indiceSugestao !== i) marcarSugestao(i); });
      li.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        abrir(t.link);
      });
      li.addEventListener('auxclick', (e) => {
        if (e.button !== 1 || e.target.closest('button')) return;
        abrir(t.link);
      });
      lista.appendChild(li);
    });
    lista.hidden = false;
    busca.setAttribute('aria-expanded', 'true');
  }

  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // "trt 2" deve trazer o TRT 2 antes do TRT 24: termo seguido de algo que não é dígito vale mais.
  function ordenarPorRelevancia(lista, texto) {
    const q = semAcento(texto).trim();
    const escapado = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const palavraInteira = new RegExp(`(^|[^a-z0-9])${escapado}($|[^a-z0-9])`);
    const pontuar = (t) => {
      const apelido = semAcento(t.Apelido || t.apelido);
      const nome = semAcento(t.Nome || t.nome);
      const uf = semAcento(t.uf);
      if (uf === q) return 1;
      if (apelido.startsWith(q) && palavraInteira.test(apelido)) return 0;
      if (palavraInteira.test(apelido)) return 2;
      if (apelido.startsWith(q)) return 3;
      if (palavraInteira.test(nome)) return 4;
      return 5;
    };
    return lista
      .map((t, i) => ({ t, i, p: pontuar(t) }))
      .sort((a, b) => a.p - b.p || a.i - b.i)
      .map((x) => x.t);
  }

  async function pesquisar() {
    const texto = busca.value.trim();
    const seq = ++buscaSeq;
    if (!texto) { sugestoes = []; fecharSugestoes(); return; }
    let res = [];
    try { res = await api.buscarTribunais(texto); } catch { res = []; }
    if (seq !== buscaSeq) return;
    sugestoes = ordenarPorRelevancia(res || [], texto).slice(0, 30).map((t) => normalizarTribunal(t));
    indiceSugestao = sugestoes.length ? 0 : -1;
    renderSugestoes();
  }

  let buscaTimer = null;
  busca.addEventListener('input', () => {
    clearTimeout(buscaTimer);
    buscaTimer = setTimeout(pesquisar, 120);
  });
  busca.addEventListener('focus', () => { if (busca.value.trim()) pesquisar(); });
  busca.addEventListener('blur', () => setTimeout(fecharSugestoes, 120));
  busca.addEventListener('keydown', (e) => {
    const n = sugestoes.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (lista.hidden) { pesquisar(); return; }
      if (n) marcarSugestao((indiceSugestao + 1) % n);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) marcarSugestao((indiceSugestao - 1 + n) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const t = sugestoes[indiceSugestao];
      if (t) abrir(t.link);
    } else if (e.key === 'Escape') {
      if (!lista.hidden) { e.preventDefault(); fecharSugestoes(); } else { busca.value = ''; }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const alvo = e.target;
    if (alvo && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName))) return;
    e.preventDefault();
    busca.focus();
    busca.select();
  });

  // ---------- Seletor Estado -> Tribunal ----------
  const selEstado = $('estado');
  const selTribunal = $('tribunal');
  const btnAcessar = $('acessar');
  const btnFavSel = $('favoritar-selecionado');

  function tribunalSelecionado() {
    const i = selTribunal.selectedIndex - 1;
    return i >= 0 ? tribunaisUF[i] : null;
  }

  function atualizarBotoesSeletor() {
    const t = tribunalSelecionado();
    btnAcessar.disabled = !t;
    btnFavSel.disabled = !t;
    const fav = !!t && ehFavorito(t.link);
    btnFavSel.setAttribute('aria-pressed', String(fav));
    const rotulo = fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos';
    btnFavSel.title = rotulo;
    btnFavSel.setAttribute('aria-label', rotulo);
  }

  async function carregarTribunais(uf) {
    tribunaisUF = [];
    selTribunal.replaceChildren(el('option', null, uf ? 'Carregando…' : 'Selecione primeiro o estado'));
    selTribunal.firstChild.value = '';
    selTribunal.disabled = true;
    atualizarBotoesSeletor();
    if (!uf) return;
    let lista = [];
    try { lista = await api.tribunais(uf); } catch { lista = []; }
    if (selEstado.value !== uf) return;
    tribunaisUF = (lista || []).map((t) => normalizarTribunal(t, uf));
    const primeira = el('option', null, tribunaisUF.length ? 'Selecione o tribunal' : 'Nenhum tribunal disponível');
    primeira.value = '';
    const opcoes = [primeira];
    tribunaisUF.forEach((t, i) => {
      const o = el('option', null, t.apelido === t.nome ? t.nome : `${t.apelido} — ${t.nome}`);
      o.value = String(i);
      opcoes.push(o);
    });
    selTribunal.replaceChildren(...opcoes);
    selTribunal.disabled = !tribunaisUF.length;
    atualizarBotoesSeletor();
  }

  async function carregarEstados() {
    let estados = [];
    try { estados = await api.estados(); } catch { estados = []; }
    const opcoes = [selEstado.firstElementChild];
    (estados || []).forEach((e) => {
      const o = el('option', null, `${e.Nome} (${e.Sigla})`);
      o.value = e.Sigla;
      opcoes.push(o);
    });
    selEstado.replaceChildren(...opcoes);
    const ultima = localStorage.getItem(CHAVE_UF);
    if (ultima && (estados || []).some((e) => e.Sigla === ultima)) {
      selEstado.value = ultima;
      await carregarTribunais(ultima);
    }
  }

  selEstado.addEventListener('change', () => {
    const uf = selEstado.value;
    if (uf) localStorage.setItem(CHAVE_UF, uf);
    carregarTribunais(uf);
  });
  selTribunal.addEventListener('change', atualizarBotoesSeletor);
  $('seletor').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = tribunalSelecionado();
    if (t) abrir(t.link);
  });
  btnAcessar.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const t = tribunalSelecionado();
    if (t) abrir(t.link);
  });
  btnFavSel.addEventListener('click', async () => {
    const t = tribunalSelecionado();
    if (t) await alternarFavorito(t);
  });

  // ---------- Atalhos (chips) ----------
  function renderAtalhos() {
    const ul = $('atalhos');
    ul.replaceChildren();
    favoritos.slice(0, MAX_ATALHOS).forEach((f) => {
      const li = el('li');
      const b = el('button', 'chip');
      b.type = 'button';
      b.title = `${f.nome || f.apelido}\n${f.link}`;
      b.setAttribute('aria-label', `Abrir ${f.apelido}`);
      b.appendChild(marcador(f.link, 'chip-ponto'));
      b.appendChild(el('span', null, f.apelido || f.nome || f.link));
      b.addEventListener('click', () => abrir(f.link));
      b.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); abrir(f.link); } });
      b.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
      li.appendChild(b);
      ul.appendChild(li);
    });
    ul.hidden = favoritos.length === 0;
  }

  // ---------- Favoritos ----------
  function renderFavoritos() {
    const ul = $('favoritos');
    ul.replaceChildren();
    favoritos.forEach((f) => {
      const { sigla, grau } = partesApelido(f.apelido || f.nome || f.link);
      const li = el('li', 'favorito');
      li.style.setProperty('--cor', corDoLink(f.link));
      li.tabIndex = 0;
      li.title = `${f.nome || f.apelido}\n${f.link}`;
      li.setAttribute('aria-label', `Abrir ${f.apelido}${f.uf ? ', ' + f.uf : ''}`);

      const topo = el('div', 'favorito-topo');
      const selo = el('span', 'favorito-selo');
      selo.setAttribute('aria-hidden', 'true');
      selo.appendChild(iconeTribunal(20));
      topo.appendChild(selo);
      if (f.uf) topo.appendChild(el('span', 'uf', f.uf));
      li.appendChild(topo);

      li.appendChild(el('span', 'favorito-sigla', sigla));
      if (grau) li.appendChild(el('span', 'favorito-grau', grau));
      if (f.nome && f.nome !== f.apelido) li.appendChild(el('span', 'favorito-nome', f.nome));

      const abrirRotulo = el('span', 'favorito-abrir');
      abrirRotulo.appendChild(el('span', null, 'Abrir'));
      const seta = icone(D_SETA, 'traco', 16);
      abrirRotulo.appendChild(seta);
      li.appendChild(abrirRotulo);

      const rem = el('button', 'botao-icone remover');
      rem.type = 'button';
      rem.title = 'Remover dos favoritos';
      rem.setAttribute('aria-label', `Remover ${f.apelido} dos favoritos`);
      rem.appendChild(icone(D_FECHAR, 'traco', 14));
      rem.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          favoritos = await api.removerFavorito(f.link);
          avisar(`${f.apelido} removido dos favoritos.`);
        } catch { avisar('Não foi possível remover o favorito.'); }
        renderFavoritos();
      });
      li.appendChild(rem);
      ligarAbertura(li, () => f.link);
      ul.appendChild(li);
    });
    $('favoritos-vazio').hidden = favoritos.length > 0;
    ul.hidden = favoritos.length === 0;
    renderAtalhos();
    atualizarBotoesSeletor();
    if (!lista.hidden) renderSugestoes();
  }

  // ---------- Recentes ----------
  function tempoRelativo(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'agora mesmo';
    const m = Math.round(s / 60);
    if (m < 60) return `há ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `há ${h} h`;
    const d = Math.round(h / 24);
    if (d === 1) return 'ontem';
    if (d < 30) return `há ${d} dias`;
    return new Date(ms).toLocaleDateString('pt-BR');
  }

  function renderRecentes() {
    const ul = $('recentes');
    ul.replaceChildren();
    recentes.forEach((r) => {
      const li = el('li', 'recente');
      li.style.setProperty('--cor', corDoLink(r.link));
      li.tabIndex = 0;
      li.title = r.link;
      li.setAttribute('aria-label', `Abrir ${r.apelido}`);
      const ic = el('span', 'recente-icone');
      ic.setAttribute('aria-hidden', 'true');
      ic.appendChild(iconeTribunal(18));
      li.appendChild(ic);
      const txt = el('span', 'recente-texto');
      txt.appendChild(el('span', 'recente-apelido', r.apelido || r.nome || r.link));
      const sub = [r.uf, r.nome && r.nome !== r.apelido ? r.nome : ''].filter(Boolean).join(' · ');
      if (sub) txt.appendChild(el('span', 'recente-nome', sub));
      li.appendChild(txt);
      const q = el('time', 'recente-quando', tempoRelativo(r.quando));
      q.dateTime = new Date(r.quando).toISOString();
      q.title = new Date(r.quando).toLocaleString('pt-BR');
      li.appendChild(q);
      ligarAbertura(li, () => r.link);
      ul.appendChild(li);
    });
    $('recentes-vazio').hidden = recentes.length > 0;
    ul.hidden = recentes.length === 0;
    $('limpar-recentes').hidden = recentes.length === 0;
  }

  $('limpar-recentes').addEventListener('click', async () => {
    try {
      recentes = await api.limparRecentes() || [];
      avisar('Histórico de acessos limpo.');
    } catch { avisar('Não foi possível limpar o histórico.'); }
    renderRecentes();
  });

  // Links externos (rodapé, PJe Office) passam pelo main para abrir como aba.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="http"]');
    if (!a) return;
    e.preventDefault();
    abrir(a.href);
  });
  document.addEventListener('auxclick', (e) => {
    const a = e.target.closest('a[href^="http"]');
    if (!a || e.button !== 1) return;
    e.preventDefault();
    abrir(a.href);
  });

  // ---------- Publicações (DJEN) ----------
  const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
    'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
  const PUB_INICIAIS = 8;
  const D_EXTERNO = 'M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4';
  const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

  let pub = { itens: [], novas: 0, oabs: [], quando: null };
  let pubExpandida = false;
  let consultando = false;

  // Cor da pílula do tribunal: mesmo FNV-1a da paleta de grupos, aplicado à sigla.
  function corDaSigla(sigla) {
    let h = 2166136261;
    for (const c of String(sigla || '')) {
      h ^= c.codePointAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return PALETA[h % PALETA.length];
  }

  function preencherUFs(select) {
    const ultima = localStorage.getItem(CHAVE_UF);
    select.replaceChildren(...UFS.map((uf) => {
      const o = el('option', null, uf);
      o.value = uf;
      return o;
    }));
    select.value = UFS.includes(ultima) ? ultima : 'SP';
  }

  function dataCurta(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return { dia: String(iso || ''), semana: '' };
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return { dia: `${m[3]}/${m[2]}`, semana: DIAS_SEMANA[d.getDay()], completa: d.toLocaleDateString('pt-BR') };
  }

  function linkWeb(url) {
    try {
      const u = new URL(String(url || ''));
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch { return ''; }
  }

  async function marcarVistas(ids) {
    if (!ids.length) return;
    try {
      const r = await api.marcarPublicacoesVistas(ids);
      if (r) aplicarPub(r);
    } catch { avisar('Não foi possível marcar as publicações como vistas.'); }
  }

  function abrirPublicacao(p) {
    const link = linkWeb(p.link);
    if (link) abrir(link);
    if (p.nova) marcarVistas([p.id]);
  }

  function itemPublicacao(p) {
    const link = linkWeb(p.link);
    const li = el('li', 'pub-item');
    if (p.nova) li.classList.add('nova');
    if (!link) li.classList.add('sem-link');
    li.tabIndex = 0;
    const data = dataCurta(p.data);
    li.setAttribute('aria-label', [p.nova ? 'Nova' : '', p.tipo, p.tribunal, p.processo ? `processo ${p.processo}` : '', data.completa || p.data]
      .filter(Boolean).join(', '));
    if (link) li.title = `Abrir no tribunal: ${link}`;

    const col = el('div', 'pub-data');
    const dia = el('time', 'pub-dia');
    dia.dateTime = p.data;
    if (p.nova) {
      const ponto = el('span', 'pub-ponto');
      ponto.title = 'Nova';
      dia.appendChild(ponto);
    }
    dia.appendChild(document.createTextNode(data.dia));
    col.appendChild(dia);
    if (data.semana) col.appendChild(el('span', 'pub-semana', data.semana));
    li.appendChild(col);

    const l1 = el('div', 'pub-linha1');
    if (p.tribunal) {
      const t = el('span', 'pub-tribunal', p.tribunal);
      t.style.setProperty('--cor', corDaSigla(p.tribunal));
      l1.appendChild(t);
    }
    if (p.tipo) l1.appendChild(el('span', 'pub-tipo', p.tipo));
    if (p.processo) l1.appendChild(el('span', 'pub-processo', p.processo));
    if (p.classe) {
      const c = el('span', 'pub-classe', p.classe);
      c.title = p.classe;
      l1.appendChild(c);
    }
    li.appendChild(l1);
    if (p.orgao) {
      const o = el('div', 'pub-orgao', p.orgao);
      o.title = p.orgao;
      li.appendChild(o);
    }
    if (p.resumo) li.appendChild(el('p', 'pub-resumo', p.resumo));

    if (link) {
      const b = el('button', 'botao-icone pub-abrir');
      b.type = 'button';
      b.tabIndex = -1;
      b.title = 'Abrir em nova guia';
      b.setAttribute('aria-label', 'Abrir em nova guia');
      b.appendChild(icone(D_EXTERNO, 'traco-fino', 16));
      b.addEventListener('click', (e) => { e.stopPropagation(); abrirPublicacao(p); });
      li.appendChild(b);
    }

    li.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (window.getSelection && String(window.getSelection()).trim()) return;
      abrirPublicacao(p);
    });
    li.addEventListener('auxclick', (e) => {
      if (e.button !== 1 || e.target.closest('button')) return;
      e.preventDefault();
      abrirPublicacao(p);
    });
    li.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    li.addEventListener('keydown', (e) => {
      if (e.target !== li) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirPublicacao(p); }
    });
    return li;
  }

  function textoStatus() {
    if (consultando) return 'Consultando o DJEN…';
    if (!pub.quando) return pub.oabs.length ? 'Ainda não consultado' : '';
    const s = Math.max(0, Math.round((Date.now() - pub.quando) / 1000));
    let rel;
    if (s < 60) rel = 'agora mesmo';
    else if (s < 3600) rel = `há ${Math.round(s / 60)} min`;
    else if (s < 86400) rel = `há ${Math.round(s / 3600)} h`;
    else rel = `em ${new Date(pub.quando).toLocaleDateString('pt-BR')}`;
    return `Última consulta ${rel} · OAB ${pub.oabs.map((o) => `${o.numero}/${o.uf}`).join(', ')}`;
  }

  function renderStatusPub() {
    const st = $('pub-status');
    st.textContent = textoStatus();
    st.title = pub.quando ? new Date(pub.quando).toLocaleString('pt-BR') : '';
    const b = $('pub-atualizar');
    b.disabled = consultando;
    b.setAttribute('aria-busy', String(consultando));
  }

  function renderOabs() {
    const ul = $('pub-oabs');
    ul.replaceChildren();
    pub.oabs.forEach((o) => {
      const li = el('li', 'pub-oab');
      li.appendChild(el('span', null, `OAB ${o.numero}/${o.uf}`));
      const rem = el('button', 'botao-icone');
      rem.type = 'button';
      rem.title = 'Remover';
      rem.setAttribute('aria-label', `Remover OAB ${o.numero}/${o.uf}`);
      rem.appendChild(icone(D_FECHAR, 'traco', 12));
      rem.addEventListener('click', async () => {
        try {
          pub.oabs = await api.removerOab(o.numero, o.uf) || [];
          avisar(`OAB ${o.numero}/${o.uf} removida.`);
        } catch { avisar('Não foi possível remover a OAB.'); }
        renderPublicacoes();
      });
      li.appendChild(rem);
      ul.appendChild(li);
    });
    if (!pub.oabs.length) ul.appendChild(el('li', 'pub-semana', 'Nenhuma OAB cadastrada.'));
  }

  function renderPublicacoes() {
    const temOab = pub.oabs.length > 0;
    $('publicacoes').hidden = false;
    $('pub-convite').hidden = temOab;
    $('pub-acoes').hidden = !temOab;
    if (!temOab) {
      $('pub-gerenciar').hidden = true;
      $('pub-config').setAttribute('aria-expanded', 'false');
    }

    const cont = $('pub-contador');
    cont.hidden = !pub.novas;
    cont.textContent = String(pub.novas);
    cont.title = `${pub.novas} ${pub.novas === 1 ? 'nova' : 'novas'}`;
    cont.setAttribute('aria-label', cont.title);
    $('pub-vistas').hidden = !pub.novas;

    const erro = $('pub-erro');
    erro.hidden = !(temOab && pub.erro);
    erro.textContent = pub.erro ? `${pub.erro} As publicações exibidas podem estar desatualizadas.` : '';

    const ul = $('pub-lista');
    ul.replaceChildren();
    const itens = temOab ? pub.itens : [];
    const visiveis = pubExpandida ? itens : itens.slice(0, Math.max(PUB_INICIAIS, pub.novas));
    visiveis.forEach((p) => ul.appendChild(itemPublicacao(p)));
    ul.hidden = !visiveis.length;
    const mais = $('pub-mais');
    mais.hidden = visiveis.length >= itens.length;
    mais.textContent = `Mostrar todas (${itens.length})`;
    $('pub-vazio').hidden = !(temOab && pub.quando && !itens.length && !consultando);

    renderOabs();
    renderStatusPub();
  }

  function aplicarPub(r) {
    if (!r) return;
    pub = {
      itens: Array.isArray(r.itens) ? r.itens : [],
      novas: Number(r.novas) || 0,
      oabs: Array.isArray(r.oabs) ? r.oabs : pub.oabs,
      quando: r.quando || null,
      erro: r.erro || ''
    };
    renderPublicacoes();
  }

  async function atualizarPublicacoes() {
    if (consultando) return;
    consultando = true;
    renderStatusPub();
    try {
      aplicarPub(await api.consultarPublicacoes());
    } catch {
      pub.erro = 'Não foi possível consultar o DJEN agora.';
    } finally {
      consultando = false;
      renderPublicacoes();
    }
  }

  async function cadastrarOab(numeroEl, ufEl, erroEl) {
    const numero = numeroEl.value.replace(/[\s.-]/g, '');
    const mostrarErro = (msg) => {
      numeroEl.setAttribute('aria-invalid', 'true');
      if (erroEl) { erroEl.textContent = msg; erroEl.hidden = false; } else avisar(msg);
      numeroEl.focus();
    };
    if (!/^\d{1,7}$/.test(numero)) {
      mostrarErro('Informe o número da OAB só com dígitos (até 7).');
      return;
    }
    numeroEl.removeAttribute('aria-invalid');
    if (erroEl) erroEl.hidden = true;
    try {
      pub.oabs = await api.adicionarOab(numero, ufEl.value) || [];
    } catch (e) {
      mostrarErro(String((e && e.message) || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'Não foi possível cadastrar a OAB.');
      return;
    }
    numeroEl.value = '';
    avisar(`OAB ${numero}/${ufEl.value} cadastrada. Consultando o DJEN…`);
    consultando = true;
    renderPublicacoes();
  }

  function ligarPublicacoes() {
    preencherUFs($('pub-uf'));
    preencherUFs($('pub-uf-mais'));
    $('pub-form').addEventListener('submit', (e) => {
      e.preventDefault();
      cadastrarOab($('pub-numero'), $('pub-uf'), $('pub-form-erro'));
    });
    $('pub-form-mais').addEventListener('submit', (e) => {
      e.preventDefault();
      cadastrarOab($('pub-numero-mais'), $('pub-uf-mais'), null);
    });
    for (const id of ['pub-numero', 'pub-numero-mais']) {
      $(id).addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
    }
    $('pub-atualizar').addEventListener('click', atualizarPublicacoes);
    $('pub-vistas').addEventListener('click', () => {
      marcarVistas(pub.itens.filter((p) => p.nova).map((p) => p.id));
    });
    $('pub-mais').addEventListener('click', () => { pubExpandida = true; renderPublicacoes(); });
    $('pub-config').addEventListener('click', () => {
      const painel = $('pub-gerenciar');
      painel.hidden = !painel.hidden;
      $('pub-config').setAttribute('aria-expanded', String(!painel.hidden));
      if (!painel.hidden) $('pub-numero-mais').focus();
    });
    api.onPublicacoes((r) => { consultando = false; aplicarPub(r); });
  }

  async function iniciar() {
    atualizarSaudacao();
    if (!api) {
      avisar('Esta página só funciona dentro do Navegador PJe.');
      return;
    }
    api.onFavoritos((l) => { favoritos = l || []; renderFavoritos(); });
    api.onRecentes((l) => { recentes = l || []; renderRecentes(); });

    const [fav, rec] = await Promise.all([
      api.favoritos().catch(() => []),
      api.recentes().catch(() => [])
    ]);
    favoritos = fav || [];
    recentes = rec || [];
    renderFavoritos();
    renderRecentes();

    if (typeof api.publicacoes === 'function') {
      ligarPublicacoes();
      api.publicacoes().then(aplicarPub).catch(() => { /* handlers ausentes: seção fica oculta */ });
    }

    await carregarEstados();

    verificarOffice();
    setInterval(verificarOffice, INTERVALO_OFFICE);
    setInterval(() => {
      renderRecentes();
      atualizarSaudacao();
      if (!$('publicacoes').hidden) renderStatusPub();
    }, 60000);
    busca.focus();
  }

  iniciar();
})();
