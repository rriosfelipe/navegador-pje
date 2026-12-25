'use strict';

// Abas (WebContentsView) de uma janela, com grupos por tribunal.

const { EventEmitter } = require('events');
const { WebContentsView } = require('electron');

const TOOLBAR_HEIGHT = 80;
// Página que não responde ao pedido de fechar (travada) é fechada à força depois deste prazo.
const PRAZO_FECHAR_MS = 3000;

// Cores dos grupos (tons dos grupos do Chrome, sem vermelho nem rosa). A mesma paleta está em
// src/renderer/home/home.js e src/renderer/senhas/senhas.js.
const PALETA = ['#1a73e8', '#f9ab00', '#188038', '#a142f4', '#007b83', '#5f6368'];

function corDoGrupo(key) {
  let h = 2166136261;
  for (const c of String(key)) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return PALETA[h % PALETA.length];
}

function hostDe(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

class Tab {
  constructor(view) {
    this.view = view;
    this.webContents = view.webContents;
    this.id = this.webContents.id;
    this.groupKey = null;
    this.groupLabel = null;
    this.openerGroupKey = null;
    this.openerGroupLabel = null;
    this.titulo = 'Nova aba';
    this.url = '';
    this.favicon = null;
    this.carregando = false;
    this.telaCheia = false;
    this.removida = false;
  }
}

class Tabs extends EventEmitter {
  constructor(browserWindow, { session, preload, tribunais } = {}) {
    super();
    this.window = browserWindow;
    this.session = session;
    this.preload = preload;
    this.tribunais = tribunais || require('./tribunais');
    this.lista = [];
    this.selecionada = null;
    this.rotulos = new Map();
    this.recolhidos = new Set();

    this.layout = this.layout.bind(this);
    const relayout = () => {
      this.layout();
      setImmediate(this.layout);
    };
    for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) {
      this.window.on(ev, relayout);
    }
  }

  get(id) {
    return this.lista.find((t) => t.id === id) || null;
  }

  create({ url, webContents, webPreferences, ativa = true, groupKey = null, groupLabel = null, apos = null } = {}) {
    const opcoes = {};
    if (webContents) {
      opcoes.webContents = webContents;
    } else {
      opcoes.webPreferences = {
        ...(webPreferences || {}),
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        ...(this.preload ? { preload: this.preload } : {})
      };
    }
    const view = new WebContentsView(opcoes);
    view.setBackgroundColor('#ffffff');
    view.setVisible(false);
    const tab = new Tab(view);

    if (groupKey) {
      tab.groupKey = groupKey;
      tab.groupLabel = groupLabel || this.rotulos.get(groupKey) || groupKey;
      tab.openerGroupKey = groupKey;
      tab.openerGroupLabel = tab.groupLabel;
      this.rotulos.set(groupKey, tab.groupLabel);
    }

    this.lista.splice(this._indiceInsercao(tab.groupKey, apos), 0, tab);
    this.window.contentView.addChildView(view);
    this._observar(tab);
    this.emit('tab-created', tab);

    if (url) {
      tab.url = url;
      this._resolverGrupo(tab, url);
      // webContents vindo de window.open: o Electron conduz a navegação (preserva POST e opener).
      if (!webContents) tab.webContents.loadURL(url).catch(() => {});
    }

    if (ativa || !this.selecionada) this.select(tab.id);
    else this.emit('tab-updated', tab);
    return tab;
  }

  _indiceInsercao(groupKey, apos) {
    if (groupKey) {
      for (let i = this.lista.length - 1; i >= 0; i--) {
        if (this.lista[i].groupKey === groupKey) return i + 1;
      }
    }
    if (apos != null) {
      const i = this.lista.findIndex((t) => t.id === apos);
      if (i >= 0) return i + 1;
    }
    return this.lista.length;
  }

  _observar(tab) {
    const wc = tab.webContents;
    const atualizar = () => this.emit('tab-updated', tab);

    wc.on('page-title-updated', (_e, titulo) => {
      tab.titulo = titulo || tab.url;
      atualizar();
    });
    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = (favicons && favicons[0]) || null;
      atualizar();
    });
    wc.on('did-start-loading', () => {
      tab.carregando = true;
      atualizar();
    });
    wc.on('did-stop-loading', () => {
      tab.carregando = false;
      atualizar();
    });
    wc.on('did-navigate', (_e, url) => {
      tab.url = url;
      tab.favicon = null;
      this._resolverGrupo(tab, url);
      atualizar();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      atualizar();
    });
    wc.on('zoom-changed', atualizar);
    wc.on('enter-html-full-screen', () => {
      tab.telaCheia = true;
      if (!this.window.isDestroyed() && !this.window.isFullScreen()) this.window.setFullScreen(true);
      this.layout();
    });
    wc.on('leave-html-full-screen', () => {
      tab.telaCheia = false;
      if (!this.window.isDestroyed() && this.window.isFullScreen()) this.window.setFullScreen(false);
      this.layout();
    });
    wc.on('render-process-gone', (_e, detalhes) => {
      console.warn(`[abas] processo da aba ${tab.id} encerrado: ${detalhes && detalhes.reason}`);
      tab.carregando = false;
      atualizar();
    });
    wc.once('destroyed', () => this.remove(tab.id));
  }

  // pje:// -> sem grupo; tribunal conhecido -> grupo do tribunal; outros hosts -> grupo herdado do
  // opener (se houver). Hosts *.jus.br desconhecidos (p.ex. SSO do PJe) mantêm o grupo atual
  // para que o login não tire a aba do grupo.
  _resolverGrupo(tab, url) {
    const u = hostDe(url);
    if (!u) return;
    if (u.protocol === 'pje:') {
      tab.openerGroupKey = null;
      this.setGroup(tab.id, null, null);
      return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    const t = this.tribunais.resolverUrl(url);
    if (t && t.ambiguo) {
      // Mesmo host, caminho comum aos graus (/pjekz, por exemplo): fica no grupo atual ou no do
      // opener, se for um deles; senão, vai para o primeiro tribunal do host.
      if (t.candidatos.includes(tab.groupKey)) return;
      if (t.candidatos.includes(tab.openerGroupKey)) {
        this.setGroup(tab.id, tab.openerGroupKey, tab.openerGroupLabel);
        return;
      }
    }
    if (t) {
      if (tab.openerGroupKey && tab.openerGroupKey !== t.key) tab.openerGroupKey = null;
      this.setGroup(tab.id, t.key, t.label);
    } else if (tab.openerGroupKey) {
      this.setGroup(tab.id, tab.openerGroupKey, tab.openerGroupLabel);
    } else if (!(tab.groupKey && /(^|\.)jus\.br$/i.test(u.hostname))) {
      this.setGroup(tab.id, null, null);
    }
  }

  setGroup(id, key, label) {
    const tab = this.get(id);
    if (!tab) return;
    key = key || null;
    if (key) {
      label = label || this.rotulos.get(key) || key;
      this.rotulos.set(key, label);
    }
    if (tab.groupKey === key && tab.groupLabel === (key ? label : null)) return;
    tab.groupKey = key;
    tab.groupLabel = key ? label : null;
    if (key && tab === this.selecionada) this.recolhidos.delete(key);
    this.ordenar();
    this.emit('tab-updated', tab);
  }

  // Mantém as abas de um mesmo grupo contíguas, na posição da primeira aba do grupo.
  ordenar() {
    const emitidos = new Set();
    const nova = [];
    for (const tab of this.lista) {
      if (!tab.groupKey) {
        nova.push(tab);
      } else if (!emitidos.has(tab.groupKey)) {
        emitidos.add(tab.groupKey);
        for (const t of this.lista) if (t.groupKey === tab.groupKey) nova.push(t);
      }
    }
    this.lista = nova;
  }

  mover(id, indice) {
    const de = this.lista.findIndex((t) => t.id === id);
    if (de < 0) return;
    const [tab] = this.lista.splice(de, 1);
    const para = Math.max(0, Math.min(this.lista.length, Number(indice) || 0));
    this.lista.splice(para, 0, tab);
    this.ordenar();
    this.emit('tab-updated', tab);
  }

  grupos() {
    const vistos = new Map();
    for (const tab of this.lista) {
      if (tab.groupKey && !vistos.has(tab.groupKey)) {
        const tribunal = this.tribunais && this.tribunais.resolverHost ? this.tribunais.resolverHost(tab.groupKey) : null;
        vistos.set(tab.groupKey, {
          key: tab.groupKey,
          label: this.rotulos.get(tab.groupKey) || tab.groupLabel || tab.groupKey,
          nome: tribunal ? tribunal.nome : undefined,
          // Mesma chave de cor da página inicial: host + primeira parte do caminho do tribunal.
          cor: corDoGrupo(tribunal && tribunal.host ? `${tribunal.host}/${tribunal.contexto || ''}` : tab.groupKey),
          recolhido: this.recolhidos.has(tab.groupKey)
        });
      }
    }
    for (const key of this.recolhidos) if (!vistos.has(key)) this.recolhidos.delete(key);
    return [...vistos.values()];
  }

  // Recolher o grupo da aba ativa seleciona a aba mais próxima fora dele (como o Chrome);
  // se não houver, a aba ativa continua visível.
  toggleGroup(key) {
    if (!key || !this.lista.some((t) => t.groupKey === key)) return;
    if (this.recolhidos.has(key)) {
      this.recolhidos.delete(key);
    } else {
      this.recolhidos.add(key);
      if (this.selecionada && this.selecionada.groupKey === key) {
        const proxima = this._vizinha(this.selecionada, (t) => t.groupKey !== key);
        if (proxima) this.select(proxima.id);
      }
    }
    this.emit('grupos-updated');
  }

  _vizinha(tab, filtro) {
    const i = this.lista.indexOf(tab);
    for (let j = i + 1; j < this.lista.length; j++) if (filtro(this.lista[j])) return this.lista[j];
    for (let j = i - 1; j >= 0; j--) if (filtro(this.lista[j])) return this.lista[j];
    return null;
  }

  select(id) {
    const tab = this.get(id);
    if (!tab) return;
    if (tab.groupKey && this.recolhidos.delete(tab.groupKey)) this.emit('grupos-updated');
    if (this.selecionada === tab) {
      this.layout();
      return;
    }
    this.selecionada = tab;
    this.layout();
    this.emit('tab-selected', tab);
  }

  // Fecha a aba a pedido da pessoa (X, Ctrl+W, fechar a janela). A página tem a chance de avisar
  // que há algo não salvo; se a pessoa escolher ficar, a aba continua. Promessa: true se fechou.
  fechar(id) {
    const tab = this.get(id);
    if (!tab || tab.removida) return Promise.resolve(true);
    if (tab._fechando) return tab._fechando.promessa;
    const wc = tab.webContents;
    if (wc.isDestroyed()) {
      this.remove(id);
      return Promise.resolve(true);
    }
    let resolver;
    const pedido = { promessa: new Promise((r) => (resolver = r)) };
    pedido.fim = (fechou) => {
      if (tab._fechando !== pedido) return;
      clearTimeout(pedido.timer);
      tab._fechando = null;
      resolver(fechou);
    };
    pedido.timer = setTimeout(() => this.remove(id), PRAZO_FECHAR_MS);
    tab._fechando = pedido;
    try {
      // Fechada, a webContents emite 'destroyed', que chama remove().
      wc.close({ waitForBeforeUnload: true });
    } catch {
      this.remove(id);
    }
    return pedido.promessa;
  }

  // Enquanto a pessoa responde ao aviso da página, o prazo do fechamento forçado não corre.
  pausarPrazo(id) {
    const tab = this.get(id);
    if (tab && tab._fechando) clearTimeout(tab._fechando.timer);
  }

  retomarPrazo(id) {
    const tab = this.get(id);
    if (!tab || !tab._fechando) return;
    clearTimeout(tab._fechando.timer);
    tab._fechando.timer = setTimeout(() => this.remove(id), PRAZO_FECHAR_MS);
  }

  // A pessoa escolheu ficar na página: o pedido de fechar deixa de valer.
  manter(id) {
    const tab = this.get(id);
    if (tab && tab._fechando) tab._fechando.fim(false);
  }

  // Fecha todas as abas, cada uma com o seu aviso. true se nenhuma ficou aberta.
  async fecharTodas() {
    const resultados = await Promise.all(this.lista.map((tab) => this.fechar(tab.id)));
    return resultados.every(Boolean);
  }

  remove(id) {
    const tab = this.get(id);
    if (!tab || tab.removida) return;
    tab.removida = true;
    if (tab._fechando) tab._fechando.fim(true);
    const eraSelecionada = this.selecionada === tab;
    let proxima = null;
    if (eraSelecionada) {
      proxima =
        this._vizinha(tab, (t) => !t.groupKey || !this.recolhidos.has(t.groupKey)) ||
        this._vizinha(tab, () => true);
    }
    this.lista.splice(this.lista.indexOf(tab), 1);
    if (eraSelecionada) this.selecionada = null;

    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(tab.view);
    this.emit('tab-destroyed', tab);
    const wc = tab.webContents;
    if (!wc.isDestroyed()) {
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      wc.close();
    }

    if (proxima) this.select(proxima.id);
    if (this.lista.length === 0) this.emit('empty');
  }

  // Fecha todas as abas sem emitir 'empty' (usado quando a janela é fechada).
  destruir() {
    for (const tab of [...this.lista]) {
      tab.removida = true;
      if (tab._fechando) tab._fechando.fim(true);
      this.emit('tab-destroyed', tab);
      const wc = tab.webContents;
      if (!wc.isDestroyed()) wc.close();
    }
    this.lista = [];
    this.selecionada = null;
  }

  layout() {
    if (!this.window || this.window.isDestroyed()) return;
    const { width, height } = this.window.getContentBounds();
    for (const tab of this.lista) {
      if (tab === this.selecionada) {
        const bounds = tab.telaCheia
          ? { x: 0, y: 0, width, height }
          : { x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) };
        tab.view.setBounds(bounds);
        tab.view.setVisible(true);
      } else {
        tab.view.setVisible(false);
      }
    }
  }
}

module.exports = { TOOLBAR_HEIGHT, Tab, Tabs, corDoGrupo };
