'use strict'

const { net } = require('electron')

// Chromium 156 (Electron 45): o bloqueio de páginas públicas acessando loopback é a
// Local Network Access (LocalNetworkAccessChecks*). Os nomes antigos de Private Network
// Access foram removidos do Chromium, mas são mantidos por serem inofensivos se ignorados.
// Desligar isso vale para todo site; a barreira que sobra é protegerRedeLocal(), abaixo.
const FEATURES_DESATIVADAS = [
  'LocalNetworkAccessChecks',
  'LocalNetworkAccessChecksWebSockets',
  'LocalNetworkAccessChecksWebTransport',
  'BlockInsecurePrivateNetworkRequests',
  'PrivateNetworkAccessSendPreflights',
  'PrivateNetworkAccessRespectPreflightResults',
]

const PERMISSOES_REDE_LOCAL = new Set(['local-network-access', 'local-network', 'loopback-network'])
const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'])

// Padrões (match patterns do Chromium) dos destinos locais filtrados em onBeforeRequest.
const PADROES_LOCAIS = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].flatMap((h) =>
  ['http', 'https', 'ws', 'wss'].map((p) => `${p}://${h}/*`)
)

// PJe Office / PJe Office Pro: http 8800 e https 8801. Shodõ: https 9000 (certificado autoassinado).
const SONDAS = [
  { url: 'http://127.0.0.1:8800/pjeOffice/', nome: 'PJe Office' },
  { url: 'https://127.0.0.1:8801/pjeOffice/', nome: 'PJe Office' },
  { url: 'https://127.0.0.1:9000/', nome: 'Shodõ' },
]
const TIMEOUT_MS = 1500

function aplicarFlags(app) {
  const existentes = app.commandLine.getSwitchValue('disable-features')
  const todas = new Set([...existentes.split(',').filter(Boolean), ...FEATURES_DESATIVADAS])
  app.commandLine.appendSwitch('disable-features', [...todas].join(','))
}

function configurar(session) {
  // Certificado autoassinado do PJe Office (8801) e do Shodõ (9000). A API não informa a
  // porta, então vale para qualquer porta do loopback; quem pode chegar lá é decidido em
  // protegerRedeLocal().
  session.setCertificateVerifyProc((request, callback) => {
    if (request.hostname === 'localhost' || request.hostname === '127.0.0.1') return callback(0)
    callback(-3)
  })
}

function ehJusBr(url) {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && (hostname === 'jus.br' || hostname.endsWith('.jus.br'))
  } catch {
    return false
  }
}

// Para o handler único de permissões do index.js: true = conceder; undefined = não é da conta deste módulo.
function permitir(permission, url) {
  if (!PERMISSOES_REDE_LOCAL.has(permission)) return undefined
  return ehJusBr(url) || undefined
}

function ehHostLocal(hostname) {
  return HOSTS_LOCAIS.has(String(hostname || '').toLowerCase())
}

// ---- proteção dos assinadores locais ---------------------------------------------------------

// Páginas que podem falar com os assinadores locais: https de *.jus.br, as páginas internas
// pje:// e a própria rede local. about:blank e vazio ficam de fora: um popup about:blank aberto
// por um site qualquer roda script com a origem desse site.
function origemConfiavel(url) {
  const s = String(url || '')
  if (!s) return false
  if (s.startsWith('pje://') || s.startsWith('devtools://')) return true
  try {
    const u = new URL(s)
    return ehHostLocal(u.hostname) || ehJusBr(s)
  } catch {
    return false
  }
}

function origemDaRequisicao(detalhes) {
  try {
    const frame = detalhes.frame
    if (frame && !frame.isDestroyed?.() && frame.url) return frame.url
  } catch {
    /* frame já descartado */
  }
  return detalhes.referrer || ''
}

function requisicaoLocalPermitida(detalhes) {
  let destino
  try {
    destino = new URL(detalhes.url)
  } catch {
    return true
  }
  if (!ehHostLocal(destino.hostname)) return true
  // Sem webContents: requisição do próprio app (sondas de status, atualização de dados).
  if (detalhes.webContentsId == null) return true
  return origemConfiavel(origemDaRequisicao(detalhes))
}

// As features LocalNetworkAccess* ficam desligadas para todo site (aplicarFlags); sem isto,
// qualquer página aberta no navegador alcançaria o PJe Office em 127.0.0.1:8800. A sessão
// aceita um único ouvinte de onBeforeRequest: chamar depois de criar as extensões.
function protegerRedeLocal(session) {
  const avisados = new Set()
  const ouvinte = (detalhes, callback) => {
    const ok = requisicaoLocalPermitida(detalhes)
    if (!ok) {
      const origem = origemDaRequisicao(detalhes) || '(sem origem)'
      if (!avisados.has(origem)) {
        avisados.add(origem)
        console.warn(`[rede local] bloqueado acesso a ${detalhes.url} a partir de ${origem}`)
      }
    }
    callback({ cancel: !ok })
  }
  try {
    session.webRequest.onBeforeRequest({ urls: PADROES_LOCAIS }, ouvinte)
  } catch (erro) {
    console.warn('[rede local] filtro por padrão de URL recusado; filtrando todas as requisições:', erro.message)
    session.webRequest.onBeforeRequest(ouvinte)
  }
}

// ---- status -----------------------------------------------------------------------------------

async function sondar({ url, nome }) {
  const resp = await net.fetch(url, {
    method: 'GET',
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  let corpo = ''
  try {
    corpo = (await resp.text()).slice(0, 4096)
  } catch {}
  const cabecalhos = [...resp.headers].map(([k, v]) => `${k}: ${v}`).join('\n')
  const shodo = /shod[oõō]/i.test(corpo.normalize('NFC') + cabecalhos)
  return {
    pjeoffice: true,
    detalhe: `${shodo ? 'Shodõ' : nome} respondendo em ${new URL(url).host} (HTTP ${resp.status})`,
  }
}

async function status() {
  const tentativas = SONDAS.map((s) => sondar(s))
  try {
    return await Promise.any(tentativas)
  } catch {
    return {
      pjeoffice: false,
      detalhe: 'Nenhum assinador encontrado (PJe Office em 127.0.0.1:8800/8801 ou Shodõ em 127.0.0.1:9000).',
    }
  }
}

module.exports = {
  aplicarFlags,
  configurar,
  permitir,
  protegerRedeLocal,
  status,
  ehHostLocal,
  // Exportados para testes.
  _origemConfiavel: origemConfiavel,
  _requisicaoLocalPermitida: requisicaoLocalPermitida,
}
