'use strict'

// Preenchimento do código de verificação em duas etapas a partir do Authenticator.
// O próprio autofill da extensão casa a conta pelo nome do site, o que não funciona no PDPJ;
// aqui os códigos são lidos do popup da extensão, carregado sem exibir, e a conta usada em cada
// site fica registrada na primeira vez.

const { BrowserWindow, dialog } = require('electron')
const store = require('./store')

const CHAVE_VINCULOS = 'otpVinculos' // host -> { issuer, account }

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

function vinculo(host) {
  return (store.get(CHAVE_VINCULOS, {}) || {})[host] || null
}

function vincular(host, conta) {
  const todos = store.get(CHAVE_VINCULOS, {}) || {}
  todos[host] = { issuer: conta.issuer, account: conta.account }
  store.set(CHAVE_VINCULOS, todos)
}

function desvincular(host) {
  const todos = store.get(CHAVE_VINCULOS, {}) || {}
  delete todos[host]
  store.set(CHAVE_VINCULOS, todos)
}

const valido = (c) => /^\d{6,8}$/.test(c.code)

// Devolve o código para o host, perguntando a conta na primeira vez quando houver mais de uma.
async function codigoPara(host, janelaPai) {
  const r = await lerContas()
  if (r.erro) return { erro: r.erro }
  if (r.bloqueado) return { erro: 'bloqueado' }
  const contas = (r.contas || []).filter(valido)
  if (!contas.length) return { erro: 'sem-contas' }

  const v = vinculo(host)
  if (v) {
    const c = contas.find((x) => x.issuer === v.issuer && x.account === v.account)
    if (c) return { codigo: c.code }
    desvincular(host)
  }

  let escolhida = contas.length === 1 ? contas[0] : null
  if (!escolhida) {
    const rotulos = contas.map((c) => (c.account ? `${c.issuer} — ${c.account}` : c.issuer))
    const { response } = await dialog.showMessageBox(janelaPai, {
      type: 'question',
      title: 'Código de verificação',
      message: `Qual conta do Authenticator é usada em ${host}?`,
      detail: 'A escolha fica lembrada para este site.',
      buttons: [...rotulos, 'Cancelar'],
      cancelId: rotulos.length,
      noLink: true
    })
    if (response >= rotulos.length) return { erro: 'cancelado' }
    escolhida = contas[response]
  }
  vincular(host, escolhida)
  return { codigo: escolhida.code }
}

function configurar(s) {
  sessao = s
}

function vinculos() {
  const todos = store.get(CHAVE_VINCULOS, {}) || {}
  return Object.entries(todos).map(([host, c]) => ({ host, issuer: c.issuer, account: c.account }))
}

// Contas do Authenticator sem o código (para a página de senhas escolher qual usar).
async function contas() {
  const r = await lerContas()
  if (r.erro || r.bloqueado) return { bloqueado: !!r.bloqueado, erro: r.erro || null, contas: [] }
  return { contas: (r.contas || []).map(({ issuer, account }) => ({ issuer, account })) }
}

module.exports = { configurar, codigoPara, desvincular, lerContas, vinculos, vincular, contas }
