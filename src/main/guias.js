'use strict'

// Guias da Justiça do Trabalho a partir do processo aberto na aba:
// - custas: GRU JT (gru.jt.jus.br), com tribunal, categoria "Judicial", serviço "Custas
//   Judiciais - JT" e número do processo preenchidos;
// - depósito recursal: guia de depósito judicial do TRT, pelo Banco do Brasil (SisconDJ) ou pela
//   Caixa (SIF), com o número do processo preenchido.
// O navegador só abre a página oficial e preenche esses campos. CPF/CNPJ, valor, conferência e
// emissão ficam com o usuário; nada é enviado sozinho.

const { dialog } = require('electron')
const store = require('./store')

// Banco da guia de depósito: "perguntar" a cada vez, "bb" ou "caixa". Sem valor gravado (primeiro
// uso), o diálogo vem com "usar sempre este banco" marcado; a troca fica em Configurações.
const BANCOS = ['perguntar', 'bb', 'caixa']
const CHAVE_BANCO = 'depositoBanco'

function bancoPadrao() {
  const v = store.get(CHAVE_BANCO)
  return BANCOS.includes(v) ? v : 'perguntar'
}

function definirBancoPadrao(valor) {
  if (!BANCOS.includes(valor)) throw new Error('Banco inválido')
  store.set(CHAVE_BANCO, valor)
  return valor
}

const URL_GRU = 'https://gru.jt.jus.br/gru'

// SIF (Caixa): sistema satélite do PJe, mesmo endereço em todos os TRTs que o publicam.
const urlSif = (trt) => `https://pje.trt${trt}.jus.br/sif/boleto/novo`

// SisconDJ (Banco do Brasil): cada TRT tem o seu endereço, sem padrão único. Levantado nas
// páginas de guias dos tribunais em 9/11/2026. TRT sem endereço conhecido usa o portal de
// depósitos judiciais do BB (que não recebe o número do processo pelo navegador).
const SISCONDJ = {
  1: 'https://pje.trt1.jus.br/siscondj/pages/guia/publica/',
  2: 'https://alvaraeletronico.trt2.jus.br/portaltrtsp/pages/guia/publica/',
  3: 'https://siscondj.trt3.jus.br/portaltrtmg/pages/guia/publica/',
  5: 'https://siscondj.trt5.jus.br/siscondj/pages/guia/publica/',
  7: 'https://pje.trt7.jus.br/siscondj/pages/guia/publica/',
  9: 'https://www.trt9.jus.br/siscondjtrtpr/pages/guia/publica/',
  12: 'https://siscondj.trt12.jus.br/siscondj/pages/guia/publica/',
  13: 'https://siscondj.trt13.jus.br/siscondj/pages/guia/publica/',
  15: 'https://siscondj.trt15.jus.br/portaltrt15/pages/guia/publica/',
  17: 'https://pje.trt17.jus.br/siscondj/pages/guia/publica/',
  21: 'https://pje.trt21.jus.br/alvaraeletronico/pages/guia/publica/',
  23: 'https://siscondj.trt23.jus.br/siscondj/pages/guia/publica/',
  24: 'https://siscondj.trt24.jus.br/siscondj/pages/guia/publica/'
}
const URL_BB_DEPOSITOS = 'https://www63.bb.com.br/portalbb/djo/id/IdDeposito,802,4647,4648,0,1.bbx'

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

