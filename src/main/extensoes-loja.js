'use strict'

// Extensões de assinatura digital baixadas da Chrome Web Store sob demanda. Não vêm no instalador:
// o código é dos fornecedores e não pode ser redistribuído com o app. Só as do CATALOGO; cada
// pacote só é aberto depois de conferida a assinatura CRX3 feita com a chave do autor (a mesma
// que dá o ID da extensão). O programa nativo de cada uma (instalado pelo fornecedor) é achado
// pelo native messaging da electron-chrome-extensions, nas mesmas chaves de registro do Chrome.

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const zlib = require('zlib')
const { app, dialog } = require('electron')
const store = require('./store')

const CATALOGO = [
  {
    id: 'acfifjfajpekbmhmjppnmmjgmhjkildl',
    nome: 'Certisign WebSigner',
    descricao:
      'Assinatura e login com certificado digital em sites que usam o WebSigner da Certisign ' +
      '(tecnologia Lacuna Web PKI). Precisa também do programa Certisign WebSigner instalado no computador.',
    // Página para onde os sites mandam quem não tem a extensão.
    paginaInstalacao: /^https:\/\/get\.websignerplugin\.com\//i
  }
]

const CHAVE_STORE = 'extensoesLoja'
const INTERVALO_ATUALIZACAO_MS = 24 * 3600000
const MAX_CRX = 30 * 1024 * 1024

let sessao = null
const perguntadas = new Set()

const doCatalogo = (id) => CATALOGO.find((e) => e.id === id) || null
const pastaBase = () => path.join(app.getPath('userData'), 'extensoes')
const pastaDe = (id) => path.join(pastaBase(), id)
const estado = () => store.get(CHAVE_STORE, {}) || {}
function gravarEstado(id, dados) {
  const atual = estado()
  if (dados === null) delete atual[id]
  else atual[id] = { ...(atual[id] || {}), ...dados }
  store.set(CHAVE_STORE, atual)
}

function versaoInstalada(id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pastaDe(id), 'manifest.json'), 'utf8')).version || null
  } catch {
    return null
  }
}

// ---- pacote CRX3 -----------------------------------------------------------------------------

// Leitor mínimo de protobuf: devolve [número do campo, bytes] dos campos de tamanho variável.
function camposProtobuf(buf) {
  const campos = []
  let i = 0
  const varint = () => {
    let valor = 0n
    let desloc = 0n
    let b
    do {
      if (i >= buf.length) throw new Error('protobuf truncado')
      b = buf[i++]
      valor |= BigInt(b & 0x7f) << desloc
      desloc += 7n
    } while (b & 0x80)
    return Number(valor)
  }
  while (i < buf.length) {
    const tag = varint()
    const tipo = tag & 7
    if (tipo === 2) {
      const tam = varint()
      if (i + tam > buf.length) throw new Error('protobuf truncado')
      campos.push([tag >> 3, buf.subarray(i, i + tam)])
      i += tam
    } else if (tipo === 0) varint()
    else if (tipo === 5) i += 4
    else if (tipo === 1) i += 8
    else throw new Error('protobuf inválido')
  }
  return campos
}

const idDaChave = (der) =>
  [...crypto.createHash('sha256').update(der).digest('hex').slice(0, 32)].map((h) => 'abcdefghijklmnop'[parseInt(h, 16)]).join('')

