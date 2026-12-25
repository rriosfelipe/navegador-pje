'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')
const { app, shell, dialog, BrowserWindow } = require('electron')
const store = require('./store')

const MAX_ITENS = 100
const THROTTLE_MS = 250
const CHAVE_STORE = 'downloads'

const eventos = new EventEmitter()
const itens = []
const ativos = new Map()
const sessoesConfiguradas = new WeakSet()
const reservados = new Set()

let carregado = false
let timerEmissao = null
let ultimaEmissao = 0

// O que fazer ao baixar: salvar direto na pasta, perguntar onde salvar, ou perguntar se abre ou salva.
const ACOES = ['salvar', 'perguntar-local', 'perguntar']
// Tipos que o navegador pode abrir sozinho. Programas, instaladores e scripts ficam de fora: abrir
// automaticamente um arquivo baixado é o jeito clássico de um site executar código na máquina.
const EXTENSOES_ABRIVEIS = new Set([
  '.pdf', '.txt', '.rtf', '.csv', '.xml', '.json',
  '.doc', '.docx', '.odt', '.xls', '.xlsx', '.ods', '.ppt', '.pptx', '.odp',
  '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tif', '.tiff', '.webp',
  '.mp3', '.mp4', '.wav', '.ogg', '.webm',
  '.zip', '.7z', '.rar', '.p7s', '.p7m'
])
const TEMP_IDADE_MAXIMA_MS = 3 * 24 * 60 * 60 * 1000

function pastaPadrao() {
  return path.join(app.getPath('downloads'), 'PJe')
}

function pastaConfigurada() {
  const p = store.get('downloadsPasta', null)
  return typeof p === 'string' && p && path.isAbsolute(p) ? p : null
}

// Pasta escolhida em Configurações; se ela sumiu (pendrive, rede), volta para a padrão.
function pastaDestino() {
  const escolhida = pastaConfigurada()
  if (escolhida) {
    try {
      fs.mkdirSync(escolhida, { recursive: true })
      return escolhida
    } catch (erro) {
      console.warn('[downloads] pasta escolhida indisponível, usando a padrão:', erro.message)
    }
  }
  const pasta = pastaPadrao()
  fs.mkdirSync(pasta, { recursive: true })
  return pasta
}

// Arquivos abertos sem salvar ficam aqui e são apagados depois de alguns dias.
function pastaTemporaria() {
  const pasta = path.join(os.tmpdir(), require('./marca').nome, 'abertos')
  fs.mkdirSync(pasta, { recursive: true })
  return pasta
}

function limparTemporarios() {
  try {
    const pasta = pastaTemporaria()
    const limite = Date.now() - TEMP_IDADE_MAXIMA_MS
    for (const nome of fs.readdirSync(pasta)) {
      const arquivo = path.join(pasta, nome)
      try {
        if (fs.statSync(arquivo).mtimeMs < limite) fs.rmSync(arquivo, { force: true })
      } catch {}
    }
  } catch (erro) {
    console.warn('[downloads] limpeza da pasta temporária:', erro.message)
  }
}

function acaoAoBaixar() {
  const a = store.get('downloadsAcao', 'salvar')
  return ACOES.includes(a) ? a : 'salvar'
}

function abrirAoConcluir() {
  return store.get('downloadsAbrirAoConcluir', false) === true
}

function podeAbrirSozinho(arquivo) {
  return EXTENSOES_ABRIVEIS.has(path.extname(String(arquivo || '')).toLowerCase())
}

function opcoes() {
  return { pasta: pastaDestino(), pastaPadrao: !pastaConfigurada(), acao: acaoAoBaixar(), abrirAoConcluir: abrirAoConcluir() }
}

function definirAcao(valor) {
  if (!ACOES.includes(valor)) throw new Error('Ação de download inválida')
  store.set('downloadsAcao', valor)
}

function definirAbrirAoConcluir(valor) {
  store.set('downloadsAbrirAoConcluir', valor === true)
}

function janelaPara(webContents) {
  try {
    const w = webContents && BrowserWindow.fromWebContents(webContents)
    if (w && !w.isDestroyed()) return w
  } catch {}
  return BrowserWindow.getFocusedWindow() || null
}

const caixa = (janela, tipo, opcoesCaixa) =>
  janela ? dialog[tipo](janela, opcoesCaixa) : dialog[tipo](opcoesCaixa)

