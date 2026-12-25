'use strict';

// Preload da UI do navegador (faixa de abas + barra de ferramentas).
// Empacotado com esbuild (scripts/build-preload.mjs) porque roda com sandbox: true
// e só pode usar require('electron') em tempo de execução.
const { contextBridge, ipcRenderer } = require('electron');
const { injectBrowserAction } = require('electron-chrome-extensions/browser-action');

function comando(canal, payload) {
  return ipcRenderer.invoke(canal, payload).catch((erro) => {
    console.error(`[navegador] falha em ${canal}:`, erro && erro.message ? erro.message : erro);
  });
}

function ouvir(canal, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_evento, dados) => {
    try { cb(dados); } catch (erro) { console.error(erro); }
  };
  ipcRenderer.on(canal, listener);
  return () => ipcRenderer.removeListener(canal, listener);
}

const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : -1);

contextBridge.exposeInMainWorld('navegador', {
  novaAba: (url) => comando('chrome:nova-aba', url ? { url: String(url) } : {}),
  fecharAba: (id) => comando('chrome:fechar-aba', { id: numero(id) }),
  selecionarAba: (id) => comando('chrome:selecionar-aba', { id: numero(id) }),
  moverAba: (id, indice) => comando('chrome:mover-aba', { id: numero(id), indice: Math.max(0, numero(indice)) }),
  alternarGrupo: (key) => comando('chrome:alternar-grupo', { key: String(key || '') }),
  navegar: (texto) => comando('chrome:navegar', { texto: String(texto || '') }),
  voltar: () => comando('chrome:voltar'),
  avancar: () => comando('chrome:avancar'),
  recarregar: () => comando('chrome:recarregar'),
  parar: () => comando('chrome:parar'),
  inicio: () => comando('chrome:inicio'),
  alternarFavorito: () => comando('chrome:alternar-favorito'),
  abrirDownloads: () => comando('chrome:abrir-downloads'),
  enviarClaude: () => comando('chrome:claude'),
  abrirGuia: (tipo) => comando('chrome:guia', { tipo: tipo === 'custas' ? 'custas' : 'deposito' }),
  abrirMenu: (x, y) => comando('chrome:menu', { x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) }),
  listarAbas: (x, y) => comando('chrome:lista-abas', { x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) }),
  pronto: () => comando('chrome:pronto'),
  onEstado: (cb) => ouvir('chrome:estado', cb),
  onDownloads: (cb) => ouvir('chrome:downloads', cb),
  onFocarEndereco: (cb) => ouvir('chrome:focar-endereco', cb)
});

// Define <browser-action-list> no mundo principal e expõe window.browserAction.
injectBrowserAction();