// Confere o pacote e devolve { zip, chave } (chave pública do autor em base64).
// CRX3: "Cr24", versão 3, tamanho do cabeçalho, CrxFileHeader (protobuf), ZIP. A assinatura
// cobre "CRX3 SignedData\0" + tamanho(signed_header_data) + signed_header_data + ZIP.
function abrirCrx(buf, id) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'Cr24') throw new Error('o arquivo baixado não é um pacote de extensão')
  if (buf.readUInt32LE(4) !== 3) throw new Error('formato de pacote não suportado')
  const tamCabecalho = buf.readUInt32LE(8)
  const cabecalho = buf.subarray(12, 12 + tamCabecalho)
  const zip = buf.subarray(12 + tamCabecalho)
  const campos = camposProtobuf(cabecalho)
  const dadosAssinados = (campos.find(([n]) => n === 10000) || [])[1]
  if (!dadosAssinados) throw new Error('pacote sem dados assinados')
  const crxId = (camposProtobuf(dadosAssinados).find(([n]) => n === 1) || [])[1]
  const prefixo = Buffer.from('CRX3 SignedData\x00', 'latin1')
  const tam = Buffer.alloc(4)
  tam.writeUInt32LE(dadosAssinados.length)
  const mensagem = Buffer.concat([prefixo, tam, dadosAssinados, zip])
  for (const [n, prova] of campos) {
    if (n !== 2) continue // sha256_with_rsa
    const p = camposProtobuf(prova)
    const chave = (p.find(([c]) => c === 1) || [])[1]
    const assinatura = (p.find(([c]) => c === 2) || [])[1]
    if (!chave || !assinatura || idDaChave(chave) !== id) continue
    if (crxId && crxId.toString('hex') !== crypto.createHash('sha256').update(chave).digest('hex').slice(0, 32)) continue
    const ok = crypto.verify('sha256', mensagem, { key: chave, format: 'der', type: 'spki' }, assinatura)
    if (!ok) throw new Error('assinatura do pacote não confere')
    return { zip, chave: chave.toString('base64') }
  }
  throw new Error('o pacote não foi assinado pelo autor da extensão')
}

// ---- ZIP (só leitura; métodos "store" e "deflate") --------------------------------------------

function extrairZip(zip, destino) {
  let fimCentral = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { fimCentral = i; break }
  }
  if (fimCentral < 0) throw new Error('pacote ZIP inválido')
  const total = zip.readUInt16LE(fimCentral + 10)
  let p = zip.readUInt32LE(fimCentral + 16)
  const raizDestino = path.resolve(destino)
  for (let k = 0; k < total; k++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('diretório do ZIP inválido')
    const metodo = zip.readUInt16LE(p + 10)
    const tamCompactado = zip.readUInt32LE(p + 20)
    const tamNome = zip.readUInt16LE(p + 28)
    const tamExtra = zip.readUInt16LE(p + 30)
    const tamComentario = zip.readUInt16LE(p + 32)
    const local = zip.readUInt32LE(p + 42)
    const nome = zip.toString('utf8', p + 46, p + 46 + tamNome)
    p += 46 + tamNome + tamExtra + tamComentario
    if (nome.endsWith('/')) continue
    const alvo = path.resolve(raizDestino, nome)
    if (!alvo.startsWith(raizDestino + path.sep)) throw new Error(`caminho inválido no pacote: ${nome}`)
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('entrada do ZIP inválida')
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const dados = zip.subarray(inicio, inicio + tamCompactado)
    let conteudo
    if (metodo === 0) conteudo = dados
    else if (metodo === 8) conteudo = zlib.inflateRawSync(dados)
    else throw new Error(`compressão não suportada no pacote (${metodo})`)
    fs.mkdirSync(path.dirname(alvo), { recursive: true })
    fs.writeFileSync(alvo, conteudo)
  }
}

// ---- download --------------------------------------------------------------------------------

const urlPacote = (id) =>
  `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${process.versions.chrome}` +
  `&acceptformat=crx3&x=id%3D${id}%26uc`

async function baixar(url) {
  const r = await sessao.fetch(url, { redirect: 'follow', cache: 'no-store' })
  if (!r.ok) throw new Error(`a loja respondeu HTTP ${r.status}`)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > MAX_CRX) throw new Error('pacote grande demais')
  return buf
}

// Baixa, confere e descompacta em <pasta>.novo; devolve a versão.
async function prepararPasta(id, url) {
  const { zip, chave } = abrirCrx(await baixar(url || urlPacote(id)), id)
  const novo = `${pastaDe(id)}.novo`
  fs.rmSync(novo, { recursive: true, force: true })
  fs.mkdirSync(novo, { recursive: true })
  extrairZip(zip, novo)
  const arqManifesto = path.join(novo, 'manifest.json')
  const manifesto = JSON.parse(fs.readFileSync(arqManifesto, 'utf8'))
  // A chave mantém o ID da loja (o programa nativo só aceita esse ID).
  if (!manifesto.key) {
    manifesto.key = chave
    fs.writeFileSync(arqManifesto, JSON.stringify(manifesto, null, 2))
  }
  return manifesto.version
}

