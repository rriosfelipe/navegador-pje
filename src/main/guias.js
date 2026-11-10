'use strict'

// Guias da Justiça do Trabalho a partir do processo aberto na aba:
// - custas: GRU JT (gru.jt.jus.br), com tribunal, categoria "Judicial", serviço "Custas
//   Judiciais - JT", número do processo e CPF/CNPJ do reclamado preenchidos;
// - depósito recursal: SIF do TRT (pje.trtNN.jus.br/sif), com o número do processo. O próprio SIF
//   oferece Caixa ou Banco do Brasil depois de validar o processo.
// O navegador só abre a página oficial e preenche esses campos. Valor, conferência e emissão
// ficam com o usuário; nada é enviado sozinho.

const { dialog } = require('electron')

const URL_GRU = 'https://gru.jt.jus.br/gru'
const urlSif = (trt) => `https://pje.trt${trt}.jus.br/sif/boleto/novo`

const TEMPO_PAGINA_MS = 25000

// ---- número do processo (CNJ) ------------------------------------------------------------

const CNJ_RE = /(\d{7})-?(\d{2})\.?(\d{4})\.?(\d)\.?(\d{2})\.?(\d{4})/g

// Dígito verificador da Resolução CNJ 65/2008 (módulo 97, ISO 7064).
function digitoConfere(n, dd, ano, j, tr, origem) {
  try {
    const resto = BigInt(`${n}${ano}${j}${tr}${origem}00`) % 97n
    return 98n - resto === BigInt(dd)
  } catch {
    return false
  }
}

// Primeiro número de processo válido da Justiça do Trabalho (segmento 5) no texto.
function acharCnj(texto) {
  for (const m of String(texto || '').matchAll(CNJ_RE)) {
    const [, n, dd, ano, j, tr, origem] = m
    if (j !== '5' || !digitoConfere(n, dd, ano, j, tr, origem)) continue
    return { numero: `${n}-${dd}.${ano}.${j}.${tr}.${origem}`, tr: Number(tr) }
  }
  return null
}

// Texto selecionado em qualquer quadro da aba; título, cabeçalho e id da página do processo.
const LER_SELECAO = `String(window.getSelection ? window.getSelection() : '').slice(0, 2000)`
const LER_PAGINA = `(() => {
  const m = /\\/processo\\/(\\d+)/.exec(location.pathname + location.hash);
  let cabecalho = '';
  if (m) {
    const h = document.querySelector('pje-cabecalho-processo, pje-cabecalho, [class*="cabecalho"], header');
    cabecalho = (h && h.innerText) || '';
    if (!/\\d{7}-\\d{2}\\.\\d{4}\\.5\\.\\d{2}\\.\\d{4}/.test(cabecalho)) cabecalho = document.body ? document.body.innerText.slice(0, 4000) : '';
  }
  return { titulo: document.title || '', cabecalho: cabecalho.slice(0, 4000), idProcesso: m ? m[1] : null };
})()`

async function executar(alvo, codigo) {
  try {
    return await alvo.executeJavaScript(codigo, true)
  } catch {
    return null
  }
}

// Ordem: o que o usuário selecionou, depois o título, depois o cabeçalho da página do processo.
async function processoDaAba(wc) {
  if (!wc || wc.isDestroyed()) return null
  let quadros = []
  try {
    quadros = wc.mainFrame.framesInSubtree
  } catch {
    quadros = [wc.mainFrame]
  }
  const pagina = (await executar(wc.mainFrame, LER_PAGINA)) || {}
  const daPagina = acharCnj(pagina.titulo) || acharCnj(pagina.cabecalho)
  const idProcesso = pagina.idProcesso || null
  for (const q of quadros) {
    const achado = acharCnj(await executar(q, LER_SELECAO))
    // Número selecionado de outro processo (no painel, por exemplo): as partes desta página não
    // são dele, e a guia sai sem CPF/CNPJ.
    if (achado) return { ...achado, idProcesso, partesDaPagina: !!daPagina && daPagina.numero === achado.numero }
  }
  return daPagina ? { ...daPagina, idProcesso, partesDaPagina: true } : null
}

