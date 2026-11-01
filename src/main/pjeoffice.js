'use strict'

const { net } = require('electron')

// Chromium 156 (Electron 45): o bloqueio de páginas públicas acessando loopback é a
// Local Network Access (LocalNetworkAccessChecks*). Os nomes antigos de Private Network
// Access foram removidos do Chromium, mas são mantidos por serem inofensivos se ignorados.
const FEATURES_DESATIVADAS = [
  'LocalNetworkAccessChecks',
  'LocalNetworkAccessChecksWebSockets',
  'LocalNetworkAccessChecksWebTransport',
  'BlockInsecurePrivateNetworkRequests',
  'PrivateNetworkAccessSendPreflights',
  'PrivateNetworkAccessRespectPreflightResults',
]

const PERMISSOES_REDE_LOCAL = new Set(['local-network-access', 'local-network', 'loopback-network'])
const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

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

module.exports = { aplicarFlags, configurar, permitir, status, ehHostLocal }
