'use strict'

// Marca do app. O padrão é o Navegador PJe. Um build pode trazer outra marca (outro nome, ícone,
// identificador no Windows, pasta de dados e cores) numa pasta "marca/" na raiz do app, colocada
// pelo script de build dessa marca, fora deste repositório:
//   marca/marca.json  { id, nome, appId, faixa, nomeHtml, extensoesPadrao }
//   marca/icon.ico, marca/icon.png
// As cores ficam em src/renderer/marca.css, que o mesmo script substitui (aqui ele vem vazio).
// As funções são as mesmas em todas as marcas.

const fs = require('fs')
const path = require('path')

const RAIZ = path.join(__dirname, '..', '..')
const PASTA_MARCA = path.join(RAIZ, 'marca')

const PADRAO = {
  id: 'pje',
  nome: 'Navegador PJe',
  appId: 'io.github.rriosfelipe.navegadorpje',
  // Fundo da faixa de abas (a mesma cor vai para a área dos botões da janela).
  faixa: '#1f3a5f',
  // Nome no cabeçalho das páginas internas (a segunda palavra em destaque).
  nomeHtml: 'Navegador <span>PJe</span>',
  // IDs do catálogo de extensoes-loja.js instalados sozinhos na primeira abertura. Nenhum: o PJe
  // assina pelo PJe Office, e o Certisign WebSigner só serve a sites que o pedem. Ele continua no
  // catálogo, para instalar em Configurações ou quando um site abre a página de instalação.
  // Quem já o tem instalado continua com ele até remover.
  extensoesPadrao: [],
  pastaIcone: path.join(RAIZ, 'assets')
}

function carregar() {
  try {
    const dados = JSON.parse(fs.readFileSync(path.join(PASTA_MARCA, 'marca.json'), 'utf8'))
    if (!dados || !/^[a-z][a-z0-9-]*$/.test(dados.id || '') || !dados.nome || !dados.appId) {
      console.warn('[marca] marca/marca.json incompleto; usando a marca padrão.')
      return PADRAO
    }
    return {
      ...PADRAO,
      ...dados,
      extensoesPadrao: Array.isArray(dados.extensoesPadrao) ? dados.extensoesPadrao : [],
      pastaIcone: PASTA_MARCA
    }
  } catch (erro) {
    if (erro.code !== 'ENOENT') console.warn('[marca] marca/marca.json ilegível:', erro.message)
    return PADRAO
  }
}

const marca = carregar()

module.exports = {
  ...marca,
  padrao: marca.id === PADRAO.id,
  icone: () => path.join(marca.pastaIcone, process.platform === 'win32' ? 'icon.ico' : 'icon.png')
}