// TRT pelo número do processo; sem número, pelo endereço da aba (pje.trtNN.jus.br).
function trtDe(processo, url) {
  if (processo && processo.tr >= 1 && processo.tr <= 24) return processo.tr
  const m = /^https:\/\/[a-z0-9.-]*\btrt(\d{1,2})\.jus\.br\//i.exec(String(url || ''))
  const n = m ? Number(m[1]) : 0
  return n >= 1 && n <= 24 ? n : null
}

// ---- partes (para o CPF/CNPJ de quem paga as custas) ----------------------------------------

const soDigitos = (v) => String(v || '').replace(/\D/g, '')

function formatarDocumento(d) {
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
  return d
}

function poloDe(valor) {
  const v = String(valor || '').toUpperCase()
  if (v === 'A' || v.startsWith('ATIV')) return 'ativo'
  if (v === 'P' || v.startsWith('PASSIV')) return 'passivo'
  if (v === 'T' || v.startsWith('TERC') || v.startsWith('OUTR')) return 'outros'
  return null
}

const CAMPOS_DOCUMENTO = ['documento', 'numeroDocumento', 'documentoPrincipal', 'cpfCnpj', 'cnpj', 'cpf', 'login']
const CAMPOS_NOME = ['nome', 'nomeParte', 'nomePessoa', 'razaoSocial']
// Advogados e procuradores ficam fora: o CPF deles não é de quem paga as custas.
const CHAVE_REPRESENTANTE = /represent|advog|procurad/i

// Resposta de /pje-comum-api/api/processos/id/{id}/partes. O formato não é documentado; o
// leitor aceita tanto { ATIVO: [...], PASSIVO: [...] } quanto uma lista com o campo "polo".
function partesDaApi(dados) {
  const partes = []
  const visitar = (no, polo, profundidade) => {
    if (!no || profundidade > 6) return
    if (Array.isArray(no)) return no.forEach((x) => visitar(x, polo, profundidade + 1))
    if (typeof no !== 'object') return
    const poloProprio = poloDe(no.polo || no.tipoPolo || no.poloParte) || polo
    const papel = [no.tipo, no.tipoParte, no.papel, no.tipoParticipacao].filter((v) => typeof v === 'string').join(' ')
    if (CHAVE_REPRESENTANTE.test(papel)) return
    const docCampo = CAMPOS_DOCUMENTO.map((c) => no[c]).find((v) => [11, 14].includes(soDigitos(v).length))
    const nome = CAMPOS_NOME.map((c) => no[c]).find((v) => typeof v === 'string' && v.trim())
    if (docCampo && nome) partes.push({ polo: poloProprio, nome: nome.trim(), documento: soDigitos(docCampo) })
    for (const [chave, valor] of Object.entries(no)) {
      if (CHAVE_REPRESENTANTE.test(chave) || !valor || typeof valor !== 'object') continue
      visitar(valor, poloDe(chave) || poloProprio, profundidade + 1)
    }
  }
  visitar(dados, null, 0)
  return partes
}

// Plano B: o quadro "Polo Passivo" aberto na tela do processo (clique no número do processo).
// Só o trecho do polo passivo; CNPJ primeiro (advogado não tem CNPJ), senão o primeiro CPF, que
// é o da parte (os advogados vêm depois dela).
function partesDoTexto(texto) {
  const t = String(texto || '')
  const inicio = t.search(/polo\s+passivo/i)
  if (inicio < 0) return []
  const resto = t.slice(inicio)
  const fim = resto.slice(12).search(/outros\s+interessados|polo\s+ativo/i)
  const trecho = fim >= 0 ? resto.slice(0, fim + 12) : resto.slice(0, 4000)
  const cnpjs = [...trecho.matchAll(/CNPJ:?\s*([\d./-]{14,18})/gi)].map((m) => soDigitos(m[1])).filter((d) => d.length === 14)
  const docs = cnpjs.length ? cnpjs : [...trecho.matchAll(/CPF:?\s*([\d.-]{11,14})/gi)].slice(0, 1).map((m) => soDigitos(m[1]))
  return [...new Set(docs)].map((documento) => {
    const antes = trecho.slice(0, trecho.indexOf(formatarDocumento(documento)) >= 0 ? trecho.indexOf(formatarDocumento(documento)) : 0)
    const linhas = antes.split('\n').map((l) => l.trim()).filter((l) => l && !/^(cnpj|cpf|r[ée]u|polo)/i.test(l))
    return { polo: 'passivo', nome: linhas[linhas.length - 1] || formatarDocumento(documento), documento }
  })
}

