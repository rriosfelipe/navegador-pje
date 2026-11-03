'use strict'

const fs = require('fs')
const path = require('path')

const DIR_EMBUTIDO = path.join(__dirname, '../../data')
const FONTE = 'https://www.pje.jus.br/navegador/data/'
const INTERVALO_MS = 24 * 60 * 60 * 1000

let dirUsuario = null
let listaEstados = null
let porUf = null
let porHost = null // host -> [entradas], uma por contexto (primeira parte do caminho)
let porChave = null // chave do grupo -> entrada
let indiceBusca = null

function semAcento(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

// A cópia baixada (userData/dados) tem prioridade sobre a que vem com o app.
function caminho(nome) {
  if (dirUsuario) {
    const baixado = path.join(dirUsuario, nome)
    if (fs.existsSync(baixado)) return baixado
  }
  return path.join(DIR_EMBUTIDO, nome)
}

function lerJson(nome) {
  return JSON.parse(fs.readFileSync(caminho(nome), 'utf8').replace(/^\uFEFF/, ''))
}

function hostDe(link) {
  try {
    return new URL(link).hostname.toLowerCase()
  } catch {
    return null
  }
}

// Primeira parte do caminho: "primeirograu" em https://pje.trt15.jus.br/primeirograu/login.seam.
function contextoDe(link) {
  try {
    const parte = new URL(link).pathname.split('/').filter(Boolean)[0]
    return parte ? parte.toLowerCase() : ''
  } catch {
    return ''
  }
}

// Vários tribunais dividem o mesmo host e só se distinguem pelo caminho (TRT: /primeirograu e
// /segundograu; TJs: /pje1grau e /pje2grau). Nesses hosts a chave do grupo inclui o contexto;
// nos demais, continua sendo só o host.
function indexar(estadosLidos, tribunaisLidos) {
  listaEstados = estadosLidos.map(({ Sigla, Nome }) => ({ Sigla, Nome }))
  porUf = tribunaisLidos
  porHost = new Map()
  porChave = new Map()
  indiceBusca = []
  for (const [uf, lista] of Object.entries(porUf)) {
    for (const t of lista) {
      const host = hostDe(t.Link)
      if (host) {
        const contexto = contextoDe(t.Link)
        const doHost = porHost.get(host) || []
        if (!doHost.some((e) => e.contexto === contexto)) {
          doHost.push({ host, contexto, label: t.Apelido, nome: t.Nome, uf, link: t.Link })
        }
        porHost.set(host, doHost)
      }
      indiceBusca.push({ texto: semAcento(`${t.Nome} ${t.Apelido} ${uf}`), item: { ...t, uf } })
    }
  }
  for (const [host, doHost] of porHost) {
    for (const e of doHost) {
      e.key = doHost.length > 1 ? `${host}/${e.contexto}` : host
      porChave.set(e.key, e)
    }
  }
}

function carregar() {
  if (porUf) return
  try {
    indexar(lerJson('estados.json'), lerJson('tribunais.json'))
  } catch (erro) {
    console.warn('[tribunais] cópia baixada ilegível; usando a lista que vem com o app:', erro.message)
    const embutido = (n) => JSON.parse(fs.readFileSync(path.join(DIR_EMBUTIDO, n), 'utf8').replace(/^\uFEFF/, ''))
    indexar(embutido('estados.json'), embutido('tribunais.json'))
  }
}

function estados() {
  carregar()
  return listaEstados.map((e) => ({ ...e }))
}

function tribunais() {
  carregar()
  return porUf
}

// Aceita a chave de um grupo ("pje.trt15.jus.br/segundograu") ou um host; para um host com
// vários tribunais, devolve o primeiro da lista do CNJ.
function resolverHost(chaveOuHost) {
  if (!chaveOuHost) return null
  carregar()
  const k = String(chaveOuHost).toLowerCase()
  const t = porChave.get(k) || (porHost.get(k) || [])[0]
  return t ? { ...t } : null
}

// Tribunal de uma URL. Num host compartilhado, o caminho decide; se o caminho não for de nenhum
// tribunal da lista (p.ex. /pjekz, a interface nova do PJe, comum aos dois graus), devolve o
// primeiro com `ambiguo: true` e as chaves possíveis em `candidatos`, para quem chama manter o
// grupo que a aba já tinha.
function resolverUrl(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    carregar()
    const doHost = porHost.get(u.hostname.toLowerCase())
    if (!doHost) return null
    if (doHost.length === 1) return { ...doHost[0] }
    const exato = doHost.find((e) => e.contexto === contextoDe(u.href))
    if (exato) return { ...exato }
    return { ...doHost[0], ambiguo: true, candidatos: doHost.map((e) => e.key) }
  } catch {
    return null
  }
}

