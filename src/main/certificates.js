'use strict'

const path = require('path')
const { BrowserWindow, BaseWindow, ipcMain } = require('electron')

const HTML = path.join(__dirname, '../renderer/dialogs/certificado.html')
const PRELOAD = path.join(__dirname, '../preload/dialog.js')

let proximoId = 1

function hostDe(url) {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return String(url || '')
  }
}

function janelaPai(webContents) {
  if (!webContents || webContents.isDestroyed()) return BaseWindow.getFocusedWindow() || null
  return (
    BrowserWindow.fromWebContents(webContents) ||
    webContents.getOwnerBrowserWindow?.() ||
    BaseWindow.getFocusedWindow() ||
    null
  )
}

function descrever(certificados) {
  return certificados.map((c, indice) => ({
    indice,
    titular: c.subjectName,
    emissor: c.issuerName,
    validoDe: c.validStart * 1000,
    validoAte: c.validExpiry * 1000,
    serial: c.serialNumber,
    fingerprint: c.fingerprint,
  }))
}

// Resolve com { indice: number|null, lembrar: boolean }; janela fechada equivale a cancelar.
function abrirDialogo(webContents, url, host, certificados) {
  return new Promise((resolve) => {
    const id = proximoId++
    const pai = janelaPai(webContents)
    const win = new BrowserWindow({
      width: 520,
      height: 420,
      parent: pai || undefined,
      modal: !!pai,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: 'Selecionar certificado digital',
      webPreferences: {
        preload: PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    win.removeMenu()

    let concluido = false
    const finalizar = (resposta) => {
      if (concluido) return
      concluido = true
      ipcMain.removeListener('cert-dialog:escolher', aoEscolher)
      resolve(resposta)
      if (!win.isDestroyed()) win.close()
    }

    const aoEscolher = (event, dados) => {
      if (win.isDestroyed() || event.sender !== win.webContents) return
      if (dados?.id != null && dados.id !== id) return
      const indice = Number.isInteger(dados?.indice) && dados.indice >= 0 && dados.indice < certificados.length
        ? dados.indice
        : null
      finalizar({ indice, lembrar: !!dados?.lembrar })
    }
    ipcMain.on('cert-dialog:escolher', aoEscolher)

    win.on('closed', () => finalizar({ indice: null, lembrar: false }))
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('cert-dialog:dados', { id, url, host, certificados: descrever(certificados) })
    })
    win.once('ready-to-show', () => win.show())

    win.loadFile(HTML, { query: { marca: require('./marca').id } }).catch((erro) => {
      console.error('[certificados] falha ao abrir o diálogo:', erro.message)
      finalizar({ indice: null, lembrar: false })
    })
  })
}

let guardado = null // store, depois de configurar()

const lembrados = () => (guardado && guardado.get('certificado', {})?.lembrar) || {}

// Sites com certificado lembrado, em ordem alfabética (página de Configurações).
const sitesLembrados = () => Object.keys(lembrados()).sort()

// Esquece o certificado lembrado de um site. Vale na próxima vez que o site pedir o certificado:
// uma conexão já aberta com ele continua com o certificado em uso até o navegador reabrir.
function esquecer(host) {
  if (!guardado) return
  const atual = guardado.get('certificado', {}) || {}
  const lembrar = { ...(atual.lembrar || {}) }
  if (!Object.prototype.hasOwnProperty.call(lembrar, host)) return
  delete lembrar[host]
  guardado.set('certificado', { ...atual, lembrar })
}

function configurar(app, store) {
  guardado = store
  // Pedidos simultâneos do mesmo host (várias abas/frames) compartilham um único diálogo.
  const pendentes = new Map()

  const lembrar = (host, fingerprint) => {
    const atual = store.get('certificado', {}) || {}
    store.set('certificado', { ...atual, lembrar: { ...(atual.lembrar || {}), [host]: fingerprint } })
  }

  app.on('select-client-certificate', (event, webContents, url, list, callback) => {
    event.preventDefault()

    if (!list || list.length === 0) {
      callback()
      return
    }

    const host = hostDe(url)
    const preferido = lembrados()[host]
    if (preferido) {
      const cert = list.find((c) => c.fingerprint === preferido)
      if (cert) {
        callback(cert)
        return
      }
    }

    const fila = pendentes.get(host)
    if (fila) {
      fila.push({ list, callback })
      return
    }

    const aguardando = [{ list, callback }]
    pendentes.set(host, aguardando)

    abrirDialogo(webContents, url, host, list).then(({ indice, lembrar: deveLembrar }) => {
      pendentes.delete(host)
      const escolhido = indice == null ? null : list[indice]
      if (escolhido && deveLembrar) lembrar(host, escolhido.fingerprint)

      for (const pedido of aguardando) {
        const cert = escolhido && pedido.list.find((c) => c.fingerprint === escolhido.fingerprint)
        try {
          if (cert) pedido.callback(cert)
          else pedido.callback()
        } catch (erro) {
          console.warn('[certificados] callback já utilizado:', erro.message)
        }
      }
    })
  })
}

module.exports = { configurar, sitesLembrados, esquecer }
