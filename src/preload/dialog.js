'use strict';

// Preload do diálogo de seleção de certificado digital. Sandboxed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('certDialog', {
  onDados: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_evento, dados) => cb(dados);
    ipcRenderer.on('cert-dialog:dados', listener);
    return () => ipcRenderer.removeListener('cert-dialog:dados', listener);
  },
  escolher: (indice, lembrar) => {
    ipcRenderer.send('cert-dialog:escolher', {
      indice: Number.isInteger(indice) ? indice : null,
      lembrar: !!lembrar
    });
  }
});