// Todos os termos precisam aparecer (em qualquer ordem) em Nome, Apelido ou UF.
function buscar(texto) {
  carregar()
  const termos = semAcento(texto).split(/\s+/).filter(Boolean)
  if (!termos.length) return []
  return indiceBusca
    .filter(({ texto: alvo }) => termos.every((termo) => alvo.includes(termo)))
    .map(({ item }) => ({ ...item }))
}

// ---- atualização automática -------------------------------------------------------------------

function linkValido(link) {
  try {
    const u = new URL(String(link).trim())
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

function validar(estadosNovos, tribunaisNovos) {
  if (!Array.isArray(estadosNovos) || estadosNovos.length < 20) throw new Error('estados.json incompleto')
  if (!estadosNovos.every((e) => e && typeof e.Sigla === 'string' && typeof e.Nome === 'string')) {
    throw new Error('estados.json com item inválido')
  }
  if (!tribunaisNovos || typeof tribunaisNovos !== 'object' || Array.isArray(tribunaisNovos)) {
    throw new Error('tribunais.json não é um objeto')
  }
  let total = 0
  for (const lista of Object.values(tribunaisNovos)) {
    if (!Array.isArray(lista)) throw new Error('tribunais.json com UF inválida')
    if (!lista.every((t) => t && linkValido(t.Link) && typeof t.Apelido === 'string')) {
      throw new Error('tribunais.json com tribunal inválido')
    }
    total += lista.length
  }
  // Uma lista muito menor que a atual indica resposta truncada ou alterada; melhor não trocar.
  const atual = porUf ? Object.values(porUf).reduce((n, l) => n + l.length, 0) : 0
  if (total < 50 || total < atual * 0.7) throw new Error(`tribunais.json com ${total} tribunais (atual: ${atual})`)
  return total
}

async function baixar(fetcher, nome) {
  const resposta = await fetcher(new URL(nome, FONTE).href, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(30000)
  })
  if (!resposta.ok) throw new Error(`${nome}: HTTP ${resposta.status}`)
  return JSON.parse((await resposta.text()).replace(/^\uFEFF/, ''))
}

function gravar(nome, dados) {
  const destino = path.join(dirUsuario, nome)
  fs.writeFileSync(`${destino}.tmp`, JSON.stringify(dados, null, 2), 'utf8')
  fs.renameSync(`${destino}.tmp`, destino)
}

async function atualizar({ fetcher, store }) {
  const [estadosNovos, tribunaisNovos] = await Promise.all([baixar(fetcher, 'estados.json'), baixar(fetcher, 'tribunais.json')])
  carregar()
  const total = validar(estadosNovos, tribunaisNovos)
  fs.mkdirSync(dirUsuario, { recursive: true })
  gravar('estados.json', estadosNovos)
  gravar('tribunais.json', tribunaisNovos)
  indexar(estadosNovos, tribunaisNovos)
  store.set('tribunaisAtualizados', Date.now())
  console.info(`[tribunais] lista atualizada: ${total} tribunais`)
}

// Verifica uma vez por dia, alguns segundos depois de abrir, sem atrasar o início do app.
function agendarAtualizacao({ userData, fetcher, store }) {
  dirUsuario = path.join(userData, 'dados')
  porUf = null
  const tentar = () => {
    const ultima = Number(store.get('tribunaisAtualizados', 0)) || 0
    if (Date.now() - ultima < INTERVALO_MS) return
    atualizar({ fetcher, store }).catch((erro) => console.warn('[tribunais] atualização falhou; mantida a lista atual:', erro.message))
  }
  setTimeout(tentar, 15000)
  setInterval(tentar, 6 * 60 * 60 * 1000).unref()
}

// Pasta de onde o protocolo pje://data/ deve servir os arquivos.
function arquivoDados(nome) {
  return caminho(nome)
}

module.exports = { carregar, estados, tribunais, resolverHost, resolverUrl, buscar, agendarAtualizacao, arquivoDados }
