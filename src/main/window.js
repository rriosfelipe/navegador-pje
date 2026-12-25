'use strict';

// Janela do navegador: BrowserWindow com a UI (faixa de abas + barra) e as abas (Tabs).

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, dialog, ipcMain, screen } = require('electron');
const { Tabs, TOOLBAR_HEIGHT } = require('./tabs');

const RAIZ = path.join(__dirname, '..', '..');
const UI_HTML = path.join(RAIZ, 'src', 'renderer', 'chrome', 'index.html');
const UI_PRELOAD = path.join(RAIZ, 'dist', 'preload-chrome.js');
const marca = require('./marca');
const { converterCnj, extrairCnjs } = require('./cnj');
const ICONE = marca.icone();
const PAGINA_INICIAL = 'pje://inicio/';
const PAGINA_DOWNLOADS = 'pje://downloads/';
const PAGINA_SENHAS = 'pje://senhas/';
const PAGINA_CONFIGURACOES = 'pje://configuracoes/';
const NOME = marca.nome;

const NIVEIS_ZOOM = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

const janelas = new Set();
let deps = null;
// Abas gravadas durante o uso: no máximo uma gravação a cada intervalo, e só se algo mudou.
const INTERVALO_SESSAO_MS = 2000;
let timerSessao = null;
let ultimaSessao = null;
let encerradas = []; // janelas que fecharam por causa de um pedido de encerrar ainda em curso
// A pessoa já aceitou cancelar os downloads nesta tentativa de fechar (vale até desistir).
let downloadsAceitos = false;
// A pessoa acabou de escolher "Continuar baixando": as outras janelas, que o mesmo pedido de sair
// manda fechar logo em seguida, também ficam.
let desistindoDeFechar = false;
const DESISTENCIA_MS = 300;

function existe(arquivo) {
  try {
    return fs.existsSync(arquivo);
  } catch {
    return false;
  }
}

function idsExtensoes() {
  const s = deps && deps.session;
  if (!s) return [];
  const ext = s.extensions || s;
  try {
    return ext.getAllExtensions().map((e) => e.id);
  } catch {
    return [];
  }
}

function extensaoAuthenticator() {
  const s = deps && deps.session;
  if (!s) return null;
  const ext = s.extensions || s;
  try {
    const todas = ext.getAllExtensions();
    return todas.find((e) => /authenticator/i.test(`${e.name} ${e.path}`)) || todas[0] || null;
  } catch {
    return null;
  }
}

const RAMOS_DA_JUSTICA = {
  1: 'do Supremo Tribunal Federal',
  2: 'do Conselho Nacional de Justiça',
  3: 'do Superior Tribunal de Justiça',
  4: 'da Justiça Federal',
  5: 'da Justiça do Trabalho',
  6: 'da Justiça Eleitoral',
  7: 'da Justiça Militar da União',
  8: 'da Justiça dos Estados',
  9: 'da Justiça Militar dos Estados'
};