const LER_PARTES = (url) => `(async () => {
  try {
    const r = await fetch(${JSON.stringify(url)}, { credentials: 'include', headers: { Accept: 'application/json' } });
    if (!r.ok) return { status: r.status };
    return { dados: await r.json() };
  } catch (e) {
    return { erro: String((e && e.message) || e) };
  }
})()`
const LER_TEXTO = `document.body ? document.body.innerText.slice(0, 60000) : ''`

// Partes do polo passivo do processo aberto, sem repetir documento.
async function reclamados(wc, processo) {
  let partes = []
  if (!processo || !processo.partesDaPagina) return []
  if (processo.idProcesso) {
    try {
      const origem = new URL(wc.getURL()).origin
      const r = await executar(wc.mainFrame, LER_PARTES(`${origem}/pje-comum-api/api/processos/id/${processo.idProcesso}/partes`))
      if (r && r.dados) partes = partesDaApi(r.dados)
      else console.warn('[guias] partes do processo indisponíveis:', r ? r.status || r.erro : 'sem resposta')
    } catch (erro) {
      console.warn('[guias] partes do processo:', erro.message)
    }
  }
  if (!partes.some((p) => p.polo === 'passivo')) partes = partesDoTexto(await executar(wc.mainFrame, LER_TEXTO))
  const vistos = new Set()
  return partes.filter((p) => p.polo === 'passivo' && !vistos.has(p.documento) && vistos.add(p.documento))
}

// Um reclamado: ele. Vários: o usuário escolhe (ou deixa em branco).
async function escolherPagador(janela, lista) {
  if (lista.length <= 1) return lista[0] || null
  const opcoes = lista.slice(0, 5)
  const { response } = await dialog.showMessageBox(janela, {
    type: 'question',
    title: 'Guia de custas',
    message: 'Quem paga as custas?',
    detail: 'O processo tem mais de um reclamado. O CPF/CNPJ escolhido vai para a guia.',
    buttons: [...opcoes.map((p) => `${p.nome} (${formatarDocumento(p.documento)})`), 'Deixar em branco'],
    cancelId: opcoes.length,
    noLink: true
  })
  return opcoes[response] || null
}

// ---- preenchimento ---------------------------------------------------------------------------

// Espera a página terminar de carregar (ou o tempo esgotar).
function aposCarregar(wc) {
  return new Promise((resolve) => {
    if (wc.isDestroyed()) return resolve(false)
    let feito = false
    const fim = (ok) => {
      if (feito) return
      feito = true
      clearTimeout(timer)
      wc.removeListener('did-finish-load', carregou)
      resolve(ok)
    }
    const carregou = () => fim(true)
    const timer = setTimeout(() => fim(false), TEMPO_PAGINA_MS)
    wc.once('did-finish-load', carregou)
  })
}

// Código executado na página: espera o campo aparecer (as páginas são Angular), foca e seleciona
// o conteúdo. Devolve true quando o campo está pronto para o texto.
function codigoFocar(seletorJs) {
  return `(async () => {
    const achar = () => { try { return (${seletorJs})(); } catch { return null; } };
    for (let i = 0; i < 60; i++) {
      const campo = achar();
      if (campo && !campo.disabled) {
        campo.scrollIntoView({ block: 'center' });
        campo.focus();
        if (typeof campo.select === 'function') campo.select();
        return document.activeElement === campo;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  })()`
}

