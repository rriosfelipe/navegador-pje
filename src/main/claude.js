'use strict'

// Enviar ao Claude: copia o trecho selecionado (ou, sem seleção, o texto da aba) e abre o Claude
// no navegador padrão do Windows, onde você cola com Ctrl+V. Nada sai do navegador sozinho: a IA
// não vê a aba, e o envio é a colagem, feita por você.
// Sem seleção, junta o texto de todos os quadros http(s), porque o PJe mostra documentos em
// iframes. Aba que mostra um PDF: o texto dele não é acessível daqui; oferece salvar o arquivo
// para anexar no Claude. Do endereço da página vai só o domínio (links do PJe podem levar chave
// de acesso ao documento na query).

const { clipboard, dialog, shell } = require('electron')
const store = require('./store')
const downloads = require('./downloads')

const URL_CLAUDE = 'https://claude.ai/new'
const LIMITE = 400000
const CHAVE_AVISO = 'claudeSemAviso'

const LER_SELECAO = `(() => { try { return String(window.getSelection ? window.getSelection().toString() : ''); } catch { return ''; } })()`
const LER_TEXTO = `(() => { try { return document.body ? String(document.body.innerText || '') : ''; } catch { return ''; } })()`

const caixa = (janela, tipo, opcoes) => (janela ? dialog[tipo](janela, opcoes) : dialog[tipo](opcoes))

function hostDe(url) {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

async function lerQuadros(wc, script) {
  const quadros = wc.mainFrame.framesInSubtree.filter((q) => /^https?:/i.test(String(q.url || '')))
  const textos = []
  for (const q of quadros) {
    try {
      const t = String((await q.executeJavaScript(script)) || '').trim()
      if (t) textos.push({ principal: q === wc.mainFrame, host: hostDe(q.url), texto: t })
    } catch {
      /* quadro sem acesso ou descarregado */
    }
  }
  return textos
}

function juntar(textos) {
  if (textos.length === 1) return textos[0].texto
  return textos.map((t) => (t.principal ? t.texto : `--- quadro: ${t.host} ---\n${t.texto}`)).join('\n\n')
}

async function abrirClaude() {
  await shell.openExternal(URL_CLAUDE)
}

async function enviar(wc, janela) {
  if (!wc || wc.isDestroyed()) return

  if (downloads.mostraPdf(wc)) {
    const { response } = await caixa(janela, 'showMessageBox', {
      type: 'info',
      title: 'Enviar ao Claude',
      message: 'Esta aba mostra um PDF',
      detail: 'O texto do PDF não pode ser copiado daqui. Salve o arquivo e anexe-o no Claude (arraste ou use o clipe).',
      buttons: ['Salvar o PDF e abrir o Claude', 'Cancelar'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    })
    if (response !== 0) return
    const salvo = await downloads.salvarPdf(wc, janela)
    if (salvo) await abrirClaude()
    return
  }

  let textos = await lerQuadros(wc, LER_SELECAO)
  const selecao = textos.length > 0
  if (!selecao) textos = await lerQuadros(wc, LER_TEXTO)
  let texto = juntar(textos)
  if (!texto) {
    await caixa(janela, 'showMessageBox', {
      type: 'info',
      title: 'Enviar ao Claude',
      message: 'Não há texto para enviar nesta aba.',
      buttons: ['OK'],
      noLink: true
    })
    return
  }
  let cortado = false
  if (texto.length > LIMITE) {
    texto = texto.slice(0, LIMITE)
    cortado = true
  }

  if (!store.get(CHAVE_AVISO, false)) {
    const qtd = texto.length.toLocaleString('pt-BR')
    const { response, checkboxChecked } = await caixa(janela, 'showMessageBox', {
      type: 'question',
      title: 'Enviar ao Claude',
      message: selecao ? 'Enviar o trecho selecionado ao Claude' : 'Enviar o texto desta página ao Claude',
      detail:
        `Copia ${selecao ? 'o trecho selecionado' : 'o texto da página'} (${qtd} caracteres${cortado ? ', cortado no limite' : ''}) ` +
        'e abre o Claude no navegador padrão. Cole com Ctrl+V.\n\n' +
        'Nada é enviado até você colar. Em processo sob segredo de justiça ou com dados sensíveis do ' +
        'cliente, confira antes de colar.' +
        (selecao ? '' : '\n\nPara mandar só uma parte, selecione o trecho antes.'),
      buttons: ['Copiar e abrir o Claude', 'Cancelar'],
      defaultId: 0,
      cancelId: 1,
      checkboxLabel: 'Não mostrar este aviso de novo',
      noLink: true
    })
    if (response !== 0) return
    if (checkboxChecked) store.set(CHAVE_AVISO, true)
  }

  if (wc.isDestroyed()) return
  const titulo = String(wc.getTitle() || '').trim()
  const host = hostDe(wc.getURL())
  const fonte = [titulo, host && `(${host})`].filter(Boolean).join(' ')
  clipboard.writeText(`${fonte ? `Fonte: ${fonte}\n\n` : ''}${texto}${cortado ? '\n\n[texto cortado no limite]' : ''}`)
  await abrirClaude()
}

module.exports = { enviar }
