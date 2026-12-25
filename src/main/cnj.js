'use strict'

// Número de processo (CNJ): converte para a forma canônica e extrai de um texto,
// com o dígito verificador. Casos de teste em test/cnj-vetores.json. Não depende do Electron.

const CANONICO = /^([0-9]{1,7})-([0-9]{2})\.([0-9]{4})\.([0-9])\.([0-9]{2})\.([0-9]{4})$/
// As mesmas formas soltas num texto, sem outro algarismo colado antes ou depois.
const NO_TEXTO = /(?<![0-9])(?:[0-9]{1,7}-[0-9]{2}\.[0-9]{4}\.[0-9]\.[0-9]{2}\.[0-9]{4}|[0-9]{20})(?![0-9])/g

// Forma canônica NNNNNNN-DD.AAAA.J.TR.OOOO, ou null.
function converterCnj(entrada) {
  const t = String(entrada || '').trim()
  const m = CANONICO.exec(t)
  const d = m ? m[1].padStart(7, '0') + m.slice(2).join('') : /^[0-9]{20}$/.test(t) ? t : null
  if (!d || d[13] === '0') return null
  // Dígito verificador da Resolução CNJ 65/2008 (módulo 97, ISO 7064).
  if (BigInt(d.slice(0, 7) + d.slice(9) + d.slice(7, 9)) % 97n !== 1n) return null
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d[13]}.${d.slice(14, 16)}.${d.slice(16)}`
}

// Números válidos do texto, canônicos, sem repetição, na ordem em que aparecem.
function extrairCnjs(texto) {
  const achados = String(texto || '').match(NO_TEXTO) || []
  return [...new Set(achados.map(converterCnj).filter(Boolean))]
}

module.exports = { converterCnj, extrairCnjs }
