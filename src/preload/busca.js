'use strict';

// Preload da barra de localizar na página (src/main/busca.js). Sandboxed.
const { contextBridge, ipcRenderer } = require('electron');

function ouvir(canal, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_e, dados) => cb(dados);
  ipcRenderer.on(canal, listener);
  return () => ipcRenderer.removeListener(canal, listener);
}

contextBridge.exposeInMainWorld('busca', {
  procurar: (texto, avancar = true) => ipcRenderer.send('busca:procurar', String(texto || ''), avancar !== false),
  fechar: () => ipcRenderer.send('busca:fechar'),
  onResultado: (cb) => ouvir('busca:resultado', cb),
  onFocar: (cb) => ouvir('busca:focar', cb)
});
