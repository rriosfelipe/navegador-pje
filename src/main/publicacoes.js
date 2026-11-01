'use strict';

// Avisos de intimações/publicações do DJEN (Diário de Justiça Eletrônico Nacional)
// pela API pública do Comunica PJe (CNJ): https://comunicaapi.pje.jus.br/swagger/djen.yml
//
// A API não exige autenticação, mas limita requisições por IP (cabeçalhos
// x-ratelimit-limit / x-ratelimit-remaining); ao receber 429 o CNJ orienta aguardar 1 minuto.

const { EventEmitter } = require('events');
const store = require('./store');

const API = 'https://comunicaapi.pje.jus.br/api/v1/comunicacao';
const CHAVE = 'publicacoes';
const DIAS = 7;
const ITENS_POR_PAGINA = 100; // a API só aceita 5 ou 100
const MAX_PAGINAS = 5;
const MAX_CACHE = 300;
const MAX_VISTAS = 2000;
const TAM_RESUMO = 300;
const TIMEOUT_MS = 20000;
const PAUSA_MS = 400;
const ESPERA_429_MS = 60000;
const ATRASO_INICIAL_MS = 10000;
const INTERVALO_MS = 2 * 60 * 60 * 1000;

const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
  'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'
];

const eventos = new EventEmitter();
let sessao = null;
let emAndamento = null;
let timers = [];
let ultimoErro = null;

// ---------- Persistência ----------

function ler() {
  const d = store.get(CHAVE, {}) || {};
  return {
    oabs: Array.isArray(d.oabs) ? d.oabs.filter((o) => o && o.numero && o.uf) : [],
    vistas: Array.isArray(d.vistas) ? d.vistas : [],
    ultimaConsulta: Number(d.ultimaConsulta) || 0,
    cache: Array.isArray(d.cache) ? d.cache : [],
    // OABs já consultadas ao menos uma vez: a primeira leva não gera notificação.
    consultadas: Array.isArray(d.consultadas) ? d.consultadas : []
  };
}

function gravar(d) {
  store.set(CHAVE, d);
}

const chaveOab = (o) => `${o.numero}/${o.uf}`;

function normalizarOab(numero, uf) {
  const n = String(numero || '').replace(/[\s.-]/g, '').replace(/^0+(?=\d)/, '');
  const u = String(uf || '').trim().toUpperCase();
  if (!/^\d{1,7}$/.test(n)) throw new Error('Número da OAB inválido: use só dígitos (até 7).');
  if (!UFS.includes(u)) throw new Error('UF da OAB inválida.');
  return { numero: n, uf: u };
}

// ---------- Texto ----------

const ENTIDADES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª',
  sect: '§', deg: '°', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', bull: '•', middot: '·', szlig: 'ß'
};
{
  const marcas = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' };
  for (const letra of 'AEIOUYNCaeiouync') {
    for (const [nome, marca] of Object.entries(marcas)) {
      const c = (letra + marca).normalize('NFC');
      if (c.length === 1) ENTIDADES[letra + nome] = c;
    }
  }
}

function decodificar(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(cp); } catch { return m; }
    }
    return Object.hasOwn(ENTIDADES, e) ? ENTIDADES[e] : m;
  });
}

