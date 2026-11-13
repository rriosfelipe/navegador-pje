'use strict'

// Localizar na página (Ctrl+F): uma barrinha sobre o canto superior direito da página, numa
// WebContentsView por janela (aba do navegador ou janela aberta por um site). A busca é a do
// próprio Chromium (findInPage), com a contagem do evento found-in-page.
//   Enter / F3: próxima · Shift+Enter / Shift+F3: anterior · Esc: fecha

const path = require('path')
const { ipcMain, WebContentsView } = require('electron')

const RAIZ = path.join(__dirname, '..', '..')
const HTML = path.join(RAIZ, 'src', 'renderer', 'dialogs', 'busca.html')
const PRELOAD = path.join(RAIZ, 'src', 'preload', 'busca.js')
const LARGURA = 372
const ALTURA = 56
const MARGEM = 12

const barras = new Map() // janela (BrowserWindow) -> barra
const ultimoTexto = new Map() // janela.id -> último texto procurado

function posicionar(b) {
  if (b.janela.isDestroyed()) return
  const [largura] = b.janela.getContentSize()
  const w = Math.min(LARGURA, Math.max(0, largura - 2 * MARGEM))
  b.view.setBounds({ x: Math.max(0, largura - w - MARGEM), y: b.topo(), width: w, height: ALTURA })
}

function enviar(b, canal, dados) {
  if (b.pronta && !b.view.webContents.isDestroyed()) b.view.webContents.send(canal, dados)
}

function soltarAlvo(b, manterSelecao = true) {
  const alvo = b.alvo
  if (!alvo) return
  b.alvo = null
  if (alvo.isDestroyed()) return
  alvo.off('found-in-page', b.aoResultado)
  alvo.off('did-start-navigation', b.aoNavegar)
  alvo.off('destroyed', b.aoDestruir)
  alvo.stopFindInPage(manterSelecao ? 'keepSelection' : 'clearSelection')
}

function prenderAlvo(b, alvo) {
  if (b.alvo === alvo) return
  soltarAlvo(b)
  b.alvo = alvo
  b.texto = ''
  alvo.on('found-in-page', b.aoResultado)
  alvo.on('did-start-navigation', b.aoNavegar)
  alvo.once('destroyed', b.aoDestruir)
}

function fechar(janela, devolverFoco = true) {
  const b = barras.get(janela)
  if (!b) return
  barras.delete(janela)
  const alvo = b.alvo
  soltarAlvo(b)
  try {
    janela.off('resize', b.reposicionar)
    if (!janela.isDestroyed()) janela.contentView.removeChildView(b.view)
  } catch {
    /* janela fechando */
  }
  if (!b.view.webContents.isDestroyed()) b.view.webContents.close()
  if (devolverFoco && alvo && !alvo.isDestroyed()) alvo.focus()
}

// topo: () => y do topo da página na janela (abaixo da barra de ferramentas, ou 0 num popup).
function abrir(janela, alvo, topo = () => 0) {
  if (!janela || janela.isDestroyed() || !alvo || alvo.isDestroyed()) return
  let b = barras.get(janela)
  if (b) {
    b.topo = topo
    prenderAlvo(b, alvo)
    // Volta para cima das outras views (uma aba nova entra por cima).
    janela.contentView.removeChildView(b.view)
    janela.contentView.addChildView(b.view)
    posicionar(b)
    b.view.webContents.focus()
    enviar(b, 'busca:focar', { texto: ultimoTexto.get(janela.id) || '' })
    return
  }

  const view = new WebContentsView({
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  view.setBackgroundColor('#00000000')
  b = { view, janela, alvo: null, topo, pronta: false, texto: '' }
  b.reposicionar = () => posicionar(b)
  b.aoResultado = (_e, r) => {
    if (!r) return
    enviar(b, 'busca:resultado', { atual: r.activeMatchOrdinal || 0, total: r.matches || 0, final: !!r.finalUpdate })
  }
  b.aoNavegar = (detalhes) => {
    if (detalhes && detalhes.isMainFrame && !detalhes.isSameDocument) {
      b.texto = ''
      enviar(b, 'busca:resultado', { atual: 0, total: 0, final: true, limpar: true })
    }
  }
  b.aoDestruir = () => fechar(janela, false)
  barras.set(janela, b)
  prenderAlvo(b, alvo)
  janela.contentView.addChildView(view)
  posicionar(b)
  janela.on('resize', b.reposicionar)
  janela.once('closed', () => {
    barras.delete(janela)
    ultimoTexto.delete(janela.id)
  })
  view.webContents.once('did-finish-load', () => {
    if (barras.get(janela) !== b) return
    b.pronta = true
    view.webContents.focus()
    enviar(b, 'busca:focar', { texto: ultimoTexto.get(janela.id) || '' })
  })
  view.webContents.loadFile(HTML, { query: { marca: require('./marca').id } }).catch(() => fechar(janela))
}

// F3 / Shift+F3 com a barra aberta (ou com um texto já procurado nesta janela).
function proxima(janela, alvo, topo, avancar = true) {
  const b = barras.get(janela)
  if (!b || !b.alvo || b.alvo.isDestroyed()) {
    abrir(janela, alvo, topo)
    return
  }
  procurar(b, b.texto || ultimoTexto.get(janela.id) || '', avancar)
}

function procurar(b, texto, avancar) {
  const alvo = b.alvo
  if (!alvo || alvo.isDestroyed()) return
  texto = String(texto || '').slice(0, 500)
  if (!texto) {
    b.texto = ''
    alvo.stopFindInPage('clearSelection')
    enviar(b, 'busca:resultado', { atual: 0, total: 0, final: true })
    return
  }
  const novo = texto !== b.texto
  b.texto = texto
  ultimoTexto.set(b.janela.id, texto)
  alvo.findInPage(texto, { forward: avancar !== false, findNext: novo, matchCase: false })
}

function barraDe(sender) {
  for (const b of barras.values()) if (b.view.webContents === sender) return b
  return null
}

function configurar() {
  ipcMain.on('busca:procurar', (evento, texto, avancar) => {
    const b = barraDe(evento.sender)
    if (b) procurar(b, texto, avancar)
  })
  ipcMain.on('busca:fechar', (evento) => {
    const b = barraDe(evento.sender)
    if (b) fechar(b.janela)
  })
}

const aberta = (janela) => barras.has(janela)

module.exports = { configurar, abrir, fechar, proxima, aberta }