async function escolherPasta() {
  const r = await caixa(BrowserWindow.getFocusedWindow(), 'showOpenDialog', {
    title: 'Pasta dos downloads',
    defaultPath: pastaDestino(),
    buttonLabel: 'Usar esta pasta',
    properties: ['openDirectory', 'createDirectory']
  })
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return false
  store.set('downloadsPasta', r.filePaths[0])
  return true
}

function usarPastaPadrao() {
  store.set('downloadsPasta', null)
}

// Resolve com 'abrir', 'salvar', 'salvar-como' ou 'cancelar'.
async function perguntarAbrirOuSalvar(nome, webContents) {
  const abrivel = podeAbrirSozinho(nome)
  const acoes = abrivel ? ['abrir', 'salvar', 'salvar-como', 'cancelar'] : ['salvar', 'salvar-como', 'cancelar']
  const rotulos = { abrir: 'Abrir', salvar: 'Salvar', 'salvar-como': 'Salvar como…', cancelar: 'Cancelar' }
  try {
    const r = await caixa(janelaPara(webContents), 'showMessageBox', {
      type: 'question',
      title: 'Download',
      message: `O que fazer com "${nome}"?`,
      detail: abrivel
        ? 'Abrir mostra o arquivo sem guardá-lo na pasta de downloads; a cópia temporária é apagada depois de alguns dias.'
        : 'Este tipo de arquivo não é aberto pelo navegador, por segurança. Salve e abra você mesmo se confiar na origem.',
      buttons: acoes.map((a) => rotulos[a]),
      defaultId: 0,
      cancelId: acoes.length - 1,
      noLink: true
    })
    return acoes[r.response] || 'cancelar'
  } catch {
    return 'cancelar'
  }
}

// Extensão do nome original ('.pdf'), em minúsculas; '' se não houver.
const extensaoDe = (nome) => path.extname(String(nome || '')).toLowerCase()

// Filtro com a extensão do arquivo: a janela do Windows a mostra no tipo e a acrescenta
// quando a pessoa digita só o nome.
function filtrosPara(nome) {
  const ext = extensaoDe(nome).slice(1)
  return ext
    ? [{ name: `Arquivo ${ext.toUpperCase()}`, extensions: [ext] }, { name: 'Todos os arquivos', extensions: ['*'] }]
    : undefined
}

// Ao renomear, é fácil apagar o ".pdf" junto com o nome. Se o caminho escolhido não termina com a
// extensão original, ela volta (sem sobrescrever um arquivo que já exista com esse nome).
function comExtensao(caminho, nomeOriginal) {
  const ext = extensaoDe(nomeOriginal)
  if (!ext || !caminho || caminho.toLowerCase().endsWith(ext)) return caminho
  const completo = caminho.replace(/[. ]+$/, '') + ext
  if (!fs.existsSync(completo)) return completo
  const unico = caminhoUnico(path.dirname(completo), path.basename(completo))
  reservados.delete(unico.toLowerCase())
  return unico
}

async function escolherDestino(nome, webContents) {
  const r = await caixa(janelaPara(webContents), 'showSaveDialog', {
    title: 'Salvar download',
    defaultPath: path.join(pastaDestino(), nome),
    buttonLabel: 'Salvar',
    filters: filtrosPara(nome)
  })
  return r.canceled || !r.filePath ? null : comExtensao(r.filePath, nome)
}

// rename não atravessa unidades (pasta temporária em C:, downloads em outra unidade).
function mover(origem, destino) {
  try {
    fs.renameSync(origem, destino)
  } catch (erro) {
    if (erro.code !== 'EXDEV') throw erro
    fs.copyFileSync(origem, destino)
    fs.rmSync(origem, { force: true })
  }
}

