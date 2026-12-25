'use strict'

// Downloads (src/main/downloads.js): o que falha fica registrado, o arquivo pela metade sai da
// pasta e dá para tentar de novo. O electron e o arquivo de preferências são substitutos.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { EventEmitter } = require('events')

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'pje-downloads-'))
const guardado = { downloadsPasta: pasta }
const substitutos = {
  electron: {
    app: { getPath: () => pasta },
    shell: { openPath: async () => '', showItemInFolder() {} },
    dialog: {},
    BrowserWindow: { fromWebContents: () => null, getFocusedWindow: () => null },
  },
  './store': {
    get: (chave, padrao) => (chave in guardado ? structuredClone(guardado[chave]) : padrao),
    set: (chave, valor) => {
      guardado[chave] = structuredClone(valor)
    },
  },
  './marca': { nome: 'Teste' },
}
const carregar = Module._load
Module._load = function (pedido, ...resto) {
  return Object.hasOwn(substitutos, pedido) ? substitutos[pedido] : carregar.call(this, pedido, ...resto)
}

// O que ficou de uma execução anterior: um concluído, um que falhou e um que estava baixando
// quando o app caiu (com o pedaço do arquivo na pasta).
const inteiro = path.join(pasta, 'inteiro.pdf')
const metade = path.join(pasta, 'metade.pdf')
fs.writeFileSync(inteiro, 'pdf')
fs.writeFileSync(metade, 'pd')
guardado.downloads = [
  { id: 'a', nome: 'inteiro.pdf', caminho: inteiro, url: 'https://exemplo.jus.br/a', estado: 'concluido', inicio: 1, fim: 2 },
  { id: 'b', nome: 'sumiu.pdf', caminho: path.join(pasta, 'sumiu.pdf'), url: 'https://exemplo.jus.br/b', estado: 'concluido', inicio: 1, fim: 2 },
  { id: 'c', nome: 'falhou.pdf', caminho: path.join(pasta, 'falhou.pdf'), url: 'blob:https://exemplo.jus.br/x', estado: 'interrompido', inicio: 3, fim: 4 },
  { id: 'd', nome: 'metade.pdf', caminho: metade, url: 'https://exemplo.jus.br/d', estado: 'progresso', inicio: 5, fim: null, novo: true },
]

const downloads = require('../src/main/downloads')
Module._load = carregar

const pedidos = []
const sessao = new EventEmitter()
sessao.downloadURL = (url) => pedidos.push(url)
downloads.configurar(sessao)

function itemFalso(nome, url = `https://exemplo.jus.br/${nome}`) {
  const item = new EventEmitter()
  Object.assign(item, {
    caminho: '', recebidos: 0,
    getFilename: () => nome, getURL: () => url, getURLChain: () => [url], getTotalBytes: () => 10,
    getReceivedBytes: () => item.recebidos, isPaused: () => false, canResume: () => false,
    setSavePath: (p) => { item.caminho = p }, getSavePath: () => item.caminho, cancel() {},
  })
  return item
}
const depois = () => new Promise((resolve) => setImmediate(resolve))
const porId = (id) => downloads.lista().find((d) => d.id === id)
const porNome = (nome) => downloads.lista().find((d) => d.nome === nome)

test('ao abrir: o que estava baixando vira "falhou" e o pedaço sai da pasta', () => {
  assert.equal(porId('a').estado, 'concluido')
  assert.equal(porId('b'), undefined, 'concluído sem arquivo não volta')
  assert.equal(porId('c').estado, 'interrompido')
  assert.equal(porId('d').estado, 'interrompido')
  assert.equal(fs.existsSync(metade), false)
  assert.equal(fs.existsSync(inteiro), true)
  assert.equal(guardado.downloads.find((d) => d.id === 'd').estado, 'interrompido')
})

test('tentar de novo: só endereço http(s), e o registro antigo sai', async () => {
  assert.equal(porId('d').repetivel, true)
  assert.equal(porId('c').repetivel, false, 'blob: não existe mais')
  assert.equal(porId('a').repetivel, false)
  assert.equal(await downloads.acao('c', 'repetir'), false)
  assert.equal(await downloads.acao('a', 'repetir'), false)
  assert.equal(await downloads.acao('d', 'repetir'), true)
  assert.deepEqual(pedidos, ['https://exemplo.jus.br/d'])
  assert.equal(porId('d'), undefined)
})

test('download que termina fica guardado; em andamento conta para o aviso de fechar', async () => {
  const item = itemFalso('novo.pdf')
  sessao.emit('will-download', {}, item, null)
  assert.equal(downloads.emAndamento(), 1)
  assert.equal(guardado.downloads.find((d) => d.nome === 'novo.pdf').estado, 'progresso')
  fs.writeFileSync(item.caminho, '0123456789')
  item.recebidos = 10
  item.emit('done', {}, 'completed')
  await depois()
  assert.equal(downloads.emAndamento(), 0)
  assert.equal(porNome('novo.pdf').estado, 'concluido')
  const salvo = guardado.downloads.find((d) => d.nome === 'novo.pdf')
  assert.equal(salvo.estado, 'concluido')
  assert.equal(salvo.novo, undefined)
  assert.equal(fs.existsSync(item.caminho), true)
})