// Número de processo digitado na barra de endereço: nunca vai para um buscador, que é mandar o
// número a terceiro. Na Justiça do Trabalho, abre a consulta do próprio tribunal; nos outros
// ramos não há um endereço que sirva para todos, e a pessoa é avisada.
// Devolve null (não é número de processo) ou { numero, ramo, url } (url null: sem consulta).
function processoDigitado(texto) {
  texto = String(texto || '').trim();
  let numero = converterCnj(texto);
  // Número colado com rótulo ou pontuação ("processo nº ...", ponto final): vale o número. Texto
  // com cara de endereço (barra, interrogação, sinal de igual) segue como endereço.
  if (!numero && !/[/?#=&]/.test(texto)) numero = extrairCnjs(texto)[0] || null;
  if (!numero) return null;
  const digitos = numero.replace(/\D/g, '');
  const ramo = Number(digitos[13]);
  const tribunal = Number(digitos.slice(14, 16));
  const url = ramo === 5 && tribunal >= 1 && tribunal <= 24
    ? `https://pje.trt${tribunal}.jus.br/consultaprocessual/detalhe-processo/${numero}`
    : null;
  return { numero, ramo: RAMOS_DA_JUSTICA[ramo] || '', url };
}

// Converte o texto digitado na barra de endereço em URL navegável.
function resolverEndereco(texto) {
  texto = String(texto || '').trim();
  if (!texto) return null;
  const processo = processoDigitado(texto);
  if (processo) return processo.url;
  const temEspaco = /\s/.test(texto);

  if (!temEspaco) {
    let u = null;
    try {
      u = new URL(texto);
    } catch {
      u = null;
    }
    if (u) {
      const p = u.protocol;
      if (p === 'http:' || p === 'https:' || p === 'pje:') return u.href;
      if (p === 'chrome-extension:') return idsExtensoes().includes(u.hostname) ? u.href : null;
      if (u.href === 'about:blank') return u.href;
    }
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(texto)) return `http://${texto}`;
    // Esquema de verdade (mailto:, file:, javascript:...) não permitido: vira busca.
    if (u && !u.protocol.includes('.')) {
      return `https://www.google.com/search?q=${encodeURIComponent(texto)}`;
    }
    if (/^[^/?#\s]+\.[^/?#\s]+([:/?#]|$)/.test(texto) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(texto)) {
      try {
        return new URL(`https://${texto}`).href;
      } catch {
        /* cai na busca */
      }
    }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(texto)}`;
}

// Posição salva só vale se a janela ainda cair em algum monitor (um monitor pode ter sido desligado).
function limitesVisiveis(b) {
  if (!b || !Number.isFinite(b.width) || !Number.isFinite(b.height)) return {};
  const tamanho = { width: Math.max(800, b.width), height: Math.max(480, b.height) };
  if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) return tamanho;
  const visivel = screen.getAllDisplays().some(({ workArea: a }) =>
    b.x + 100 > a.x && b.x + 100 < a.x + a.width && b.y + 20 > a.y && b.y + 20 < a.y + a.height);
  return visivel ? { ...tamanho, x: b.x, y: b.y } : tamanho;
}

function tribunalDaAba(tab) {
  if (!tab || !deps) return null;
  let t = null;
  try {
    t = deps.tribunais.resolverUrl(tab.webContents.isDestroyed() ? tab.url : tab.webContents.getURL() || tab.url);
    // Caminho comum aos graus: o grupo da aba diz qual é o tribunal.
    if (t && t.ambiguo && t.candidatos.includes(tab.groupKey)) t = deps.tribunais.resolverHost(tab.groupKey);
    if (!t && tab.groupKey) t = deps.tribunais.resolverHost(tab.groupKey);
  } catch {
    t = null;
  }
  return t;
}

function paraRegistro(t) {
  return { link: t.link, apelido: t.label, nome: t.nome, uf: t.uf };
}

function resumoDownloads(lista) {
  const ativos = (Array.isArray(lista) ? lista : []).filter((d) => d && d.estado === 'progresso');
  let recebidos = 0;
  let total = 0;
  let desconhecido = false;
  for (const d of ativos) {
    if (d.total > 0) {
      recebidos += d.recebidos || 0;
      total += d.total;
    } else {
      desconhecido = true;
    }
  }
  const progresso = ativos.length && total > 0 && !desconhecido ? Math.min(1, recebidos / total) : null;
  // O último que terminou ou falhou: a barra mostra um aviso curto ao lado do botão.
  let ultimo = null;
  for (const d of Array.isArray(lista) ? lista : []) {
    if (!d || !d.fim || (d.estado !== 'concluido' && d.estado !== 'interrompido')) continue;
    if (!ultimo || d.fim > ultimo.fim) ultimo = { id: d.id, nome: d.nome, estado: d.estado, fim: d.fim };
  }
  return { ativos: ativos.length, progresso, ultimo };
}

class JanelaPJe {
  // true entre o pedido de encerrar o app e o fim (ou a desistência): ver aoEncerrar().
  static encerrando = false;

  // O app continua aberto depois de fechada a última janela? Aqui, nunca. Fica como ponto único
  // para uma variação do navegador que tenha ícone na área de notificação.
  static continuaSemJanelas = () => false;

  // deps: { session, extensions, store, tribunais, downloads }
  static configurar(dependencias) {
    deps = dependencias;
    registrarIpc();
  }

  static todas() {
    return [...janelas];
  }

  // Sessão = janelas abertas no momento. A janela que está fechando entra (é a última a sair
  // quando o app encerra); se outras continuarem abertas, elas sobrescrevem depois.
  static salvarSessao(fechando) {
    if (!deps) return;
    const vivas = [...janelas].filter((j) => !j.window.isDestroyed() && (j === fechando || !j._fechada));
    const outras = vivas.filter((j) => j !== fechando && !j._fechada);
    const fonte = outras.length ? outras : vivas;
    if (fechando) fechando._fechada = true;
    JanelaPJe._gravarSessao(fonte);
  }

  // Grava só quando a lista muda: é chamada a cada navegação.
  static _gravarSessao(fonte) {
    const sessao = fonte
      .map((j) => ({ urls: j.urlsDaSessao(), ...j._estadoJanela() }))
      .filter((s) => s.urls.length);
    const texto = JSON.stringify(sessao);
    if (texto === ultimaSessao) return;
    ultimaSessao = texto;
    deps.store.set('sessao', sessao);
  }

  // Todas as janelas abertas (as que já estão fechando ficam de fora). false se não há nenhuma:
  // nesse caso vale o que a última janela gravou ao fechar.
  static salvarTudo() {
    if (!deps) return false;
    const vivas = [...janelas].filter((j) => !j.window.isDestroyed() && !j._fechada);
    if (!vivas.length) return false;
    JanelaPJe._gravarSessao(vivas);
    return true;
  }

  // As abas são gravadas durante o uso, e não só ao fechar: numa queda de energia ou travamento,
  // o que volta é o que estava aberto, e não as abas do último fechamento normal.
  static agendarSalvarSessao() {
    if (timerSessao || JanelaPJe.encerrando) return;
    timerSessao = setTimeout(() => {
      timerSessao = null;
      if (!JanelaPJe.encerrando) JanelaPJe.salvarTudo();
    }, INTERVALO_SESSAO_MS);
  }

  // O app está encerrando com janelas abertas (app.quit()): guarda todas de uma vez. Fechadas
  // uma a uma, cada janela gravaria só as que sobraram, e ficaria só a última.
  static aoEncerrar() {
    if (JanelaPJe.encerrando) return;
    encerradas = [];
    if (JanelaPJe.salvarTudo()) JanelaPJe.encerrando = true;
  }

  // A pessoa desistiu de sair (Cancelar, ou "Ficar na página"): o app não está mais encerrando,
  // e as janelas que já tinham fechado por causa do pedido voltam.
  static desistirDeEncerrar() {
    downloadsAceitos = false;
    if (!JanelaPJe.encerrando) return;
    JanelaPJe.encerrando = false;
    const voltar = encerradas;
    encerradas = [];
    for (const { estado } of voltar) new JanelaPJe(estado);
  }

  static sessaoAnterior() {
    if (!deps) return [];
    const s = deps.store.get('sessao', []);
    return Array.isArray(s) ? s.filter((j) => j && Array.isArray(j.urls) && j.urls.length) : [];
  }

  static focada() {
    const foco = BrowserWindow.getFocusedWindow();
    return (foco && JanelaPJe.deBrowserWindow(foco)) || [...janelas].pop() || null;
  }

  static deBrowserWindow(win) {
    if (!win) return null;
    for (const j of janelas) if (j.window === win) return j;
    return null;
  }

  static deId(id) {
    for (const j of janelas) if (j.id === id) return j;
    return null;
  }

  // Janela dona de uma webContents (UI ou aba).
  static deWebContents(wc) {
    if (!wc) return null;
    for (const j of janelas) {
      if (j.window.webContents === wc) return j;
      if (j.tabs.get(wc.id) && j.tabs.get(wc.id).webContents === wc) return j;
    }
    return null;
  }

  static abaDeWebContents(wc) {
    const j = JanelaPJe.deWebContents(wc);
    if (!j) return null;
    const tab = j.tabs.get(wc.id);
    return tab && tab.webContents === wc ? tab : null;
  }

  constructor({ url, urls, bounds, maximizada } = {}) {
    if (!deps) throw new Error('JanelaPJe.configurar() precisa ser chamado antes de criar janelas');
    const { session } = deps;

    if (!existe(UI_PRELOAD)) {
      console.warn(`[janela] preload da interface ausente (${UI_PRELOAD}); rode "npm run build:preload".`);
    }

    this.window = new BrowserWindow({
      width: 1280,
      height: 800,
      ...limitesVisiveis(bounds),
      minWidth: 800,
      minHeight: 480,
      frame: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: { height: 36, color: marca.faixa, symbolColor: '#ffffff' },
      backgroundColor: marca.faixa,
      show: false,
      title: NOME,
      ...(existe(ICONE) ? { icon: ICONE } : {}),
      webPreferences: {
        session,
        preload: UI_PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    });
    this.id = this.window.id;
    this.webContents = this.window.webContents;
    this.uiPronta = false;
    this._timerEstado = null;
    this._focarEnderecoPendente = false;

    this.tabs = new Tabs(this.window, { session, tribunais: deps.tribunais });
    janelas.add(this);

    this._ligarAbas();
    this._ligarJanela();
    this._ligarEventosExternos();

    const mostrar = () => {
      if (this.window.isDestroyed() || this.window.isVisible()) return;
      if (maximizada) this.window.maximize();
      this.window.show();
    };
    this.window.once('ready-to-show', mostrar);
    setTimeout(mostrar, 4000);
    this.webContents.loadFile(UI_HTML, { query: { marca: marca.id } }).catch((erro) => {
      console.error('[janela] falha ao carregar a interface:', erro);
    });

    const lista = Array.isArray(urls) && urls.length ? urls : [url || PAGINA_INICIAL];
    lista.forEach((u, i) => this.novaAba(u, { ativa: i === 0 }));
  }

  // Abas que valem a pena reabrir: páginas web e a página inicial (não as de extensão).
  urlsDaSessao() {
    return this.tabs.lista
      .map((t) => (t.webContents.isDestroyed() ? t.url : t.webContents.getURL() || t.url))
      .filter((u) => /^(https?|pje):/i.test(u || ''));
  }

  _estadoJanela() {
    const w = this.window;
    return { bounds: w.isMaximized() || w.isFullScreen() ? w.getNormalBounds() : w.getBounds(), maximizada: w.isMaximized() };
  }

  get selecionada() {
    return this.tabs.selecionada;
  }

  // ---- abas -------------------------------------------------------------------------------

  _ligarAbas() {
    const { extensions } = deps;
    const tabs = this.tabs;

    tabs.on('tab-created', (tab) => {
      try {
        extensions.addTab(tab.webContents, this.window);
      } catch (erro) {
        console.warn('[janela] extensions.addTab:', erro.message);
      }
      tab.webContents.on('before-input-event', (evento, input) => this._atalho(evento, input));
      tab.webContents.on('did-navigate', (_e, url) => this._registrarRecente(url));
      this._agendarEstado();
    });

    tabs.on('tab-selected', (tab) => {
      require('./senhas-ipc').fecharBolha();
      if (deps.busca) deps.busca.fechar(this.window, false);
      try {
        require('./sessao').fechar();
      } catch {
        /* módulo de sessão ausente */
      }
      try {
        extensions.selectTab(tab.webContents);
      } catch (erro) {
        console.warn('[janela] extensions.selectTab:', erro.message);
      }
      if (this._focarEnderecoPendente) {
        this._focarEnderecoPendente = false;
        this.focarEndereco();
      } else if (!this.window.isDestroyed() && this.window.isFocused()) {
        tab.webContents.focus();
      }
      this._agendarEstado();
    });

    tabs.on('tab-updated', () => {
      this._agendarEstado();
      JanelaPJe.agendarSalvarSessao();
    });
    tabs.on('grupos-updated', () => this._agendarEstado());

    tabs.on('tab-destroyed', (tab) => {
      try {
        if (!tab.webContents.isDestroyed()) extensions.removeTab(tab.webContents);
      } catch (erro) {
        console.warn('[janela] extensions.removeTab:', erro.message);
      }
      this._agendarEstado();
      JanelaPJe.agendarSalvarSessao();
    });

    tabs.on('empty', () => {
      // Com a janela fechando, quem decide o que vem depois da última aba é o próprio
      // fechamento ('close'): a janela fecha, ou as abas voltam se a pessoa desistiu de sair.
      if (this._fechandoAbas) return;
      if (!this.window.isDestroyed()) this.window.close();
    });
  }

  _registrarRecente(url) {
    const { tribunais, store } = deps;
    try {
      const t = tribunais.resolverUrl(url);
      if (t && !t.ambiguo) store.registrarRecente(paraRegistro(t));
    } catch (erro) {
      console.warn('[janela] registrarRecente:', erro.message);
    }
  }

  novaAba(url, opcoes = {}) {
    const ativa = opcoes.ativa !== false;
    const destino = url || PAGINA_INICIAL;
    if (ativa && destino === PAGINA_INICIAL) this._focarEnderecoPendente = true;
    const tab = this.tabs.create({ url: destino, ativa, groupKey: opcoes.groupKey, apos: opcoes.apos });
    return tab;
  }

  // Aba criada a partir de window.open/target=_blank (webContents já criada pelo Chromium).
  abaDeAbertura({ webContents, url, ativa = true, opener }) {
    const origem = opener ? this.tabs.get(opener.id) : null;
    const tab = this.tabs.create({
      webContents,
      url,
      ativa,
      groupKey: origem ? origem.groupKey : null,
      groupLabel: origem ? origem.groupLabel : null,
      apos: origem ? origem.id : null
    });
    return tab;
  }

  fecharAba(id) {
    this.tabs.fechar(id);
  }

  selecionar(id) {
    this.tabs.select(id);
  }

  abrirDownloads() {
    this.abrirPaginaUnica(PAGINA_DOWNLOADS);
  }

  abrirConfiguracoes() {
    this.abrirPaginaUnica(PAGINA_CONFIGURACOES);
  }

  abrirPaginaUnica(url) {
    const existente = this.tabs.lista.find((t) => (t.url || '').startsWith(url));
    if (existente) this.tabs.select(existente.id);
    else this.novaAba(url);
  }

  navegar(texto) {
    const processo = processoDigitado(texto);
    if (processo && !processo.url) {
      dialog.showMessageBox(this.window, {
        type: 'info',
        title: NOME,
        message: `${processo.numero} é um número de processo${processo.ramo ? ` ${processo.ramo}` : ''}.`,
        detail: `O ${NOME} não pesquisa número de processo em buscador. Abra o PJe do tribunal e use a consulta de processos de lá.`,
        buttons: ['OK'],
        noLink: true
      }).catch(() => {});
      return false;
    }
    const url = resolverEndereco(texto);
    if (!url) return false;
    const tab = this.selecionada;
    if (!tab) {
      this.novaAba(url);
      return true;
    }
    tab.webContents.loadURL(url).catch(() => {});
    tab.webContents.focus();
    return true;
  }

  focarEndereco() {
    if (this.window.isDestroyed()) return;
    this.webContents.focus();
    this.webContents.send('chrome:focar-endereco');
  }

  // ---- zoom -------------------------------------------------------------------------------

  zoom(direcao) {
    const tab = this.selecionada;
    if (!tab) return;
    const wc = tab.webContents;
    const atual = wc.getZoomFactor();
    let novo = 1;
    if (direcao > 0) novo = NIVEIS_ZOOM.find((n) => n > atual + 0.001) || NIVEIS_ZOOM[NIVEIS_ZOOM.length - 1];
    else if (direcao < 0) novo = [...NIVEIS_ZOOM].reverse().find((n) => n < atual - 0.001) || NIVEIS_ZOOM[0];
    wc.setZoomFactor(novo);
    this._agendarEstado();
  }

  // ---- estado para a UI -------------------------------------------------------------------

  _agendarEstado() {
    if (this._timerEstado) return;
    this._timerEstado = setTimeout(() => {
      this._timerEstado = null;
      this.enviarEstado();
    }, 16);
  }

  estado() {
    const { store } = deps;
    const abas = this.tabs.lista.map((tab) => {
      const wc = tab.webContents;
      const vivo = !wc.isDestroyed();
      const hist = vivo ? wc.navigationHistory : null;
      return {
        id: tab.id,
        titulo: tab.titulo || tab.url || 'Nova aba',
        url: (vivo && wc.getURL()) || tab.url || '',
        favicon: tab.favicon,
        carregando: vivo ? wc.isLoading() : false,
        podeVoltar: hist ? hist.canGoBack() : false,
        podeAvancar: hist ? hist.canGoForward() : false,
        groupKey: tab.groupKey,
        zoom: vivo ? Math.round(wc.getZoomFactor() * 100) / 100 : 1
      };
    });
    const ativa = this.selecionada;
    const t = tribunalDaAba(ativa);
    let favoritoAtivo = false;
    if (t) {
      try {
        favoritoAtivo = !!store.ehFavorito(t.link);
      } catch {
        favoritoAtivo = false;
      }
    }
    return {
      abas,
      selecionada: ativa ? ativa.id : null,
      grupos: this.tabs.grupos(),
      favoritoAtivo,
      tribunalAtivo: t ? { label: t.label, nome: t.nome, link: t.link } : null
    };
  }

  enviarEstado() {
    if (this.window.isDestroyed()) return;
    const estado = this.estado();
    const ativa = estado.abas.find((a) => a.id === estado.selecionada);
    const titulo = ativa && ativa.titulo;
    this.window.setTitle(!titulo ? NOME : titulo.endsWith(NOME) ? titulo : `${titulo} — ${NOME}`);
    if (this.uiPronta && !this.webContents.isDestroyed()) this.webContents.send('chrome:estado', estado);
  }

  enviarDownloads(lista) {
    if (!this.uiPronta || this.window.isDestroyed()) return;
    this.webContents.send('chrome:downloads', resumoDownloads(lista));
  }

  // ---- janela -----------------------------------------------------------------------------

  _ligarJanela() {
    const win = this.window;
    this.webContents.on('before-input-event', (evento, input) => this._atalho(evento, input, true));
    this.webContents.on('did-start-loading', () => {
      this.uiPronta = false;
    });
    win.on('app-command', (_e, comando) => {
      const tab = this.selecionada;
      if (!tab) return;
      const hist = tab.webContents.navigationHistory;
      if (comando === 'browser-backward' && hist.canGoBack()) hist.goBack();
      if (comando === 'browser-forward' && hist.canGoForward()) hist.goForward();
    });
    win.on('close', (evento) => {
      const abas = this.tabs.lista.length;
      // As abas já estão fechando (abaixo). Sem nenhuma, é o fechamento final da janela, a não
      // ser que a pessoa tenha desistido de encerrar o app: aí as abas desta janela voltam.
      if (this._fechandoAbas) {
        if (abas || this._desistiuDeEncerrar()) evento.preventDefault();
        return;
      }
      if (desistindoDeFechar) {
        evento.preventDefault();
        return;
      }
      // Fechar o app cancela os downloads em andamento: pergunta antes, uma vez por tentativa.
      const baixando = this._fecharConfirmado || downloadsAceitos ? 0 : this._downloadsQueSeriamCancelados();
      if (baixando) {
        const resposta = dialog.showMessageBoxSync(win, {
          type: 'warning',
          title: NOME,
          message: baixando === 1 ? 'Há um download em andamento.' : `Há ${baixando} downloads em andamento.`,
          detail: `Fechar o ${NOME} agora cancela ${baixando === 1 ? 'esse download' : 'esses downloads'}, e o arquivo não fica na pasta.`,
          buttons: ['Continuar baixando', 'Fechar e cancelar'],
          defaultId: 0,
          cancelId: 0,
          noLink: true
        });
        if (resposta !== 1) {
          evento.preventDefault();
          // A pergunta é síncrona e o pedido de sair ainda vai mandar fechar as outras janelas:
          // a desistência vale para todas, e só depois o app deixa de estar encerrando.
          desistindoDeFechar = true;
          setTimeout(() => {
            desistindoDeFechar = false;
            JanelaPJe.desistirDeEncerrar();
          }, DESISTENCIA_MS);
          return;
        }
        downloadsAceitos = true;
      }
      if (!this._fecharConfirmado && abas > 1 && deps.store.get('confirmarFechar', true) !== false) {
        evento.preventDefault();
        if (this._confirmando) return;
        this._confirmando = true;
        dialog
          .showMessageBox(win, {
            type: 'question',
            title: NOME,
            message: `Fechar ${abas} abas?`,
            detail: deps.store.get('restaurarSessao', true) === false
              ? 'As abas desta janela não serão reabertas na próxima vez. Isso pode ser mudado em Configurações.'
              : `Ao abrir o ${NOME} de novo, as abas desta janela serão reabertas.`,
            buttons: ['Fechar', 'Cancelar'],
            defaultId: 0,
            cancelId: 1,
            checkboxLabel: 'Não perguntar novamente',
            noLink: true
          })
          .then(({ response, checkboxChecked }) => {
            this._confirmando = false;
            if (win.isDestroyed()) return;
            if (response !== 0) {
              // Desistiu de fechar: se o app estava encerrando, não está mais.
              JanelaPJe.desistirDeEncerrar();
              return;
            }
            if (checkboxChecked) deps.store.set('confirmarFechar', false);
            this._fecharConfirmado = true;
            win.close();
          });
        return;
      }
      // A sessão é guardada agora, com as abas ainda abertas, e uma vez só: este evento volta
      // quando a última aba sai, já sem nada para gravar (encerrando, já foi guardada inteira).
      if (JanelaPJe.encerrando) this._fechada = true;
      else if (!this._fechada) JanelaPJe.salvarSessao(this);
      if (!abas) return;
      // Cada aba fecha com a chance de avisar de texto não salvo; a janela fecha quando a última
      // sair ('empty'). Se a pessoa ficar em alguma página, nada se perde: a janela continua, e
      // as abas que já tinham fechado são reabertas.
      evento.preventDefault();
      this._fechandoAbas = true;
      this._porEncerrar = JanelaPJe.encerrando;
      const antes = this.tabs.lista.map((t) => ({
        id: t.id,
        url: t.webContents.isDestroyed() ? t.url : t.webContents.getURL() || t.url
      }));
      this._instantaneo = { urls: this.urlsDaSessao(), ...this._estadoJanela() };
      const fim = (todas) => {
        this._fechandoAbas = false;
        if (win.isDestroyed()) return;
        if (todas && !this._desistiuDeEncerrar()) {
          // Daqui a janela não volta atrás. Se fecha porque o app está encerrando e a pessoa
          // desistir numa outra janela, é por este registro que esta é aberta de novo.
          if (this._porEncerrar && this._instantaneo.urls.length) {
            encerradas = encerradas.filter((e) => e.janela !== this);
            encerradas.push({ janela: this, estado: this._instantaneo });
          }
          win.close();
          return;
        }
        this._fechada = false;
        this._fecharConfirmado = false;
        this._porEncerrar = false;
        JanelaPJe.desistirDeEncerrar();
        for (const a of antes) {
          if (this.tabs.get(a.id) || !/^(https?|pje):/i.test(a.url || '')) continue;
          this.novaAba(a.url, { ativa: !this.tabs.selecionada });
        }
        JanelaPJe.salvarTudo();
      };
      this.tabs.fecharTodas().then(fim, (erro) => {
        console.warn('[janela] falha ao fechar as abas:', erro && erro.message);
        fim(false);
      });
    });
    win.on('closed', () => {
      clearTimeout(this._timerEstado);
      this._desligarEventosExternos();
      this.tabs.destruir();
      janelas.delete(this);
      // Janelas auxiliares ocultas (leitor do Authenticator, por exemplo) impedem o
      // 'window-all-closed'; sem janela do navegador aberta, o app encerra mesmo assim. E, se o
      // app estava encerrando, o pedido de sair foi interrompido para as abas fecharem: continua.
      if (JanelaPJe.encerrando || (!janelas.size && !JanelaPJe.continuaSemJanelas())) app.quit();
    });
  }

  // Downloads que morreriam se esta janela fechasse: só conta quando o app encerra junto (é a
  // última janela, ou o app já está saindo).
  _downloadsQueSeriamCancelados() {
    const encerra = JanelaPJe.encerrando || (janelas.size === 1 && !JanelaPJe.continuaSemJanelas());
    if (!encerra) return 0;
    try {
      return deps.downloads.emAndamento();
    } catch {
      return 0;
    }
  }

  // Esta janela começou a fechar porque o app ia encerrar, e a pessoa desistiu no meio.
  _desistiuDeEncerrar() {
    return !!this._porEncerrar && !JanelaPJe.encerrando;
  }

  _ligarEventosExternos() {
    const { store, downloads } = deps;
    this._aoFavoritos = () => this._agendarEstado();
    this._aoDownloads = (lista) => this.enviarDownloads(lista);
    try {
      store.on('favoritos', this._aoFavoritos);
    } catch (erro) {
      console.warn('[janela] store.on(favoritos):', erro.message);
    }
    try {
      downloads.on('atualizar', this._aoDownloads);
    } catch (erro) {
      console.warn('[janela] downloads.on(atualizar):', erro.message);
    }
  }

  _desligarEventosExternos() {
    const { store, downloads } = deps;
    const desligar = (emissor, evento, fn) => {
      if (!emissor) return;
      if (typeof emissor.off === 'function') emissor.off(evento, fn);
      else if (typeof emissor.removeListener === 'function') emissor.removeListener(evento, fn);
    };
    desligar(store, 'favoritos', this._aoFavoritos);
    desligar(downloads, 'atualizar', this._aoDownloads);
  }

  alternarFavorito() {
    const { store } = deps;
    const t = tribunalDaAba(this.selecionada);
    if (!t) return false;
    if (store.ehFavorito(t.link)) store.removerFavorito(t.link);
    else store.adicionarFavorito(paraRegistro(t));
    this._agendarEstado();
    return true;
  }

  // Localizar na página (Ctrl+F; F3/Shift+F3 com direção). A barra fica sobre a aba selecionada.
  localizar(direcao = 0) {
    const tab = this.selecionada;
    const wc = tab ? tab.webContents : null;
    if (!wc || wc.isDestroyed()) return;
    const topo = () => (tab.telaCheia ? 0 : TOOLBAR_HEIGHT);
    if (direcao) deps.busca.proxima(this.window, wc, topo, direcao > 0);
    else deps.busca.abrir(this.window, wc, topo);
  }

  // ---- atalhos ----------------------------------------------------------------------------

  _atalho(evento, input, daInterface = false) {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const { shift, alt } = input;
    const tecla = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    const tab = this.selecionada;
    const wc = tab ? tab.webContents : null;
    let tratado = true;

    if (ctrl && !alt && tecla === 't') this.novaAba();
    else if (ctrl && !alt && tecla === 'n') new JanelaPJe();
    else if (ctrl && !alt && (tecla === 'w' || tecla === 'F4')) tab && this.fecharAba(tab.id);
    else if (ctrl && (tecla === 'Tab' || tecla === 'PageDown' || tecla === 'PageUp')) {
      const voltar = tecla === 'PageUp' || (tecla === 'Tab' && shift);
      this._ciclarAba(voltar ? -1 : 1);
    } else if (ctrl && !alt && !shift && /^[1-9]$/.test(tecla)) {
      const lista = this.tabs.lista;
      const alvo = tecla === '9' ? lista[lista.length - 1] : lista[Number(tecla) - 1];
      if (alvo) this.tabs.select(alvo.id);
    } else if ((ctrl && tecla === 'l') || (alt && tecla === 'd') || tecla === 'F6') this.focarEndereco();
    else if (tecla === 'F5' || (ctrl && tecla === 'r')) {
      if (wc) (shift || (ctrl && tecla === 'F5') ? wc.reloadIgnoringCache() : wc.reload());
    } else if (alt && !ctrl && tecla === 'ArrowLeft') {
      if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    } else if (alt && !ctrl && tecla === 'ArrowRight') {
      if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    } else if (ctrl && !alt && tecla === 'j') this.abrirDownloads();
    else if (ctrl && !alt && tecla === ',') this.abrirConfiguracoes();
    else if (tecla === 'F12' || (ctrl && shift && tecla === 'i')) {
      if (wc) wc.toggleDevTools();
    } else if (ctrl && !alt && (tecla === '=' || tecla === '+')) this.zoom(1);
    else if (ctrl && !alt && (tecla === '-' || tecla === '_')) this.zoom(-1);
    else if (ctrl && !alt && tecla === '0') this.zoom(0);
    else if (ctrl && !alt && !shift && tecla === 'p') wc && deps.impressao.imprimir(wc, this.window);
    else if (ctrl && !alt && !shift && tecla === 'f') this.localizar();
    else if (ctrl && shift && !alt && tecla === 'e') wc && require('./claude').enviar(wc, this.window);
    else if (tecla === 'F3' && !ctrl && !alt) this.localizar(shift ? -1 : 1);
    else if (ctrl && !alt && !shift && tecla === 's') wc && deps.downloads.salvarPdf(wc, this.window);
    else if (tecla === 'F11') this.window.setFullScreen(!this.window.isFullScreen());
    else if (tecla === 'Escape' && daInterface && wc && wc.isLoading()) wc.stop();
    else tratado = false;

    if (tratado) evento.preventDefault();
  }

  _ciclarAba(passo) {
    const lista = this.tabs.lista;
    if (lista.length < 2) return;
    const i = lista.indexOf(this.selecionada);
    const alvo = lista[(i + passo + lista.length) % lista.length];
    this.tabs.select(alvo.id);
  }

  // ---- menu -------------------------------------------------------------------------------

  abrirMenu(x, y) {
    const tab = this.selecionada;
    const wc = tab ? tab.webContents : null;
    const zoomAtual = wc ? Math.round(wc.getZoomFactor() * 100) : 100;
    const ext = extensaoAuthenticator();
    const modelo = [
      { label: 'Nova aba', accelerator: 'CmdOrCtrl+T', registerAccelerator: false, click: () => this.novaAba() },
      { label: 'Nova janela', accelerator: 'CmdOrCtrl+N', registerAccelerator: false, click: () => new JanelaPJe() },
      { type: 'separator' },
      { label: 'Downloads', accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: () => this.abrirDownloads() },
      { label: 'Senhas salvas', click: () => this.abrirPaginaUnica(PAGINA_SENHAS) },
      { label: 'Configurações', accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: () => this.abrirConfiguracoes() },
      { type: 'separator' },
      { label: `Zoom: ${zoomAtual}%`, enabled: false },
      { label: 'Aumentar zoom', accelerator: 'CmdOrCtrl+=', registerAccelerator: false, enabled: !!wc, click: () => this.zoom(1) },
      { label: 'Diminuir zoom', accelerator: 'CmdOrCtrl+-', registerAccelerator: false, enabled: !!wc, click: () => this.zoom(-1) },
      { label: 'Tamanho original (100%)', accelerator: 'CmdOrCtrl+0', registerAccelerator: false, enabled: !!wc, click: () => this.zoom(0) },
      { type: 'separator' },
      { label: 'Localizar na página…', accelerator: 'CmdOrCtrl+F', registerAccelerator: false, enabled: !!wc, click: () => this.localizar() },
      { label: 'Imprimir…', accelerator: 'CmdOrCtrl+P', registerAccelerator: false, enabled: !!wc, click: () => deps.impressao.imprimir(wc, this.window) },
      // Para gerar PDF, sem passar pela impressora "Microsoft Print to PDF" (que congela o app).
      { label: 'Salvar como PDF…', accelerator: 'CmdOrCtrl+S', registerAccelerator: false, enabled: !!wc, click: () => deps.downloads.salvarPdf(wc, this.window) },
      { label: 'Enviar ao Claude…', accelerator: 'CmdOrCtrl+Shift+E', registerAccelerator: false, enabled: !!wc, click: () => require('./claude').enviar(wc, this.window) },
      { type: 'separator' },
      { label: 'Ferramentas do desenvolvedor (aba)', accelerator: 'F12', registerAccelerator: false, enabled: !!wc, click: () => wc.toggleDevTools() },
      {
        label: 'Ferramentas do desenvolvedor (extensão Authenticator)',
        enabled: !!ext,
        click: () => this.inspecionarExtensao(ext)
      },
      { type: 'separator' },
      { label: `Sobre o ${NOME}`, click: () => this.sobre() }
    ];
    Menu.buildFromTemplate(modelo).popup({ window: this.window, x: Math.round(x) || 0, y: Math.round(y) || 0 });
  }

  // Todas as abas num menu: com muitas abertas, as últimas ficam fora da faixa.
  abrirListaAbas(x, y) {
    const cortar = (s) => (s.length > 70 ? `${s.slice(0, 69)}…` : s);
    const modelo = this.tabs.lista.map((tab) => ({
      label: cortar(`${tab.groupLabel ? `${tab.groupLabel} · ` : ''}${tab.titulo || tab.url || 'Nova aba'}`.replace(/&/g, '&&')),
      type: 'checkbox',
      checked: this.selecionada === tab,
      click: () => this.selecionar(tab.id)
    }));
    if (!modelo.length) return;
    Menu.buildFromTemplate(modelo).popup({ window: this.window, x: Math.round(x) || 0, y: Math.round(y) || 0 });
  }

  // Abre a página da extensão numa aba e, a partir dela, o DevTools do service worker.
  inspecionarExtensao(ext) {
    if (!ext) return;
    const pagina = ext.manifest && ext.manifest.action && ext.manifest.action.default_popup;
    const url = `${ext.url}${pagina || ''}`;
    const tab = this.novaAba(url);
    tab.webContents.once('did-finish-load', () => {
      try {
        tab.webContents.inspectServiceWorker();
      } catch (erro) {
        console.warn('[janela] inspectServiceWorker:', erro.message);
        tab.webContents.openDevTools();
      }
    });
  }

  sobre() {
    const ext = extensaoAuthenticator();
    const linhas = [
      `Versão ${app.getVersion()}`,
      '',
      `Electron ${process.versions.electron}`,
      `Chromium ${process.versions.chrome}`,
      `Node.js ${process.versions.node}`,
      `V8 ${process.versions.v8}`,
      ext ? `Extensão Authenticator ${ext.version}` : 'Extensão Authenticator não carregada',
      '',
      'Projeto independente, sem vínculo com o CNJ ou com os tribunais.',
      'Licença MIT. github.com/rriosfelipe/navegador-pje'
    ];
    dialog.showMessageBox(this.window, {
      type: 'info',
      title: `Sobre o ${NOME}`,
      message: NOME,
      detail: linhas.join('\n'),
      buttons: ['OK'],
      noLink: true
    });
  }
}

// ---- IPC da UI (registrado uma única vez; a janela é identificada pelo remetente) -----------

let ipcRegistrado = false;

function registrarIpc() {
  if (ipcRegistrado) return;
  ipcRegistrado = true;

  const tratar = (canal, fn) => {
    ipcMain.handle(canal, (evento, payload) => {
      const janela = [...janelas].find((j) => !j.window.isDestroyed() && j.webContents === evento.sender);
      if (!janela) return undefined;
      return fn(janela, payload || {});
    });
  };
  const comAba = (fn) => (janela) => {
    const tab = janela.selecionada;
    if (tab && !tab.webContents.isDestroyed()) fn(tab.webContents, janela);
  };
  const id = (p) => Number(p.id);

  tratar('chrome:nova-aba', (j, p) => {
    const url = p.url ? resolverEndereco(p.url) : null;
    j.novaAba(url || PAGINA_INICIAL);
  });
  tratar('chrome:fechar-aba', (j, p) => j.fecharAba(id(p)));
  tratar('chrome:selecionar-aba', (j, p) => j.selecionar(id(p)));
  tratar('chrome:mover-aba', (j, p) => j.tabs.mover(id(p), Number(p.indice)));
  tratar('chrome:alternar-grupo', (j, p) => j.tabs.toggleGroup(String(p.key || '')));
  tratar('chrome:navegar', (j, p) => j.navegar(p.texto));
  tratar(
    'chrome:voltar',
    comAba((wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack())
  );
  tratar(
    'chrome:avancar',
    comAba((wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward())
  );
  tratar('chrome:recarregar', comAba((wc) => wc.reload()));
  tratar('chrome:parar', comAba((wc) => wc.stop()));
  tratar(
    'chrome:inicio',
    comAba((wc) => wc.loadURL(PAGINA_INICIAL).catch(() => {}))
  );
  tratar('chrome:alternar-favorito', (j) => j.alternarFavorito());
  tratar('chrome:abrir-downloads', (j) => j.abrirDownloads());
  tratar('chrome:guia', (j, p) => {
    const tipo = p.tipo === 'custas' ? 'custas' : p.tipo === 'deposito' ? 'deposito' : null;
    if (!tipo) return undefined;
    return require('./guias').abrir(j, tipo).catch((erro) => console.warn('[guias]', erro.message));
  });
  tratar('chrome:claude', comAba((wc, j) => require('./claude').enviar(wc, j.window)));
  tratar('chrome:menu', (j, p) => j.abrirMenu(Number(p.x), Number(p.y)));
  tratar('chrome:lista-abas', (j, p) => j.abrirListaAbas(Number(p.x), Number(p.y)));
  tratar('chrome:pronto', (j) => {
    j.uiPronta = true;
    j.enviarEstado();
    try {
      j.enviarDownloads(deps.downloads.lista());
    } catch {
      /* downloads indisponível */
    }
    if (j._focarEnderecoPendente || (j.selecionada && j.selecionada.url === PAGINA_INICIAL)) {
      j._focarEnderecoPendente = false;
      j.focarEndereco();
    }
  });
}

module.exports = { JanelaPJe, BrowserWindowPJe: JanelaPJe, resolverEndereco, processoDigitado, PAGINA_INICIAL };
