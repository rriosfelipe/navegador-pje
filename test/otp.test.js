'use strict'

// Código de verificação (src/main/otp.js): na primeira vez em cada site a pessoa confirma.
// O electron e o arquivo de preferências são trocados por substitutos.

const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('module')

const perguntas = []
let resposta = 0
let contas = []
let aoPerguntar = null
const guardado = {}

const substitutos = {
  electron: {
    dialog: {
      showMessageBox: async (...args) => {
        perguntas.push(args[args.length - 1])
        if (aoPerguntar) aoPerguntar()
        return { response: resposta }
      },
    },
    BrowserWindow: class {
      constructor() {
        this.webContents = { executeJavaScript: async () => ({ contas }) }
      }
      async loadURL() {}
      isDestroyed() {
        return false
      }
      destroy() {}
    },
  },
  './store': {
    get: (chave, padrao) => (chave in guardado ? structuredClone(guardado[chave]) : padrao),
    set: (chave, valor) => {
      guardado[chave] = structuredClone(valor)
    },
  },
}
const carregar = Module._load
Module._load = function (pedido, ...resto) {
  return Object.hasOwn(substitutos, pedido) ? substitutos[pedido] : carregar.call(this, pedido, ...resto)
}
const otp = require('../src/main/otp')
Module._load = carregar

otp.configurar({ extensions: { getAllExtensions: () => [{ name: 'Authenticator', path: '', url: 'chrome-extension://x/' }] } })

const TRT = { issuer: 'PJe', account: 'fulano', code: '123456' }
const OUTRA = { issuer: 'Outro', account: '', code: '654321' }

test('uma conta só, site novo: pergunta antes de entregar', async () => {
  contas = [TRT]
  resposta = 1
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('desconhecido.jus.br', null), { erro: 'cancelado' })
  assert.equal(perguntas.length, 1)
  assert.match(perguntas[0].message, /desconhecido\.jus\.br/)
  assert.deepEqual(perguntas[0].buttons, ['Preencher', 'Cancelar'])
  // Um Enter no meio da digitação não confirma o site.
  assert.equal(perguntas[0].defaultId, 1)
  assert.equal(perguntas[0].cancelId, 1)
  assert.deepEqual(otp.vinculos(), [])
})

test('depois de cancelar, o site não pergunta de novo em seguida', async () => {
  resposta = 0
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('desconhecido.jus.br', null), { erro: 'cancelado' })
  assert.equal(perguntas.length, 0)
})

test('confirmado, o site fica lembrado e não pergunta mais', async () => {
  contas = [TRT]
  resposta = 0
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('pje.trt15.jus.br', null), { codigo: '123456' })
  assert.equal(perguntas.length, 1)
  assert.deepEqual(await otp.codigoPara('pje.trt15.jus.br', null), { codigo: '123456' })
  assert.equal(perguntas.length, 1)
  assert.deepEqual(otp.vinculos(), [{ host: 'pje.trt15.jus.br', issuer: 'PJe', account: 'fulano' }])
})

test('o site lembrado não libera outro site', async () => {
  resposta = 1
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('sso.cloud.pje.jus.br', null), { erro: 'cancelado' })
  assert.equal(perguntas.length, 1)
})

test('várias contas: escolhe a conta, e cancelar é o padrão', async () => {
  contas = [TRT, OUTRA]
  perguntas.length = 0
  resposta = 1
  assert.deepEqual(await otp.codigoPara('pje.trt2.jus.br', null), { codigo: '654321' })
  assert.deepEqual(perguntas[0].buttons, ['PJe — fulano', 'Outro', 'Cancelar'])
  assert.equal(perguntas[0].cancelId, 2)
  assert.equal(perguntas[0].defaultId, 2)
})

test('conta lembrada que sumiu do Authenticator: pergunta de novo', async () => {
  contas = [OUTRA]
  resposta = 0
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('pje.trt15.jus.br', null), { codigo: '654321' })
  assert.equal(perguntas.length, 1)
})

test('sem contas válidas, não pergunta nada', async () => {
  contas = [{ issuer: 'X', account: '', code: '' }]
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('pje.trt3.jus.br', null), { erro: 'sem-contas' })
  assert.equal(perguntas.length, 0)
})

test('o código entregue é o lido depois da resposta, não o de antes', async (t) => {
  contas = [TRT]
  resposta = 0
  perguntas.length = 0
  aoPerguntar = () => {
    contas = [{ ...TRT, code: '999000' }]
  }
  t.after(() => {
    aoPerguntar = null
  })
  assert.deepEqual(await otp.codigoPara('pje.trt4.jus.br', null), { codigo: '999000' })
})

test('vínculo de versão antiga, feito sem pergunta, volta a pedir a confirmação', async () => {
  contas = [TRT]
  guardado.otpVinculos = { ...guardado.otpVinculos, 'antigo.jus.br': { issuer: 'PJe', account: 'fulano' } }
  assert.equal(otp.vinculos().some((v) => v.host === 'antigo.jus.br'), false)
  resposta = 1
  perguntas.length = 0
  assert.deepEqual(await otp.codigoPara('antigo.jus.br', null), { erro: 'cancelado' })
  assert.equal(perguntas.length, 1)
})

test('vincular em "Senhas salvas" vale na hora, mesmo depois de um cancelar', async () => {
  contas = [TRT]
  perguntas.length = 0
  otp.vincular('antigo.jus.br', TRT)
  assert.deepEqual(await otp.codigoPara('antigo.jus.br', null), { codigo: '123456' })
  assert.equal(perguntas.length, 0)
})
