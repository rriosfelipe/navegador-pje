'use strict'

// Impressão. O Electron não tem a visualização de impressão do Chrome: window.print() abre direto
// a caixa do Windows, sem "Salvar como PDF". Aqui o navegador pergunta antes: salvar em PDF
// (printToPDF, sem passar por impressora) ou imprimir (caixa do Windows).
//
// Quadro principal: src/preload/imprimir.js troca o window.print() e pergunta por IPC síncrono,
// como o Chrome, que segura o script da página até a impressão terminar. Assim "print(); close()"
// não fecha a janela antes da escolha. Para o PDF, o preload manda também um retrato do quadro
// (src/preload/retrato.js: HTML com estilos, campos e canvas, sem scripts), usado se a página
// fechar antes; aberta, ela sai pelo printToPDF da própria aba, mais fiel.
//
// Iframes (o PagTesouro da GRU, por exemplo): o preload não roda neles. O processo principal troca
// o window.print() de cada iframe http(s) quando o documento carrega; o pedido chega como uma
// mensagem de console marcada. O PDF sai do retrato do iframe, porque o printToPDF imprimiria a
// página inteira, e "Imprimir…" chama o print original do iframe.

const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { BrowserWindow, dialog, ipcMain, webFrameMain } = require('electron')
const downloads = require('./downloads')
const retratoDaPagina = require('../preload/retrato')

const LIMITE_RETRATO = 40 * 1024 * 1024
const MARCA = `navegador-pje:imprimir:${crypto.randomUUID()}`
const CHAVE = 'navegador-pje.print'
const TROCAR_PRINT = `(() => {
  const chave = Symbol.for(${JSON.stringify(CHAVE)});
  if (window[chave]) return;
  Object.defineProperty(window, chave, { value: window.print });
  const print = function print() { console.debug(${JSON.stringify(MARCA)}); };
  Object.defineProperty(window, 'print', { value: print, writable: true, configurable: true, enumerable: true });
})()`
const PRINT_ORIGINAL = `(() => { const o = window[Symbol.for(${JSON.stringify(CHAVE)})]; (o || window.print).call(window); })()`
const RETRATO = `(${retratoDaPagina.toString()})()`
const emEscolha = new Set() // webContents com a pergunta aberta

function janelaDe(wc) {
  try {
    return downloads.janelaPara(wc)
  } catch {
    return BrowserWindow.getFocusedWindow() || null
  }
}

// 'pdf', 'imprimir' ou null (cancelado).
async function escolher(wc, janela) {
  if (!wc || wc.isDestroyed() || emEscolha.has(wc.id)) return null
  emEscolha.add(wc.id)
  const id = wc.id
  try {
    const opcoes = {
      type: 'question',
      title: 'Imprimir',
      message: 'Imprimir esta página',
      detail: 'Salve em PDF ou envie para uma impressora.',
      buttons: ['Salvar como PDF', 'Imprimir…', 'Cancelar'],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    }
    const alvo = janela || janelaDe(wc)
    const { response } = alvo ? await dialog.showMessageBox(alvo, opcoes) : await dialog.showMessageBox(opcoes)
    return response === 0 ? 'pdf' : response === 1 ? 'imprimir' : null
  } finally {
    emEscolha.delete(id)
  }
}

// Ctrl+P e menu "Imprimir…": a aba inteira.
async function imprimir(wc, janela) {
  const escolha = await escolher(wc, janela)
  if (!escolha || wc.isDestroyed()) return
  if (escolha === 'pdf') downloads.salvarPdf(wc, janela)
  else wc.print({}, () => {})
}

// Abre o retrato numa janela oculta, sem JavaScript, na mesma sessão (imagens e estilos vêm com
// os cookies do site) e gera o PDF. O arquivo temporário sai logo depois.
async function pdfDoRetrato(sessao, html) {
  if (!html) throw new Error('A página fechou antes de gerar o PDF.')
  const arquivo = path.join(os.tmpdir(), `navegador-pje-impressao-${crypto.randomUUID()}.html`)
  await fs.promises.writeFile(arquivo, html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    webPreferences: { session: sessao, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadFile(arquivo)
    return await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true })
  } finally {
    if (!win.isDestroyed()) win.destroy()
    fs.promises.rm(arquivo, { force: true }).catch(() => {})
  }
}

