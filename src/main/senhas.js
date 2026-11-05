'use strict'

// Cofre de senhas: logins por origem, com a senha cifrada pelo safeStorage (DPAPI no Windows,
// chaveiro do sistema no Linux).

const crypto = require('crypto')
const { EventEmitter } = require('events')
const { safeStorage } = require('electron')
const store = require('./store')

const CHAVE = 'senhas'
const CHAVE_NUNCA = 'senhasNunca'

const eventos = new EventEmitter()

function origemDe(url) {
  try {
    const u = new URL(String(url || ''))
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null
  } catch {
    return null
  }
}

// Escopo do cofre: https em *.jus.br e *.gov.br (o login gov.br é uma das portas do PJe).
// Fora disso o navegador não captura nem preenche nada. localhost só em testes
// (PJE_OTP_TESTE=1, a mesma chave do código de verificação).
function hostPermitido(hostname) {
  return /(^|\.)(jus|gov)\.br$/i.test(String(hostname || ''))
}

function origemPermitida(url) {
  try {
    const u = new URL(String(url || ''))
    if (u.protocol === 'https:' && hostPermitido(u.hostname)) return u.origin
    const teste = process.env.PJE_OTP_TESTE === '1' && u.hostname === 'localhost'
    return teste && (u.protocol === 'https:' || u.protocol === 'http:') ? u.origin : null
  } catch {
    return null
  }
}

let disponibilidade = null

// No Linux, sem chaveiro do sistema (GNOME Keyring, KWallet), o Chromium cai no backend
// "basic_text", que cifra com uma chave fixa conhecida: na prática, senha em texto puro.
// Nesse caso o cofre fica desligado, como se não houvesse criptografia.
function chaveDoSistemaFraca() {
  if (process.platform !== 'linux') return false
  try {
    const backend = safeStorage.getSelectedStorageBackend()
    return backend === 'basic_text' || backend === 'unknown'
  } catch {
    return true
  }
}

function disponivel() {
  if (!disponibilidade) {
    disponibilidade = safeStorage
      .isAsyncEncryptionAvailable()
      .then((ok) => {
        if (ok && chaveDoSistemaFraca()) {
          console.warn('[senhas] sem chaveiro do sistema (backend basic_text); o cofre não grava senhas.')
          return false
        }
        return ok
      })
      .catch(() => false)
  }
  return disponibilidade
}

async function cifrar(texto) {
  return (await safeStorage.encryptStringAsync(texto)).toString('base64')
}

// Se o sistema trocou a chave (shouldReEncrypt), o registro é recifrado com a nova.
async function decifrar(registro) {
  const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(registro.senha, 'base64'))
  if (shouldReEncrypt) {
    const lista = registros()
    const r = lista.find((x) => x.id === registro.id)
    if (r) {
      r.senha = await cifrar(result)
      store.set(CHAVE, lista)
    }
  }
  return result
}

function registros() {
  return store.get(CHAVE, [])
}

function gravar(lista) {
  store.set(CHAVE, lista)
  eventos.emit('senhas', listar())
}

function publico(r) {
  return { id: r.id, origem: r.origem, host: new URL(r.origem).host, usuario: r.usuario, criado: r.criado, usado: r.usado || null }
}

function listar() {
  return registros()
    .map(publico)
    .sort((a, b) => a.host.localeCompare(b.host) || a.usuario.localeCompare(b.usuario))
}

function doOrigem(origem) {
  return registros().filter((r) => r.origem === origem)
}

// Compara com a senha salva do mesmo usuário: 'nova', 'igual' ou 'diferente'.
async function situacao(origem, usuario, senha) {
  const r = registros().find((x) => x.origem === origem && x.usuario === usuario)
  if (!r) return 'nova'
  try {
    return (await decifrar(r)) === senha ? 'igual' : 'diferente'
  } catch {
    return 'diferente'
  }
}

async function salvar(origem, usuario, senha) {
  if (!(await disponivel())) throw new Error('Criptografia do sistema indisponível')
  const cifrada = await cifrar(senha)
  const lista = registros()
  const agora = Date.now()
  const existente = lista.find((x) => x.origem === origem && x.usuario === usuario)
  if (existente) {
    existente.senha = cifrada
    existente.usado = agora
  } else {
    lista.push({ id: crypto.randomUUID(), origem, usuario, senha: cifrada, criado: agora, usado: agora })
  }
  gravar(lista)
}

async function senhaDe(id) {
  const r = registros().find((x) => x.id === id)
  return r ? decifrar(r) : null
}

// Credenciais decifradas de uma origem, para o preenchimento automático.
async function credenciais(origem) {
  if (!(await disponivel())) return []
  const saida = []
  for (const r of doOrigem(origem)) {
    try {
      saida.push({ id: r.id, usuario: r.usuario, senha: await decifrar(r), usado: r.usado || r.criado })
    } catch {
      /* cifrado por outro usuário do Windows */
    }
  }
  return saida.sort((a, b) => b.usado - a.usado)
}

function marcarUso(id) {
  const lista = registros()
  const r = lista.find((x) => x.id === id)
  if (!r) return
  r.usado = Date.now()
  store.set(CHAVE, lista)
}

function remover(id) {
  gravar(registros().filter((r) => r.id !== id))
  return listar()
}

// Preencher usuário e senha assim que a página de login abre (padrão) ou só depois de um
// clique/Tab no campo. Desligado, a senha fica fora do DOM até o usuário tocar no formulário.
const CHAVE_AO_ABRIR = 'senhasPreencherAoAbrir'

function preencherAoAbrir() {
  return store.get(CHAVE_AO_ABRIR, true) !== false
}

function definirPreencherAoAbrir(ativo) {
  store.set(CHAVE_AO_ABRIR, !!ativo)
  return !!ativo
}

// Enviar o formulário de login sozinho depois de preencher (padrão ligado).
const CHAVE_ENTRAR = 'senhasEntrarAutomatico'

function entrarAutomatico() {
  return store.get(CHAVE_ENTRAR, true) !== false
}

function definirEntrarAutomatico(ativo) {
  store.set(CHAVE_ENTRAR, !!ativo)
  return !!ativo
}

function nunca() {
  return store.get(CHAVE_NUNCA, [])
}

function ehNunca(origem) {
  return nunca().includes(origem)
}

function adicionarNunca(origem) {
  if (!ehNunca(origem)) store.set(CHAVE_NUNCA, [...nunca(), origem])
  eventos.emit('senhas', listar())
}

function removerNunca(origem) {
  store.set(CHAVE_NUNCA, nunca().filter((o) => o !== origem))
  eventos.emit('senhas', listar())
  return nunca()
}

module.exports = {
  origemDe,
  origemPermitida,
  disponivel,
  listar,
  situacao,
  salvar,
  senhaDe,
  credenciais,
  marcarUso,
  remover,
  preencherAoAbrir,
  definirPreencherAoAbrir,
  entrarAutomatico,
  definirEntrarAutomatico,
  nunca,
  ehNunca,
  adicionarNunca,
  removerNunca,
  on: (evento, cb) => eventos.on(evento, cb),
  off: (evento, cb) => eventos.off(evento, cb)
}
