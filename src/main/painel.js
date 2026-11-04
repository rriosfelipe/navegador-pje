'use strict'

// Leitura do painel do advogado do PJe-JT (Acervo Geral e Meus Expedientes) com a sessão do
// próprio app. Por enquanto só o teste: confere se a API interna do painel responde a uma aba
// aberta do tribunal e ao processo principal (sem aba). Não grava arquivo e não mostra nomes nem
// números de processo: pede só a primeira linha de cada painel e mostra os totais.

const { dialog } = require('electron')

const PAINEIS = [
  { nome: 'Acervo geral', params: 'tipoPainelAdvogado=1&idPainelAdvogadoEnum=1' },
  {
    nome: 'Meus expedientes',
    params: 'agrupadorExpediente=I&agrupadorExpediente=N&tipoPainelAdvogado=2&idPainelAdvogadoEnum=2'
  }
]
const HOST_PJE_JT = /^https:\/\/pje\.trt\d{1,2}\.jus\.br\//i
const TEMPO_MAXIMO_MS = 20000

// O id do advogado não vem de nenhum endpoint de perfil: aparece nas requisições que a própria
// página do painel faz (/paineladvogado/{id}/...).
const CODIGO_ID = `(() => {
  for (const e of performance.getEntriesByType('resource')) {
    const m = e.name.match(/\\/paineladvogado\\/(\\d+)\\//);
    if (m) return m[1];
  }
  return null;
})()`

const comPrazo = (promessa) =>
  Promise.race([promessa, new Promise((ok) => setTimeout(() => ok({ erro: 'sem resposta em 20 s' }), TEMPO_MAXIMO_MS))])

async function pelaAba(wc, url) {
  const codigo = `fetch(${JSON.stringify(url)}, { credentials: 'include', headers: { Accept: 'application/json' } })
    .then(async (r) => {
      if (!r.ok) return { status: r.status };
      const j = await r.json();
      return { status: r.status, total: j && j.totalRegistros };
    })
    .catch((e) => ({ erro: String(e && e.message || e) }))`
  try {
    return await comPrazo(wc.executeJavaScript(codigo))
  } catch (erro) {
    return { erro: erro.message }
  }
}

async function pelaSessao(sessao, url) {
  try {
    return await comPrazo((async () => {
      const r = await sessao.fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } })
      if (!r.ok) return { status: r.status }
      const j = await r.json()
      return { status: r.status, total: j && j.totalRegistros }
    })())
  } catch (erro) {
    return { erro: erro.message }
  }
}

function descrever(r) {
  if (!r) return 'sem resposta'
  if (r.erro) return `falhou (${r.erro})`
  if (typeof r.total === 'number') return `funcionou: ${r.total} ${r.total === 1 ? 'item' : 'itens'}`
  if (r.status === 401 || r.status === 403) return `recusado pelo PJe (HTTP ${r.status})`
  return `resposta inesperada (HTTP ${r.status})`
}

const mostrar = (janela, opcoes) =>
  janela && !janela.isDestroyed()
    ? dialog.showMessageBox(janela, { title: 'Teste do painel do PJe', buttons: ['OK'], noLink: true, ...opcoes })
    : dialog.showMessageBox({ title: 'Teste do painel do PJe', buttons: ['OK'], noLink: true, ...opcoes })

// abas: webContents das abas abertas (todas as janelas).
async function testar(janela, abas) {
  const doJt = (abas || []).filter((wc) => wc && !wc.isDestroyed() && HOST_PJE_JT.test(wc.getURL()))
  let aba = null
  let idAdvogado = null
  for (const wc of doJt) {
    try {
      idAdvogado = await comPrazo(wc.executeJavaScript(CODIGO_ID))
    } catch {
      idAdvogado = null
    }
    if (typeof idAdvogado === 'string' && /^\d+$/.test(idAdvogado)) {
      aba = wc
      break
    }
  }
  if (!aba) {
    await mostrar(janela, {
      type: 'info',
      message: 'Não encontrei o painel do advogado nas abas abertas.',
      detail:
        'Entre no PJe de um TRT, abra o Acervo Geral ou os Meus Expedientes, espere a lista carregar ' +
        'e rode o teste de novo, com essa aba aberta.'
    })
    return null
  }

  const origem = new URL(aba.getURL()).origin
  const resultados = []
  for (const p of PAINEIS) {
    const url = `${origem}/pje-comum-api/api/paineladvogado/${idAdvogado}/processos?${p.params}` +
      '&pagina=1&tamanhoPagina=1&ordenacaoCrescente=false'
    const viaAba = await pelaAba(aba, url)
    const viaApp = await pelaSessao(aba.session, url)
    resultados.push({ painel: p.nome, viaAba, viaApp })
  }

  const linhas = resultados.map((r) =>
    `${r.painel}\n   pela aba aberta: ${descrever(r.viaAba)}\n   pelo app, sem aba: ${descrever(r.viaApp)}`)
  await mostrar(janela, {
    type: 'info',
    message: `Painel encontrado em ${new URL(origem).hostname}.`,
    detail:
      linhas.join('\n\n') +
      '\n\nConfira se os totais batem com os da tela do PJe. Nada foi gravado: o teste pediu só a primeira ' +
      'linha de cada painel.'
  })
  return { host: new URL(origem).hostname, resultados }
}

module.exports = { testar }