function textoPuro(html, { semTabelas = false } = {}) {
  let s = String(html || '');
  s = s.replace(/<(head|style|script)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  if (semTabelas) s = s.replace(/<table\b[\s\S]*?<\/table\s*>/gi, ' ');
  s = s.replace(/<[^>]*>/g, ' ');
  return decodificar(s).replace(/\s+/g, ' ').trim();
}

// Tira a lista de partes/advogados (tabelas HTML e o sufixo "- ADV: ..." do TJSP), que
// ocupa o resumo sem informar nada do conteúdo do ato.
function resumir(texto) {
  let s = textoPuro(texto, { semTabelas: true });
  if (s.length < 40) s = textoPuro(texto);
  const adv = s.search(/\s-\s*ADV(?:S|OGADOS?)?\s*:/i);
  if (adv > 40) s = s.slice(0, adv);
  if (s.length <= TAM_RESUMO) return s;
  const corte = s.lastIndexOf(' ', TAM_RESUMO);
  return `${s.slice(0, corte > TAM_RESUMO * 0.7 ? corte : TAM_RESUMO).replace(/[\s,.;:-]+$/, '')}…`;
}

function mascararProcesso(n) {
  const d = String(n || '').replace(/\D/g, '');
  if (d.length !== 20) return String(n || '');
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

function urlWeb(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

function converterItem(c, oab) {
  return {
    id: String(c.id),
    data: String(c.data_disponibilizacao || ''),
    tribunal: String(c.siglaTribunal || ''),
    processo: String(c.numeroprocessocommascara || mascararProcesso(c.numero_processo)),
    classe: String(c.nomeClasse || ''),
    tipo: String(c.tipoComunicacao || c.tipoDocumento || ''),
    orgao: String(c.nomeOrgao || ''),
    resumo: resumir(c.texto),
    link: urlWeb(c.link),
    certidao: c.hash ? `${API}/${encodeURIComponent(c.hash)}/certidao` : '',
    oabs: [oab]
  };
}

// ---------- Datas ----------

function dataLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- Rede ----------

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function buscar(url) {
  const opcoes = { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } };
  if (sessao && typeof sessao.fetch === 'function') return sessao.fetch(url, opcoes);
  return require('electron').net.fetch(url, opcoes);
}

async function buscarPagina(oab, inicio, fim, pagina) {
  const q = new URLSearchParams({
    numeroOab: oab.numero,
    ufOab: oab.uf,
    dataDisponibilizacaoInicio: inicio,
    dataDisponibilizacaoFim: fim,
    itensPorPagina: String(ITENS_POR_PAGINA),
    pagina: String(pagina)
  });
  for (let tentativa = 0; ; tentativa++) {
    const resp = await buscar(`${API}?${q}`);
    if (resp.status === 429) {
      if (tentativa >= 1) throw new Error('limite de consultas do DJEN atingido; tente mais tarde');
      await esperar(ESPERA_429_MS);
      continue;
    }
    if (!resp.ok) throw new Error(`o DJEN respondeu HTTP ${resp.status}`);
    const json = await resp.json();
    if (!json || !Array.isArray(json.items)) throw new Error('resposta inesperada do DJEN');
    const restantes = Number(resp.headers.get('x-ratelimit-remaining'));
    return { json, restantes: Number.isFinite(restantes) ? restantes : null };
  }
}

async function consultarOab(oab, inicio, fim) {
  const itens = [];
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    const { json, restantes } = await buscarPagina(oab, inicio, fim, pagina);
    for (const c of json.items) if (c && c.id != null) itens.push(converterItem(c, chaveOab(oab)));
    const total = Number(json.count) || 0;
    if (json.items.length < ITENS_POR_PAGINA || itens.length >= total) break;
    await esperar(restantes !== null && restantes <= 1 ? ESPERA_429_MS : PAUSA_MS);
  }
  return itens;
}

// ---------- Resultado ----------

function ordenar(itens) {
  return itens.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : Number(b.id) - Number(a.id)));
}

function montarResultado(d, erro) {
  const vistas = new Set(d.vistas);
  const itens = d.cache.map((i) => ({ ...i, nova: !vistas.has(i.id) }));
  const r = {
    itens,
    novas: itens.filter((i) => i.nova).length,
    oabs: d.oabs.map((o) => ({ ...o })),
    quando: d.ultimaConsulta || null
  };
  if (erro) r.erro = erro;
  return r;
}

function mensagemErro(erro) {
  const m = String((erro && erro.message) || erro || '');
  if (erro && (erro.name === 'TimeoutError' || erro.name === 'AbortError')) return 'o DJEN demorou demais para responder';
  if (/net::|fetch failed|ENOTFOUND|ECONN/i.test(m)) return 'sem conexão com o DJEN';
  return m || 'erro desconhecido';
}

async function executarConsulta() {
  const d = ler();
  if (!d.oabs.length) {
    ultimoErro = null;
    return montarResultado(d);
  }

  const hoje = new Date();
  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - DIAS);
  const [ini, fim] = [dataLocal(inicio), dataLocal(hoje)];

  const anteriores = new Set(d.cache.map((i) => i.id));
  const porId = new Map();
  const falhas = [];
  const consultadasAntes = new Set(d.consultadas);
  const okAgora = [];

  for (const [k, oab] of d.oabs.entries()) {
    if (k > 0) await esperar(PAUSA_MS);
    const chave = chaveOab(oab);
    let itens;
    try {
      itens = await consultarOab(oab, ini, fim);
      okAgora.push(chave);
    } catch (erro) {
      falhas.push(`OAB ${chave}: ${mensagemErro(erro)}`);
      // Mantém o que já se sabia dessa OAB até a próxima consulta bem-sucedida.
      itens = d.cache.filter((i) => (i.oabs || []).includes(chave)).map((i) => ({ ...i, oabs: [chave] }));
    }
    for (const item of itens) {
      const existente = porId.get(item.id);
      if (existente) {
        if (!existente.oabs.includes(chave)) existente.oabs.push(chave);
      } else {
        porId.set(item.id, item);
      }
    }
  }

  // Lê de novo: a configuração pode ter mudado durante a consulta (OAB removida, vistas).
  const atual = ler();
  const ativas = new Set(atual.oabs.map(chaveOab));
  const itens = ordenar([...porId.values()].filter((i) => i.oabs.some((o) => ativas.has(o)))).slice(0, MAX_CACHE);

  atual.cache = itens;
  if (okAgora.length) atual.ultimaConsulta = Date.now();
  atual.consultadas = [...new Set([...atual.consultadas, ...okAgora])].filter((c) => ativas.has(c));
  gravar(atual);

  const erro = falhas.length
    ? falhas.length === d.oabs.length
      ? `Não foi possível consultar o DJEN agora (${falhas.join('; ')}).`
      : `Consulta parcial: ${falhas.join('; ')}.`
    : null;
  ultimoErro = erro;

  const resultado = montarResultado(atual, erro);
  const vistas = new Set(atual.vistas);
  const recentes = resultado.itens.filter(
    (i) => !anteriores.has(i.id) && !vistas.has(i.id) && i.oabs.some((o) => consultadasAntes.has(o))
  );
  if (recentes.length) notificar(recentes);
  return resultado;
}

