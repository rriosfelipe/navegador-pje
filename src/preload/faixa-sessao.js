'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('faixaSessao', {
  onDados: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_e, dados) => cb(dados);
    ipcRenderer.on('faixa-sessao:dados', listener);
    return () => ipcRenderer.removeListener('faixa-sessao:dados', listener);
  },
  responder: (acao) => ipcRenderer.send('faixa-sessao:responder', String(acao || 'dispensar'))
});
