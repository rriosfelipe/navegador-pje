'use strict'

// Barra de endereço (src/main/window.js): número de processo digitado nunca vira busca na
// internet. Números sintéticos, os mesmos de test/cnj-vetores.json. O electron é um substituto.

const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('module')

const oco = new Proxy(function () {}, { get: (_alvo, nome) => (nome === 'then' ? undefined : oco), apply: () => oco, construct: () => oco })
const carregar = Module._load
Module._load = function (pedido, ...resto) {
  return pedido === 'electron' ? oco : carregar.call(this, pedido, ...resto)
}
const { resolverEndereco, processoDigitado } = require('../src/main/window')
Module._load = carregar

test('processo da Justiça do Trabalho abre a consulta do próprio tribunal', () => {
  const p = processoDigitado('0000123-45.2026.5.15.0001')
  assert.equal(p.numero, '0000123-45.2026.5.15.0001')
  assert.equal(p.url, 'https://pje.trt15.jus.br/consultaprocessual/detalhe-processo/0000123-45.2026.5.15.0001')
  assert.equal(resolverEndereco(' 0000123-45.2026.5.15.0001 '), p.url)
  // Só os algarismos também valem.
  assert.equal(resolverEndereco('00001234520265150001'), p.url)
})

test('processo de outro ramo não tem endereço e não vai para o buscador', () => {
  const p = processoDigitado('4567890-16.2023.8.26.0100')
  assert.equal(p.url, null)
  assert.match(p.ramo, /Estados/)
  assert.equal(resolverEndereco('4567890-16.2023.8.26.0100'), null)
})

test('o que não é número de processo segue como antes', () => {
  // Dígito verificador errado: não é processo, vira busca como qualquer texto.
  assert.equal(processoDigitado('0000123-46.2026.5.15.0001'), null)
  assert.match(resolverEndereco('0000123-46.2026.5.15.0001'), /^https:\/\/www\.google\.com\/search\?q=/)
  assert.equal(resolverEndereco('pje.trt15.jus.br'), 'https://pje.trt15.jus.br/')
  assert.match(resolverEndereco('recurso ordinário prazo'), /^https:\/\/www\.google\.com\/search\?q=/)
})

test('número colado com rótulo ou pontuação também não vai para o buscador', () => {
  const url = 'https://pje.trt15.jus.br/consultaprocessual/detalhe-processo/0000123-45.2026.5.15.0001'
  assert.equal(resolverEndereco('processo 0000123-45.2026.5.15.0001'), url)
  assert.equal(resolverEndereco('Processo nº: 0000123-45.2026.5.15.0001.'), url)
  assert.equal(resolverEndereco('0000123-45.2026.5.15.0001.'), url)
  assert.equal(resolverEndereco('autos 4567890-16.2023.8.26.0100 (TJSP)'), null)
  // Endereço que traz um número de processo continua sendo endereço.
  const pagina = 'https://pje.trt15.jus.br/consultaprocessual/detalhe-processo/0000123-45.2026.5.15.0001/1'
  assert.equal(processoDigitado(pagina), null)
  assert.equal(resolverEndereco(pagina), pagina)
  assert.equal(processoDigitado('exemplo.jus.br/busca?n=0000123-45.2026.5.15.0001'), null)
})
