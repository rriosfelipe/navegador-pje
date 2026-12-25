'use strict';

(() => {
  const nav = window.navegador;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const URL_INICIO = 'pje://inicio/';
  const LARGURA_ESTREITA = 92;

  const $ = (id) => document.getElementById(id);
  const el = {
    abas: $('abas'),
    novaAba: $('btn-nova-aba'),
    listaAbas: $('btn-lista-abas'),
    avisoDownload: $('aviso-download'),
    voltar: $('btn-voltar'),
    avancar: $('btn-avancar'),
    recarregar: $('btn-recarregar'),
    inicio: $('btn-inicio'),
    endereco: $('endereco'),
    campo: $('campo-endereco'),
    tribunal: $('tribunal'),
    seguranca: $('seguranca'),
    zoom: $('zoom'),
    favorito: $('btn-favorito'),
    acoes: $('acoes'),
    downloads: $('btn-downloads'),
    menu: $('btn-menu')
  };

  let estado = { abas: [], selecionada: null, grupos: [], favoritoAtivo: false, tribunalAtivo: null };
  const nosAba = new Map();   // id -> { raiz, icone, favicon, glifo, titulo, fechar, ultimo }
  const nosGrupo = new Map(); // key -> { raiz, rotulo, contagem, ultimo }

  // ---------- utilitários ----------

  function icone(nome, classe = 'ico') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', classe);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `#i-${nome}`);
    svg.appendChild(use);
    return svg;
  }

  function trocarIcone(svg, nome) {
    const use = svg.firstElementChild;
    const href = `#i-${nome}`;
    if (use.getAttribute('href') !== href) use.setAttribute('href', href);
  }

  function definir(no, chave, valor) {
    if (no[chave] !== valor) no[chave] = valor;
  }

  function alternarClasse(no, classe, ligado) {
    if (no.classList.contains(classe) !== !!ligado) no.classList.toggle(classe, !!ligado);
  }

  function ehInicio(url) {
    return !url || url === URL_INICIO || url === 'pje://inicio' || url === 'about:blank';
  }

  function tituloDe(aba) {
    if (aba.titulo) return aba.titulo;
    if (ehInicio(aba.url)) return 'Nova aba';
    try { return new URL(aba.url).host || aba.url; } catch { return aba.url || 'Sem título'; }
  }

  function abaSelecionada() {
    return estado.abas.find((a) => a.id === estado.selecionada) || null;
  }

  function grupoDe(key) {
    return key ? estado.grupos.find((g) => g.key === key) || null : null;
  }

  // ---------- faixa de abas ----------

  function criarAba(id) {
    const raiz = document.createElement('div');
    raiz.className = 'aba';
    raiz.dataset.id = String(id);
    raiz.setAttribute('role', 'tab');
    raiz.draggable = true;

    const iconeBox = document.createElement('span');
    iconeBox.className = 'icone';
    const favicon = document.createElement('img');
    favicon.className = 'favicon';
    favicon.alt = '';
    favicon.draggable = false;
    favicon.hidden = true;
    const glifo = icone('globo');
    const spinner = document.createElement('span');
    spinner.className = 'spinner';
    iconeBox.append(favicon, glifo, spinner);

    favicon.addEventListener('load', () => { favicon.hidden = false; glifo.style.display = 'none'; });
    favicon.addEventListener('error', () => { favicon.hidden = true; glifo.style.display = ''; });

    const titulo = document.createElement('span');
    titulo.className = 'titulo';

    const fechar = document.createElement('button');
    fechar.type = 'button';
    fechar.className = 'fechar';
    fechar.tabIndex = -1;
    fechar.setAttribute('aria-label', 'Fechar aba');
    fechar.title = 'Fechar aba (Ctrl+W)';
    fechar.appendChild(icone('fechar'));

    const curva = document.createElement('span');
    curva.className = 'curva';

    raiz.append(iconeBox, titulo, fechar, curva);
    const no = { raiz, favicon, glifo, titulo, fechar, ultimo: {} };
    nosAba.set(id, no);
    observadorLargura.observe(raiz);
    return no;
  }

  function atualizarAba(no, aba, selecionada, grupo) {
    const u = no.ultimo;
    const titulo = tituloDe(aba);
    if (u.titulo !== titulo) {
      no.titulo.textContent = titulo;
      no.raiz.title = titulo;
      no.raiz.setAttribute('aria-label', titulo);
      u.titulo = titulo;
    }

    const favicon = aba.favicon || '';
    if (u.favicon !== favicon) {
      u.favicon = favicon;
      if (favicon) {
        no.favicon.src = favicon;
      } else {
        no.favicon.removeAttribute('src');
        no.favicon.hidden = true;
        no.glifo.style.display = '';
      }
    }

    alternarClasse(no.raiz, 'carregando', aba.carregando);
    alternarClasse(no.raiz, 'selecionada', selecionada);
    if (u.selecionada !== selecionada) {
      no.raiz.setAttribute('aria-selected', String(selecionada));
      no.raiz.tabIndex = selecionada ? 0 : -1;
      u.selecionada = selecionada;
    }

    const cor = grupo ? grupo.cor : '';
    if (u.cor !== cor) {
      if (cor) no.raiz.style.setProperty('--cor', cor);
      else no.raiz.style.removeProperty('--cor');
      u.cor = cor;
    }
    alternarClasse(no.raiz, 'agrupada', !!grupo);
    alternarClasse(no.raiz, 'recolhida', !!(grupo && grupo.recolhido && !selecionada));
    if (u.grupo !== (grupo ? grupo.key : null)) {
      u.grupo = grupo ? grupo.key : null;
      if (grupo) no.raiz.dataset.grupo = grupo.key;
      else delete no.raiz.dataset.grupo;
    }
  }

  function criarChip(key) {
    const raiz = document.createElement('button');
    raiz.type = 'button';
    raiz.className = 'chip';
    raiz.dataset.grupo = key;
    const rotulo = document.createElement('span');
    rotulo.className = 'rotulo';
    const contagem = document.createElement('span');
    contagem.className = 'contagem';
    raiz.append(rotulo, contagem);
    const no = { raiz, rotulo, contagem, ultimo: {} };
    nosGrupo.set(key, no);
    return no;
  }

  function atualizarChip(no, grupo, quantidade, nomeTribunal) {
    const u = no.ultimo;
    if (u.label !== grupo.label) {
      no.rotulo.textContent = grupo.label || grupo.key;
      u.label = grupo.label;
    }
    if (u.cor !== grupo.cor) {
      no.raiz.style.setProperty('--cor', grupo.cor || '#6b7a90');
      u.cor = grupo.cor;
    }
    if (u.quantidade !== quantidade) {
      no.contagem.textContent = String(quantidade);
      u.quantidade = quantidade;
    }
    const recolhido = !!grupo.recolhido;
    alternarClasse(no.raiz, 'recolhido', recolhido);
    const nome = nomeTribunal || grupo.label || grupo.key;
    const dica = `${nome} — ${quantidade} ${quantidade === 1 ? 'aba' : 'abas'}. ${recolhido ? 'Clique para expandir' : 'Clique para recolher'}`;
    if (u.dica !== dica) {
      no.raiz.title = dica;
      no.raiz.setAttribute('aria-label', `Grupo ${nome}, ${quantidade} ${quantidade === 1 ? 'aba' : 'abas'}`);
      no.raiz.setAttribute('aria-expanded', String(!recolhido));
      u.dica = dica;
    }
  }

  // Ordem de exibição: abas do mesmo grupo contíguas, na posição da primeira aba do grupo.
  function ordemExibicao() {
    const porGrupo = new Map();
    for (const aba of estado.abas) {
      if (!aba.groupKey || !grupoDe(aba.groupKey)) continue;
      if (!porGrupo.has(aba.groupKey)) porGrupo.set(aba.groupKey, []);
      porGrupo.get(aba.groupKey).push(aba);
    }
    const itens = [];
    const vistos = new Set();
    for (const aba of estado.abas) {
      const key = porGrupo.has(aba.groupKey) ? aba.groupKey : null;
      if (!key) { itens.push({ tipo: 'aba', aba, grupo: null }); continue; }
      if (vistos.has(key)) continue;
      vistos.add(key);
      const grupo = grupoDe(key);
      const membros = porGrupo.get(key);
      itens.push({ tipo: 'chip', grupo, quantidade: membros.length });
      for (const membro of membros) itens.push({ tipo: 'aba', aba: membro, grupo });
    }
    return itens;
  }

  function nomeDoTribunal(key) {
    const t = estado.tribunalAtivo;
    const ativa = abaSelecionada();
    if (t && ativa && ativa.groupKey === key && t.nome) return t.nome;
    return null;
  }

  function renderizarAbas() {
    const itens = ordemExibicao();
    const desejados = [];
    const idsVivos = new Set();
    const gruposVivos = new Set();

    for (const item of itens) {
      if (item.tipo === 'chip') {
        const key = item.grupo.key;
        gruposVivos.add(key);
        const no = nosGrupo.get(key) || criarChip(key);
        atualizarChip(no, item.grupo, item.quantidade, item.grupo.nome || nomeDoTribunal(key));
        desejados.push(no.raiz);
      } else {
        const { aba, grupo } = item;
        idsVivos.add(aba.id);
        const no = nosAba.get(aba.id) || criarAba(aba.id);
        atualizarAba(no, aba, aba.id === estado.selecionada, grupo);
        desejados.push(no.raiz);
      }
    }

    for (const [id, no] of nosAba) {
      if (!idsVivos.has(id)) {
        observadorLargura.unobserve(no.raiz);
        no.raiz.remove();
        nosAba.delete(id);
      }
    }
    for (const [key, no] of nosGrupo) {
      if (!gruposVivos.has(key)) {
        no.raiz.remove();
        nosGrupo.delete(key);
      }
    }

    // Move apenas os nós fora de lugar.
    let atual = el.abas.firstChild;
    for (const no of desejados) {
      if (no === atual) {
        atual = atual.nextSibling;
      } else {
        el.abas.insertBefore(no, atual);
      }
    }
    conferirSobra();
    // Lista de downloads à vista (pelo botão, pelo menu ou por Ctrl+J): a falha já foi vista.
    const naFrente = abaSelecionada();
    if (naFrente && String(naFrente.url || '').startsWith('pje://downloads')) alternarClasse(el.downloads, 'falhou', false);
    // A aba escolhida fica à vista, mesmo com a faixa rolada.
    if (abaAVista !== estado.selecionada) {
      abaAVista = estado.selecionada;
      const no = nosAba.get(estado.selecionada);
      if (no) no.raiz.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  // Abas além da largura da faixa: aparece o botão que lista todas.
  let abaAVista = null;
  function conferirSobra() {
    el.listaAbas.hidden = el.abas.scrollWidth <= el.abas.clientWidth + 1;
  }
  new ResizeObserver(conferirSobra).observe(el.abas);
  el.abas.addEventListener('wheel', (e) => {
    if (el.abas.scrollWidth <= el.abas.clientWidth) return;
    e.preventDefault();
    el.abas.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  }, { passive: false });
  el.listaAbas.addEventListener('click', () => {
    const r = el.listaAbas.getBoundingClientRect();
    nav.listarAbas(r.left, r.bottom + 2);
  });

  const observadorLargura = new ResizeObserver((entradas) => {
    for (const entrada of entradas) {
      const largura = entrada.contentRect.width;
      alternarClasse(entrada.target, 'estreita', largura > 0 && largura < LARGURA_ESTREITA);
    }
  });

  function idDoNo(no) {
    const aba = no && no.closest && no.closest('.aba');
    return aba ? Number(aba.dataset.id) : null;
  }

  el.abas.addEventListener('mousedown', (e) => {
    if (e.button === 1) e.preventDefault(); // evita a rolagem automática do botão do meio
  });

  el.abas.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) { nav.alternarGrupo(chip.dataset.grupo); return; }
    const id = idDoNo(e.target);
    if (id == null) return;
    if (e.target.closest('.fechar')) { nav.fecharAba(id); return; }
    if (id !== estado.selecionada) nav.selecionarAba(id);
  });

  el.abas.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const id = idDoNo(e.target);
    if (id != null) { e.preventDefault(); nav.fecharAba(id); }
  });

  el.abas.addEventListener('keydown', (e) => {
    const id = idDoNo(e.target);
    if (id == null) return;
    const visiveis = [...el.abas.querySelectorAll('.aba:not(.recolhida)')];
    const pos = visiveis.indexOf(e.target.closest('.aba'));
    let alvo = null;
    if (e.key === 'ArrowRight') alvo = visiveis[(pos + 1) % visiveis.length];
    else if (e.key === 'ArrowLeft') alvo = visiveis[(pos - 1 + visiveis.length) % visiveis.length];
    else if (e.key === 'Home') alvo = visiveis[0];
    else if (e.key === 'End') alvo = visiveis[visiveis.length - 1];
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); nav.selecionarAba(id); return; }
    else if (e.key === 'Delete') { e.preventDefault(); nav.fecharAba(id); return; }
    if (alvo) {
      e.preventDefault();
      alvo.tabIndex = 0;
      alvo.focus();
    }
  });

  // ---------- arrastar para reordenar ----------

  let arrastando = null; // id
  let alvoArraste = null; // { no, depois }

  function limparAlvo() {
    if (alvoArraste) alvoArraste.no.classList.remove('alvo-antes', 'alvo-depois');
    alvoArraste = null;
  }

  el.abas.addEventListener('dragstart', (e) => {
    const id = idDoNo(e.target);
    if (id == null) { e.preventDefault(); return; }
    arrastando = id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-navegador-pje-aba', String(id));
    const no = nosAba.get(id);
    requestAnimationFrame(() => no && no.raiz.classList.add('arrastando'));
  });

  el.abas.addEventListener('dragover', (e) => {
    if (arrastando == null) return;
    const no = e.target.closest('.aba');
    if (!no || Number(no.dataset.id) === arrastando) { limparAlvo(); e.preventDefault(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = no.getBoundingClientRect();
    const depois = e.clientX > r.left + r.width / 2;
    if (!alvoArraste || alvoArraste.no !== no || alvoArraste.depois !== depois) {
      limparAlvo();
      alvoArraste = { no, depois };
      no.classList.add(depois ? 'alvo-depois' : 'alvo-antes');
    }
  });

  el.abas.addEventListener('dragleave', (e) => {
    if (!el.abas.contains(e.relatedTarget)) limparAlvo();
  });

  el.abas.addEventListener('drop', (e) => {
    if (arrastando == null || !alvoArraste) return;
    e.preventDefault();
    const origem = estado.abas.findIndex((a) => a.id === arrastando);
    let destino = estado.abas.findIndex((a) => a.id === Number(alvoArraste.no.dataset.id));
    if (origem < 0 || destino < 0) return;
    if (alvoArraste.depois) destino += 1;
    if (origem < destino) destino -= 1;
    if (destino !== origem) nav.moverAba(arrastando, destino);
    limparAlvo();
  });

  el.abas.addEventListener('dragend', () => {
    const no = nosAba.get(arrastando);
    if (no) no.raiz.classList.remove('arrastando');
    arrastando = null;
    limparAlvo();
  });

  // ---------- barra de ferramentas ----------

  let editando = false;   // usuário digitou algo no campo de endereço
  let urlExibida = null;
  let abaDoCampo = null;

  function textoEndereco(url) {
    return ehInicio(url) ? '' : url;
  }

  function atualizarSeguranca(url) {
    let nome = 'busca';
    let classe = '';
    let dica = '';
    if (!ehInicio(url)) {
      if (url.startsWith('https:')) { nome = 'cadeado'; classe = 'segura'; dica = 'Conexão segura'; }
      else if (url.startsWith('http:')) { nome = 'info'; classe = 'insegura'; dica = 'Conexão não segura'; }
      else { nome = 'globo'; }
    }
    trocarIcone(el.seguranca.firstElementChild, nome);
    alternarClasse(el.seguranca, 'segura', classe === 'segura');
    alternarClasse(el.seguranca, 'insegura', classe === 'insegura');
    definir(el.seguranca, 'title', dica);
  }

  function renderizarBarra() {
    const aba = abaSelecionada();
    const url = aba ? aba.url || '' : '';

    definir(el.voltar, 'disabled', !(aba && aba.podeVoltar));
    definir(el.avancar, 'disabled', !(aba && aba.podeAvancar));

    const carregando = !!(aba && aba.carregando);
    trocarIcone(el.recarregar.firstElementChild, carregando ? 'parar' : 'recarregar');
    const rotulo = carregando ? 'Parar carregamento' : 'Recarregar';
    if (el.recarregar.getAttribute('aria-label') !== rotulo) {
      el.recarregar.setAttribute('aria-label', rotulo);
      el.recarregar.title = carregando ? 'Parar (Esc)' : 'Recarregar (F5)';
    }
    el.recarregar.dataset.carregando = carregando ? '1' : '';

    const trocouAba = abaDoCampo !== (aba ? aba.id : null);
    if (trocouAba) { abaDoCampo = aba ? aba.id : null; editando = false; }
    if (!editando && (trocouAba || urlExibida !== url)) {
      urlExibida = url;
      el.campo.value = textoEndereco(url);
      if (document.activeElement === el.campo) el.campo.select();
    }
    atualizarSeguranca(url);

    const t = estado.tribunalAtivo;
    if (t && t.label) {
      definir(el.tribunal, 'hidden', false);
      definir(el.tribunal, 'textContent', t.label);
      definir(el.tribunal, 'title', t.nome ? `${t.nome} — ${t.link || ''}` : (t.link || t.label));
      const grupo = aba ? grupoDe(aba.groupKey) : null;
      el.tribunal.style.setProperty('--cor', grupo && grupo.cor ? grupo.cor : 'var(--azul)');
    } else {
      definir(el.tribunal, 'hidden', true);
    }

    const zoom = aba && typeof aba.zoom === 'number' ? aba.zoom : 1;
    const mostrarZoom = Math.abs(zoom - 1) > 0.001;
    definir(el.zoom, 'hidden', !mostrarZoom);
    if (mostrarZoom) {
      definir(el.zoom, 'textContent', `${Math.round(zoom * 100)}%`);
      definir(el.zoom, 'title', 'Nível de zoom (Ctrl+0 restaura)');
    }

    const temTribunal = !!(t && t.link);
    const favorito = temTribunal && !!estado.favoritoAtivo;
    definir(el.favorito, 'disabled', !temTribunal);
    if (el.favorito.getAttribute('aria-pressed') !== String(favorito)) {
      el.favorito.setAttribute('aria-pressed', String(favorito));
    }
    const dicaFav = !temTribunal ? 'Abra a página de um tribunal para favoritá-lo'
      : favorito ? `Remover ${t.label} dos favoritos` : `Favoritar ${t.label}`;
    if (el.favorito.title !== dicaFav) {
      el.favorito.title = dicaFav;
      el.favorito.setAttribute('aria-label', dicaFav);
    }

    const tab = aba ? String(aba.id) : null;
    if (tab !== null && el.acoes.getAttribute('tab') !== tab) el.acoes.setAttribute('tab', tab);
  }

  function renderizar() {
    renderizarAbas();
    renderizarBarra();
  }

  let quadroPendente = 0;
  function agendar() {
    if (quadroPendente) return;
    quadroPendente = requestAnimationFrame(() => {
      quadroPendente = 0;
      renderizar();
    });
  }

  // Campo de endereço
  el.campo.addEventListener('focus', () => {
    // Seleciona tudo após o mouseup para o clique não desfazer a seleção.
    requestAnimationFrame(() => el.campo.select());
  });
  el.campo.addEventListener('input', () => { editando = true; });
  el.campo.addEventListener('blur', () => {
    if (!editando) el.campo.value = textoEndereco(urlExibida || '');
    el.campo.setSelectionRange(0, 0);
  });
  el.campo.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (editando || el.campo.value !== textoEndereco(urlExibida || '')) {
        editando = false;
        el.campo.value = textoEndereco(urlExibida || '');
        el.campo.select();
      } else {
        el.campo.blur();
      }
    }
  });
  el.endereco.addEventListener('submit', (e) => {
    e.preventDefault();
    const texto = el.campo.value.trim();
    if (!texto) return;
    editando = false;
    nav.navegar(texto);
    el.campo.blur();
  });

  el.voltar.addEventListener('click', () => nav.voltar());
  el.avancar.addEventListener('click', () => nav.avancar());
  el.recarregar.addEventListener('click', () => {
    if (el.recarregar.dataset.carregando) nav.parar();
    else nav.recarregar();
  });
  el.inicio.addEventListener('click', () => nav.inicio());
  el.novaAba.addEventListener('click', () => nav.novaAba());
  el.favorito.addEventListener('click', () => nav.alternarFavorito());
  el.downloads.addEventListener('click', () => abrirDownloads());
  $('btn-deposito').addEventListener('click', () => nav.abrirGuia('deposito'));
  $('btn-custas').addEventListener('click', () => nav.abrirGuia('custas'));
  $('btn-claude').addEventListener('click', () => nav.enviarClaude());
  el.menu.addEventListener('click', () => {
    const r = el.menu.getBoundingClientRect();
    nav.abrirMenu(r.left, r.bottom + 2);
  });

  function focarEndereco() {
    el.campo.focus();
    el.campo.select();
  }

  document.addEventListener('keydown', (e) => {
    const tecla = e.key.toLowerCase();
    if (e.ctrlKey && !e.shiftKey && !e.altKey && tecla === 'l') {
      e.preventDefault();
      focarEndereco();
    }
  });

  // ---------- downloads ----------

  function renderizarDownloads(d) {
    const ativos = d && Number(d.ativos) > 0 ? Number(d.ativos) : 0;
    const progresso = d && typeof d.progresso === 'number' ? Math.min(1, Math.max(0, d.progresso)) : null;
    alternarClasse(el.downloads, 'ativo', ativos > 0);
    alternarClasse(el.downloads, 'indeterminado', ativos > 0 && progresso == null);
    const anel = el.downloads.querySelector('.anel-progresso');
    anel.style.strokeDashoffset = ativos > 0 && progresso != null ? String(100 - progresso * 100) : '';
    const contador = el.downloads.querySelector('.contador');
    contador.hidden = ativos < 2;
    contador.textContent = ativos > 1 ? String(ativos) : '';
    const dica = ativos === 0 ? 'Downloads (Ctrl+J)'
      : `${ativos} ${ativos === 1 ? 'download em andamento' : 'downloads em andamento'}`
        + (progresso != null ? ` — ${Math.round(progresso * 100)}%` : '');
    el.downloads.title = dica;
    el.downloads.setAttribute('aria-label', dica);
    avisarDownload(d && d.ultimo);
  }

  // O download que acabou de terminar ou de falhar aparece por alguns segundos ao lado do botão;
  // a falha deixa o botão marcado até a pessoa abrir a lista.
  const AVISO_RECENTE_MS = 8000;
  let downloadAvisado = null;
  let timerAvisoDownload = 0;
  function avisarDownload(ultimo) {
    // O mesmo download pode falhar e depois terminar ("tentar de novo"): cada desfecho avisa.
    const chave = ultimo && ultimo.id ? `${ultimo.id}:${ultimo.estado}` : '';
    if (!chave || chave === downloadAvisado) return;
    if (Date.now() - Number(ultimo.fim) > AVISO_RECENTE_MS) return;
    const falhou = ultimo.estado !== 'concluido';
    // O que tinha falhado e agora chegou tira a marca de falha do botão.
    if (!falhou && downloadAvisado === `${ultimo.id}:interrompido`) alternarClasse(el.downloads, 'falhou', false);
    downloadAvisado = chave;
    const texto = `${falhou ? 'Falhou' : 'Baixado'}: ${ultimo.nome || 'arquivo'}`;
    el.avisoDownload.textContent = texto;
    el.avisoDownload.title = `${texto}. Clique para ver os downloads.`;
    alternarClasse(el.avisoDownload, 'falhou', falhou);
    if (falhou) alternarClasse(el.downloads, 'falhou', true);
    el.avisoDownload.hidden = false;
    clearTimeout(timerAvisoDownload);
    timerAvisoDownload = setTimeout(() => { el.avisoDownload.hidden = true; }, falhou ? 15000 : 6000);
  }
  function abrirDownloads() {
    el.avisoDownload.hidden = true;
    alternarClasse(el.downloads, 'falhou', false);
    nav.abrirDownloads();
  }
  el.avisoDownload.addEventListener('click', abrirDownloads);

  // ---------- ligação com o processo principal ----------

  nav.onEstado((novo) => {
    if (!novo || !Array.isArray(novo.abas)) return;
    estado = {
      abas: novo.abas,
      selecionada: novo.selecionada,
      grupos: Array.isArray(novo.grupos) ? novo.grupos : [],
      favoritoAtivo: !!novo.favoritoAtivo,
      tribunalAtivo: novo.tribunalAtivo || null
    };
    agendar();
  });
  nav.onDownloads(renderizarDownloads);
  nav.onFocarEndereco(focarEndereco);

  renderizar();
  renderizarDownloads(null);
  nav.pronto();
})();
