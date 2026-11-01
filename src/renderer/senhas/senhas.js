'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.pje || {};
  const SVG = 'http://www.w3.org/2000/svg';
  const TEMPO_REVELADA = 30000;
  const MASCARA = '••••••••••';

  let senhas = [];
  let nunca = [];
  // id -> { valor, timer }: sobrevive a re-renderizações da lista.
  const reveladas = new Map();
  let confirmando = null;
  let vinculos = [];
  // { host, estado: 'carregando'|'pronto'|'bloqueado'|'erro'|'vazio', contas, escolhida, salvando }
  let trocando = null;

  function el(tag, classe, texto) {
    const e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texto != null) e.textContent = texto;
    return e;
  }

  function icone(caminhos, tam = 18, classe = 'traco') {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', tam);
    s.setAttribute('height', tam);
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    for (const c of caminhos) {
      const p = document.createElementNS(SVG, c.tipo || 'path');
      for (const [k, v] of Object.entries(c)) if (k !== 'tipo') p.setAttribute(k, v);
      p.setAttribute('class', classe);
      s.appendChild(p);
    }
    return s;
  }

  const I_OLHO = [
    { d: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z' },
    { tipo: 'circle', cx: 12, cy: 12, r: 2.8 }
  ];
  const I_OLHO_FECHADO = [
    { d: 'M4 4l16 16' },
    { d: 'M9.9 5.8A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.4 7.4C3.9 9.1 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9.5 9.5 0 0 0 4.3-1' },
    { d: 'M9.9 10a2.8 2.8 0 0 0 4 4' }
  ];
  const I_COPIAR = [
    { tipo: 'rect', x: 8.5, y: 8.5, width: 11, height: 11, rx: 2.2 },
    { d: 'M15.5 8.5V6.7a2.2 2.2 0 0 0-2.2-2.2H6.7a2.2 2.2 0 0 0-2.2 2.2v6.6a2.2 2.2 0 0 0 2.2 2.2h1.8' }
  ];
  const I_OK = [{ d: 'M5 12.5l4.5 4.5L19 7.5' }];
  const I_LIXO = [
    { d: 'M4.5 7h15M10 7V5.2c0-.7.5-1.2 1.2-1.2h1.6c.7 0 1.2.5 1.2 1.2V7' },
    { d: 'M6.5 7l.9 11.3c.1 1 .9 1.7 1.9 1.7h5.4c1 0 1.8-.7 1.9-1.7L17.5 7' },
    { d: 'M10.3 11v5M13.7 11v5' }
  ];
  const I_PESSOA = [
    { tipo: 'circle', cx: 12, cy: 8.5, r: 3.5 },
    { d: 'M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5' }
  ];
  const I_CADEADO = [
    { tipo: 'rect', x: 5, y: 10.5, width: 14, height: 10, rx: 2.2 },
    { d: 'M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5' }
  ];
  const I_BLOQUEIO = [
    { tipo: 'circle', cx: 12, cy: 12, r: 8 },
    { d: 'M6.4 17.6L17.6 6.4' }
  ];
  const I_FECHAR = [{ d: 'M7 7 L17 17 M17 7 L7 17' }];
  const I_TROCAR = [
    { d: 'M5 8.5h13M14.5 5l3.5 3.5-3.5 3.5' },
    { d: 'M19 15.5H6M9.5 12L6 15.5 9.5 19' }
  ];
  const I_ALERTA = [
    { tipo: 'circle', cx: 12, cy: 12, r: 8.5 },
    { d: 'M12 7.8v5M12 16.2v.01' }
  ];

  // Mesma paleta e hash (FNV-1a do hostname) da página inicial e de corDoGrupo em src/main/tabs.js.
  const PALETA = ['#1a73e8', '#d93025', '#f9ab00', '#188038', '#d01884', '#a142f4', '#007b83', '#5f6368'];
  function corDoHost(valor) {
    let host = '';
    try { host = new URL(valor).hostname.toLowerCase(); } catch { host = String(valor || '').toLowerCase(); }
    let h = 2166136261;
    for (const c of host) {
      h ^= c.codePointAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return PALETA[h % PALETA.length];
  }

  function hostDe(origem) {
    try { return new URL(origem).host; } catch { return String(origem || ''); }
  }

  function quando(s) {
    if (s.usado) {
      const seg = Math.max(0, Math.round((Date.now() - s.usado) / 1000));
      if (seg < 60) return 'Usada agora há pouco';
      const min = Math.round(seg / 60);
      if (min < 60) return `Usada há ${min} min`;
      const h = Math.round(min / 60);
      if (h < 24) return `Usada há ${h} h`;
      const d = Math.round(h / 24);
      if (d < 30) return d === 1 ? 'Usada ontem' : `Usada há ${d} dias`;
      const m = Math.round(d / 30);
      if (m < 12) return m === 1 ? 'Usada há 1 mês' : `Usada há ${m} meses`;
      return `Usada em ${new Date(s.usado).toLocaleDateString('pt-BR')}`;
    }
    return s.criado ? `Salva em ${new Date(s.criado).toLocaleDateString('pt-BR')}` : '';
  }

  let avisoTimer = null;
  function avisar(msg) {
    const a = $('aviso');
    a.textContent = msg;
    a.classList.add('visivel');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('visivel'), 2600);
  }

  function botaoIcone(caminhos, rotulo, classe) {
    const b = el('button', 'botao-icone' + (classe ? ' ' + classe : ''));
    b.type = 'button';
    b.title = rotulo;
    b.setAttribute('aria-label', rotulo);
    b.appendChild(icone(caminhos));
    return b;
  }

  function ocultar(id) {
    const r = reveladas.get(id);
    if (r) clearTimeout(r.timer);
    reveladas.delete(id);
  }

  // ---------- Logins ----------
  function filtradas() {
    const q = $('busca').value.trim().toLowerCase();
    if (!q) return senhas;
    return senhas.filter((s) =>
      String(s.host || hostDe(s.origem)).toLowerCase().includes(q) ||
      String(s.usuario || '').toLowerCase().includes(q));
  }

  function renderItem(s) {
    const host = s.host || hostDe(s.origem);
    const li = el('li', 'item');
    li.style.setProperty('--cor', corDoHost(s.origem || host));
    li.dataset.id = s.id;

    const selo = el('span', 'selo');
    selo.setAttribute('aria-hidden', 'true');
    selo.appendChild(icone(I_CADEADO, 20));
    li.appendChild(selo);

    const ident = el('div', 'identificacao');
    const h = el('span', 'host', host);
    h.title = s.origem || host;
    ident.appendChild(h);
    const u = el('span', 'usuario');
    u.appendChild(icone(I_PESSOA, 14));
    u.appendChild(el('span', null, s.usuario || '(sem usuário)'));
    ident.appendChild(u);
    ident.appendChild(el('span', 'quando', quando(s)));
    li.appendChild(ident);

    const rev = reveladas.get(s.id);
    const campo = el('div', 'campo-senha' + (rev ? ' revelada' : ''));
    const valor = el('span', 'valor-senha', rev ? rev.valor : MASCARA);
    valor.setAttribute('aria-label', rev ? 'Senha' : 'Senha oculta');
    campo.appendChild(valor);

    const olho = botaoIcone(rev ? I_OLHO_FECHADO : I_OLHO, rev ? 'Ocultar senha' : 'Mostrar senha');
    olho.setAttribute('aria-pressed', rev ? 'true' : 'false');
    olho.addEventListener('click', () => alternarRevelar(s.id));
    campo.appendChild(olho);

    const copiar = botaoIcone(I_COPIAR, 'Copiar senha');
    copiar.addEventListener('click', () => copiarSenha(s.id, li));
    campo.appendChild(copiar);
    li.appendChild(campo);

    const acoes = el('div', 'acoes');
    if (confirmando === s.id) {
      const conf = el('div', 'confirmar', 'Excluir?');
      conf.setAttribute('role', 'group');
      conf.setAttribute('aria-label', `Confirmar exclusão do login ${s.usuario || ''} em ${host}`);
      const sim = el('button', 'botao perigo', 'Sim');
      sim.type = 'button';
      sim.addEventListener('click', () => excluir(s.id));
      const nao = el('button', 'botao neutro', 'Não');
      nao.type = 'button';
      nao.addEventListener('click', () => { confirmando = null; renderLista(); focarExcluir(s.id); });
      conf.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); nao.click(); }
      });
      conf.appendChild(sim);
      conf.appendChild(nao);
      acoes.appendChild(conf);
    } else {
      const lixo = botaoIcone(I_LIXO, 'Excluir login', 'excluir');
      lixo.addEventListener('click', () => {
        confirmando = s.id;
        renderLista();
        const b = document.querySelector(`.item[data-id="${CSS.escape(String(s.id))}"] .botao.neutro`);
        if (b) b.focus();
      });
      acoes.appendChild(lixo);
    }
    li.appendChild(acoes);
    return li;
  }

  function focarExcluir(id) {
    const b = document.querySelector(`.item[data-id="${CSS.escape(String(id))}"] .excluir`);
    if (b) b.focus();
  }

  function renderLista() {
    const ul = $('lista');
    const foco = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.item') : null;
    const focoId = foco ? foco.dataset.id : null;
    const focoRotulo = focoId ? document.activeElement.getAttribute('aria-label') : null;

    const itens = filtradas();
    ul.replaceChildren(...itens.map(renderItem));

    const vazio = senhas.length === 0;
    $('vazio').hidden = !vazio;
    $('lista').hidden = vazio;
    $('sem-resultado').hidden = vazio || itens.length > 0;
    document.querySelector('.busca').hidden = vazio;
    const c = $('contagem');
    c.hidden = vazio;
    c.textContent = String(senhas.length);

    if (focoId && focoRotulo) {
      const li = ul.querySelector(`.item[data-id="${CSS.escape(focoId)}"]`);
      const alvo = li && (li.querySelector(`[aria-label="${CSS.escape(focoRotulo)}"]`) ||
        li.querySelector('.campo-senha .botao-icone'));
      if (alvo) alvo.focus();
    }
  }

  async function alternarRevelar(id) {
    if (reveladas.has(id)) {
      ocultar(id);
      renderLista();
      return;
    }
    try {
      const valor = await api.revelarSenha(id);
      if (typeof valor !== 'string') throw new Error('sem senha');
      ocultar(id);
      const timer = setTimeout(() => { reveladas.delete(id); renderLista(); }, TEMPO_REVELADA);
      reveladas.set(id, { valor, timer });
      renderLista();
    } catch {
      avisar('Não foi possível mostrar a senha.');
    }
  }

  async function copiarSenha(id, li) {
    let ok = false;
    try { ok = await api.copiarSenha(id); } catch { ok = false; }
    if (!ok) { avisar('Não foi possível copiar a senha.'); return; }
    const atual = document.querySelector(`.item[data-id="${CSS.escape(String(id))}"]`) || li;
    const botao = atual.querySelector('.campo-senha .botao-icone:last-child');
    const acoes = atual.querySelector('.acoes');
    if (botao) {
      botao.classList.add('copiado');
      botao.replaceChildren(icone(I_OK));
      botao.title = 'Copiada';
    }
    if (acoes && !acoes.querySelector('.copiada') && confirmando !== id) {
      const tag = el('span', 'copiada', 'Copiada');
      tag.setAttribute('role', 'status');
      acoes.prepend(tag);
    }
    setTimeout(() => {
      if (!botao || !botao.isConnected) return;
      botao.classList.remove('copiado');
      botao.replaceChildren(icone(I_COPIAR));
      botao.title = 'Copiar senha';
      const tag = acoes && acoes.querySelector('.copiada');
      if (tag) tag.remove();
    }, 2000);
  }

  async function excluir(id) {
    confirmando = null;
    ocultar(id);
    try {
      const lista = await api.removerSenha(id);
      if (Array.isArray(lista)) senhas = lista;
      else senhas = senhas.filter((s) => s.id !== id);
      renderLista();
      avisar('Login excluído.');
      $('busca').focus();
    } catch {
      renderLista();
      avisar('Não foi possível excluir o login.');
    }
  }

  // ---------- Nunca salvar ----------
  function renderNunca() {
    const ul = $('nunca');
    ul.replaceChildren();
    nunca.forEach((origem) => {
      const li = el('li', 'nunca-item');
      li.style.setProperty('--cor', corDoHost(origem));
      const ic = el('span', 'nunca-icone');
      ic.setAttribute('aria-hidden', 'true');
      ic.appendChild(icone(I_BLOQUEIO, 16));
      li.appendChild(ic);
      const o = el('span', 'nunca-origem', hostDe(origem));
      o.title = origem;
      li.appendChild(o);
      const b = el('button', 'botao texto');
      b.type = 'button';
      b.appendChild(icone(I_FECHAR, 14));
      b.appendChild(document.createTextNode('Remover'));
      b.setAttribute('aria-label', `Remover ${hostDe(origem)} da lista Nunca salvar`);
      b.addEventListener('click', async () => {
        try {
          const lista = await api.removerNunca(origem);
          nunca = Array.isArray(lista) ? lista : nunca.filter((x) => x !== origem);
          renderNunca();
          avisar(`${hostDe(origem)} poderá oferecer salvar senhas novamente.`);
        } catch {
          avisar('Não foi possível remover o site.');
        }
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
    $('nunca').hidden = nunca.length === 0;
    $('nunca-vazio').hidden = nunca.length > 0;
  }

  // ---------- Código de verificação ----------
  function rotuloConta(c) {
    const issuer = String((c && c.issuer) || '').trim();
    const account = String((c && c.account) || '').trim();
    if (issuer && account) return `${issuer} — ${account}`;
    return issuer || account || '(conta sem nome)';
  }

  function chaveConta(c) {
    return JSON.stringify([String((c && c.issuer) || ''), String((c && c.account) || '')]);
  }

  function seletorEstado(texto, caminhos) {
    const p = el('p', 'seletor-estado');
    p.setAttribute('role', 'status');
    if (caminhos) p.appendChild(icone(caminhos, 18));
    else {
      const g = el('span', 'girando');
      g.setAttribute('aria-hidden', 'true');
      p.appendChild(g);
    }
    p.appendChild(el('span', null, texto));
    return p;
  }

  function renderSeletor(v) {
    const caixa = el('div', 'seletor-conta');
    const botoes = el('div', 'seletor-botoes');
    const cancelar = el('button', 'botao neutro', 'Cancelar');
    cancelar.type = 'button';
    cancelar.addEventListener('click', () => fecharSeletor(v.host));
    caixa.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); fecharSeletor(v.host); }
    });

    const t = trocando;
    const mensagens = {
      carregando: ['Carregando contas…', null],
      bloqueado: ['Desbloqueie o Authenticator (ícone na barra de ferramentas) para ver as contas.', I_CADEADO],
      erro: ['Authenticator indisponível.', I_ALERTA],
      vazio: ['Nenhuma conta no Authenticator.', I_ALERTA]
    };
    if (mensagens[t.estado]) {
      caixa.appendChild(seletorEstado(...mensagens[t.estado]));
      botoes.appendChild(cancelar);
    } else {
      const salvar = el('button', 'botao primario', t.salvando ? 'Salvando…' : 'Salvar');
      salvar.type = 'button';
      salvar.disabled = t.salvando || !t.contas.some((c) => chaveConta(c) === t.escolhida);
      salvar.addEventListener('click', () => salvarVinculo(v.host));

      const fs = el('fieldset');
      fs.appendChild(el('legend', null, `Conta para ${v.host}`));
      const opcoes = el('div', 'opcoes-conta');
      t.contas.forEach((c, i) => {
        const lab = el('label', 'opcao-conta');
        const r = el('input');
        r.type = 'radio';
        r.name = 'otp-conta';
        r.value = String(i);
        r.checked = chaveConta(c) === t.escolhida;
        r.addEventListener('change', () => { t.escolhida = chaveConta(c); salvar.disabled = false; });
        lab.appendChild(r);
        const tx = el('span', 'opcao-conta-texto');
        tx.appendChild(el('span', 'opcao-conta-issuer', String(c.issuer || '').trim() || '(sem emissor)'));
        tx.appendChild(el('span', 'opcao-conta-account', String(c.account || '').trim() || '(sem conta)'));
        lab.appendChild(tx);
        if (chaveConta(c) === chaveConta(v)) lab.appendChild(el('span', 'em-uso', 'Em uso'));
        opcoes.appendChild(lab);
      });
      fs.appendChild(opcoes);
      caixa.appendChild(fs);
      botoes.appendChild(cancelar);
      botoes.appendChild(salvar);
    }
    caixa.appendChild(botoes);
    return caixa;
  }

  function renderVinculo(v) {
    const li = el('li', 'vinculo');
    li.style.setProperty('--cor', corDoHost(v.host));
    li.dataset.host = v.host;

    const bola = el('span', 'vinculo-bolinha');
    bola.setAttribute('aria-hidden', 'true');
    li.appendChild(bola);

    const ident = el('div', 'vinculo-ident');
    const h = el('span', 'vinculo-host', v.host);
    h.title = v.host;
    ident.appendChild(h);
    const conta = el('span', 'vinculo-conta');
    conta.appendChild(icone(I_PESSOA, 14));
    const ct = el('span', null, rotuloConta(v));
    ct.title = rotuloConta(v);
    conta.appendChild(ct);
    ident.appendChild(conta);
    li.appendChild(ident);

    const acoes = el('div', 'vinculo-acoes');
    const editando = trocando && trocando.host === v.host;
    const trocar = el('button', 'botao texto trocar');
    trocar.type = 'button';
    trocar.appendChild(icone(I_TROCAR, 14));
    trocar.appendChild(document.createTextNode('Trocar conta'));
    trocar.setAttribute('aria-label', `Trocar a conta usada em ${v.host}`);
    trocar.setAttribute('aria-expanded', editando ? 'true' : 'false');
    trocar.addEventListener('click', () => (editando ? fecharSeletor(v.host) : abrirSeletor(v)));
    acoes.appendChild(trocar);

    const esquecer = el('button', 'botao texto');
    esquecer.type = 'button';
    esquecer.appendChild(icone(I_FECHAR, 14));
    esquecer.appendChild(document.createTextNode('Esquecer'));
    esquecer.setAttribute('aria-label', `Esquecer a conta usada em ${v.host}`);
    esquecer.addEventListener('click', () => esquecerVinculo(v.host));
    acoes.appendChild(esquecer);
    li.appendChild(acoes);

    if (editando) {
      li.classList.add('editando');
      li.appendChild(renderSeletor(v));
    }
    return li;
  }

  function renderVinculos() {
    const ul = $('vinculos');
    ul.replaceChildren(...vinculos.map(renderVinculo));
    ul.hidden = vinculos.length === 0;
    $('vinculos-vazio').hidden = vinculos.length > 0;
  }

  function focarVinculo(host, seletor) {
    const li = $('vinculos').querySelector(`.vinculo[data-host="${CSS.escape(host)}"]`);
    const alvo = li && li.querySelector(seletor);
    if (alvo) alvo.focus();
  }

  async function abrirSeletor(v) {
    const t = { host: v.host, estado: 'carregando', contas: [], escolhida: chaveConta(v), salvando: false };
    trocando = t;
    renderVinculos();
    focarVinculo(v.host, '.seletor-conta .botao.neutro');
    let r = null;
    try { r = await api.otpContas(); } catch { r = null; }
    if (trocando !== t) return;
    const contas = r && Array.isArray(r.contas) ? r.contas : [];
    if (!r || r.erro) t.estado = 'erro';
    else if (r.bloqueado) t.estado = 'bloqueado';
    else if (contas.length === 0) t.estado = 'vazio';
    else { t.estado = 'pronto'; t.contas = contas; }
    renderVinculos();
    focarVinculo(v.host, t.estado === 'pronto'
      ? '.opcao-conta input:checked, .opcao-conta input'
      : '.seletor-conta .botao.neutro');
  }

  function fecharSeletor(host) {
    trocando = null;
    renderVinculos();
    focarVinculo(host, '.trocar');
  }

  async function salvarVinculo(host) {
    const t = trocando;
    if (!t || t.host !== host) return;
    const conta = t.contas.find((c) => chaveConta(c) === t.escolhida);
    if (!conta) return;
    t.salvando = true;
    renderVinculos();
    try {
      const lista = await api.otpVincular(host, { issuer: conta.issuer, account: conta.account });
      vinculos = Array.isArray(lista) ? lista
        : vinculos.map((x) => (x.host === host ? { host, issuer: conta.issuer, account: conta.account } : x));
      if (trocando === t) trocando = null;
      renderVinculos();
      focarVinculo(host, '.trocar');
      avisar(`${host} passa a usar ${rotuloConta(conta)}.`);
    } catch {
      t.salvando = false;
      renderVinculos();
      avisar('Não foi possível salvar a conta.');
    }
  }

  async function esquecerVinculo(host) {
    try {
      const lista = await api.otpDesvincular(host);
      vinculos = Array.isArray(lista) ? lista : vinculos.filter((x) => x.host !== host);
      if (trocando && trocando.host === host) trocando = null;
      renderVinculos();
      avisar('Na próxima vez, o navegador pergunta qual conta usar.');
    } catch {
      avisar('Não foi possível esquecer a conta.');
    }
  }

  $('otp-enviar').addEventListener('change', async () => {
    const caixa = $('otp-enviar');
    const desejado = caixa.checked;
    caixa.disabled = true;
    try {
      const r = await api.otpEnviarAutomatico(desejado);
      caixa.checked = typeof r === 'boolean' ? r : desejado;
      avisar(caixa.checked
        ? 'O formulário será enviado sozinho depois de preencher o código.'
        : 'O código será preenchido, mas o envio fica com você.');
    } catch {
      caixa.checked = !desejado;
      avisar('Não foi possível alterar a opção.');
    } finally {
      caixa.disabled = false;
    }
  });

  $('senhas-ao-abrir').addEventListener('change', async () => {
    const caixa = $('senhas-ao-abrir');
    const desejado = caixa.checked;
    caixa.disabled = true;
    try {
      const r = await api.senhasPreencherAoAbrir(desejado);
      caixa.checked = typeof r === 'boolean' ? r : desejado;
      avisar(caixa.checked
        ? 'Usuário e senha entram sozinhos assim que a página de login abrir.'
        : 'Usuário e senha só entram quando você clicar no campo.');
    } catch {
      caixa.checked = !desejado;
      avisar('Não foi possível alterar a opção.');
    } finally {
      caixa.disabled = false;
    }
  });

  $('senhas-entrar').addEventListener('change', async () => {
    const caixa = $('senhas-entrar');
    const desejado = caixa.checked;
    caixa.disabled = true;
    try {
      const r = await api.senhasEntrarAutomatico(desejado);
      caixa.checked = typeof r === 'boolean' ? r : desejado;
      avisar(caixa.checked
        ? 'O login será enviado sozinho depois de preencher usuário e senha.'
        : 'Usuário e senha serão preenchidos, mas o envio fica com você.');
    } catch {
      caixa.checked = !desejado;
      avisar('Não foi possível alterar a opção.');
    } finally {
      caixa.disabled = false;
    }
  });

  $('sessao-manter').addEventListener('change', async () => {
    const caixa = $('sessao-manter');
    const desejado = caixa.checked;
    caixa.disabled = true;
    try {
      const r = await api.sessaoManterAtivo(desejado);
      caixa.checked = typeof r === 'boolean' ? r : desejado;
      avisar(caixa.checked
        ? 'A sessão das abas do PJe será renovada a cada 5 minutos.'
        : 'A sessão expira no tempo normal do tribunal; o aviso continua aparecendo.');
    } catch {
      caixa.checked = !desejado;
      avisar('Não foi possível alterar a opção.');
    } finally {
      caixa.disabled = false;
    }
  });

  // ---------- Início ----------
  function aplicarSenhas(lista) {
    senhas = Array.isArray(lista) ? lista : [];
    const ids = new Set(senhas.map((s) => s.id));
    for (const id of [...reveladas.keys()]) if (!ids.has(id)) ocultar(id);
    if (confirmando != null && !ids.has(confirmando)) confirmando = null;
    renderLista();
  }

  $('busca').addEventListener('input', () => { confirmando = null; renderLista(); });
  $('busca').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('busca').value) { e.preventDefault(); $('busca').value = ''; renderLista(); }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))) {
      if ($('busca').closest('.busca').hidden) return;
      e.preventDefault();
      $('busca').focus();
      $('busca').select();
    }
  });

  if (typeof api.onSenhas === 'function') api.onSenhas(aplicarSenhas);

  // Atualiza o "Usada há X" sem recarregar.
  setInterval(() => { if (!confirmando && !document.querySelector('.copiada')) renderLista(); }, 60000);

  (async () => {
    try { aplicarSenhas(await api.senhas()); } catch { aplicarSenhas([]); }
    try { nunca = (await api.nuncaSalvar()) || []; } catch { nunca = []; }
    renderNunca();
    try {
      const s = (await api.senhasOpcoes()) || {};
      $('senhas-ao-abrir').checked = s.preencherAoAbrir !== false;
      $('senhas-entrar').checked = s.entrarAutomatico !== false;
    } catch {
      $('senhas-ao-abrir').checked = true;
      $('senhas-entrar').checked = true;
    }
    $('senhas-ao-abrir').disabled = false;
    $('senhas-entrar').disabled = false;
    try {
      const o = (await api.otpOpcoes()) || {};
      $('otp-enviar').checked = o.enviarAutomatico !== false;
      vinculos = Array.isArray(o.vinculos) ? o.vinculos : [];
    } catch {
      $('otp-enviar').checked = true;
      vinculos = [];
    }
    $('otp-enviar').disabled = false;
    renderVinculos();
    try {
      const s = (await api.sessaoOpcoes()) || {};
      $('sessao-manter').checked = s.manterAtivo !== false;
    } catch {
      $('sessao-manter').checked = true;
    }
    $('sessao-manter').disabled = false;
  })();
})();
