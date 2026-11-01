'use strict'

const fs = require('fs')
const path = require('path')
const { EventEmitter } = require('events')

const NOME_ARQUIVO = 'navegador-pje.json'
const DEBOUNCE_MS = 300
const MAX_RECENTES = 10

function clonar(valor) {
  return valor === undefined ? undefined : structuredClone(valor)
}

function normalizarTribunal(t) {
  if (!t) return null
  const link = t.link ?? t.Link
  if (typeof link !== 'string' || !/^https?:\/\//i.test(link)) return null
  return {
    link,
    apelido: t.apelido ?? t.Apelido ?? t.label ?? '',
    nome: t.nome ?? t.Nome ?? '',
    uf: t.uf ?? t.UF ?? null,
  }
}

class Store extends EventEmitter {
  constructor() {
    super()
    this._dados = null
    this._arquivo = null
    this._timer = null

    for (const nome of Object.getOwnPropertyNames(Store.prototype)) {
      if (nome !== 'constructor' && typeof this[nome] === 'function') this[nome] = this[nome].bind(this)
    }
  }

  // app.getPath só é consultado no primeiro acesso para não exigir o electron ao importar.
  _caminho() {
    if (!this._arquivo) {
      const { app } = require('electron')
      this._arquivo = path.join(app.getPath('userData'), NOME_ARQUIVO)
    }
    return this._arquivo
  }

  _carregar() {
    if (this._dados) return this._dados
    const arquivo = this._caminho()
    this._dados = {}
    let conteudo
    try {
      conteudo = fs.readFileSync(arquivo, 'utf8')
    } catch {
      return this._dados
    }
    try {
      const dados = JSON.parse(conteudo)
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('formato inválido')
      this._dados = dados
    } catch (erro) {
      console.warn(`[store] ${arquivo} corrompido (${erro.message}); salvo como .bak e reiniciado.`)
      try {
        fs.renameSync(arquivo, `${arquivo}.bak`)
      } catch (e) {
        console.warn('[store] não foi possível renomear o arquivo corrompido:', e.message)
      }
    }
    return this._dados
  }

  _agendarGravacao() {
    clearTimeout(this._timer)
    this._timer = setTimeout(() => {
      this._timer = null
      this._gravar()
    }, DEBOUNCE_MS)
  }

  _gravar() {
    if (!this._dados) return
    const arquivo = this._caminho()
    const tmp = `${arquivo}.tmp`
    try {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true })
      fs.writeFileSync(tmp, JSON.stringify(this._dados, null, 2), 'utf8')
      fs.renameSync(tmp, arquivo)
    } catch (erro) {
      console.error('[store] falha ao gravar:', erro.message)
    }
  }

  flushSync() {
    if (!this._timer) return
    clearTimeout(this._timer)
    this._timer = null
    this._gravar()
  }

  get(chave, padrao) {
    const dados = this._carregar()
    return Object.hasOwn(dados, chave) ? clonar(dados[chave]) : padrao
  }

  set(chave, valor) {
    const dados = this._carregar()
    if (valor === undefined) delete dados[chave]
    else dados[chave] = clonar(valor)
    this._agendarGravacao()
    if (chave === 'favoritos') this.emit('favoritos', this.favoritos())
    else if (chave === 'recentes') this.emit('recentes', this.recentes())
  }

  favoritos() {
    return this.get('favoritos', [])
  }

  adicionarFavorito(t) {
    const fav = normalizarTribunal(t)
    if (!fav) return this.favoritos()
    const lista = this.favoritos().filter((f) => f.link !== fav.link)
    lista.push(fav)
    this.set('favoritos', lista)
    return lista
  }

  removerFavorito(link) {
    const lista = this.favoritos()
    const nova = lista.filter((f) => f.link !== link)
    if (nova.length !== lista.length) this.set('favoritos', nova)
    return nova
  }

  ehFavorito(link) {
    return !!link && this.favoritos().some((f) => f.link === link)
  }

  recentes() {
    return this.get('recentes', [])
  }

  registrarRecente(t) {
    const rec = normalizarTribunal(t)
    if (!rec) return this.recentes()
    const lista = [{ ...rec, quando: Date.now() }, ...this.recentes().filter((r) => r.link !== rec.link)]
    lista.length = Math.min(lista.length, MAX_RECENTES)
    this.set('recentes', lista)
    return lista
  }

  limparRecentes() {
    this.set('recentes', [])
    return []
  }
}

module.exports = new Store()
