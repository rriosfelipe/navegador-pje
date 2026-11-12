'use strict'

// Tema da interface: claro, escuro ou o do sistema (padrão). nativeTheme.themeSource muda o
// prefers-color-scheme de todas as páginas internas e também os menus e diálogos do Windows.
// Sites (como o PJe) só mudam se eles mesmos seguirem o tema.

const { nativeTheme } = require('electron')
const store = require('./store')

const TEMAS = ['sistema', 'claro', 'escuro']
const FONTE = { sistema: 'system', claro: 'light', escuro: 'dark' }

function tema() {
  const v = store.get('tema', 'sistema')
  return TEMAS.includes(v) ? v : 'sistema'
}

function aplicar() {
  nativeTheme.themeSource = FONTE[tema()]
}

function definir(valor) {
  if (!TEMAS.includes(valor)) throw new Error('Tema inválido')
  store.set('tema', valor)
  aplicar()
  return valor
}

module.exports = { TEMAS, tema, aplicar, definir }
