'use strict';

// Handlers IPC das páginas internas pje:// (window.pje, ver src/preload/internal.js).

const { ipcMain, webContents, clipboard } = require('electron');
const senhas = require('./senhas');

let configurado = false;

function semAcento(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function remetenteInterno(evento) {
  const url = (evento.senderFrame && evento.senderFrame.url) || '';
  return url.startsWith('pje://');
}

// Envia um evento a todas as webContents que exibem páginas pje://.
function transmitir(canal, dados) {
  for (const wc of webContents.getAllWebContents()) {
    try {
      if (!wc.isDestroyed() && wc.getURL().startsWith('pje://')) wc.send(canal, dados);
    } catch {
      /* webContents encerrando */
    }
  }
}

function urlWeb(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function configurar({ store, tribunais, downloads, pjeoffice, abrirUrl }) {
  if (configurado) return;
  configurado = true;

  const tratar = (canal, fn) => {
    ipcMain.handle(canal, async (evento, ...args) => {
      if (!remetenteInterno(evento)) {
        throw new Error(`Canal ${canal} restrito às páginas internas`);
      }
      return fn(evento, ...args);
    });
  };

  tratar('pje:estados', () => tribunais.estados());

  tratar('pje:tribunais', (_e, uf) => {
    const todos = tribunais.tribunais() || {};
    return todos[String(uf || '').toUpperCase()] || [];
  });

  tratar('pje:buscar-tribunais', (_e, texto) => {
    const termos = semAcento(texto).split(/\s+/).filter(Boolean);
    const todos = tribunais.tribunais() || {};
    const resultado = [];
    for (const [uf, lista] of Object.entries(todos)) {
      for (const t of lista || []) {
        const alvo = semAcento(`${t.Nome} ${t.Apelido} ${uf}`);
        if (termos.every((termo) => alvo.includes(termo))) resultado.push({ ...t, uf });
      }
    }
    return resultado;
  });

  tratar('pje:favoritos', () => store.favoritos());
  tratar('pje:adicionar-favorito', (_e, t) => {
    if (!t || !urlWeb(t.link)) return store.favoritos();
    store.adicionarFavorito({
      link: String(t.link),
      apelido: String(t.apelido || ''),
      nome: String(t.nome || ''),
      uf: String(t.uf || '')
    });
    return store.favoritos();
  });
  tratar('pje:remover-favorito', (_e, link) => {
    store.removerFavorito(String(link || ''));
    return store.favoritos();
  });

  tratar('pje:recentes', () => store.recentes());
  tratar('pje:limpar-recentes', () => {
    store.limparRecentes();
    return [];
  });

  tratar('pje:abrir', (evento, url, novaAba) => {
    const destino = urlWeb(url);
    if (!destino) throw new Error('Só é possível abrir endereços http/https');
    abrirUrl(destino, { novaAba: !!novaAba, origem: evento.sender });
  });

  tratar('pje:downloads', () => downloads.lista());
  tratar('pje:acao-download', (_e, id, acao) => downloads.acao(id, String(acao || '')));

  tratar('pje:status-pjeoffice', async () => {
    try {
      return await pjeoffice.status();
    } catch (erro) {
      return { pjeoffice: false, detalhe: String((erro && erro.message) || erro) };
    }
  });

  // A página de senhas é a única pje:// que pode ler senhas.
  const daPaginaSenhas = (evento) => ((evento.senderFrame && evento.senderFrame.url) || '').startsWith('pje://senhas/');
  const tratarSenhas = (canal, fn) =>
    tratar(canal, (evento, ...args) => {
      if (!daPaginaSenhas(evento)) throw new Error(`Canal ${canal} restrito à página de senhas`);
      return fn(...args);
    });

  tratarSenhas('pje:senhas', () => senhas.listar());
  tratarSenhas('pje:revelar-senha', async (id) => (await senhas.senhaDe(String(id || ''))) || '');
  tratarSenhas('pje:copiar-senha', async (id) => {
    const senha = await senhas.senhaDe(String(id || ''));
    if (!senha) return false;
    clipboard.writeText(senha);
    // Limpa a área de transferência depois de 60 s se ainda contiver a senha.
    setTimeout(() => {
      if (clipboard.readText() === senha) clipboard.clear();
    }, 60000);
    return true;
  });
  tratarSenhas('pje:remover-senha', (id) => senhas.remover(String(id || '')));
  tratarSenhas('pje:nunca-salvar', () => senhas.nunca());
  tratarSenhas('pje:remover-nunca', (origem) => senhas.removerNunca(String(origem || '')));
  senhas.on('senhas', (lista) => transmitir('pje:senhas-atualizadas', lista));

  const otp = require('./otp');
  const hostValido = (h) => /^[a-z0-9.-]+(:\d+)?$/i.test(String(h || ''));
  tratarSenhas('pje:otp-opcoes', () => ({ vinculos: otp.vinculos() }));
  tratarSenhas('pje:otp-contas', () => otp.contas());
  tratarSenhas('pje:otp-vincular', (host, conta) => {
    if (!hostValido(host) || !conta || typeof conta.issuer !== 'string') throw new Error('Dados inválidos');
    otp.vincular(String(host).toLowerCase(), { issuer: conta.issuer, account: String(conta.account || '') });
    return otp.vinculos();
  });
  tratarSenhas('pje:otp-desvincular', (host) => {
    otp.desvincular(String(host || ''));
    return otp.vinculos();
  });

  // Configurações (página pje://configuracoes/, a única que as altera). Todas são liga/desliga
  // e vêm ligadas por padrão.
  const sessao = require('./sessao');
  const daStore = (chave) => ({
    ler: () => store.get(chave, true) !== false,
    definir: (v) => store.set(chave, v)
  });
  const tema = require('./tema');
  const OPCOES = {
    // Aparência: "sistema", "claro" ou "escuro".
    tema: { ler: () => tema.tema(), definir: (v) => tema.definir(v), valido: (v) => typeof v === 'string' && tema.TEMAS.includes(v) },
    dicasAtrasar: daStore('dicasAtrasar'),
    restaurarSessao: daStore('restaurarSessao'),
    confirmarFechar: daStore('confirmarFechar'),
    senhasPreencherAoAbrir: { ler: () => senhas.preencherAoAbrir(), definir: (v) => senhas.definirPreencherAoAbrir(v) },
    senhasEntrarAutomatico: { ler: () => senhas.entrarAutomatico(), definir: (v) => senhas.definirEntrarAutomatico(v) },
    otpEnviarAutomatico: daStore('otpEnviarAutomatico'),
    sessaoManterAtivo: { ler: () => sessao.manterAtivo(), definir: (v) => sessao.definirManterAtivo(v) },
    // Horas sem uso real até a renovação parar: "8", "12", "24" ou "0" (sem limite).
    sessaoLimiteHoras: {
      ler: () => String(sessao.limiteHoras()),
      definir: (v) => sessao.definirLimiteHoras(v),
      valido: (v) => typeof v === 'string' && sessao.LIMITES_HORAS.map(String).includes(v)
    },
    // Lista fechada: downloads.definirAcao recusa qualquer outro texto.
    downloadsAcao: {
      ler: () => downloads.opcoes().acao,
      definir: (v) => downloads.definirAcao(v),
      valido: (v) => typeof v === 'string'
    },
    downloadsAbrirAoConcluir: {
      ler: () => downloads.opcoes().abrirAoConcluir,
      definir: (v) => downloads.definirAbrirAoConcluir(v)
    }
  };
  // A pasta dos downloads só é lida aqui; muda pela janela de escolher pasta, aberta no processo
  // principal, para a página nunca mandar um caminho.
  const lerConfig = () => {
    const d = downloads.opcoes();
    return {
      ...Object.fromEntries(Object.entries(OPCOES).map(([k, o]) => [k, o.ler()])),
      downloadsPasta: d.pasta,
      downloadsPastaPadrao: d.pastaPadrao
    };
  };
  const daPaginaConfig = (evento) => ((evento.senderFrame && evento.senderFrame.url) || '').startsWith('pje://configuracoes/');
  const tratarConfig = (canal, fn) =>
    tratar(canal, (evento, ...args) => {
      if (!daPaginaConfig(evento)) throw new Error(`Canal ${canal} restrito à página de configurações`);
      return fn(...args);
    });
  tratarConfig('pje:config', () => lerConfig());
  tratarConfig('pje:config-definir', (chave, valor) => {
    const opcao = Object.prototype.hasOwnProperty.call(OPCOES, chave) ? OPCOES[chave] : null;
    const valido = opcao && (opcao.valido || ((v) => typeof v === 'boolean'));
    if (!opcao || !valido(valor)) throw new Error('Configuração inválida');
    opcao.definir(valor);
    return lerConfig();
  });
  // Extensões de assinatura (catálogo fechado em extensoes-loja.js).
  const extensoesLoja = require('./extensoes-loja');
  const idDoCatalogo = (id) => {
    const v = String(id || '');
    if (!extensoesLoja.CATALOGO.some((e) => e.id === v)) throw new Error('Extensão fora do catálogo');
    return v;
  };
  tratarConfig('pje:extensoes-loja', () => extensoesLoja.lista());
  tratarConfig('pje:extensoes-loja-instalar', async (id) => {
    const r = await extensoesLoja.instalar(idDoCatalogo(id));
    return { ...r, lista: extensoesLoja.lista() };
  });
  tratarConfig('pje:extensoes-loja-remover', (id) => extensoesLoja.remover(idDoCatalogo(id)));
  tratarConfig('pje:config-pasta-downloads', async () => {
    await downloads.escolherPasta();
    return lerConfig();
  });
  tratarConfig('pje:config-pasta-downloads-padrao', () => {
    downloads.usarPastaPadrao();
    return lerConfig();
  });

  // Os emissores podem ou não passar a lista no evento; na falta, relê a fonte.
  const ouvir = (emissor, evento, canal, ler) => {
    try {
      emissor.on(evento, (dados) => transmitir(canal, Array.isArray(dados) ? dados : ler()));
    } catch (erro) {
      console.warn(`[ipc-internal] não foi possível ouvir ${evento}:`, erro.message);
    }
  };
  ouvir(downloads, 'atualizar', 'pje:downloads-atualizados', () => downloads.lista());
  ouvir(store, 'favoritos', 'pje:favoritos-atualizados', () => store.favoritos());
  ouvir(store, 'recentes', 'pje:recentes-atualizados', () => store.recentes());
}

module.exports = { configurar, transmitir };
