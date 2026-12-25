'use strict'

// Arquivo de preferências (src/main/store.js): não zera quando a leitura falha, recupera da
// cópia quando o arquivo se corrompe e não perde o que não conseguiu gravar.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Store } = require('../src/main/store')

function pasta() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'store-teste-'))
}

function erro(code) {
  return Object.assign(new Error(code), { code })
}

// Troca uma função de fs durante o teste e devolve quantas vezes ela foi interceptada.
function interceptar(t, nome, quando, fazer) {
  const original = fs[nome]
  const estado = { vezes: 0 }
  fs[nome] = (...args) => {
    if (!quando(...args)) return original(...args)
    estado.vezes++
    return fazer(estado.vezes, () => original(...args))
  }
  t.after(() => {
    fs[nome] = original
  })
  return estado
}

test('sem arquivo: começa vazio e grava', () => {
  const arquivo = path.join(pasta(), 'p.json')
  const s = new Store(arquivo)
  assert.equal(s.get('x', 'padrão'), 'padrão')
  assert.equal(s.problema(), null)
  s.set('x', 1)
  assert.equal(s.flushSync(), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')), { x: 1 })
  assert.equal(fs.existsSync(`${arquivo}.tmp`), false)
})

test('arquivo ocupado por instantes: espera e lê', (t) => {
  const arquivo = path.join(pasta(), 'p.json')
  fs.writeFileSync(arquivo, JSON.stringify({ senhas: ['a'] }))
  const i = interceptar(t, 'readFileSync', (a) => a === arquivo, (n, seguir) => {
    if (n <= 2) throw erro('EBUSY')
    return seguir()
  })
  const s = new Store(arquivo)
  assert.deepEqual(s.get('senhas'), ['a'])
  assert.equal(i.vezes, 3)
  assert.equal(s.problema(), null)
})

test('arquivo que existe e não abre: nada é gravado por cima', (t) => {
  const arquivo = path.join(pasta(), 'p.json')
  const original = JSON.stringify({ senhas: ['a', 'b'] })
  fs.writeFileSync(arquivo, original)
  interceptar(t, 'readFileSync', (a) => a === arquivo, () => {
    throw erro('EBUSY')
  })
  const s = new Store(arquivo)
  assert.equal(s.get('senhas'), undefined)
  assert.match(s.problema(), /EBUSY/)
  s.set('outra', 1)
  assert.equal(s.flushSync(), false)
  assert.equal(fs.readdirSync(path.dirname(arquivo)).join(), 'p.json')
  assert.equal(fs.statSync(arquivo).size, original.length)
})

test('arquivo que não abre, com cópia: a cópia vale só na memória', (t) => {
  const arquivo = path.join(pasta(), 'p.json')
  fs.writeFileSync(arquivo, JSON.stringify({ versao: 'nova' }))
  fs.writeFileSync(`${arquivo}.copia1`, JSON.stringify({ versao: 'cópia' }))
  interceptar(t, 'readFileSync', (a) => a === arquivo, () => {
    throw erro('EPERM')
  })
  const s = new Store(arquivo)
  assert.equal(s.get('versao'), 'cópia')
  s.set('versao', 'mudou')
  assert.equal(s.flushSync(), false)
})

test('arquivo corrompido: recupera da cópia e guarda o corrompido', () => {
  const arquivo = path.join(pasta(), 'p.json')
  fs.writeFileSync(arquivo, '{"senhas": [')
  fs.writeFileSync(`${arquivo}.copia1`, 'lixo')
  fs.writeFileSync(`${arquivo}.copia2`, JSON.stringify({ senhas: ['a'] }))
  const s = new Store(arquivo)
  assert.deepEqual(s.get('senhas'), ['a'])
  assert.equal(s.problema(), null)
  // A pessoa é avisada de que os dados vieram de uma cópia.
  assert.match(s.recuperado(), /danificado.*cópia de \d/)
  assert.equal(fs.readFileSync(`${arquivo}.corrompido`, 'utf8'), '{"senhas": [')
  assert.equal(s.flushSync(), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')), { senhas: ['a'] })
})

test('arquivo corrompido sem cópia: começa vazio, como antes', () => {
  const arquivo = path.join(pasta(), 'p.json')
  fs.writeFileSync(arquivo, '[1, 2]')
  const s = new Store(arquivo)
  assert.equal(s.recuperado(), null)
  assert.equal(s.get('x'), undefined)
  assert.equal(fs.existsSync(`${arquivo}.corrompido`), true)
  s.set('x', 1)
  assert.equal(s.flushSync(), true)
})

test('arquivo sumiu e há cópia: recupera', () => {
  const arquivo = path.join(pasta(), 'p.json')
  fs.writeFileSync(`${arquivo}.copia1`, JSON.stringify({ x: 7 }))
  const s = new Store(arquivo)
  assert.equal(s.get('x'), 7)
  assert.equal(s.flushSync(), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')), { x: 7 })
})

test('cópia de segurança: uma por dia, três no máximo', () => {
  const arquivo = path.join(pasta(), 'p.json')
  const ontem = new Date(Date.now() - 26 * 3600 * 1000)
  const ler = (n) => JSON.parse(fs.readFileSync(`${arquivo}.copia${n}`, 'utf8')).v
  fs.writeFileSync(arquivo, JSON.stringify({ v: 1 }))

  for (let v = 2; v <= 6; v++) {
    const s = new Store(arquivo)
    s.set('v', v)
    s.flushSync()
    // Segunda gravação no mesmo dia não gera outra cópia.
    s.set('v', v)
    s.set('extra', true)
    s.flushSync()
    assert.equal(ler(1), v - 1)
    fs.utimesSync(`${arquivo}.copia1`, ontem, ontem)
  }
  assert.deepEqual([ler(1), ler(2), ler(3)], [5, 4, 3])
  assert.equal(fs.existsSync(`${arquivo}.copia4`), false)

  // No mesmo dia, outra sessão do app não gira as cópias.
  const agora = new Date()
  fs.utimesSync(`${arquivo}.copia1`, agora, agora)
  const s = new Store(arquivo)
  s.set('v', 99)
  s.flushSync()
  assert.deepEqual([ler(1), ler(2), ler(3)], [5, 4, 3])
})

test('gravação que falha fica pendente e sai depois', (t) => {
  const arquivo = path.join(pasta(), 'p.json')
  fs.writeFileSync(arquivo, JSON.stringify({ v: 1 }))
  const s = new Store(arquivo)
  const avisos = []
  s.on('problema', (texto) => avisos.push(texto))
  let falhar = true
  interceptar(t, 'renameSync', (de, para) => falhar && para === arquivo, () => {
    throw erro('EPERM')
  })
  s.set('v', 2)
  assert.equal(s.flushSync(), false)
  assert.equal(s.flushSync(), false)
  assert.equal(s.problema(), null)
  assert.equal(s.flushSync(), false)
  assert.equal(avisos.length, 1)
  assert.match(s.problema(), /não estão sendo gravadas/)
  assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')), { v: 1 })

  falhar = false
  assert.equal(s.flushSync(), true)
  assert.equal(s.problema(), null)
  assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')), { v: 2 })
  clearTimeout(s._timer)
})
