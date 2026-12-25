'use strict'

// Barreira dos assinadores locais (src/main/pjeoffice.js): o que conta como "esta máquina" e
// quem pode chegar lá.

const test = require('node:test')
const assert = require('node:assert/strict')
const pjeoffice = require('../src/main/pjeoffice')

const host = (url) => new URL(url).hostname
const semPlacas = () => false
const avaliar = (detalhes, env = {}, proprio = semPlacas) => pjeoffice._avaliarRequisicao(detalhes, env, proprio)
const frame = (origin, url = origin) => ({ origin, url, isDestroyed: () => false })

test('endereços que chegam à própria máquina', () => {
  const locais = [
    'http://localhost:8800/', 'http://LOCALHOST/', 'http://x.localhost:8800/', 'http://a.b.localhost/',
    'http://localhost.:8800/', 'http://127.0.0.1:8800/', 'http://127.0.0.2/', 'http://127.255.255.254/',
    'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://0.0.0.0/', 'http://0/',
    'http://[::1]:8800/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]:8800/',
    'http://[::ffff:7f00:1]/', 'http://[::ffff:127.9.9.9]/', 'wss://sub.localhost:9000/x',
  ]
  for (const url of locais) assert.equal(pjeoffice.ehHostLocal(host(url)), true, url)
  assert.equal(pjeoffice.ehHostLocal('::ffff:127.0.0.1'), true)
})

test('endereços que não são a própria máquina', () => {
  const externos = [
    'https://pje.trt15.jus.br/', 'http://localhost.exemplo.com/', 'http://notlocalhost/', 'http://128.0.0.1/',
    'http://12.7.0.1/', 'http://192.168.0.10/', 'http://[2001:db8::1]/', 'http://[::ffff:8.8.8.8]/', 'http://1270.0.0.1.exemplo.com/',
  ]
  for (const url of externos) assert.equal(pjeoffice.ehHostLocal(host(url)), false, url)
  assert.equal(pjeoffice.ehHostLocal(''), false)
  assert.equal(pjeoffice.ehHostLocal(null), false)
})

test('site qualquer não alcança a máquina local, por nenhum dos nomes', () => {
  const origem = frame('https://malvado.example')
  for (const url of ['http://127.0.0.1:8800/pjeOffice/', 'http://x.localhost:8800/', 'http://127.0.0.2:8800/',
    'https://[::ffff:127.0.0.1]:8801/', 'ws://localhost:8800/', 'http://0.0.0.0:8800/']) {
    assert.equal(avaliar({ url, webContentsId: 7, frame: origem }), 'nao', url)
  }
})

test('PJe, páginas internas e a própria rede local alcançam', () => {
  const url = 'http://127.0.0.1:8800/pjeOffice/requisicao/'
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('https://pje.trt15.jus.br') }), 'sim')
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('pje://inicio', 'pje://inicio/') }), 'sim')
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('http://localhost:3000') }), 'sim')
})

test('about:blank vale pela origem herdada', () => {
  const url = 'http://127.0.0.1:8800/'
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('https://pje.trt15.jus.br', 'about:blank') }), 'sim')
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('https://malvado.example', 'about:blank') }), 'nao')
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('null', 'about:blank') }), 'nao')
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('null', 'data:text/html,x') }), 'nao')
})

test('sem página por trás (worker de serviço, requisição do app): vale o referrer', () => {
  const url = 'http://127.0.0.1:8800/'
  assert.equal(avaliar({ url }), 'nao')
  assert.equal(avaliar({ url, referrer: 'https://malvado.example/sw.js' }), 'nao')
  assert.equal(avaliar({ url, referrer: 'https://pje.trt15.jus.br/pjekz/' }), 'sim')
  // Só em teste o próprio app fala com a máquina local, e nunca uma página identificada.
  assert.equal(avaliar({ url }, { PJE_REDE_LOCAL_TESTE: '1' }), 'sim')
  assert.equal(avaliar({ url, referrer: 'https://malvado.example/' }, { PJE_REDE_LOCAL_TESTE: '1' }), 'nao')
  assert.equal(avaliar({ url, webContentsId: 7, frame: frame('https://malvado.example') }, { PJE_REDE_LOCAL_TESTE: '1' }), 'nao')
})

test('nome de fora: de página confiável passa; das demais, quem decide é o DNS', () => {
  assert.equal(avaliar({ url: 'https://exemplo.com/x', webContentsId: 7, frame: frame('https://pje.trt15.jus.br') }), 'sim')
  assert.equal(avaliar({ url: 'https://aponta-para-casa.example:8801/', webContentsId: 7, frame: frame('https://malvado.example') }), 'resolver')
  assert.equal(avaliar({ url: 'https://pje.trt15.jus.br/', webContentsId: 7, frame: frame('null', '') }), 'resolver')
  // IP de fora não tem o que resolver.
  assert.equal(avaliar({ url: 'http://93.184.216.34/', webContentsId: 7, frame: frame('https://malvado.example') }), 'sim')
})

test('o que não é requisição de rede não é barrado', () => {
  for (const url of ['data:text/plain,x', 'blob:https://malvado.example/1', 'pje://inicio/', 'chrome-extension://abc/x.js', 'nada']) {
    assert.equal(avaliar({ url, webContentsId: 7, frame: frame('https://malvado.example') }), 'sim', url)
  }
})

test('origem confiável não se engana com nome parecido', () => {
  const confiavel = pjeoffice._origemConfiavel
  assert.equal(confiavel('https://pje.trt15.jus.br'), true)
  assert.equal(confiavel('http://pje.trt15.jus.br'), false)
  assert.equal(confiavel('https://jus.br.malvado.example'), false)
  assert.equal(confiavel('https://malvadojus.br'), false)
  assert.equal(confiavel('about:blank'), false)
  assert.equal(confiavel(''), false)
})

test('vale quem mandou navegar, não a página que estava na aba', () => {
  // Um site abre uma página do Judiciário e depois manda essa aba para a máquina local.
  const aba = frame('https://www.cnj.jus.br')
  const pedido = { url: 'http://127.0.0.1:8800/pjeOffice/requisicao/', webContentsId: 7, frame: aba, resourceType: 'mainFrame' }
  assert.equal(avaliar({ ...pedido, initiatorOrigin: 'https://malvado.example' }), 'nao')
  assert.equal(avaliar({ ...pedido, initiatorOrigin: 'null' }), 'nao')
  // O contrário: o PJe pede dentro de um quadro cuja página anterior era de outro site.
  assert.equal(avaliar({ ...pedido, frame: frame('https://malvado.example'), initiatorOrigin: 'https://pje.trt15.jus.br' }), 'sim')
  // Sem iniciador (barra de endereço, recarregar): vale a página da aba.
  assert.equal(avaliar(pedido), 'sim')
})

test('os endereços das placas de rede desta máquina também são locais', () => {
  const proprio = (h) => h === '192.168.0.10' || h === '[fe80::1]'
  const site = { webContentsId: 7, frame: frame('https://malvado.example') }
  assert.equal(avaliar({ ...site, url: 'http://192.168.0.10:8800/' }, {}, proprio), 'nao')
  assert.equal(avaliar({ ...site, url: 'http://[fe80::1]:8800/' }, {}, proprio), 'nao')
  assert.equal(avaliar({ ...site, url: 'http://192.168.0.11:8800/' }, {}, proprio), 'sim')
  assert.equal(avaliar({ url: 'http://192.168.0.10:8800/', webContentsId: 7, frame: frame('https://pje.trt15.jus.br') }, {}, proprio), 'sim')
})
