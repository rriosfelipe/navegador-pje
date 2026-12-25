'use strict'

// Aviso de sessão do PJe prestes a expirar por inatividade, com opção de mantê-la ativa.
// A página informa a atividade do usuário (src/preload/sessao.js); aqui se estima quando o
// servidor derruba a sessão e se mostra uma faixa sobre o topo da aba.

const path = require('path')
const { ipcMain, WebContentsView } = require('electron')
const tribunais = require('./tribunais')

const RAIZ = path.join(__dirname, '..', '..')
const FAIXA_HTML = path.join(RAIZ, 'src', 'renderer', 'dialogs', 'sessao.html')
const FAIXA_PRELOAD = path.join(RAIZ, 'src', 'preload', 'faixa-sessao.js')
const LARGURA = 460
const ALTURA = 64
const TOPO_ABAS = 80
const TICK_MS = 30000
// Renovação por conta própria (ligada por padrão): 5 min cobre tribunais com sessão de 15 min.
const MANTER_ATIVO_MS = 5 * 60000
// Uso real da aba há menos que isto: a página já viu a pessoa, e a presença simulada não é enviada.
const USO_RECENTE_MS = 60000
// Sem uso real da aba (mouse/teclado do usuário) pelo tempo escolhido em Configurações, a
// renovação para: uma estação deixada ligada à noite não fica com o PJe aberto indefinidamente.
// 0 = sem limite (a renovação segue enquanto a aba estiver aberta).
const LIMITES_HORAS = [8, 12, 24, 0]
const LIMITE_PADRAO_HORAS = 8
// Atividade que chega do preload logo depois de um movimento sintético não conta como real.
const JANELA_SINTETICO_MS = 3000

let JanelaPJe = null
let store = null
let timer = null
let timerManter = null

const abas = new Map() // webContents.id -> { wc, host, origem, ultima, autenticada, autoRenova, expirada, dispensada }
const faixas = new Map() // janela.id -> { view, janela, wcId, fase, pronta, reposicionar }
const janelasLigadas = new WeakSet()

function minutos(chave, padrao) {
  const v = Number(store && store.get(chave, padrao))
  return Number.isFinite(v) && v > 0 ? v : padrao
}

function limiteMs() {
  return minutos('sessaoMinutos', 30) * 60000
}

function avisoMs() {
  return Math.min(minutos('sessaoAvisoMinutos', 5) * 60000, limiteMs())
}

function ehHostJus(host) {
  return host === 'jus.br' || host.endsWith('.jus.br')
}

function urlValida(url) {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && ehHostJus(u.hostname.toLowerCase()) ? u : null
  } catch {
    return null
  }
}

function rotuloDoHost(host) {
  const t = tribunais.resolverHost(host)
  if (!t || !t.label) return host
  // "TRT 15 - 1º grau" -> "TRT 15": 1º e 2º grau ficam no mesmo host.
  return String(t.label).replace(/\s*-\s*\d+\s*[ºª°o]?\s*grau\s*$/i, '').trim() || host
}

// ---- faixa ----------------------------------------------------------------------------------

function posicionar(f) {
  if (f.janela.window.isDestroyed()) return
  const [largura] = f.janela.window.getContentSize()
  const w = Math.min(LARGURA, Math.max(0, largura - 16))
  f.view.setBounds({ x: Math.round((largura - w) / 2), y: TOPO_ABAS, width: w, height: ALTURA })
}

function dadosDaFaixa(aba, fase) {
  return {
    fase,
    rotulo: rotuloDoHost(aba.host),
    expiraEm: aba.ultima + limiteMs()
  }
}

function enviarFaixa(f, dados) {
  f.dados = dados
  if (f.pronta && !f.view.webContents.isDestroyed()) f.view.webContents.send('faixa-sessao:dados', dados)
}