// Escolhe as opções dos combos da GRU (PrimeNG): abre o combo e clica na opção com o texto exato.
function codigoGru(trtTexto) {
  return `(async () => {
    const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
    const escolher = async (id, texto) => {
      for (let i = 0; i < 60 && !document.getElementById(id); i++) await esperar(250);
      const rotulo = document.getElementById(id);
      if (!rotulo) return false;
      if (rotulo.innerText.trim() === texto) return true;
      (rotulo.closest('.p-dropdown, .p-select') || rotulo).click();
      for (let i = 0; i < 20; i++) {
        await esperar(150);
        const opcao = [...document.querySelectorAll('[role="option"]')].find((o) => o.innerText.trim() === texto);
        if (opcao) { opcao.click(); await esperar(400); return document.getElementById(id).innerText.trim() === texto; }
      }
      document.body.click();
      return false;
    };
    const r = { ug: false, categoria: false, servico: false };
    if (${JSON.stringify(trtTexto)}) r.ug = await escolher('ugInput', ${JSON.stringify(trtTexto)});
    if (r.ug) r.categoria = await escolher('categoriaServicoInput', 'Judicial');
    if (r.categoria) r.servico = await escolher('servicoUGInput', 'Custas Judiciais - JT');
    return r;
  })()`
}

const CAMPO_GRU_PROCESSO = `() => document.getElementById('referencia')`
const CAMPO_GRU_DOCUMENTO = `() => document.getElementById('cnpjCpf')`
const CAMPO_SIF = `() => {
  const f = [...document.querySelectorAll('mat-form-field')].find((x) => /n[uú]mero do processo/i.test(x.innerText));
  return (f && f.querySelector('input')) || document.querySelector('input[id^="mat-input"]');
}`

// Digita o texto como se fosse o usuário (respeita as máscaras dos campos).
async function digitarNoCampo(wc, seletorJs, texto) {
  if (!texto || wc.isDestroyed()) return false
  const pronto = await executar(wc.mainFrame, codigoFocar(seletorJs))
  if (!pronto || wc.isDestroyed()) return false
  wc.insertText(texto)
  return true
}

function avisar(janela, opcoes) {
  const base = { type: 'info', buttons: ['OK'], noLink: true }
  return janela && !janela.isDestroyed()
    ? dialog.showMessageBox(janela, { ...base, ...opcoes })
    : dialog.showMessageBox({ ...base, ...opcoes })
}

// ---- botões ----------------------------------------------------------------------------------

// janela: JanelaPJe; tipo: 'custas' | 'deposito'.
async function abrir(janela, tipo) {
  const atual = janela.selecionada
  const wc = atual && !atual.webContents.isDestroyed() ? atual.webContents : null
  const processo = await processoDaAba(wc)
  const trt = trtDe(processo, wc ? wc.getURL() : '')
  const novaAba = (url) => janela.novaAba(url, atual ? { groupKey: atual.groupKey, apos: atual.id } : {})

  if (tipo === 'custas') {
    // As partes são lidas antes de trocar de aba, na página do processo.
    const pagador = processo && wc ? await escolherPagador(janela.window, await reclamados(wc, processo)) : null
    const tab = novaAba(URL_GRU)
    if (!(await aposCarregar(tab.webContents))) return
    const ug = trt ? `Tribunal Regional do Trabalho da ${trt}ª Região` : null
    const escolhas = await executar(tab.webContents.mainFrame, codigoGru(ug))
    if (!escolhas || !escolhas.servico) return
    if (processo) await digitarNoCampo(tab.webContents, CAMPO_GRU_PROCESSO, processo.numero)
    if (pagador) await digitarNoCampo(tab.webContents, CAMPO_GRU_DOCUMENTO, formatarDocumento(pagador.documento))
    return
  }

  if (tipo !== 'deposito') return
  if (!trt) {
    await avisar(janela.window, {
      title: 'Guia de depósito recursal',
      message: 'Não encontrei o processo nesta aba.',
      detail:
        'Abra o processo no PJe do TRT, ou selecione o número do processo na página, e clique de novo. ' +
        'A guia de depósito é emitida no SIF do TRT, que oferece Caixa ou Banco do Brasil.'
    })
    return
  }
  const tab = novaAba(urlSif(trt))
  if (!processo || !(await aposCarregar(tab.webContents))) return
  await digitarNoCampo(tab.webContents, CAMPO_SIF, processo.numero)
}

module.exports = { abrir, acharCnj, trtDe, partesDaApi, partesDoTexto, formatarDocumento }