function nomeSeguro(nome) {
  const limpo = String(nome || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  return limpo || 'download'
}

// Reserva o nome também em memória: dois downloads simultâneos do mesmo arquivo não colidem.
function caminhoUnico(pasta, nome) {
  const ext = path.extname(nome)
  const base = nome.slice(0, nome.length - ext.length)
  let candidato = path.join(pasta, nome)
  for (let n = 1; fs.existsSync(candidato) || reservados.has(candidato.toLowerCase()); n++) {
    candidato = path.join(pasta, `${base} (${n})${ext}`)
  }
  reservados.add(candidato.toLowerCase())
  return candidato
}

function carregar() {
  if (carregado) return
  carregado = true
  const salvos = store.get(CHAVE_STORE, [])
  if (!Array.isArray(salvos)) return
  for (const d of salvos) {
    if (d && d.id && d.caminho && fs.existsSync(d.caminho)) {
      itens.push({ ...d, estado: 'concluido', pausado: false })
    }
  }
  itens.splice(MAX_ITENS)
}

function persistir() {
  const concluidos = itens
    .filter((d) => d.estado === 'concluido')
    .slice(0, MAX_ITENS)
    .map(({ id, nome, caminho, url, recebidos, total, inicio, fim }) => ({
      id, nome, caminho, url, recebidos, total, estado: 'concluido', pausado: false, inicio, fim,
    }))
  store.set(CHAVE_STORE, concluidos)
}

function lista() {
  carregar()
  return itens.map((d) => ({ ...d }))
}

function emitir() {
  ultimaEmissao = Date.now()
  timerEmissao = null
  eventos.emit('atualizar', lista())
}

function agendarEmissao(imediato = false) {
  if (imediato) {
    clearTimeout(timerEmissao)
    emitir()
    return
  }
  if (timerEmissao) return
  const espera = Math.max(0, THROTTLE_MS - (Date.now() - ultimaEmissao))
  timerEmissao = setTimeout(emitir, espera)
}

function aparar() {
  while (itens.length > MAX_ITENS) {
    const idx = itens.findLastIndex((d) => d.estado !== 'progresso')
    if (idx < 0) break
    itens.splice(idx, 1)
  }
}

// URLs que "Salvar como PDF" mandou baixar: o download delas pergunta onde salvar.
const pedirLocal = new Set()

const novoId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

// A aba mostra um PDF no visualizador embutido (o frame da extensão de PDF do Chromium).
function mostraPdf(webContents) {
  try {
    return webContents.mainFrame.framesInSubtree.some((f) => String(f.url).startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'))
  } catch {
    return false
  }
}

// "Salvar como PDF" (Ctrl+S). O PDF sai do próprio Chromium (printToPDF, num processo à parte) e
// é gravado sem bloquear: imprimir para "Microsoft Print to PDF" ou outra impressora de PDF
// congela o app inteiro enquanto o driver grava o arquivo. Se a aba já mostra um PDF, salva o
// arquivo original em vez de uma impressão do visualizador.
// opcoes.gerar: () => Promise<Buffer> no lugar do printToPDF da aba (impressão pedida por um
// quadro da página, ver impressao.js); opcoes.titulo e opcoes.url: nome sugerido e origem.
async function salvarPdf(webContents, janela, opcoes = {}) {
  const gerar = typeof opcoes.gerar === 'function' ? opcoes.gerar : null
  if (!gerar && (!webContents || webContents.isDestroyed())) return false
  carregar()
  const url = opcoes.url || (webContents && !webContents.isDestroyed() ? webContents.getURL() : '')
  if (!gerar && mostraPdf(webContents) && /^(https?|file|blob|data):/i.test(url)) {
    pedirLocal.add(url)
    webContents.downloadURL(url)
    return true
  }
  const tituloBase = opcoes.titulo || (webContents && !webContents.isDestroyed() ? webContents.getTitle() : '') || 'pagina'
  const titulo = nomeSeguro(String(tituloBase).slice(0, 120)).replace(/\.pdf$/i, '')
  const r = await caixa(janela || janelaPara(webContents), 'showSaveDialog', {
    title: 'Salvar como PDF',
    defaultPath: path.join(pastaDestino(), `${titulo}.pdf`),
    buttonLabel: 'Salvar',
    filters: [{ name: 'Documento PDF', extensions: ['pdf'] }]
  })
  if (r.canceled || !r.filePath || (!gerar && webContents.isDestroyed())) return false
  const caminho = /\.pdf$/i.test(r.filePath) ? r.filePath : `${r.filePath}.pdf`
  const registro = {
    id: novoId(),
    nome: path.basename(caminho),
    caminho,
    url,
    recebidos: 0,
    total: 0,
    estado: 'progresso',
    pausado: false,
    inicio: Date.now(),
    fim: null,
  }
  itens.unshift(registro)
  aparar()
  agendarEmissao(true)
  try {
    const dados = gerar ? await gerar() : await webContents.printToPDF({ printBackground: true, preferCSSPageSize: true })
    await fs.promises.writeFile(caminho, dados)
    registro.recebidos = registro.total = dados.length
    registro.estado = 'concluido'
    persistir()
  } catch (erro) {
    registro.estado = 'interrompido'
    console.warn('[downloads] falha ao salvar o PDF:', erro.message)
    caixa(janela || janelaPara(webContents), 'showMessageBox', {
      type: 'error',
      title: 'Salvar como PDF',
      message: 'Não foi possível salvar o PDF.',
      detail: erro.message,
      buttons: ['OK'],
      noLink: true
    }).catch(() => {})
  }
  registro.fim = Date.now()
  agendarEmissao(true)
  if (registro.estado === 'concluido' && abrirAoConcluir()) {
    const erro = await shell.openPath(caminho)
    if (erro) console.warn('[downloads] não foi possível abrir:', erro)
  }
  return registro.estado === 'concluido'
}

function aoBaixar(event, item, webContents) {
  carregar()
  const nomeOriginal = nomeSeguro(item.getFilename())
  const cadeia = typeof item.getURLChain === 'function' ? item.getURLChain() : [item.getURL()]
  const modo = cadeia.some((u) => pedirLocal.delete(u)) ? 'perguntar-local' : acaoAoBaixar()
  // "perguntar": baixa numa pasta temporária enquanto a pessoa decide; o arquivo é movido depois.
  // "perguntar-local": o próprio Electron mostra a janela de salvar (setSaveDialogOptions).
  let reservado = null
  if (modo === 'perguntar') reservado = caminhoUnico(pastaTemporaria(), nomeOriginal)
  else if (modo === 'salvar') reservado = caminhoUnico(pastaDestino(), nomeOriginal)
  if (reservado) {
    item.setSavePath(reservado)
  } else {
    item.setSaveDialogOptions({
      title: 'Salvar download',
      defaultPath: path.join(pastaDestino(), nomeOriginal),
      buttonLabel: 'Salvar',
      filters: filtrosPara(nomeOriginal)
    })
  }
  const caminho = reservado || path.join(pastaDestino(), nomeOriginal)
  const decisao = modo === 'perguntar' ? perguntarAbrirOuSalvar(nomeOriginal, webContents) : Promise.resolve(null)

  const id = novoId()
  const registro = {
    id,
    nome: path.basename(caminho),
    caminho,
    url: item.getURL(),
    recebidos: 0,
    total: item.getTotalBytes(),
    estado: 'progresso',
    pausado: false,
    inicio: Date.now(),
    fim: null,
  }
  itens.unshift(registro)
  ativos.set(id, item)
  aparar()

  decisao.then((d) => {
    if (d === 'cancelar' && ativos.has(id)) item.cancel()
  })

  const caminhoEscolhido = () => {
    const escolhido = item.getSavePath()
    if (escolhido && escolhido !== registro.caminho) {
      registro.caminho = escolhido
      registro.nome = path.basename(escolhido)
    }
  }

  item.on('updated', (_e, estado) => {
    caminhoEscolhido()
    registro.recebidos = item.getReceivedBytes()
    registro.total = item.getTotalBytes()
    registro.pausado = item.isPaused()
    registro.estado = estado === 'interrupted' ? 'interrompido' : 'progresso'
    agendarEmissao()
  })

  item.once('done', async (_e, estado) => {
    ativos.delete(id)
    if (reservado) reservados.delete(reservado.toLowerCase())
    caminhoEscolhido()
    registro.recebidos = item.getReceivedBytes()
    registro.total = item.getTotalBytes() || registro.recebidos
    registro.pausado = false
    registro.fim = Date.now()
    registro.estado = estado === 'completed' ? 'concluido' : estado === 'cancelled' ? 'cancelado' : 'interrompido'

    let abrir = registro.estado === 'concluido' && abrirAoConcluir()
    if (registro.estado === 'concluido' && modo === 'perguntar') {
      agendarEmissao(true)
      const d = await decisao
      try {
        if (d === 'abrir') {
          registro.temporario = true
          abrir = true
        } else if (d === 'salvar' || d === 'salvar-como') {
          let destino = null
          if (d === 'salvar') {
            destino = caminhoUnico(pastaDestino(), nomeOriginal)
            reservados.delete(destino.toLowerCase())
          } else {
            destino = await escolherDestino(nomeOriginal, webContents)
          }
          if (destino) {
            mover(registro.caminho, destino)
            registro.caminho = destino
            registro.nome = path.basename(destino)
          } else {
            fs.rmSync(registro.caminho, { force: true })
            registro.estado = 'cancelado'
          }
        } else {
          fs.rmSync(registro.caminho, { force: true })
          registro.estado = 'cancelado'
        }
      } catch (erro) {
        console.warn('[downloads] falha ao guardar o arquivo:', erro.message)
        registro.estado = 'interrompido'
      }
    }
    // "Perguntar onde salvar": a janela é do Chromium; se o nome escolhido ficou sem a extensão,
    // o arquivo é renomeado depois de baixado.
    if (registro.estado === 'concluido' && modo === 'perguntar-local') {
      const certo = comExtensao(registro.caminho, nomeOriginal)
      if (certo !== registro.caminho) {
        try {
          mover(registro.caminho, certo)
          registro.caminho = certo
          registro.nome = path.basename(certo)
        } catch (erro) {
          console.warn('[downloads] não foi possível acrescentar a extensão:', erro.message)
        }
      }
    }
    if (registro.estado !== 'concluido') abrir = false

    if (registro.estado === 'concluido') persistir()
    agendarEmissao(true)
    if (abrir && podeAbrirSozinho(registro.caminho)) {
      const erro = await shell.openPath(registro.caminho)
      if (erro) console.warn('[downloads] não foi possível abrir:', erro)
    }
  })

  agendarEmissao(true)
}

function configurar(session) {
  carregar()
  limparTemporarios()
  if (sessoesConfiguradas.has(session)) return
  sessoesConfiguradas.add(session)
  session.on('will-download', aoBaixar)
}

// Programa, instalador ou script nunca abre com um clique só: um site consegue baixar um arquivo
// sem perguntar e trazer a pessoa até a lista de downloads. A pergunta é uma janela do sistema,
// que nenhuma página alcança, e a resposta padrão é só mostrar o arquivo na pasta.
async function confirmarAbrir(registro, janela) {
  let origem = ''
  try {
    origem = new URL(registro.url).host
  } catch {}
  const { response } = await caixa(janela, 'showMessageBox', {
    type: 'warning',
    title: 'Abrir arquivo',
    message: `"${registro.nome}" pode executar programas neste computador.`,
    detail: `${origem ? `Baixado de ${origem}. ` : ''}Abra só se você pediu este arquivo e confia em quem o enviou.`,
    buttons: ['Mostrar na pasta', 'Abrir mesmo assim', 'Cancelar'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  })
  if (response === 0) shell.showItemInFolder(registro.caminho)
  return response === 1
}

async function acao(id, nome, janela = null) {
  carregar()
  const registro = itens.find((d) => d.id === id)
  if (!registro) return false
  const item = ativos.get(id)

  switch (nome) {
    case 'abrir': {
      if (!fs.existsSync(registro.caminho)) return false
      if (!podeAbrirSozinho(registro.caminho) && !(await confirmarAbrir(registro, janela))) return false
      const erro = await shell.openPath(registro.caminho)
      return !erro
    }
    case 'mostrar':
      if (fs.existsSync(registro.caminho)) shell.showItemInFolder(registro.caminho)
      else shell.openPath(path.dirname(registro.caminho))
      return true
    case 'cancelar':
      if (!item) return false
      item.cancel()
      return true
    case 'pausar':
      if (!item || item.isPaused()) return false
      item.pause()
      registro.pausado = true
      agendarEmissao(true)
      return true
    case 'retomar':
      if (!item || !item.canResume()) return false
      item.resume()
      registro.pausado = false
      agendarEmissao(true)
      return true
    case 'remover': {
      if (item) item.cancel()
      const idx = itens.indexOf(registro)
      if (idx >= 0) itens.splice(idx, 1)
      if (registro.estado === 'concluido') persistir()
      agendarEmissao(true)
      return true
    }
    default:
      return false
  }
}

module.exports = {
  configurar,
  lista,
  acao,
  opcoes,
  definirAcao,
  definirAbrirAoConcluir,
  escolherPasta,
  usarPastaPadrao,
  salvarPdf,
  mostraPdf,
  janelaPara,
  comExtensao,
  filtrosPara,
  podeAbrirSozinho,
  on: (evento, cb) => eventos.on(evento, cb),
  off: (evento, cb) => eventos.off(evento, cb),
  EventEmitter: eventos,
}