function fecharFaixa(janelaId) {
  const f = faixas.get(janelaId)
  if (!f) return
  faixas.delete(janelaId)
  try {
    f.janela.window.off('resize', f.reposicionar)
    if (!f.janela.window.isDestroyed()) f.janela.window.contentView.removeChildView(f.view)
  } catch {
    /* janela fechando */
  }
  if (!f.view.webContents.isDestroyed()) f.view.webContents.close()
}

function fecharFaixaDaAba(wcId) {
  for (const [id, f] of faixas) if (f.wcId === wcId) fecharFaixa(id)
}

function mostrarFaixa(janela, aba, fase) {
  const atual = faixas.get(janela.id)
  if (atual && atual.wcId === aba.wc.id) {
    if (atual.fase !== fase || fase === 'aviso') {
      atual.fase = fase
      enviarFaixa(atual, dadosDaFaixa(aba, fase))
    }
    return
  }
  if (atual) fecharFaixa(janela.id)

  const view = new WebContentsView({
    webPreferences: { preload: FAIXA_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  view.setBackgroundColor('#00000000')
  const f = { view, janela, wcId: aba.wc.id, fase, pronta: false, dados: dadosDaFaixa(aba, fase) }
  f.reposicionar = () => posicionar(f)
  faixas.set(janela.id, f)
  janela.window.contentView.addChildView(view)
  posicionar(f)
  janela.window.on('resize', f.reposicionar)
  view.webContents.once('did-finish-load', () => {
    if (faixas.get(janela.id) !== f) return
    f.pronta = true
    enviarFaixa(f, f.dados)
  })
  view.webContents.loadFile(FAIXA_HTML, { query: { marca: require('./marca').id } }).catch(() => fecharFaixa(janela.id))
}

// ---- avaliação ------------------------------------------------------------------------------

function faseDe(aba, agora) {
  if (!aba.autenticada || aba.autoRenova) return null
  if (aba.expirada) return 'expirada'
  const restante = aba.ultima + limiteMs() - agora
  if (restante <= 0) return 'expirada'
  if (restante <= avisoMs()) return 'aviso'
  return null
}

function abaSelecionada(janela, wc) {
  const sel = janela.selecionada
  return !!sel && sel.webContents === wc
}

function avaliar(aba, agora = Date.now()) {
  if (aba.wc.isDestroyed()) return
  const fase = faseDe(aba, agora)
  if (fase === 'expirada') aba.expirada = true
  const janela = JanelaPJe.deWebContents(aba.wc)
  if (!fase || aba.dispensada === fase || !janela || janela.window.isDestroyed() || !abaSelecionada(janela, aba.wc)) {
    fecharFaixaDaAba(aba.wc.id)
    return
  }
  mostrarFaixa(janela, aba, fase)
}

function tick() {
  const agora = Date.now()
  for (const aba of abas.values()) avaliar(aba, agora)
}

function ligarJanela(janela) {
  if (janelasLigadas.has(janela)) return
  janelasLigadas.add(janela)
  janela.tabs.on('tab-selected', (tab) => {
    fecharFaixa(janela.id)
    const aba = tab && tab.webContents && abas.get(tab.webContents.id)
    if (aba) avaliar(aba)
  })
  janela.window.once('closed', () => fecharFaixa(janela.id))
}

function registrarAba(wc) {
  let aba = abas.get(wc.id)
  if (aba) return aba
  aba = {
    wc, host: '', origem: '', ultima: Date.now(), autenticada: false, autoRenova: false, expirada: false, dispensada: null,
    ultimaReal: Date.now(), sintetico: 0, presencaEsgotada: false
  }
  abas.set(wc.id, aba)
  const id = wc.id
  wc.on('did-navigate', (_e, url) => {
    // Navegação completa é uma requisição ao servidor: se a sessão ainda existia, foi
    // renovada; se não existia, a página de login fará o preload marcar autenticada=false.
    const u = urlValida(url)
    if (!u || u.origin !== aba.origem) aba.autenticada = false
    renovado(aba)
    fecharFaixaDaAba(id)
  })
  wc.once('destroyed', () => {
    abas.delete(id)
    fecharFaixaDaAba(id)
  })
  const janela = JanelaPJe.deWebContents(wc)
  if (janela) ligarJanela(janela)
  return aba
}

function renovado(aba, ts = Date.now()) {
  aba.ultima = Math.max(aba.ultima, ts)
  aba.expirada = false
  aba.dispensada = null
}

function dadosDoRemetente(evento) {
  const wc = evento.sender
  if (!JanelaPJe || !JanelaPJe.abaDeWebContents(wc)) return null
  const frame = evento.senderFrame
  if (!frame || frame !== wc.mainFrame) return null
  const u = urlValida(frame.url)
  return u ? { wc, u } : null
}

function atualizarEstado(aba, u, dados) {
  const origemMudou = aba.origem !== u.origin
  aba.host = u.hostname.toLowerCase()
  aba.origem = u.origin
  aba.autenticada = !!(dados && dados.autenticada)
  aba.autoRenova = !!(dados && dados.autoRenova)
  if (origemMudou) renovado(aba)
}

// ---- manter ativo ---------------------------------------------------------------------------

// Executado na página (mesma origem, cookies da sessão). PJe 1.x: o próprio PJe 2 mantém a
// sessão legada viva com GET em <contexto>/seam/resource/rest/api/sincronia/sessao; se o
// endpoint não existir neste tribunal, cai para um GET da página atual (sem navegar).
const CODIGO_MANTER = `(async () => {
  const contexto = (location.pathname.match(/^\\/[^/]+/) || [''])[0];
  const pedir = (url) => fetch(url, { credentials: 'include', method: 'GET', cache: 'no-store', redirect: 'manual' })
    .then((r) => ({ ok: r.ok, status: r.status, redirecionou: r.type === 'opaqueredirect' }))
    .catch(() => ({ ok: false, status: 0, redirecionou: false }));
  if (contexto && !/^\\/pjekz$/i.test(contexto)) {
    const r = await pedir(location.origin + contexto + '/seam/resource/rest/api/sincronia/sessao');
    if (r.ok) return r;
  }
  const r = await pedir(location.href);
  // Redirecionou: para onde? Seguindo sem ler o conteúdo (no-cors), o destino no próprio site
  // mostra o endereço final e o destino em outro site (o SSO) volta como resposta opaca. Se nem
  // isso responder (rede caiu no meio), não dá para saber, e nada se afirma sobre a sessão.
  if (r.redirecionou) {
    const d = await fetch(location.href, { credentials: 'include', method: 'GET', cache: 'no-store', redirect: 'follow', mode: 'no-cors' })
      .then((s) => ({ opaca: s.type === 'opaque', url: s.url }))
      .catch(() => null);
    r.destino = !d ? 'desconhecido' : d.opaca ? 'fora' : /login\\.seam|\\/auth\\/realms\\/|\\/login(\\/|\\?|#|$)/i.test(d.url) ? 'login' : 'outro';
  }
  return r;
})()`

// O servidor respondeu que não há mais sessão: pediu autenticação (401) ou mandou para a tela de
// login ou para o SSO. Falha de rede, erro do servidor e redirecionamento para outra página do
// próprio sistema não dizem nada sobre a sessão: marcar "expirada" à toa pararia a renovação de
// uma sessão que ainda vale.
const sessaoPerdida = (r) =>
  !!r && (r.status === 401 || (r.redirecionou === true && (r.destino === 'login' || r.destino === 'fora')))

// Resolve com 'renovada', 'perdida' ou 'falhou' (não deu para saber: rede fora, erro do servidor,
// redirecionamento para outra página do sistema).
async function renovar(aba) {
  if (aba.wc.isDestroyed()) return 'falhou'
  try {
    const r = await aba.wc.executeJavaScript(CODIGO_MANTER, false)
    if (sessaoPerdida(r)) return 'perdida'
    // Só a resposta normal conta como renovação. Redirecionamento para outra página do próprio
    // sistema não diz nem que a sessão caiu nem que foi renovada: fica como estava.
    if (r && r.ok && !r.redirecionou) {
      renovado(aba)
      return 'renovada'
    }
  } catch (erro) {
    console.warn('[sessao] falha ao manter a sessão ativa:', erro.message)
  }
  return 'falhou'
}

const manterVivo = async (aba) => (await renovar(aba)) === 'renovada'

// Movimento de mouse sintético dentro da aba: a página enxerga como presença do usuário. É o
// que segura o PJe 2 (pjekz), que encerra a sessão por inatividade no próprio front-end e
// renova o token sozinho enquanto vê atividade; nos PJe 1.x afasta o aviso de expiração da
// própria página. Funciona com a aba em segundo plano.
// O movimento enviado pelo navegador (sendInputEvent) só chega à página que está à vista. Aba em
// segundo plano, janela minimizada ou coberta por outra não o recebem, e é justamente aí que a
// pessoa não está mexendo: nesses casos o mesmo movimento é disparado dentro da página.
const CODIGO_PRESENCA = `(() => {
  if (document.visibilityState === 'visible') return false;
  // No elemento raiz e com deslocamento, como um movimento de verdade: quem observa a página pode
  // olhar o alvo do evento ou descartar movimento sem deslocamento.
  for (const [x, y, dx, dy] of [[8, 8, 1, 1], [14, 11, 6, 3]]) {
    document.documentElement.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, movementX: dx, movementY: dy
    }));
  }
  return true;
})()`

function simularPresenca(aba) {
  const wc = aba.wc
  if (wc.isDestroyed()) return
  try {
    aba.sintetico = Date.now()
    wc.sendInputEvent({ type: 'mouseMove', x: 8, y: 8 })
    wc.sendInputEvent({ type: 'mouseMove', x: 14, y: 11 })
    wc.executeJavaScript(CODIGO_PRESENCA, false).catch(() => {})
  } catch (erro) {
    console.warn('[sessao] falha ao simular presença:', erro.message)
  }
}

function limiteHoras() {
  const v = Number(store && store.get('sessaoLimiteHoras', LIMITE_PADRAO_HORAS))
  return LIMITES_HORAS.includes(v) ? v : LIMITE_PADRAO_HORAS
}

function definirLimiteHoras(valor) {
  const v = Number(valor)
  if (!LIMITES_HORAS.includes(v)) throw new Error('Limite de sessão inválido')
  if (store) store.set('sessaoLimiteHoras', v)
  return v
}

function manterTodas() {
  const agora = Date.now()
  const horas = limiteHoras()
  for (const aba of abas.values()) {
    if (!aba.autenticada || aba.expirada || aba.wc.isDestroyed()) continue
    if (horas && agora - aba.ultimaReal > horas * 3600000) {
      if (!aba.presencaEsgotada) {
        aba.presencaEsgotada = true
        console.info(`[sessao] ${aba.host}: ${horas} h sem uso real; a renovação automática parou nesta aba.`)
      }
      continue
    }
    // Limite aumentado em Configurações: a aba volta a ser renovada se a sessão ainda vale.
    aba.presencaEsgotada = false
    // Quem acabou de mexer na aba já foi visto pela página: o movimento sintético por cima do
    // uso real só atrapalharia (fecha um menu aberto, acende uma dica).
    if (agora - aba.ultimaReal >= USO_RECENTE_MS) simularPresenca(aba)
    if (aba.autoRenova) continue
    // A renovação que o servidor recusa marca a aba como expirada na hora, e a faixa aparece: sem
    // isso a pessoa só descobriria ao enviar um formulário numa sessão que já caiu.
    renovar(aba).then((resultado) => {
      if (resultado === 'perdida') aba.expirada = true
      avaliar(aba)
    })
  }
}

function manterAtivo() {
  return !!store && store.get('sessaoManterAtivo', true) !== false
}

function definirManterAtivo(ligado) {
  const valor = !!ligado
  if (store) store.set('sessaoManterAtivo', valor)
  clearInterval(timerManter)
  timerManter = valor ? setInterval(manterTodas, MANTER_ATIVO_MS) : null
  return valor
}

// ---- configuração ---------------------------------------------------------------------------

function configurar(deps) {
  JanelaPJe = deps.JanelaPJe
  store = deps.store

  ipcMain.on('sessao:atividade', (evento, dados) => {
    const r = dadosDoRemetente(evento)
    if (!r) return
    const aba = registrarAba(r.wc)
    atualizarEstado(aba, r.u, dados)
    const real = Date.now() - aba.sintetico > JANELA_SINTETICO_MS
    if (real) {
      aba.ultimaReal = Date.now()
      aba.presencaEsgotada = false
    }
    // O movimento sintético do "manter ativo" não é uso: no PJe 1.x quem renova a sessão é a
    // requisição ao servidor (renovar), e só o sucesso dela zera o relógio. Contar o movimento
    // como atividade escondia a faixa de uma sessão que o servidor já tinha encerrado.
    if (!real && !aba.autoRenova) {
      avaliar(aba)
      return
    }
    // Mouse e teclado não chegam ao servidor: o usuário voltou durante o aviso, então a
    // sessão é renovada de fato.
    if (faseDe(aba, Date.now()) === 'aviso') manterVivo(aba).then(() => avaliar(aba))
    // Depois de expirada, atividade não ressuscita a sessão: só fecha a faixa. A próxima
    // navegação (did-navigate) ou "Continuar conectado" bem-sucedido zera o estado.
    if (aba.expirada) aba.dispensada = 'expirada'
    else {
      const ts = Number(dados && dados.ts)
      renovado(aba, Number.isFinite(ts) && ts <= Date.now() + 5000 ? ts : Date.now())
    }
    avaliar(aba)
  })

  ipcMain.on('sessao:estado', (evento, dados) => {
    const r = dadosDoRemetente(evento)
    if (!r) return
    const aba = registrarAba(r.wc)
    atualizarEstado(aba, r.u, dados)
    avaliar(aba)
  })

  ipcMain.on('faixa-sessao:responder', async (evento, acao) => {
    let f = null
    for (const x of faixas.values()) if (x.view.webContents === evento.sender) f = x
    if (!f) return
    const aba = abas.get(f.wcId)
    if (!aba || aba.wc.isDestroyed()) {
      fecharFaixa(f.janela.id)
      return
    }
    if (acao === 'continuar') {
      enviarFaixa(f, { ...dadosDaFaixa(aba, 'aviso'), fase: 'renovando' })
      const ok = await manterVivo(aba)
      if (!ok) aba.expirada = true
      avaliar(aba)
    } else if (acao === 'recarregar') {
      fecharFaixa(f.janela.id)
      renovado(aba)
      aba.wc.reload()
    } else {
      aba.dispensada = f.fase
      fecharFaixa(f.janela.id)
    }
  })

  clearInterval(timer)
  timer = setInterval(tick, Math.max(1000, Math.min(TICK_MS, avisoMs() / 4)))
  definirManterAtivo(manterAtivo())
}

function fechar() {
  for (const id of [...faixas.keys()]) fecharFaixa(id)
}

module.exports = {
  configurar, fechar, manterAtivo, definirManterAtivo, limiteHoras, definirLimiteHoras, LIMITES_HORAS, sessaoPerdida,
  // Só para os testes.
  _manterTodas: manterTodas,
  _aba: (wc) => abas.get(wc.id)
}
