'use strict';

(() => {
  const api = window.pje;
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  let itens = [];
  let filtro = '';

  const ICONES = {
    abrir: 'M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    mostrar: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    pausar: 'M9 6v12 M15 6v12',
    retomar: 'M8 5.5v13l10-6.5z',
    cancelar: 'M6 6l12 12 M18 6L6 18',
    repetir: 'M19 12a7 7 0 1 1-2.2-5.1 M19 4.5V8h-3.5',
    remover: 'M5 7h14 M10 7V5h4v2 M7 7l1 12h8l1-12'
  };

  const ROTULOS = {
    abrir: 'Abrir',
    mostrar: 'Mostrar na pasta',
    pausar: 'Pausar',
    retomar: 'Retomar',
    cancelar: 'Cancelar',
    repetir: 'Tentar de novo',
    remover: 'Remover da lista'
  };

  function el(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined && texto !== null) n.textContent = texto;
    return n;
  }

  function icone(d) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', '18');
    s.setAttribute('height', '18');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    return s;
  }

  function tamanho(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB`;
    if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
    return `${(bytes / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} GB`;
  }

  function dataHora(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const hoje = new Date();
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === hoje.toDateString()) return `Hoje, ${hora}`;
    const ontem = new Date(hoje); ontem.setDate(hoje.getDate() - 1);
    if (d.toDateString() === ontem.toDateString()) return `Ontem, ${hora}`;
    return `${d.toLocaleDateString('pt-BR')} ${hora}`;
  }

  function descreverEstado(it) {
    if (it.estado === 'progresso') return it.pausado ? ['Pausado', 'pausado'] : ['Baixando', 'progresso'];
    if (it.estado === 'concluido') return ['Concluído', 'concluido'];
    if (it.estado === 'cancelado') return ['Cancelado', 'cancelado'];
    // Nova tentativa em que o site devolveu uma página no lugar do arquivo.
    if (it.estado === 'interrompido') return [it.semRepeticao ? 'Falhou: baixe de novo pela página do site' : 'Falhou', 'interrompido'];
    return [String(it.estado || ''), ''];
  }

  function acoesDe(it) {
    if (it.estado === 'progresso') return [it.pausado ? 'retomar' : 'pausar', 'cancelar'];
    if (it.estado === 'concluido') return ['abrir', 'mostrar', 'remover'];
    return it.repetivel ? ['repetir', 'remover'] : ['remover'];
  }

  let avisoTimer = null;
  function avisar(texto) {
    const a = $('aviso');
    a.textContent = texto;
    a.classList.add('visivel');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('visivel'), 6000);
  }

  const FALHAS = {
    abrir: 'Não foi possível abrir o arquivo. Ele pode ter sido movido ou apagado.',
    repetir: 'Não foi possível baixar de novo. Baixe outra vez pelo site.'
  };

  // O processo principal devolve false quando a ação não aconteceu (null: a pessoa desistiu).
  async function executar(it, acao) {
    try {
      const feito = await api.acaoDownload(it.id, acao);
      if (feito === false && FALHAS[acao]) avisar(FALHAS[acao]);
    } catch {
      avisar('Não foi possível executar a ação.');
    }
  }

  function extensao(nome) {
    const m = /\.([a-z0-9]{1,5})$/i.exec(nome || '');
    return m ? m[1].toLowerCase() : '';
  }

  function render() {
    const ul = $('lista');
    const termo = filtro.trim().toLocaleLowerCase('pt-BR');
    const visiveis = itens.filter((it) => !termo || String(it.nome || '').toLocaleLowerCase('pt-BR').includes(termo));
    ul.replaceChildren();

    for (const it of visiveis) {
      const li = el('li', 'item');
      if (it.estado === 'cancelado' || it.estado === 'interrompido') li.classList.add('inativo');

      const ext = extensao(it.nome);
      const tipo = el('span', `tipo ${ext}`, ext || 'arq');
      tipo.setAttribute('aria-hidden', 'true');
      li.appendChild(tipo);

      const info = el('div', 'info');
      const nome = el('button', 'nome', it.nome || '(sem nome)');
      nome.type = 'button';
      nome.title = it.caminho || it.nome || '';
      if (it.estado === 'concluido') {
        nome.addEventListener('click', () => executar(it, 'abrir'));
      } else {
        nome.disabled = true;
      }
      info.appendChild(nome);
      if (it.url) {
        const url = el('span', 'url', it.url);
        url.title = it.url;
        info.appendChild(url);
      }

      const meta = el('div', 'meta');
      const [rotuloEstado, classeEstado] = descreverEstado(it);
      meta.appendChild(el('span', `estado estado-${classeEstado}`, rotuloEstado));
      const recebidos = Number(it.recebidos) || 0;
      const total = Number(it.total) || 0;
      if (it.estado === 'progresso') {
        meta.appendChild(el('span', null, total ? `${tamanho(recebidos)} de ${tamanho(total)}` : tamanho(recebidos)));
      } else {
        meta.appendChild(el('span', null, tamanho(total || recebidos)));
      }
      const quando = it.fim || it.inicio;
      if (quando) {
        const t = el('time', null, dataHora(quando));
        t.dateTime = new Date(quando).toISOString();
        meta.appendChild(t);
      }
      info.appendChild(meta);

      if (it.estado === 'progresso') {
        const barra = el('span', 'progresso');
        barra.setAttribute('role', 'progressbar');
        barra.setAttribute('aria-label', `Progresso de ${it.nome}`);
        const preenchimento = el('span');
        if (total > 0) {
          const pct = Math.min(100, Math.round((recebidos / total) * 100));
          preenchimento.style.width = `${pct}%`;
          barra.setAttribute('aria-valuemin', '0');
          barra.setAttribute('aria-valuemax', '100');
          barra.setAttribute('aria-valuenow', String(pct));
        } else {
          barra.classList.add('indeterminado');
        }
        if (it.pausado) barra.classList.add('pausado');
        barra.appendChild(preenchimento);
        info.appendChild(barra);
      }
      li.appendChild(info);

      const acoes = el('div', 'acoes');
      for (const acao of acoesDe(it)) {
        const b = el('button', `botao-icone${acao === 'cancelar' || acao === 'remover' ? ' perigo' : ''}`);
        b.type = 'button';
        b.title = ROTULOS[acao];
        b.setAttribute('aria-label', `${ROTULOS[acao]}: ${it.nome}`);
        b.appendChild(icone(ICONES[acao]));
        b.addEventListener('click', () => executar(it, acao));
        acoes.appendChild(b);
      }
      li.appendChild(acoes);
      ul.appendChild(li);
    }

    const ativos = itens.filter((it) => it.estado === 'progresso').length;
    const partes = [];
    if (itens.length) partes.push(itens.length === 1 ? '1 arquivo' : `${itens.length} arquivos`);
    if (ativos) partes.push(ativos === 1 ? '1 em andamento' : `${ativos} em andamento`);
    if (termo) partes.push(visiveis.length === 1 ? '1 corresponde à busca' : `${visiveis.length} correspondem à busca`);
    $('resumo').textContent = partes.join(' · ');

    const vazio = visiveis.length === 0;
    $('vazio').hidden = !vazio;
    ul.hidden = vazio;
    if (vazio) {
      $('vazio-titulo').firstChild.textContent = termo ? 'Nenhum download encontrado.' : 'Nenhum download.';
      $('vazio-texto').textContent = termo
        ? 'Nenhum arquivo com esse nome.'
        : 'Os arquivos baixados aparecem aqui. A pasta de destino é escolhida em Configurações.';
    }
  }

  function ordenar(lista) {
    return (lista || []).slice().sort((a, b) => (b.inicio || 0) - (a.inicio || 0));
  }

  $('filtro').addEventListener('input', (e) => { filtro = e.target.value; render(); });
  $('filtro').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.target.value = ''; filtro = ''; render(); }
  });

  async function iniciar() {
    if (!api) { render(); return; }
    api.onDownloads((lista) => { itens = ordenar(lista); render(); });
    try { itens = ordenar(await api.downloads()); } catch { itens = []; }
    render();
  }

  iniciar();
})();