function notificar(itens) {
  try {
    const { Notification } = require('electron');
    if (!Notification.isSupported()) return;
    const oabs = [...new Set(itens.flatMap((i) => i.oabs))];
    const n = itens.length;
    const body = `${n} ${n === 1 ? 'nova publicação' : 'novas publicações'} para OAB ${oabs.join(', ')}`;
    const notif = new Notification({ title: 'Novas publicações no DJEN', body });
    notif.on('click', () => eventos.emit('abrir-inicio'));
    notif.show();
  } catch (erro) {
    console.warn('[publicacoes] falha ao notificar:', erro.message);
  }
}

// ---------- API do módulo ----------

function emitir(r) {
  eventos.emit('atualizar', r);
  return r;
}

function consultar({ forcar = false } = {}) {
  // Pedido forçado durante uma consulta (ex.: OAB recém-cadastrada): roda de novo ao terminar.
  if (emAndamento) {
    return forcar ? emAndamento.then(() => consultar({ forcar: true })) : emAndamento;
  }
  const d = ler();
  if (!forcar && d.ultimaConsulta && Date.now() - d.ultimaConsulta < INTERVALO_MS) {
    return Promise.resolve(montarResultado(d, ultimoErro));
  }
  emAndamento = executarConsulta()
    .catch((erro) => {
      console.error('[publicacoes] falha na consulta:', erro);
      ultimoErro = `Não foi possível consultar o DJEN agora (${mensagemErro(erro)}).`;
      return montarResultado(ler(), ultimoErro);
    })
    .then(emitir)
    .finally(() => { emAndamento = null; });
  return emAndamento;
}

function resultado() {
  return montarResultado(ler(), ultimoErro);
}

function oabs() {
  return ler().oabs.map((o) => ({ ...o }));
}

function adicionarOab(numero, uf) {
  const oab = normalizarOab(numero, uf);
  const d = ler();
  if (!d.oabs.some((o) => chaveOab(o) === chaveOab(oab))) {
    d.oabs.push(oab);
    gravar(d);
  }
  return oabs();
}

function removerOab(numero, uf) {
  const chave = chaveOab(normalizarOab(numero, uf));
  const d = ler();
  d.oabs = d.oabs.filter((o) => chaveOab(o) !== chave);
  d.consultadas = d.consultadas.filter((c) => c !== chave);
  d.cache = d.cache
    .map((i) => ({ ...i, oabs: (i.oabs || []).filter((o) => o !== chave) }))
    .filter((i) => i.oabs.length);
  if (!d.oabs.length) ultimoErro = null;
  gravar(d);
  emitir(montarResultado(d, ultimoErro));
  return oabs();
}

function marcarVistas(ids) {
  const lista = (Array.isArray(ids) ? ids : [ids]).map(String).filter(Boolean);
  const d = ler();
  if (lista.length) {
    const vistas = [...d.vistas.filter((v) => !lista.includes(v)), ...lista];
    d.vistas = vistas.slice(-MAX_VISTAS);
    gravar(d);
  }
  return emitir(montarResultado(d, ultimoErro));
}

function naoVistas() {
  return resultado().novas;
}

function configurar({ session } = {}) {
  sessao = session || null;
  for (const t of timers) clearTimeout(t), clearInterval(t);
  timers = [
    setTimeout(() => consultar().catch(() => {}), ATRASO_INICIAL_MS),
    setInterval(() => consultar({ forcar: true }).catch(() => {}), INTERVALO_MS)
  ];
}

module.exports = {
  configurar,
  consultar,
  resultado,
  oabs,
  adicionarOab,
  removerOab,
  marcarVistas,
  naoVistas,
  UFS,
  on: (evento, cb) => eventos.on(evento, cb),
  off: (evento, cb) => eventos.off(evento, cb),
  // Exportado para testes.
  _resumir: resumir
};