// Texto selecionado em qualquer quadro da aba; título e cabeçalho do quadro principal.
const LER_SELECAO = `String(window.getSelection ? window.getSelection() : '').slice(0, 2000)`
const LER_PAGINA = `(() => {
  const naPaginaDoProcesso = /\\/processo\\/\\d+/.test(location.pathname + location.hash);
  let cabecalho = '';
  if (naPaginaDoProcesso) {
    const h = document.querySelector('pje-cabecalho-processo, pje-cabecalho, [class*="cabecalho"], header');
    cabecalho = (h && h.innerText) || '';
    if (!/\\d{7}-\\d{2}\\.\\d{4}\\.5\\.\\d{2}\\.\\d{4}/.test(cabecalho)) cabecalho = document.body ? document.body.innerText.slice(0, 4000) : '';
  }
  return { titulo: document.title || '', cabecalho: cabecalho.slice(0, 4000) };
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
  for (const q of quadros) {
    const achado = acharCnj(await executar(q, LER_SELECAO))
    if (achado) return achado
  }
  const pagina = await executar(wc.mainFrame, LER_PAGINA)
  if (!pagina) return null
  return acharCnj(pagina.titulo) || acharCnj(pagina.cabecalho)
}

// TRT pelo número do processo; sem número, pelo endereço da aba (pje.trtNN.jus.br).
function trtDe(processo, url) {
  if (processo && processo.tr >= 1 && processo.tr <= 24) return processo.tr
  const m = /^https:\/\/[a-z0-9.-]*\btrt(\d{1,2})\.jus\.br\//i.exec(String(url || ''))
  const n = m ? Number(m[1]) : 0
  return n >= 1 && n <= 24 ? n : null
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

// Código executado na página: espera o campo aparecer (as três páginas são Angular ou carregam
// por script), foca e seleciona o conteúdo. Devolve true quando o campo está pronto para o texto.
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

const CAMPO_GRU = `() => document.getElementById('referencia')`
const CAMPO_SISCONDJ = `() => document.getElementById('txt_numeroProcesso')`
const CAMPO_SIF = `() => {
  const f = [...document.querySelectorAll('mat-form-field')].find((x) => /n[uú]mero do processo/i.test(x.innerText));
  return (f && f.querySelector('input')) || document.querySelector('input[id^="mat-input"]');
}`

// Digita o número como se fosse o usuário (respeita as máscaras dos campos).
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
    const tab = novaAba(URL_GRU)
    if (!(await aposCarregar(tab.webContents))) return
    const ug = trt ? `Tribunal Regional do Trabalho da ${trt}ª Região` : null
    const escolhas = await executar(tab.webContents.mainFrame, codigoGru(ug))
    if (processo && escolhas && escolhas.servico) await digitarNoCampo(tab.webContents, CAMPO_GRU, processo.numero)
    return
  }

  if (tipo !== 'deposito') return
  if (!trt) {
    await avisar(janela.window, {
      title: 'Guia de depósito recursal',
      message: 'Não encontrei o processo nesta aba.',
      detail:
        'Abra o processo no PJe do TRT, ou selecione o número do processo na página, e clique de novo. ' +
        'A guia de depósito é emitida no sistema do banco de cada TRT.'
    })
    return
  }
  let banco = bancoPadrao()
  if (banco === 'perguntar') {
    const primeiraVez = !BANCOS.includes(store.get(CHAVE_BANCO))
    const { response, checkboxChecked } = await dialog.showMessageBox(janela.window, {
      type: 'question',
      title: 'Guia de depósito recursal',
      message: processo ? `Processo ${processo.numero} (TRT da ${trt}ª Região)` : `TRT da ${trt}ª Região`,
      detail: processo
        ? 'Em qual banco emitir a guia? Ela abre numa aba nova com o número do processo preenchido. ' +
          'O depositante, o valor e a emissão ficam com você.'
        : 'O número do processo não foi encontrado nesta aba (dica: selecione o número na página antes ' +
          'de clicar). Em qual banco abrir a guia? O número, o depositante, o valor e a emissão ficam com você.',
      buttons: ['Banco do Brasil (SisconDJ)', 'Caixa (SIF)', 'Cancelar'],
      defaultId: 0,
      cancelId: 2,
      checkboxLabel: 'Usar sempre este banco (dá para trocar em Configurações)',
      checkboxChecked: primeiraVez,
      noLink: true
    })
    if (response === 2) return
    banco = response === 0 ? 'bb' : 'caixa'
    if (checkboxChecked) definirBancoPadrao(banco)
  }
  const bb = banco === 'bb'
  if (bb && !SISCONDJ[trt]) {
    // Sem endereço do SisconDJ deste TRT: portal nacional do BB, sem preenchimento.
    novaAba(URL_BB_DEPOSITOS)
    await avisar(janela.window, {
      title: 'Guia de depósito recursal',
      message: `O endereço do SisconDJ do TRT da ${trt}ª Região não está cadastrado no navegador.`,
      detail:
        'Abri o portal de depósitos judiciais do Banco do Brasil. Preencha o número do processo ' +
        (processo ? `(${processo.numero}) ` : '') +
        'por lá, ou use a opção Caixa (SIF), que em alguns TRTs também emite boleto do Banco do Brasil.'
    })
    return
  }
  const tab = novaAba(bb ? SISCONDJ[trt] : urlSif(trt))
  if (!processo || !(await aposCarregar(tab.webContents))) return
  await digitarNoCampo(tab.webContents, bb ? CAMPO_SISCONDJ : CAMPO_SIF, processo.numero)
}

module.exports = { abrir, acharCnj, trtDe, bancoPadrao, definirBancoPadrao, BANCOS }
