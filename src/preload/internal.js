'use strict';

// Preload das páginas internas pje:// (registrado na sessão; roda em todos os frames).
// Sandboxed: só pode usar require('electron').
const { contextBridge, ipcRenderer } = require('electron');

function ouvir(canal, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_evento, dados) => {
    try { cb(dados); } catch (erro) { console.error(erro); }
  };
  ipcRenderer.on(canal, listener);
  return () => ipcRenderer.removeListener(canal, listener);
}

if (location.protocol === 'pje:') {
  contextBridge.exposeInMainWorld('pje', {
    estados: () => ipcRenderer.invoke('pje:estados'),
    tribunais: (uf) => ipcRenderer.invoke('pje:tribunais', String(uf || '')),
    buscarTribunais: (texto) => ipcRenderer.invoke('pje:buscar-tribunais', String(texto || '')),
    favoritos: () => ipcRenderer.invoke('pje:favoritos'),
    adicionarFavorito: (t) => ipcRenderer.invoke('pje:adicionar-favorito', {
      link: String(t && (t.link || t.Link) || ''),
      apelido: String(t && (t.apelido || t.Apelido) || ''),
      nome: String(t && (t.nome || t.Nome) || ''),
      uf: String(t && (t.uf || t.UF) || '')
    }),
    removerFavorito: (link) => ipcRenderer.invoke('pje:remover-favorito', String(link || '')),
    recentes: () => ipcRenderer.invoke('pje:recentes'),
    limparRecentes: () => ipcRenderer.invoke('pje:limpar-recentes'),
    abrir: (url, novaAba = false) => ipcRenderer.invoke('pje:abrir', String(url || ''), !!novaAba),
    downloads: () => ipcRenderer.invoke('pje:downloads'),
    acaoDownload: (id, acao) => ipcRenderer.invoke('pje:acao-download', id, String(acao || '')),
    statusPjeOffice: () => ipcRenderer.invoke('pje:status-pjeoffice'),
    onDownloads: (cb) => ouvir('pje:downloads-atualizados', cb),
    onFavoritos: (cb) => ouvir('pje:favoritos-atualizados', cb),
    onRecentes: (cb) => ouvir('pje:recentes-atualizados', cb),
    senhas: () => ipcRenderer.invoke('pje:senhas'),
    revelarSenha: (id) => ipcRenderer.invoke('pje:revelar-senha', String(id || '')),
    copiarSenha: (id) => ipcRenderer.invoke('pje:copiar-senha', String(id || '')),
    removerSenha: (id) => ipcRenderer.invoke('pje:remover-senha', String(id || '')),
    nuncaSalvar: () => ipcRenderer.invoke('pje:nunca-salvar'),
    removerNunca: (origem) => ipcRenderer.invoke('pje:remover-nunca', String(origem || '')),
    onSenhas: (cb) => ouvir('pje:senhas-atualizadas', cb),
    senhasOpcoes: () => ipcRenderer.invoke('pje:senhas-opcoes'),
    senhasPreencherAoAbrir: (ativo) => ipcRenderer.invoke('pje:senhas-preencher-ao-abrir', !!ativo),
    senhasEntrarAutomatico: (ativo) => ipcRenderer.invoke('pje:senhas-entrar-automatico', !!ativo),
    sessaoOpcoes: () => ipcRenderer.invoke('pje:sessao-opcoes'),
    sessaoManterAtivo: (ativo) => ipcRenderer.invoke('pje:sessao-manter-ativo', !!ativo),
    otpOpcoes: () => ipcRenderer.invoke('pje:otp-opcoes'),
    otpContas: () => ipcRenderer.invoke('pje:otp-contas'),
    otpEnviarAutomatico: (ativo) => ipcRenderer.invoke('pje:otp-enviar-automatico', !!ativo),
    otpVincular: (host, conta) => ipcRenderer.invoke('pje:otp-vincular', String(host || ''), {
      issuer: String(conta && conta.issuer || ''),
      account: String(conta && conta.account || '')
    }),
    otpDesvincular: (host) => ipcRenderer.invoke('pje:otp-desvincular', String(host || '')),
    publicacoes: () => ipcRenderer.invoke('pje:publicacoes'),
    consultarPublicacoes: () => ipcRenderer.invoke('pje:publicacoes-consultar'),
    marcarPublicacoesVistas: (ids) => ipcRenderer.invoke(
      'pje:publicacoes-vistas',
      (Array.isArray(ids) ? ids : [ids]).map((i) => String(i ?? ''))
    ),
    oabs: () => ipcRenderer.invoke('pje:oabs'),
    adicionarOab: (numero, uf) => ipcRenderer.invoke('pje:adicionar-oab', String(numero || ''), String(uf || '')),
    removerOab: (numero, uf) => ipcRenderer.invoke('pje:remover-oab', String(numero || ''), String(uf || '')),
    onPublicacoes: (cb) => ouvir('pje:publicacoes-atualizadas', cb)
  });
}