test('download que falha: fica na lista como falhou e o pedaço é apagado', async () => {
  const item = itemFalso('quebrou.pdf')
  sessao.emit('will-download', {}, item, null)
  fs.writeFileSync(item.caminho, '0123')
  item.recebidos = 4
  item.emit('done', {}, 'interrupted')
  await depois()
  const d = porNome('quebrou.pdf')
  assert.equal(d.estado, 'interrompido')
  assert.equal(d.repetivel, true)
  assert.equal(fs.existsSync(item.caminho), false)
  const salvo = guardado.downloads.find((x) => x.nome === 'quebrou.pdf')
  assert.equal(salvo.estado, 'interrompido')
  // Sem a marca de "pedaço criado pelo navegador": na próxima abertura, o que estiver nesse
  // caminho (outro arquivo, inteiro, baixado depois com o mesmo nome) não pode ser apagado.
  assert.equal(salvo.novo, undefined)
})

test('nova tentativa que não vira download: a falha volta para a lista', async (t) => {
  const item = itemFalso('sem-resposta.pdf')
  sessao.emit('will-download', {}, item, null)
  item.emit('done', {}, 'interrupted')
  await depois()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  assert.equal(await downloads.acao(porNome('sem-resposta.pdf').id, 'repetir'), true)
  assert.equal(porNome('sem-resposta.pdf'), undefined)
  t.mock.timers.tick(30000)
  t.mock.timers.reset()
  const d = porNome('sem-resposta.pdf')
  assert.equal(d.estado, 'interrompido')
  assert.equal(d.repetivel, true)
  assert.equal(guardado.downloads.some((x) => x.nome === 'sem-resposta.pdf'), true)
})

test('"Salvar como PDF" que falha não oferece tentar de novo (o endereço é o da página)', async () => {
  const wc = { getURL: () => 'https://exemplo.jus.br/pagina', getTitle: () => 'pagina', isDestroyed: () => false, printToPDF: async () => { throw new Error('sem impressora') } }
  substitutos.electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(pasta, 'pagina.pdf') })
  substitutos.electron.dialog.showMessageBox = async () => ({ response: 0 })
  assert.equal(await downloads.salvarPdf(wc, null), false)
  const d = porNome('pagina.pdf')
  assert.equal(d.estado, 'interrompido')
  assert.equal(d.repetivel, false)
})

test('nova tentativa que recebe uma página no lugar do arquivo é recusada', async () => {
  const item = itemFalso('autos.pdf')
  item.getMimeType = () => 'application/pdf'
  sessao.emit('will-download', {}, item, null)
  item.emit('done', {}, 'interrupted')
  await depois()
  pedidos.length = 0
  assert.equal(await downloads.acao(porNome('autos.pdf').id, 'repetir'), true)
  assert.deepEqual(pedidos, ['https://exemplo.jus.br/autos.pdf'])
  assert.equal(porNome('autos.pdf'), undefined)
  // O site respondeu com a tela de login.
  const pagina = itemFalso('login.seam', 'https://exemplo.jus.br/autos.pdf')
  pagina.getMimeType = () => 'text/html'
  let recusado = false
  sessao.emit('will-download', { preventDefault: () => { recusado = true } }, pagina, null)
  assert.equal(recusado, true)
  const d = porNome('autos.pdf')
  assert.equal(d.estado, 'interrompido')
  assert.equal(d.repetivel, false, 'repetir daria na mesma página')
  assert.equal(d.semRepeticao, true)
  assert.equal(porNome('login.seam'), undefined)
  assert.equal(guardado.downloads.find((x) => x.nome === 'autos.pdf').semRepeticao, true)
})

test('continuar de onde parou não deu certo: recomeça do zero sozinho', async () => {
  const item = itemFalso('grande.pdf')
  let retomou = false
  item.canResume = () => true
  item.resume = () => { retomou = true }
  sessao.emit('will-download', {}, item, null)
  item.emit('updated', {}, 'interrupted')
  assert.equal(porNome('grande.pdf').estado, 'interrompido')
  assert.equal(porNome('grande.pdf').repetivel, true)
  pedidos.length = 0
  assert.equal(await downloads.acao(porNome('grande.pdf').id, 'repetir'), true)
  assert.equal(retomou, true)
  assert.deepEqual(pedidos, [], 'primeiro tenta continuar o mesmo download')
  item.emit('done', {}, 'interrupted')
  await depois()
  assert.deepEqual(pedidos, ['https://exemplo.jus.br/grande.pdf'])
  assert.equal(porNome('grande.pdf'), undefined)
})

test('cancelado pela pessoa não fica guardado', async () => {
  const item = itemFalso('desisti.pdf')
  sessao.emit('will-download', {}, item, null)
  item.emit('done', {}, 'cancelled')
  await depois()
  assert.equal(porNome('desisti.pdf').estado, 'cancelado')
  assert.equal(guardado.downloads.some((x) => x.nome === 'desisti.pdf'), false)
})

test.after(() => fs.rmSync(pasta, { recursive: true, force: true }))
