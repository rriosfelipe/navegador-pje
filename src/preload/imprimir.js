'use strict';

// Troca o window.print() do quadro principal das páginas http(s): o navegador pergunta se salva
// em PDF ou imprime (src/main/impressao.js). A pergunta é síncrona, como a visualização de
// impressão do Chrome, que segura o script da página até a escolha. Empacotado com esbuild
// (scripts/build-preload.mjs) porque usa ./retrato e roda com sandbox.
// Os iframes são tratados pelo processo principal (o preload não roda neles).

const { contextBridge, ipcRenderer } = require('electron');
const retratoDaPagina = require('./retrato');

if (/^https?:$/.test(location.protocol) && window.top === window) {
  // window.print do mundo isolado: o original do quadro, que a página não alcança.
  const nativo = window.print.bind(window);

  const pedir = () => {
    let escolha = null;
    try {
      escolha = ipcRenderer.sendSync('pagina:imprimir');
    } catch {
      escolha = null;
    }
    if (escolha === 'imprimir') {
      nativo();
    } else if (escolha === 'pdf') {
      // Retrato antes de devolver o controle à página: "print(); close()" fecharia a janela.
      let retrato;
      try {
        retrato = retratoDaPagina();
      } catch {
        retrato = { html: '', titulo: document.title || '' };
      }
      ipcRenderer.send('pagina:salvar-pdf', retrato);
    }
  };

  try {
    contextBridge.executeInMainWorld({
      func: (pedirImpressao) => {
        const print = function print() {
          pedirImpressao();
        };
        Object.defineProperty(window, 'print', { value: print, writable: true, configurable: true, enumerable: true });
      },
      args: [pedir]
    });
  } catch (erro) {
    console.warn('[impressão] não foi possível trocar window.print:', erro && erro.message);
  }
}