function trocarPasta(id) {
  const novo = `${pastaDe(id)}.novo`
  if (!fs.existsSync(path.join(novo, 'manifest.json'))) return false
  fs.rmSync(pastaDe(id), { recursive: true, force: true })
  fs.renameSync(novo, pastaDe(id))
  return true
}

// ---- carregar / instalar / remover ------------------------------------------------------------

async function carregar(id) {
  const api = sessao.extensions || sessao
  const ext = await api.loadExtension(pastaDe(id), { allowFileAccess: true })
  console.info(`[extensões] ${ext.name} ${ext.version} carregada (${ext.id})`)
  if (ext.manifest && ext.manifest.background && ext.manifest.background.service_worker) {
    await sessao.serviceWorkers.startWorkerForScope(ext.url).catch(() => {})
  }
  return ext
}

function carregada(id) {
  const api = sessao && (sessao.extensions || sessao)
  try {
    return !!(api && api.getExtension(id))
  } catch {
    return false
  }
}

async function instalar(id) {
  const item = doCatalogo(id)
  if (!item) throw new Error('Extensão fora do catálogo')
  const versao = await prepararPasta(id)
  if (carregada(id)) {
    // Atualização com a extensão em uso: troca na próxima abertura.
    gravarEstado(id, { pendente: versao })
    return { id, versao, reiniciar: true }
  }
  trocarPasta(id)
  gravarEstado(id, { versao, instaladaEm: Date.now(), verificadaEm: Date.now(), pendente: null, removida: false })
  await carregar(id)
  return { id, versao, reiniciar: false }
}

async function remover(id) {
  if (!doCatalogo(id)) throw new Error('Extensão fora do catálogo')
  const api = sessao.extensions || sessao
  try {
    if (carregada(id)) api.removeExtension(id)
  } catch (erro) {
    console.warn('[extensões] removeExtension:', erro.message)
  }
  fs.rmSync(`${pastaDe(id)}.novo`, { recursive: true, force: true })
  try {
    fs.rmSync(pastaDe(id), { recursive: true, force: true })
  } catch (erro) {
    // Arquivo em uso: a pasta sai na próxima abertura.
    gravarEstado(id, { removerAoAbrir: true })
    console.warn('[extensões] pasta em uso, removida na próxima abertura:', erro.message)
  }
  gravarEstado(id, { removida: true, versao: null })
  return lista()
}

function lista() {
  return CATALOGO.map((e) => ({
    id: e.id,
    nome: e.nome,
    descricao: e.descricao,
    versao: versaoInstalada(e.id),
    carregada: carregada(e.id),
    pendente: (estado()[e.id] || {}).pendente || null
  }))
}