function urlWeb(url) {
  return /^https?:/i.test(String(url || ''))
}

// Iframes de uma aba ou janela: troca o print() a cada documento e atende os pedidos.
function observar(wc) {
  const trocar = (quadro) => {
    if (!quadro || !quadro.parent || !urlWeb(quadro.url)) return
    quadro.executeJavaScript(TROCAR_PRINT).catch(() => {})
  }
  wc.on('frame-created', (_e, detalhes) => {
    const quadro = detalhes && detalhes.frame
    if (!quadro || !quadro.parent) return
    quadro.on('dom-ready', () => trocar(quadro))
  })
  // Navegação dentro de um iframe pode trocar o processo (e o objeto do quadro).
  wc.on('did-frame-navigate', (_e, _url, _codigo, _status, principal, processo, rota) => {
    if (principal) return
    let quadro = null
    try {
      quadro = webFrameMain.fromId(processo, rota)
    } catch {
      quadro = null
    }
    if (!quadro) return
    trocar(quadro)
    quadro.once('dom-ready', () => trocar(quadro))
  })
  wc.on('console-message', (detalhes) => {
    if (!detalhes || detalhes.message !== MARCA) return
    const quadro = detalhes.frame
    if (!quadro || !quadro.parent || !urlWeb(quadro.url)) return
    imprimirQuadro(wc, quadro).catch((erro) => console.warn('[impressão] iframe:', erro.message))
  })
}

async function imprimirQuadro(wc, quadro) {
  const janela = janelaDe(wc)
  const escolha = await escolher(wc, janela)
  if (!escolha || quadro.isDestroyed()) return
  if (escolha === 'imprimir') {
    await quadro.executeJavaScript(PRINT_ORIGINAL, true)
    return
  }
  const retrato = await quadro.executeJavaScript(RETRATO)
  if (!retrato || typeof retrato.html !== 'string' || retrato.html.length > LIMITE_RETRATO) {
    throw new Error('retrato do quadro indisponível')
  }
  const sessao = wc.session
  await downloads.salvarPdf(wc, janela, {
    titulo: String(retrato.titulo || '').slice(0, 200),
    url: quadro.url,
    gerar: () => pdfDoRetrato(sessao, retrato.html)
  })
}

function configurar() {
  // Pergunta síncrona: a página fica parada até a escolha, como no Chrome.
  ipcMain.on('pagina:imprimir', (evento) => {
    const wc = evento.sender
    const quadro = evento.senderFrame
    if (!quadro || !urlWeb(quadro.url)) {
      evento.returnValue = null
      return
    }
    escolher(wc).then(
      (escolha) => { evento.returnValue = escolha },
      () => { evento.returnValue = null }
    )
  })

  ipcMain.on('pagina:salvar-pdf', (evento, dados) => {
    const wc = evento.sender
    const quadro = evento.senderFrame
    if (!quadro || quadro !== wc.mainFrame || !urlWeb(quadro.url) || !dados || typeof dados.html !== 'string') return
    if (dados.html.length > LIMITE_RETRATO) {
      console.warn('[impressão] retrato grande demais:', dados.html.length)
      return
    }
    const sessao = wc.session
    const janela = janelaDe(wc)
    const titulo = String(dados.titulo || '').slice(0, 200)
    const url = quadro.url
    downloads.salvarPdf(wc, janela, {
      titulo,
      url,
      gerar: () =>
        !wc.isDestroyed() && wc.getURL() === url
          ? wc.printToPDF({ printBackground: true, preferCSSPageSize: true })
          : pdfDoRetrato(sessao, dados.html)
    }).catch((erro) => console.warn('[impressão] falha ao salvar o PDF:', erro.message))
  })
}

module.exports = { configurar, observar, imprimir, escolher }
