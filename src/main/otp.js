'use strict'

// Preenchimento do código de verificação em duas etapas a partir do Authenticator.
// O próprio autofill da extensão casa a conta pelo nome do site, o que não funciona no PDPJ;
// aqui os códigos são lidos do popup da extensão, carregado sem exibir, e a conta usada em cada
// site fica registrada na primeira vez.

const { BrowserWindow, dialog } = require('electron')
const store = require('./store')

const CHAVE_VINCULOS = 'otpVinculos' // host -> { issuer, account }
// Depois de um "Cancelar", o site não volta a perguntar a cada página por este tempo.
const RECUSA_MS = 5 * 60 * 1000
const recusas = new Map() // host -> até quando

let sessao = null

function extensao() {
  const api = sessao.extensions || sessao
  return api.getAllExtensions().find((e) => /authenticator/i.test(`${e.name} ${e.path}`)) || null
}

// Janela oculta, criada a cada leitura e destruída no fim: se ficasse viva, impediria o app de
// encerrar quando o usuário fecha a última janela.
function criarLeitor() {
  return new BrowserWindow({
    show: false,
    width: 320,
    height: 480,
    webPreferences: { session: sessao, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
}

// Lista as contas visíveis no popup: [{ issuer, account, code }] ou { bloqueado: true }.
async function lerContas() {
  const ext = extensao()
  if (!ext) return { erro: 'Authenticator não carregado' }
  const win = criarLeitor()
  try {
    return await lerPopup(win, ext)
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

async function lerPopup(win, ext) {
  await win.loadURL(`${ext.url}view/popup.html`)
  for (let i = 0; i < 20; i++) {
    const r = await win.webContents.executeJavaScript(`(() => {
      if (document.querySelector('#passphrase, input[type=password]')) return { bloqueado: true };
      const itens = [...document.querySelectorAll('[data-x-role="entry"]')].map((el) => ({
        issuer: (el.querySelector('.issuer:not(.account)') || {}).textContent?.trim() || '',
        account: (el.querySelector('.issuer.account') || {}).textContent?.trim() || '',
        code: (el.querySelector('.code') || {}).textContent?.replace(/\\s/g, '') || ''
      }));
      return itens.length ? { contas: itens } : null;
    })()`)
    if (r) return r
    await new Promise((res) => setTimeout(res, 150))
  }
  return { contas: [] }
}

// Só vale o vínculo que a pessoa confirmou. Os gravados por versões anteriores, que não
// perguntavam quando havia uma conta só, voltam a pedir a confirmação uma vez.
function vinculo(host) {
  const v = (store.get(CHAVE_VINCULOS, {}) || {})[host]
  return v && v.confirmado === true ? v : null
}

function vincular(host, conta) {
  const todos = store.get(CHAVE_VINCULOS, {}) || {}
  todos[host] = { issuer: conta.issuer, account: conta.account, confirmado: true }
  store.set(CHAVE_VINCULOS, todos)
  recusas.delete(host)
}

function desvincular(host) {
  const todos = store.get(CHAVE_VINCULOS, {}) || {}
  delete todos[host]
  store.set(CHAVE_VINCULOS, todos)
}

const valido = (c) => /^\d{6,8}$/.test(c.code)

// Devolve o código para o host. Na primeira vez em cada site a pessoa confirma, mesmo havendo uma
// conta só: sem a pergunta, qualquer página de *.jus.br com um campo de código (um site menor
// invadido, por exemplo) receberia o código sem ninguém ver.
async function contasValidas() {
  const r = await lerContas()
  if (r.erro) return { erro: r.erro }
  if (r.bloqueado) return { erro: 'bloqueado' }
  const contas = (r.contas || []).filter(valido)
  return contas.length ? { contas } : { erro: 'sem-contas' }
}

const mesma = (a, b) => a.issuer === b.issuer && a.account === b.account

async function codigoPara(host, janelaPai) {
  const lidas = await contasValidas()
  if (lidas.erro) return { erro: lidas.erro }
  const { contas } = lidas

  const v = vinculo(host)
  if (v) {
    const c = contas.find((x) => mesma(x, v))
    if (c) return { codigo: c.code }
    desvincular(host)
  }
  if ((recusas.get(host) || 0) > Date.now()) return { erro: 'cancelado' }

  const rotulos = contas.map((c) => (c.account ? `${c.issuer} — ${c.account}` : c.issuer))
  const uma = contas.length === 1
  const opcoes = {
    type: 'question',
    title: 'Código de verificação',
    message: uma
      ? `Preencher o código de verificação em ${host}?`
      : `Qual conta do Authenticator é usada em ${host}?`,
    detail: `${uma ? `Conta: ${rotulos[0]}. ` : ''}Confira o endereço do site. A escolha fica lembrada para ele.`,
    buttons: uma ? ['Preencher', 'Cancelar'] : [...rotulos, 'Cancelar'],
    // O padrão é cancelar: um Enter no meio da digitação não confirma o site.
    defaultId: rotulos.length,
    cancelId: rotulos.length,
    noLink: true
  }
  const { response } = await (janelaPai ? dialog.showMessageBox(janelaPai, opcoes) : dialog.showMessageBox(opcoes))
  if (response >= rotulos.length) {
    recusas.set(host, Date.now() + RECUSA_MS)
    return { erro: 'cancelado' }
  }
  const escolhida = contas[response]
  vincular(host, escolhida)
  // A resposta pode ter demorado mais que a validade do código: lê de novo.
  const novas = await contasValidas()
  const atual = novas.contas && novas.contas.find((x) => mesma(x, escolhida))
  return atual ? { codigo: atual.code } : { erro: novas.erro || 'sem-contas' }
}

function configurar(s) {
  sessao = s
}

function vinculos() {
  const todos = store.get(CHAVE_VINCULOS, {}) || {}
  return Object.entries(todos)
    .filter(([, c]) => c && c.confirmado === true)
    .map(([host, c]) => ({ host, issuer: c.issuer, account: c.account }))
}

// Contas do Authenticator sem o código (para a página de senhas escolher qual usar).
async function contas() {
  const r = await lerContas()
  if (r.erro || r.bloqueado) return { bloqueado: !!r.bloqueado, erro: r.erro || null, contas: [] }
  return { contas: (r.contas || []).map(({ issuer, account }) => ({ issuer, account })) }
}

module.exports = { configurar, codigoPara, desvincular, lerContas, vinculos, vincular, contas }
