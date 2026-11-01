'use strict'

const fs = require('fs')
const path = require('path')
const { EventEmitter } = require('events')
const { app, shell } = require('electron')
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

function pastaDestino() {
  const pasta = path.join(app.getPath('downloads'), 'PJe')
  fs.mkdirSync(pasta, { recursive: true })
  return pasta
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

function aoBaixar(event, item) {
  carregar()
  const caminho = caminhoUnico(pastaDestino(), nomeSeguro(item.getFilename()))
  item.setSavePath(caminho)

  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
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

  item.on('updated', (_e, estado) => {
    registro.recebidos = item.getReceivedBytes()
    registro.total = item.getTotalBytes()
    registro.pausado = item.isPaused()
    registro.estado = estado === 'interrupted' ? 'interrompido' : 'progresso'
    agendarEmissao()
  })

  item.once('done', (_e, estado) => {
    ativos.delete(id)
    reservados.delete(caminho.toLowerCase())
    registro.recebidos = item.getReceivedBytes()
    registro.total = item.getTotalBytes() || registro.recebidos
    registro.pausado = false
    registro.fim = Date.now()
    registro.estado = estado === 'completed' ? 'concluido' : estado === 'cancelled' ? 'cancelado' : 'interrompido'
    if (registro.estado === 'concluido') persistir()
    agendarEmissao(true)
  })

  agendarEmissao(true)
}

function configurar(session) {
  carregar()
  if (sessoesConfiguradas.has(session)) return
  sessoesConfiguradas.add(session)
  session.on('will-download', aoBaixar)
}

async function acao(id, nome) {
  carregar()
  const registro = itens.find((d) => d.id === id)
  if (!registro) return false
  const item = ativos.get(id)

  switch (nome) {
    case 'abrir': {
      if (!fs.existsSync(registro.caminho)) return false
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
  on: (evento, cb) => eventos.on(evento, cb),
  off: (evento, cb) => eventos.off(evento, cb),
  EventEmitter: eventos,
}
