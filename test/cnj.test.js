'use strict'

// Vetores da regra única de número CNJ. A fonte é o contrato do Cronos
// (Cronos/referencias/integracao/contratos/cnj.md, versão 1.0): cnj-vetores.json é cópia do
// arquivo de lá e não se edita aqui; mudança na regra começa no Cronos.
// Os números são sintéticos.

const test = require('node:test')
const assert = require('node:assert')
const { converterCnj, extrairCnjs } = require('../src/main/cnj')
const vetores = require('./cnj-vetores.json')

test('converter: todos os vetores', () => {
  assert.strictEqual(vetores.converter.length, 21)
  for (const v of vetores.converter) assert.strictEqual(converterCnj(v.entrada), v.saida, v.nota)
})

test('extrair: todos os vetores', () => {
  assert.strictEqual(vetores.extrair.length, 14)
  for (const v of vetores.extrair) assert.deepStrictEqual(extrairCnjs(v.texto), v.cnjs, v.nota)
})
