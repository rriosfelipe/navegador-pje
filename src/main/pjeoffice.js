'use strict'

const os = require('os')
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
const PROTOCOLOS_REDE = new Set(['http:', 'https:', 'ws:', 'wss:'])
// Requisições do próprio app (sem página por trás) à máquina local só existem em testes.
const VARIAVEL_TESTE = 'PJE_REDE_LOCAL_TESTE'
const VALIDADE_INTERFACES_MS = 10000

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

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

// Tudo o que chega à própria máquina, e não só os nomes mais comuns: localhost e *.localhost,
// 127.0.0.0/8, 0.0.0.0/8, ::1, :: e os endereços IPv4 escritos dentro de um IPv6 (::ffff:7f00:1).
// O hostname vem de new URL(), que já converte 2130706433, 0x7f.1 e 127.1 em 127.0.0.1.
function ehHostLocal(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!h) return false
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  const v4 = IPV4.exec(h)
  if (v4) return v4[1] === '127' || v4[1] === '0'
  if (!h.includes(':')) return false
  if (h === '::1' || h === '::') return true
  const mapeado = /^::ffff:([0-9a-f]{1,4}):[0-9a-f]{1,4}$/.exec(h)
  if (mapeado) {
    const primeiro = parseInt(mapeado[1], 16) >> 8
    return primeiro === 127 || primeiro === 0
  }
  const pontuado = /^::ffff:(\d{1,3})\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.exec(h)
  return !!pontuado && (pontuado[1] === '127' || pontuado[1] === '0')
}

// Os endereços das placas de rede desta máquina também são "esta máquina": um assinador que
// escute em todas as interfaces responde por eles.
let interfaces = { ate: 0, enderecos: new Set() }
function enderecoProprio(hostname) {
  const agora = Date.now()
  if (interfaces.ate < agora) {
    const enderecos = new Set()
    try {
      for (const lista of Object.values(os.networkInterfaces())) {
        for (const i of lista || []) enderecos.add(String(i.address).toLowerCase().replace(/%.*$/, ''))
      }
    } catch {
      /* sem acesso às interfaces: valem só os endereços de loopback */
    }
    interfaces = { ate: agora + VALIDADE_INTERFACES_MS, enderecos }
  }
  return interfaces.enderecos.has(String(hostname || '').toLowerCase().replace(/^\[|\]$/g, ''))
}

function ehIp(hostname) {
  const h = String(hostname || '')
  return IPV4.test(h) || h.includes(':')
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

// Quem pede. O Chromium informa a origem de quem iniciou a requisição (initiatorOrigin), que a
// página não controla: é a do documento que pediu um recurso, a de quem mandou navegar um frame
// (e não a da página que estava nele), a do worker. 'null' é origem opaca. Só as requisições
// que o próprio navegador começa (barra de endereço, recarregar) vêm sem ela; aí vale a origem
// do frame e, por último, o referrer.
function origemDaRequisicao(detalhes) {
  if (typeof detalhes.initiatorOrigin === 'string' && detalhes.initiatorOrigin) return detalhes.initiatorOrigin
  try {
    const frame = detalhes.frame
    if (frame && !frame.isDestroyed?.()) {
      const origem = frame.origin
      if (origem && origem !== 'null') return origem
      if (frame.url) return frame.url
    }
  } catch {
    /* frame já descartado */
  }
  return detalhes.referrer || ''
}

// 'sim', 'nao' ou 'resolver': o nome não é da máquina local, mas um site pode apontar o próprio
// domínio para 127.0.0.1; nesse caso quem decide é o endereço que o DNS devolver.
function avaliarRequisicao(detalhes, env = process.env, proprio = enderecoProprio) {
  let destino
  try {
    destino = new URL(detalhes.url)
  } catch {
    return 'sim'
  }
  if (!PROTOCOLOS_REDE.has(destino.protocol)) return 'sim'
  const origem = origemDaRequisicao(detalhes)
  if (origemConfiavel(origem)) return 'sim'
  if (ehHostLocal(destino.hostname)) return !origem && env[VARIAVEL_TESTE] === '1' ? 'sim' : 'nao'
  if (proprio(destino.hostname)) return 'nao'
  return ehIp(destino.hostname) ? 'sim' : 'resolver'
}

function requisicaoLocalPermitida(detalhes, env, proprio) {
  return avaliarRequisicao(detalhes, env, proprio) !== 'nao'
}

// As features LocalNetworkAccess* ficam desligadas para todo site (aplicarFlags); sem isto,
// qualquer página aberta no navegador alcançaria o PJe Office em 127.0.0.1:8800. O ouvinte vê
// todas as requisições: um filtro por endereço só cobriria os nomes escritos nele. A sessão
// aceita um único ouvinte de onBeforeRequest: chamar depois de criar as extensões.
function protegerRedeLocal(session) {
  const avisados = new Set()
  const pendentes = new Map()

  // O nome aponta para esta máquina? Consulta a cada requisição (o cache de DNS do Chromium já
  // a barateia; guardar a resposta aqui deixaria passar um nome que mudasse de endereço logo
  // depois). Só as consultas em curso são compartilhadas. Se o nome não resolve, a requisição
  // também não sai. Por proxy não há o que conferir: quem conecta é o proxy, não esta máquina.
  const apontaParaAMaquina = (destino) => {
    const chave = `${destino.protocol}//${destino.hostname}`
    let consulta = pendentes.get(chave)
    if (!consulta) {
      consulta = Promise.resolve()
        .then(() => session.resolveProxy(destino.href))
        .then((proxy) => /\bDIRECT\b/i.test(String(proxy || 'DIRECT')), () => true)
        .then((direto) => (direto ? session.resolveHost(destino.hostname) : null))
        .then((x) => ((x && x.endpoints) || []).some((e) => ehHostLocal(e.address) || enderecoProprio(e.address)), () => false)
        .finally(() => pendentes.delete(chave))
      pendentes.set(chave, consulta)
    }
    return consulta
  }

  const ouvinte = (detalhes, callback) => {
    const responder = (ok) => {
      if (!ok) {
        const origem = origemDaRequisicao(detalhes) || '(sem origem)'
        if (!avisados.has(origem)) {
          if (avisados.size > 200) avisados.clear()
          avisados.add(origem)
          console.warn(`[rede local] bloqueado acesso a ${detalhes.url} a partir de ${origem}`)
        }
      }
      callback({ cancel: !ok })
    }
    let decisao
    try {
      decisao = avaliarRequisicao(detalhes)
    } catch (erro) {
      console.warn('[rede local] falha ao avaliar a requisição:', erro.message)
      decisao = 'nao'
    }
    if (decisao !== 'resolver') return responder(decisao === 'sim')
    apontaParaAMaquina(new URL(detalhes.url)).then((local) => responder(!local), () => responder(true))
  }
  session.webRequest.onBeforeRequest(ouvinte)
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
  _avaliarRequisicao: avaliarRequisicao,
}
