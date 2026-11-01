'use strict';

// Handlers IPC das publicações do DJEN (window.pje.publicacoes etc., ver src/preload/internal.js).
// Só a página inicial (pje://inicio/) pode usá-los.

const { ipcMain } = require('electron');
const publicacoes = require('./publicacoes');

let configurado = false;

function daPaginaInicial(evento) {
  return ((evento.senderFrame && evento.senderFrame.url) || '').startsWith('pje://inicio/');
}

function configurar({ transmitir } = {}) {
  if (configurado) return;
  configurado = true;
  const enviar = typeof transmitir === 'function' ? transmitir : require('./ipc-internal').transmitir;

  const tratar = (canal, fn) => {
    ipcMain.handle(canal, async (evento, ...args) => {
      if (!daPaginaInicial(evento)) throw new Error(`Canal ${canal} restrito à página inicial`);
      return fn(...args);
    });
  };

  tratar('pje:publicacoes', () => publicacoes.resultado());
  tratar('pje:publicacoes-consultar', () => publicacoes.consultar({ forcar: true }));
  tratar('pje:publicacoes-vistas', (ids) => {
    const lista = Array.isArray(ids) ? ids.slice(0, 1000).map((i) => String(i)) : [];
    return publicacoes.marcarVistas(lista);
  });
  tratar('pje:oabs', () => publicacoes.oabs());
  tratar('pje:adicionar-oab', (numero, uf) => {
    const lista = publicacoes.adicionarOab(String(numero || ''), String(uf || ''));
    publicacoes.consultar({ forcar: true }).catch(() => {});
    return lista;
  });
  tratar('pje:remover-oab', (numero, uf) => publicacoes.removerOab(String(numero || ''), String(uf || '')));

  publicacoes.on('atualizar', (r) => enviar('pje:publicacoes-atualizadas', r));
}

module.exports = { configurar };
