'use strict'

// Liga o cofre de senhas às abas: captura do login, bolha "Salvar senha?" e preenchimento.

const path = require('path')
const { ipcMain, WebContentsView } = require('electron')
const senhas = require('./senhas')

const RAIZ = path.join(__dirname, '..', '..')
const BOLHA_HTML = path.join(RAIZ, 'src', 'renderer', 'dialogs', 'senha.html')
const BOLHA_PRELOAD = path.join(RAIZ, 'src', 'preload', 'bolha.js')
const LARGURA = 380
const ALTURA = 230
// Se o login não navega (AJAX), a bolha aparece mesmo assim depois deste tempo.
const ESPERA_SEM_NAVEGACAO_MS = 3500

const pendentes = new Map() // webContents.id -> { origem, usuario, senha, atualizar, timer }
let bolha = null // { view, janela, wcId, dados }

function origemDoRemetente(evento) {
  const frame = evento.senderFrame
  return frame ? senhas.origemDe(frame.url) : null
}

function fecharBolha() {
  if (!bolha) return
  const { view, janela } = bolha
  bolha = null
  try {
    janela.window.off('resize', reposicionar)
    if (!janela.window.isDestroyed()) janela.window.contentView.removeChildView(view)
  } catch {
    /* janela fechando */
  }
  if (!view.webContents.isDestroyed()) view.webContents.close()
}

function reposicionar() {
  if (!bolha || bolha.janela.window.isDestroyed()) return
  const [largura] = bolha.janela.window.getContentSize()
  bolha.view.setBounds({ x: Math.max(0, largura - LARGURA - 24), y: 76, width: LARGURA, height: ALTURA })
}

function mostrarBolha(JanelaPJe, wc, dados) {
  const janela = JanelaPJe.deWebContents(wc)
  if (!janela || janela.window.isDestroyed()) return
  fecharBolha()
  const view = new WebContentsView({
    webPreferences: { preload: BOLHA_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  view.setBackgroundColor('#00000000')
  bolha = { view, janela, wcId: wc.id, dados }
  janela.window.contentView.addChildView(view)
  reposicionar()
  janela.window.on('resize', reposicionar)
  view.webContents.once('did-finish-load', () => {
    if (bolha && bolha.view === view) {
      view.webContents.send('bolha-senha:dados', { host: new URL(dados.origem).host, usuario: dados.usuario, atualizar: dados.atualizar })
      view.webContents.focus()
    }
  })
  view.webContents.loadFile(BOLHA_HTML).catch(() => fecharBolha())
}

function exibirPendente(JanelaPJe, wc) {
  const p = pendentes.get(wc.id)
  if (!p) return
  clearTimeout(p.timer)
  pendentes.delete(wc.id)
  if (!wc.isDestroyed()) mostrarBolha(JanelaPJe, wc, p)
}

function configurar({ JanelaPJe }) {
  senhas.disponivel().then((ok) => {
    if (!ok) console.warn('[senhas] criptografia do sistema indisponível; o gerenciador de senhas fica desligado.')
  })

  ipcMain.on('senhas:capturado', async (evento, dados) => {
    const wc = evento.sender
    if (!JanelaPJe.abaDeWebContents(wc)) return
    const origem = origemDoRemetente(evento)
    const usuario = String((dados && dados.usuario) || '').trim().slice(0, 256)
    const senha = String((dados && dados.senha) || '')
    if (!origem || !usuario || !senha || senha.length > 1024 || senhas.ehNunca(origem)) return

    // O envio do formulário navega logo em seguida; a escuta precisa existir antes de qualquer await.
    let navegou = false
    wc.once('did-navigate', () => {
      navegou = true
      setTimeout(() => exibirPendente(JanelaPJe, wc), 300)
    })

    if (!(await senhas.disponivel())) return
    const sit = await senhas.situacao(origem, usuario, senha)
    if (sit === 'igual' || wc.isDestroyed()) return

    const anterior = pendentes.get(wc.id)
    if (anterior) clearTimeout(anterior.timer)
    const p = { origem, usuario, senha, atualizar: sit === 'diferente' }
    p.timer = setTimeout(() => exibirPendente(JanelaPJe, wc), navegou ? 300 : ESPERA_SEM_NAVEGACAO_MS)
    pendentes.set(wc.id, p)
    wc.once('destroyed', () => {
      const x = pendentes.get(wc.id)
      if (x) clearTimeout(x.timer)
      pendentes.delete(wc.id)
      if (bolha && bolha.wcId === wc.id) fecharBolha()
    })
  })

  ipcMain.handle('senhas:credenciais', (evento) => {
    if (!JanelaPJe.abaDeWebContents(evento.sender)) return []
    const origem = origemDoRemetente(evento)
    return origem ? senhas.credenciais(origem) : []
  })

  ipcMain.on('senhas:usado', (evento, id) => {
    if (JanelaPJe.abaDeWebContents(evento.sender)) senhas.marcarUso(String(id || ''))
  })

  ipcMain.on('bolha-senha:responder', async (evento, acao, usuarioEditado) => {
    if (!bolha || evento.sender !== bolha.view.webContents) return
    const { dados } = bolha
    fecharBolha()
    try {
      if (acao === 'salvar') {
        const usuario = String(usuarioEditado || dados.usuario).trim().slice(0, 256) || dados.usuario
        await senhas.salvar(dados.origem, usuario, dados.senha)
      } else if (acao === 'nunca') {
        senhas.adicionarNunca(dados.origem)
      }
    } catch (erro) {
      console.error('[senhas] falha ao salvar:', erro.message)
    }
  })
}

module.exports = { configurar, fecharBolha }
