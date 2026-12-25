'use strict'

const fs = require('fs')
const path = require('path')
const { EventEmitter } = require('events')

const NOME_ARQUIVO = 'navegador-pje.json'
const DEBOUNCE_MS = 300
const MAX_RECENTES = 10
// Cópias do arquivo (uma por dia, no máximo): .copia1 é a mais nova.
const COPIAS = 3
// Arquivo ocupado por antivírus, backup ou sincronização: espera um pouco e tenta de novo.
const TENTATIVAS = 5
const ESPERA_MS = 80
// A leitura da abertura insiste mais: desistir dela deixa a sessão inteira sem gravar.
const TENTATIVAS_LEITURA = 15
const REGRAVAR_MS = [2000, 5000, 15000, 30000]

function esperar(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    /* sem espera síncrona neste ambiente: tenta de novo em seguida */
  }
}

// Repete a operação enquanto o erro for de arquivo ocupado; "não existe" não se repete.
function insistir(operacao, tentativas = TENTATIVAS) {
  let erro
  for (let i = 0; i < tentativas; i++) {
    try {
      return operacao()
    } catch (e) {
      erro = e
      if (e && e.code === 'ENOENT') break
      if (i < tentativas - 1) esperar(ESPERA_MS)
    }
  }
  throw erro
}

function lerObjeto(arquivo, tentativas = TENTATIVAS) {
  const dados = JSON.parse(insistir(() => fs.readFileSync(arquivo, 'utf8'), tentativas))
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('formato inválido')
  return dados
}

const mesmoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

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
  constructor(arquivo = null) {
    super()
    this._dados = null
    this._arquivo = arquivo
    this._timer = null
    this._pendente = false
    this._falhas = 0
    this._diaDaCopia = null
    // Texto do problema quando o arquivo existe mas não pôde ser lido: nada é gravado por cima.
    this._bloqueio = null
    // Texto do aviso quando os dados vieram de uma cópia de segurança.
    this._recuperado = null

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

  // Só "o arquivo não existe" quer dizer começar do zero. Arquivo que existe e não abre (ocupado
  // por antivírus ou backup, sem permissão) não é arquivo vazio: começar vazio e gravar por cima
  // apagaria as preferências e o cofre de senhas.
  _carregar() {
    if (this._dados) return this._dados
    const arquivo = this._caminho()
    this._dados = {}
    let erro
    try {
      this._dados = lerObjeto(arquivo, TENTATIVAS_LEITURA)
      return this._dados
    } catch (e) {
      erro = e
    }
    const ausente = erro && erro.code === 'ENOENT'
    const ilegivel = !ausente && erro && erro.code
    const copia = this._lerCopia()
    if (ausente && !copia) return this._dados

    if (ilegivel) {
      // Não dá para saber o que há no arquivo: trabalha com a cópia (ou vazio) só na memória.
      this._bloqueio = `Não foi possível ler as preferências (${erro.code}). Nada será gravado nesta sessão.`
      console.error(`[store] ${arquivo} ilegível (${erro.message}); nada será gravado por cima.`)
      if (copia) this._dados = copia.dados
      return this._dados
    }
    if (!ausente) {
      console.warn(`[store] ${arquivo} corrompido (${erro.message}); guardado como .corrompido.`)
      try {
        insistir(() => fs.renameSync(arquivo, `${arquivo}.corrompido`))
      } catch (e) {
        this._bloqueio = `As preferências estão danificadas e o arquivo não pôde ser separado (${e.code || e.message}).`
        console.error('[store] não foi possível separar o arquivo corrompido:', e.message)
      }
    }
    if (copia) {
      console.warn(`[store] preferências recuperadas de ${path.basename(copia.arquivo)}.`)
      this._recuperado = `O arquivo de preferências ${ausente ? 'sumiu' : 'estava danificado'} e foi recuperado da cópia de ${copia.data}. O que mudou depois dessa data (senhas salvas, favoritos, configurações) pode ter se perdido.`
      this._dados = copia.dados
      if (!this._bloqueio) this._agendarGravacao()
    }
    return this._dados
  }

  _lerCopia() {
    for (let n = 1; n <= COPIAS; n++) {
      const arquivo = `${this._caminho()}.copia${n}`
      try {
        const dados = lerObjeto(arquivo)
        return { arquivo, dados, data: fs.statSync(arquivo).mtime.toLocaleDateString('pt-BR') }
      } catch {
        /* cópia ausente ou danificada: tenta a anterior */
      }
    }
    return null
  }

  // Antes da primeira gravação do dia, o arquivo atual vira .copia1 (e as anteriores andam uma
  // casa). Só entra arquivo que ainda abre como JSON válido.
  _guardarCopia() {
    const hoje = new Date().toDateString()
    if (this._diaDaCopia === hoje) return
    this._diaDaCopia = hoje
    const arquivo = this._caminho()
    try {
      const primeira = `${arquivo}.copia1`
      try {
        if (mesmoDia(fs.statSync(primeira).mtime, new Date())) return
      } catch {
        /* ainda não há cópia */
      }
      lerObjeto(arquivo)
      for (let n = COPIAS - 1; n >= 1; n--) {
        try {
          fs.renameSync(`${arquivo}.copia${n}`, `${arquivo}.copia${n + 1}`)
        } catch {
          /* não havia essa cópia */
        }
      }
      fs.copyFileSync(arquivo, primeira)
      const agora = new Date()
      fs.utimesSync(primeira, agora, agora)
    } catch (erro) {
      if (!erro || erro.code !== 'ENOENT') console.warn('[store] cópia de segurança não feita:', erro.message)
    }
  }

  _agendarGravacao(ms = DEBOUNCE_MS) {
    this._pendente = true
    clearTimeout(this._timer)
    this._timer = setTimeout(() => {
      this._timer = null
      this._gravar()
    }, ms)
    if (typeof this._timer.unref === 'function' && ms !== DEBOUNCE_MS) this._timer.unref()
  }

  // Grava num arquivo ao lado, garante que foi ao disco e só então troca pelo oficial. Se a
  // troca falhar (arquivo ocupado), o que mudou continua pendente e a gravação é refeita.
  _gravar() {
    if (!this._dados || !this._pendente) return true
    if (this._bloqueio) return false
    const arquivo = this._caminho()
    const tmp = `${arquivo}.tmp`
    try {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true })
      this._guardarCopia()
      const fd = fs.openSync(tmp, 'w')
      try {
        // writeFileSync repete até escrever tudo; writeSync poderia parar no meio (disco cheio).
        fs.writeFileSync(fd, JSON.stringify(this._dados, null, 2), 'utf8')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      insistir(() => fs.renameSync(tmp, arquivo))
      this._pendente = false
      this._falhas = 0
      return true
    } catch (erro) {
      this._falhas++
      console.error(`[store] falha ao gravar (tentativa ${this._falhas}):`, erro.message)
      if (!this._timer) this._agendarGravacao(REGRAVAR_MS[Math.min(this._falhas, REGRAVAR_MS.length) - 1])
      if (this._falhas === 3) this.emit('problema', this.problema())
      return false
    }
  }

  flushSync() {
    clearTimeout(this._timer)
    this._timer = null
    return this._gravar()
  }

  // Texto do aviso quando as preferências vieram de uma cópia de segurança, ou null.
  recuperado() {
    this._carregar()
    return this._recuperado
  }

  // Texto para avisar a pessoa, ou null: preferências ilegíveis na abertura ou gravação que não sai.
  problema() {
    this._carregar()
    if (this._bloqueio) return this._bloqueio
    if (this._falhas >= 3) return 'As preferências não estão sendo gravadas no disco. O que for mudado agora pode se perder.'
    return null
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
module.exports.Store = Store
