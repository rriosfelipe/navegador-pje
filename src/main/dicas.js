'use strict'

// Dicas do PJe 2 (os balões pretos ao passar o mouse, da biblioteca Angular Material): aparecem
// assim que o mouse passa por cima, e na tela de documentos cobrem os campos de baixo. Com a opção
// ligada (padrão), o balão só aparece se o mouse ficar parado ATRASO_MS sobre o item; passando de
// passagem, nada aparece. Esconder de vez foi descartado: quando o nome não cabe no campo
// ("Comunicação de Dispensa e S..."), o balão é o único lugar que mostra o nome inteiro.
//
// Como: o elemento mat-tooltip-component é criado a cada vez que o balão abre, nas versões antigas
// (mat-tooltip) e novas (mat-mdc-tooltip) da biblioteca. Uma animação só de visibility nele deixa o
// balão invisível pelo tempo do atraso. A animação fica no elemento externo, e não no balão,
// porque a biblioteca espera o fim das animações do balão para fechá-lo; trocar a animação dele
// deixaria balões presos na tela. Dicas do atributo title (as do próprio navegador) não mudam.
//
// Só em https de *.jus.br. A opção vale para as páginas carregadas depois de mudá-la.

const { webFrameMain } = require('electron')
const store = require('./store')

const CHAVE = 'dicasAtrasar'
const ATRASO_MS = 1000
const ID_ESTILO = 'navegador-pje-dicas'
const CSS =
  `mat-tooltip-component { animation: navegador-pje-dica ${ATRASO_MS}ms step-end both !important; }\n` +
  '@keyframes navegador-pje-dica { from { visibility: hidden; } to { visibility: visible; } }'

const ativo = () => store.get(CHAVE, true) !== false

function doJudiciario(url) {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && (hostname === 'jus.br' || hostname.endsWith('.jus.br'))
  } catch {
    return false
  }
}

// Quadros internos: insertCSS só alcança o quadro principal, então o estilo entra por um <style>.
const INSERIR_ESTILO = `(() => {
  if (document.getElementById(${JSON.stringify(ID_ESTILO)})) return;
  const s = document.createElement('style');
  s.id = ${JSON.stringify(ID_ESTILO)};
  s.textContent = ${JSON.stringify(CSS)};
  (document.head || document.documentElement).appendChild(s);
})()`

function observar(wc) {
  wc.on('did-frame-finish-load', (_e, principal, processo, rota) => {
    if (!ativo() || wc.isDestroyed()) return
    if (principal) {
      if (doJudiciario(wc.getURL())) wc.insertCSS(CSS).catch(() => {})
      return
    }
    let quadro = null
    try {
      quadro = webFrameMain.fromId(processo, rota)
    } catch {
      return
    }
    if (quadro && doJudiciario(quadro.url)) quadro.executeJavaScript(INSERIR_ESTILO).catch(() => {})
  })
}

module.exports = { observar, CSS, CHAVE }