// Versão mais nova na loja? Uma vez por dia; a nova fica para a próxima abertura.
const maisNova = (a, b) => {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

async function verificarAtualizacao(id) {
  const atual = versaoInstalada(id)
  const reg = estado()[id] || {}
  if (!atual || Date.now() - (reg.verificadaEm || 0) < INTERVALO_ATUALIZACAO_MS) return
  try {
    const url =
      `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx3` +
      `&prodversion=${process.versions.chrome}&x=id%3D${id}%26v%3D${atual}%26uc`
    const r = await sessao.fetch(url, { cache: 'no-store' })
    const xml = r.ok ? await r.text() : ''
    gravarEstado(id, { verificadaEm: Date.now() })
    const m = /<updatecheck[^>]*codebase="([^"]+)"[^>]*version="([^"]+)"/i.exec(xml) ||
      /<updatecheck[^>]*version="([^"]+)"[^>]*codebase="([^"]+)"/i.exec(xml)
    if (!m) return
    const [codebase, versao] = m[0].indexOf('codebase') < m[0].indexOf('version') ? [m[1], m[2]] : [m[2], m[1]]
    if (!maisNova(versao, atual) || !/^https:\/\/[a-z0-9.-]+\.(google|googleusercontent|gvt1)\.com\//i.test(codebase)) return
    const nova = await prepararPasta(id, codebase.replace(/&amp;/g, '&'))
    gravarEstado(id, { pendente: nova })
    console.info(`[extensões] ${id}: versão ${nova} baixada; entra na próxima abertura`)
  } catch (erro) {
    console.warn(`[extensões] verificação de atualização de ${id}:`, erro.message)
  }
}

// Na abertura: aplica atualizações e remoções pendentes e carrega as instaladas.
async function configurar(s) {
  sessao = s
  for (const e of CATALOGO) {
    const reg = estado()[e.id] || {}
    try {
      if (reg.removerAoAbrir) {
        fs.rmSync(pastaDe(e.id), { recursive: true, force: true })
        gravarEstado(e.id, { removerAoAbrir: false })
      }
      if (reg.pendente && trocarPasta(e.id)) gravarEstado(e.id, { versao: reg.pendente, pendente: null })
      if (versaoInstalada(e.id)) await carregar(e.id)
    } catch (erro) {
      console.warn(`[extensões] falha ao carregar ${e.nome}:`, erro.message)
    }
  }
  setTimeout(() => CATALOGO.forEach((e) => verificarAtualizacao(e.id)), 60000).unref?.()
  instalarPadrao()
}

// Extensões que a marca traz de fábrica (marca.json, "extensoesPadrao"). Instaladas em segundo
// plano, sem perguntar, enquanto não estiverem instaladas, salvo se o usuário as removeu em
// Configurações. Sem internet, tenta de novo na próxima abertura.
function instalarPadrao() {
  const ids = require('./marca').extensoesPadrao.filter((id) => doCatalogo(id))
  for (const id of ids) {
    const reg = estado()[id] || {}
    if (reg.removida || versaoInstalada(id) || carregada(id)) continue
    instalar(id)
      .then((r) => console.info(`[extensões] ${doCatalogo(id).nome} ${r.versao} instalada (padrão da marca)`))
      .catch((erro) => console.warn(`[extensões] instalação automática de ${id}:`, erro.message))
  }
}

// Página de instalação de uma extensão do catálogo aberta numa aba (o site mandou para lá porque
// não achou a extensão): oferece instalar no navegador e recarrega a página.
function observar(wc, janelaDe) {
  wc.on('did-navigate', async (_e, url) => {
    const item = CATALOGO.find((e) => e.paginaInstalacao.test(String(url || '')))
    if (!item || !sessao || carregada(item.id) || perguntadas.has(item.id)) return
    perguntadas.add(item.id)
    const janela = janelaDe(wc)
    const opcoes = {
      type: 'question',
      title: item.nome,
      message: `Instalar o ${item.nome} no Navegador PJe?`,
      detail:
        'O site pediu esta extensão. Ela é baixada da Chrome Web Store, conferida pela assinatura do ' +
        'fornecedor e passa a carregar em toda abertura. Dá para remover em Configurações.\n\n' +
        'O programa do fornecedor no computador continua necessário; se faltar, a própria página indica como instalar.',
      buttons: ['Instalar', 'Agora não'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    }
    const { response } = janela ? await dialog.showMessageBox(janela, opcoes) : await dialog.showMessageBox(opcoes)
    if (response !== 0) return
    try {
      await instalar(item.id)
      if (!wc.isDestroyed()) wc.reload()
    } catch (erro) {
      const aviso = { type: 'error', title: item.nome, message: 'Não foi possível instalar a extensão.', detail: erro.message, buttons: ['OK'], noLink: true }
      janela ? dialog.showMessageBox(janela, aviso) : dialog.showMessageBox(aviso)
    }
  })
}

module.exports = { configurar, observar, instalar, remover, lista, abrirCrx, extrairZip, CATALOGO }
