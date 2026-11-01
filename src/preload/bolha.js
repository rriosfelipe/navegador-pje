'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bolhaSenha', {
  onDados: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_e, dados) => cb(dados);
    ipcRenderer.on('bolha-senha:dados', listener);
    return () => ipcRenderer.removeListener('bolha-senha:dados', listener);
  },
  responder: (acao, usuario) => ipcRenderer.send('bolha-senha:responder', String(acao || 'fechar'), String(usuario || ''))
});
