'use strict'

// Renovação da sessão (src/main/sessao.js): quando a resposta do servidor quer dizer que a sessão
// caiu. Marcar "expirada" à toa pararia a renovação de uma sessão que ainda vale.

const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('module')

const oco = new Proxy(function () {}, { get: (_alvo, nome) => (nome === 'then' ? undefined : oco), apply: () => oco, construct: () => oco })
const carregar = Module._load
Module._load = function (pedido, ...resto) {
  return pedido === 'electron' ? oco : carregar.call(this, pedido, ...resto)
}
const { sessaoPerdida } = require('../src/main/sessao')
Module._load = carregar

test('sessão perdida: 401, ou redirecionamento para o login ou para o SSO', () => {
  assert.equal(sessaoPerdida({ ok: false, status: 401, redirecionou: false }), true)
  assert.equal(sessaoPerdida({ ok: false, status: 0, redirecionou: true, destino: 'login' }), true)
  assert.equal(sessaoPerdida({ ok: false, status: 0, redirecionou: true, destino: 'fora' }), true)
})

test('não dá para afirmar: rede fora, erro do servidor, outra página do sistema, acesso negado', () => {
  assert.equal(sessaoPerdida({ ok: true, status: 200, redirecionou: false }), false)
  assert.equal(sessaoPerdida({ ok: false, status: 0, redirecionou: false }), false)
  assert.equal(sessaoPerdida({ ok: false, status: 500, redirecionou: false }), false)
  assert.equal(sessaoPerdida({ ok: false, status: 403, redirecionou: false }), false)
  assert.equal(sessaoPerdida({ ok: false, status: 0, redirecionou: true, destino: 'outro' }), false)
  assert.equal(sessaoPerdida({ ok: false, status: 0, redirecionou: true }), false)
  // Redirecionou e a rede caiu antes de se saber para onde.
  assert.equal(sessaoPerdida({ ok: false, status: 0, redirecionou: true, destino: 'desconhecido' }), false)
  assert.equal(sessaoPerdida(null), false)
})
