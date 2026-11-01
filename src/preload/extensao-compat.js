'use strict';

// Completa APIs que o Authenticator usa e que nem o Electron nem electron-chrome-extensions
// oferecem: chrome.tabs.captureVisibleTab (leitura de QR code) e chrome.identity (backup em nuvem).
// Precisa ser registrado antes de `new ElectronChromeExtensions`, cujo preload congela `chrome`.

const { contextBridge, ipcRenderer } = require('electron');

const ehExtensao =
  process.type === 'service-worker' ||
  (typeof location !== 'undefined' && location.href.startsWith('chrome-extension://'));

if (ehExtensao) {
  contextBridge.exposeInMainWorld('__pjeCompat', {
    invocar: (id, nome, ...args) => ipcRenderer.invoke('crx-msg', id, nome, ...args)
  });

  contextBridge.executeInMainWorld({
    func: () => {
      const ponte = globalThis.__pjeCompat;
      delete globalThis.__pjeCompat;
      if (typeof chrome !== 'object' || !chrome || !chrome.runtime) return;
      const id = chrome.runtime.id;

      const api = (nome) => (...args) => {
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const p = ponte.invocar(id, nome, ...args);
        if (!cb) return p;
        p.then(cb, (erro) => {
          console.error(erro);
          cb(undefined);
        });
      };

      if (chrome.tabs && !chrome.tabs.captureVisibleTab) {
        chrome.tabs.captureVisibleTab = api('tabs.captureVisibleTab');
      }
      if (!chrome.identity) {
        Object.defineProperty(chrome, 'identity', {
          enumerable: true,
          configurable: true,
          value: {
            getRedirectURL: (caminho = '') => `https://${id}.chromiumapp.org/${caminho}`,
            launchWebAuthFlow: api('identity.launchWebAuthFlow'),
            getAuthToken: api('identity.getAuthToken'),
            removeCachedAuthToken: api('identity.removeCachedAuthToken')
          }
        });
      }
    }
  });
}
