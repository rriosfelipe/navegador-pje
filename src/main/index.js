'use strict';

// Bootstrap do Navegador PJe: sessão, protocolo pje://, extensões, permissões e janelas.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, protocol, session, Menu, dialog, BrowserWindow } = require('electron');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { buildChromeContextMenu } = require('electron-chrome-context-menu');

const pjeoffice = require('./pjeoffice');
const marca = require('./marca');

const RAIZ = path.join(__dirname, '..', '..');
const DIR_RENDERER = path.join(RAIZ, 'src', 'renderer');
const DIR_DATA = path.join(RAIZ, 'data');
const PRELOAD_INTERNO = path.join(RAIZ, 'src', 'preload', 'internal.js');
const PRELOAD_COMPAT = path.join(RAIZ, 'src', 'preload', 'extensao-compat.js');
// ID do Certisign WebSigner na Chrome Web Store, oferecido até a 0.3.6 (ver limparWebSigner).
const ID_WEBSIGNER = 'acfifjfajpekbmhmjppnmmjgmhjkildl';
const PRELOAD_SENHAS = path.join(RAIZ, 'src', 'preload', 'senhas.js');
const PRELOAD_OTP = path.join(RAIZ, 'src', 'preload', 'otp.js');
const PRELOAD_SESSAO = path.join(RAIZ, 'src', 'preload', 'sessao.js');
// Empacotado por scripts/build-preload.mjs (usa ./retrato).
const PRELOAD_IMPRIMIR = path.join(RAIZ, 'dist', 'preload-imprimir.js');
const ICONE = marca.icone();
const PARTICAO = 'persist:pje';
const PAGINA_INICIAL = 'pje://inicio/';

// ---- antes do ready ---------------------------------------------------------------------------

protocol.registerSchemesAsPrivileged([
  { scheme: 'pje', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false } }
]);
pjeoffice.aplicarFlags(app);
app.setAppUserModelId(marca.appId);
// Cada marca tem nome, pasta de dados e trava de instância próprios: os dois navegadores podem
// ficar abertos ao mesmo tempo, cada um com suas senhas, sessões e configurações.
if (app.getName() !== marca.nome) {
  app.setName(marca.nome);
  app.setPath('userData', path.join(app.getPath('appData'), marca.nome));
}

// Nome do package.json (o build de outra marca troca); também sai do user agent.
function nomePacote() {
  try {
    return require(path.join(RAIZ, 'package.json')).name || 'navegador-pje';
  } catch {
    return 'navegador-pje';
  }
}

function urlDoArgv(argv) {
  for (let i = argv.length - 1; i >= 1; i--) {
    const arg = String(argv[i] || '');
    if (/^(https?|pje):\/\//i.test(arg)) return arg;
  }
  return null;
}

// Perfil alternativo (testes ou um segundo perfil): --perfil=C:\caminho
const perfil = process.argv.find((a) => a.startsWith('--perfil='));
if (perfil) app.setPath('userData', perfil.slice('--perfil='.length));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  iniciar();
}

function iniciar() {
  // Carregados só na instância principal (store e afins tocam em userData).
  const tribunais = require('./tribunais');
  const store = require('./store');
  const certificates = require('./certificates');
  const downloads = require('./downloads');
  const ipcInterno = require('./ipc-internal');
  const impressao = require('./impressao');
  const busca = require('./busca');
  const { JanelaPJe } = require('./window');

  let sessao = null;
  let extensions = null;
  let popupExtensao = null;
  let resolverPronto;
  const pronto = new Promise((r) => (resolverPronto = r));

  app.on('second-instance', async (_evento, argv) => {
    await pronto;
    const url = urlDoArgv(argv);
    const janela = JanelaPJe.focada();
    if (!janela) {
      new JanelaPJe({ url: url || PAGINA_INICIAL });
      return;
    }
    if (url) janela.novaAba(url);
    if (janela.window.isMinimized()) janela.window.restore();
    janela.window.focus();
  });

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', () => {
    try {
      JanelaPJe.aoEncerrar();
      // Arquivo ocupado na saída: insiste por alguns segundos, para a última mudança não se perder.
      for (let i = 0; i < 6 && !store.flushSync(); i++);
    } catch (erro) {
      console.error('[app] falha ao gravar preferências:', erro);
    }
  });

  // Janela que deve receber abas abertas a partir de uma webContents (aba, popup da extensão,
  // janela popup do PJe ou service worker).
  function janelaPara(wc) {
    let janela = wc ? JanelaPJe.deWebContents(wc) : null;
    if (!janela && wc && popupExtensao && !popupExtensao.isDestroyed() && popupExtensao.browserWindow &&
      !popupExtensao.browserWindow.isDestroyed() && popupExtensao.browserWindow.webContents === wc) {
      janela = JanelaPJe.deBrowserWindow(popupExtensao.parent);
    }
    return janela || JanelaPJe.focada() || new JanelaPJe({ url: 'about:blank' });
  }

  function abrirUrl(url, { novaAba = false, origem = null } = {}) {
    const aba = origem ? JanelaPJe.abaDeWebContents(origem) : null;
    if (!novaAba && aba) {
      aba.webContents.loadURL(url).catch(() => {});
      return;
    }
    const janela = janelaPara(origem);
    if (novaAba || !janela.selecionada) janela.novaAba(url, { apos: aba ? aba.id : null });
    else janela.selecionada.webContents.loadURL(url).catch(() => {});
  }

  // ---- protocolo pje:// -----------------------------------------------------------------------

  const TIPOS = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.txt': 'text/plain; charset=utf-8',
    '.map': 'application/json; charset=utf-8'
  };

  // Só estes hosts são servidos; a UI (chrome) e os diálogos ficam fora do pje://.
  const HOSTS = {
    inicio: path.join(DIR_RENDERER, 'home'),
    home: path.join(DIR_RENDERER, 'home'),
    downloads: path.join(DIR_RENDERER, 'downloads'),
    senhas: path.join(DIR_RENDERER, 'senhas'),
    configuracoes: path.join(DIR_RENDERER, 'configuracoes'),
    data: DIR_DATA
  };

  function respostaErro(status, texto) {
    return new Response(texto, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  async function servirPje(request) {
    let u;
    try {
      u = new URL(request.url);
    } catch {
      return respostaErro(400, 'URL inválida');
    }
    const base = HOSTS[u.hostname];
    if (!base) return respostaErro(404, 'Página não encontrada');

    let relativo;
    try {
      relativo = decodeURIComponent(u.pathname);
    } catch {
      return respostaErro(400, 'Caminho inválido');
    }
    if (relativo.includes('\0') || relativo.split(/[\\/]/).includes('..')) return respostaErro(403, 'Acesso negado');
    if (relativo.endsWith('/') || relativo === '') relativo += 'index.html';
    // Cores da marca: o mesmo arquivo para todas as páginas internas.
    if (relativo === '/marca.css' && u.hostname !== 'data') {
      return servirArquivo(path.join(DIR_RENDERER, 'marca.css'));
    }
    if (u.hostname === 'data' && path.extname(relativo).toLowerCase() !== '.json') {
      return respostaErro(404, 'Arquivo não encontrado');
    }

    let arquivo = path.resolve(base, `.${path.posix.normalize(`/${relativo.replace(/\\/g, '/')}`)}`);
    if (arquivo !== base && !arquivo.startsWith(base + path.sep)) return respostaErro(403, 'Acesso negado');
    if (u.hostname === 'data') {
      const nome = path.basename(arquivo);
      if (nome !== 'estados.json' && nome !== 'tribunais.json') return respostaErro(404, 'Arquivo não encontrado');
      arquivo = tribunais.arquivoDados(nome);
    }

    return servirArquivo(arquivo);
  }

  // Páginas de outra marca: o atributo data-marca liga as cores de marca.css (o logotipo é o
  // mesmo prédio, com as cores da marca), e o nome do Navegador PJe dá lugar ao da marca.
  function aplicarMarca(html) {
    if (marca.padrao) return html;
    return html
      .replace(/<html(\s[^>]*)?>/i, (m, attrs = '') => `<html${attrs} data-marca="${marca.id}">`)
      .replace(/Navegador <span>PJe<\/span>/g, marca.nomeHtml)
      .replace(/Navegador PJe/g, marca.nome);
  }

  async function servirArquivo(arquivo) {
    try {
      let conteudo = await fs.promises.readFile(arquivo);
      const tipo = TIPOS[path.extname(arquivo).toLowerCase()] || 'application/octet-stream';
      if (!marca.padrao && tipo.startsWith('text/html')) conteudo = aplicarMarca(conteudo.toString('utf8'));
      return new Response(conteudo, {
        status: 200,
        headers: {
          'Content-Type': tipo,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          // Nenhum site embute uma página interna num iframe.
          ...(tipo.startsWith('text/html') ? { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' } : {})
        }
      });
    } catch (erro) {
      if (erro && (erro.code === 'ENOENT' || erro.code === 'EISDIR')) return respostaErro(404, 'Arquivo não encontrado');
      console.error('[pje://] erro ao ler', arquivo, erro);
      return respostaErro(500, 'Erro interno');
    }
  }

  // ---- permissões -----------------------------------------------------------------------------

  function decidirPermissao(permissao, url, detalhes) {
    if (typeof pjeoffice.permitir === 'function') {
      try {
        const r = pjeoffice.permitir(permissao, url);
        if (typeof r === 'boolean') return r;
      } catch (erro) {
        console.warn('[permissões] pjeoffice.permitir:', erro.message);
      }
    }
    const origem = String(url || '');
    switch (permissao) {
      case 'clipboard-sanitized-write':
      case 'notifications':
      case 'fullscreen':
        return true;
      case 'clipboard-read':
        return origem.startsWith('chrome-extension://');
      case 'openExternal': {
        const externa = String((detalhes && detalhes.externalURL) || '');
        return /^mailto:/i.test(externa);
      }
      default:
        return false;
    }
  }

  function configurarPermissoes(s) {
    s.setPermissionRequestHandler((wc, permissao, callback, detalhes) => {
      const url = (detalhes && (detalhes.requestingUrl || detalhes.securityOrigin)) || (wc && !wc.isDestroyed() ? wc.getURL() : '');
      callback(decidirPermissao(permissao, url, detalhes));
    });
    s.setPermissionCheckHandler((wc, permissao, origem, detalhes) => {
      const url = origem || (detalhes && detalhes.requestingUrl) || (wc && !wc.isDestroyed() ? wc.getURL() : '');
      return decidirPermissao(permissao, url, detalhes);
    });
  }

  // Aprova apenas o que a extensão declarou como opcional no manifesto.
  async function requestPermissions(extension, pedido) {
    const m = (extension && extension.manifest) || {};
    const permissoes = new Set([...(m.optional_permissions || []), ...(m.permissions || [])]);
    const origens = new Set(
      [...(m.optional_host_permissions || []), ...(m.host_permissions || [])].map((o) => String(o).replace(/\/$/, ''))
    );
    const okPerm = (pedido.permissions || []).every((p) => permissoes.has(p));
    const okOrig = (pedido.origins || []).every((o) => origens.has(String(o).replace(/\/$/, '')));
    if (!okPerm || !okOrig) {
      console.warn(`[extensões] permissões negadas para ${extension && extension.name}:`, pedido);
    }
    return okPerm && okOrig;
  }

  // ---- extensões ------------------------------------------------------------------------------

  // Até a 0.3.6 o navegador oferecia o Certisign WebSigner, baixado da Chrome Web Store para
  // userData/extensoes. Saiu: o PJe assina pelo PJe Office. Quem o instalou fica sem os arquivos
  // e sem os dados dele; o programa da Certisign no Windows é do usuário e não é tocado.
  function limparWebSigner(s) {
    const pastas = [path.join(app.getPath('userData'), 'extensoes')];
    if (s.storagePath) pastas.push(path.join(s.storagePath, 'Local Extension Settings', ID_WEBSIGNER));
    for (const pasta of pastas) fs.rm(pasta, { recursive: true, force: true }, () => {});
    if (store.get('extensoesLoja') !== undefined) store.set('extensoesLoja', undefined);
  }

  function caminhoAuthenticator() {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'extensions', 'authenticator')
      : path.join(RAIZ, 'extensions', 'authenticator');
  }

  // ID que o Chromium dá à extensão com `key` no manifesto: SHA-256 da chave, 32 letras a-p.
  function idDaChave(chave) {
    const hex = crypto.createHash('sha256').update(Buffer.from(chave, 'base64')).digest('hex').slice(0, 32);
    return [...hex].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join('');
  }

  // Versões antigas carregavam a extensão sem `key`, com o ID derivado da pasta. Na primeira
  // abertura com o ID fixo, copia as contas (chrome.storage.local) da pasta antiga mais recente.
  // A pasta antiga fica intacta. Os dados do Certisign WebSigner (ID fixo, oferecido até a 0.3.6)
  // não são de uma versão antiga do Authenticator e nunca entram na cópia.
  function migrarDadosAuthenticator(s, dir) {
    const doCatalogo = new Set([ID_WEBSIGNER]);
    try {
      const manifesto = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
      if (!manifesto.key || !s.storagePath) return;
      const id = idDaChave(manifesto.key);
      const base = path.join(s.storagePath, 'Local Extension Settings');
      const destino = path.join(base, id);
      if (fs.existsSync(destino) || !fs.existsSync(base)) return;
      const antigas = fs.readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^[a-p]{32}$/.test(e.name) && e.name !== id && !doCatalogo.has(e.name))
        .map((e) => ({ nome: e.name, alterada: fs.statSync(path.join(base, e.name)).mtimeMs }))
        .sort((a, b) => b.alterada - a.alterada);
      if (!antigas.length) return;
      fs.cpSync(path.join(base, antigas[0].nome), destino, { recursive: true });
      console.info(`[extensões] contas do Authenticator copiadas de ${antigas[0].nome} para ${id}`);
    } catch (erro) {
      console.warn('[extensões] falha ao migrar os dados do Authenticator:', erro.message);
    }
  }

  async function carregarAuthenticator(s) {
    const dir = caminhoAuthenticator();
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
      console.warn(`[extensões] Authenticator não encontrado em ${dir}. Rode "npm run build:authenticator".`);
      return null;
    }
    migrarDadosAuthenticator(s, dir);
    const api = s.extensions || s;
    try {
      const extensao = await api.loadExtension(dir, { allowFileAccess: true });
      console.info(`[extensões] ${extensao.name} ${extensao.version} carregada (${extensao.id})`);
      if (extensao.manifest && extensao.manifest.background && extensao.manifest.background.service_worker) {
        // No Electron 45 a extensão MV3 já sobe o worker ao carregar e esta chamada costuma
        // rejeitar mesmo com o worker ativo.
        await s.serviceWorkers.startWorkerForScope(extensao.url).catch((erro) => {
          console.warn(`[extensões] startWorkerForScope: ${erro.message} (o Chromium inicia o worker sob demanda)`);
        });
      }
      return extensao;
    } catch (erro) {
      console.error('[extensões] falha ao carregar o Authenticator:', erro);
      return null;
    }
  }

  function criarExtensoes(s) {
    const ext = new ElectronChromeExtensions({
      session: s,
      createTab: async (detalhes) => {
        await pronto;
        // Página de boas-vindas que o Authenticator abre na instalação; sem utilidade aqui.
        if (/^https?:\/\/otp\.ee\/chromeissues/i.test(detalhes.url || '')) {
          throw new Error('Página ignorada pelo Navegador PJe');
        }
        let janela = typeof detalhes.windowId === 'number' ? JanelaPJe.deId(detalhes.windowId) : null;
        if (!janela && popupExtensao && !popupExtensao.isDestroyed()) janela = JanelaPJe.deBrowserWindow(popupExtensao.parent);
        if (!janela) janela = JanelaPJe.focada();
        if (!janela) janela = new JanelaPJe({ url: 'about:blank' });
        const tab = janela.novaAba(detalhes.url || PAGINA_INICIAL, { ativa: detalhes.active !== false });
        return [tab.webContents, janela.window];
      },
      selectTab: (wc, win) => {
        const janela = JanelaPJe.deBrowserWindow(win) || JanelaPJe.deWebContents(wc);
        if (janela) janela.selecionar(wc.id);
      },
      removeTab: (wc, win) => {
        const janela = JanelaPJe.deBrowserWindow(win) || JanelaPJe.deWebContents(wc);
        if (janela) janela.fecharAba(wc.id);
      },
      createWindow: async (detalhes) => {
        await pronto;
        const url = Array.isArray(detalhes.url) ? detalhes.url[0] : detalhes.url;
        const janela = new JanelaPJe({ url: url || PAGINA_INICIAL });
        if (Array.isArray(detalhes.url)) for (const outra of detalhes.url.slice(1)) janela.novaAba(outra, { ativa: false });
        return janela.window;
      },
      removeWindow: (win) => {
        if (win && !win.isDestroyed()) win.close();
      },
      requestPermissions
    });
    ext.on('browser-action-popup-created', (popup) => {
      popupExtensao = popup;
    });
    registrarCompat(ext);
    return ext;
  }

  // Handlers das APIs completadas por src/preload/extensao-compat.js. `ctx` é interno da
  // electron-chrome-extensions 4.10; rever ao atualizar a biblioteca.
  function registrarCompat(ext) {
    const ctx = ext.ctx;
    if (!ctx || !ctx.router || !ctx.store) {
      console.warn('[extensões] API interna da electron-chrome-extensions mudou; leitura de QR indisponível.');
      return;
    }
    const { router, store: lojaAbas } = ctx;

    router.handle('tabs.captureVisibleTab', async (_evento, windowId, opcoes) => {
      if (windowId && typeof windowId === 'object') {
        opcoes = windowId;
        windowId = undefined;
      }
      const janela = typeof windowId === 'number' && windowId >= 0 ? lojaAbas.getWindowById(windowId) : null;
      const wc = janela ? lojaAbas.getActiveTabFromWindow(janela) : lojaAbas.getActiveTabOfCurrentWindow();
      if (!wc || wc.isDestroyed()) throw new Error('Nenhuma aba ativa');
      const imagem = await wc.capturePage();
      const o = opcoes || {};
      return o.format === 'jpeg'
        ? `data:image/jpeg;base64,${imagem.toJPEG(o.quality ?? 92).toString('base64')}`
        : imagem.toDataURL();
    });

    for (const nome of ['identity.getAuthToken', 'identity.launchWebAuthFlow', 'identity.removeCachedAuthToken']) {
      router.handle(nome, async () => {
        throw new Error('Backup em nuvem indisponível no Navegador PJe; use o backup em arquivo.');
      });
    }
  }

  // Preferências que não abriram ou não gravam: a pessoa precisa saber antes de mudar senhas e
  // configurações achando que ficaram guardadas.
  function avisarProblemaDoStore() {
    let avisado = false;
    const avisar = (texto) => {
      if (!texto || avisado) return;
      avisado = true;
      const janela = JanelaPJe.focada();
      const opcoes = {
        type: 'warning',
        title: marca.nome,
        message: 'Problema com as preferências do navegador',
        detail: `${texto}\n\nFeche o navegador e abra de novo. Se o aviso voltar, veja se um antivírus ou programa de backup está segurando a pasta de dados do navegador.`,
        buttons: ['OK'],
        noLink: true
      };
      (janela ? dialog.showMessageBox(janela.window, opcoes) : dialog.showMessageBox(opcoes)).catch(() => {});
    };
    store.on('problema', avisar);
    avisar(store.problema());
    // Dados vindos de uma cópia de segurança: a pessoa precisa saber que algo recente pode faltar.
    const recuperado = !avisado && store.recuperado();
    if (recuperado) {
      const janela = JanelaPJe.focada();
      const opcoes = {
        type: 'warning',
        title: marca.nome,
        message: 'As preferências foram recuperadas de uma cópia de segurança',
        detail: `${recuperado}\n\nConfira as senhas salvas e os favoritos. O arquivo danificado, se havia, ficou guardado na pasta de dados do navegador com o final ".corrompido".`,
        buttons: ['OK'],
        noLink: true
      };
      (janela ? dialog.showMessageBox(janela.window, opcoes) : dialog.showMessageBox(opcoes)).catch(() => {});
    }
  }

  // Reabre as janelas e abas da última sessão; a página inicial vem sempre primeiro, e uma URL
  // passada na linha de comando entra como aba extra.
  function abrirJanelasIniciais(urlExtra) {
    const anteriores = store.get('restaurarSessao', true) === false ? [] : JanelaPJe.sessaoAnterior();
    if (!anteriores.length) {
      new JanelaPJe({ url: urlExtra || PAGINA_INICIAL });
      return;
    }
    anteriores.forEach((s, i) => {
      const urls = s.urls.filter((u) => u !== PAGINA_INICIAL);
      if (i === 0 && urlExtra) urls.push(urlExtra);
      new JanelaPJe({ urls: [PAGINA_INICIAL, ...urls], bounds: s.bounds, maximizada: s.maximizada });
    });
  }

  // Preenchimento do código de verificação (src/preload/otp.js -> src/main/otp.js).
  function configurarOtp(s) {
    const otp = require('./otp');
    otp.configurar(s);
    const { ipcMain } = require('electron');
    const emAndamento = new Map();

    ipcMain.handle('otp:codigo', async (evento) => {
      const wc = evento.sender;
      // Só o frame principal de uma aba: um iframe de terceiro dentro da página não recebe o código.
      if (!JanelaPJe.abaDeWebContents(wc) || !evento.senderFrame || evento.senderFrame !== wc.mainFrame) return null;
      let host;
      try {
        host = new URL(evento.senderFrame.url).host;
      } catch {
        return null;
      }
      // Só domínios do Judiciário: o código não é entregue a qualquer site.
      const testeLocal = process.env.PJE_OTP_TESTE === '1' && /^localhost(:\d+)?$/.test(host);
      if (!/(^|\.)jus\.br$/i.test(host) && !testeLocal) return null;
      // Uma leitura por aba e por site: a que foi pedida num site não serve a outro.
      const chave = `${wc.id}|${host.toLowerCase()}`;
      if (emAndamento.has(chave)) return emAndamento.get(chave);

      const janela = JanelaPJe.deWebContents(wc);
      const tarefa = otp
        .codigoPara(host, janela && janela.window)
        .then((r) => {
          if (r.erro === 'bloqueado' && janela) {
            dialog.showMessageBox(janela.window, {
              type: 'info',
              title: 'Authenticator bloqueado',
              message: 'Desbloqueie o Authenticator para preencher o código.',
              detail: 'Clique no ícone do Authenticator na barra de ferramentas e digite a senha dele.',
              buttons: ['OK'],
              noLink: true
            });
          }
          // Envio automático ligado por padrão; desliga-se em "Senhas salvas".
          return r.codigo ? { codigo: r.codigo, enviar: store.get('otpEnviarAutomatico', true) !== false } : null;
        })
        .catch((erro) => {
          console.warn('[otp] falha ao obter o código:', erro.message);
          return null;
        })
        .finally(() => emAndamento.delete(chave));
      emAndamento.set(chave, tarefa);
      return tarefa;
    });
  }

  // chrome.commands não é disparado pela biblioteca; os atalhos do manifesto são emulados aqui.
  const COMANDOS_EXTENSAO = { a: 'autofill', q: 'scan-qr' };

  function comandoExtensao(input) {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || !input.shift || input.alt) return null;
    return COMANDOS_EXTENSAO[String(input.key).toLowerCase()] || null;
  }

  function dispararComando(comando) {
    if (!extensions || !extensions.ctx || !sessao) return;
    const api = sessao.extensions || sessao;
    for (const extensao of api.getAllExtensions()) {
      const declarados = (extensao.manifest && extensao.manifest.commands) || {};
      if (declarados[comando]) {
        extensions.ctx.router.sendEvent(extensao.id, 'commands.onCommand', comando);
      }
    }
  }

  // ---- webContents: window.open e menu de contexto ---------------------------------------------

  const ROTULOS_MENU = {
    openInNewTab: (tipo) => `Abrir ${tipo === 'link' ? 'link' : 'mídia'} em nova aba`,
    openInNewWindow: (tipo) => `Abrir ${tipo === 'link' ? 'link' : 'mídia'} em nova janela`,
    copyAddress: (tipo) => `Copiar endereço ${tipo === 'link' ? 'do link' : 'da mídia'}`,
    undo: 'Desfazer',
    redo: 'Refazer',
    cut: 'Recortar',
    copy: 'Copiar',
    delete: 'Excluir',
    paste: 'Colar',
    selectAll: 'Selecionar tudo',
    back: 'Voltar',
    forward: 'Avançar',
    reload: 'Recarregar',
    inspect: 'Inspecionar',
    addToDictionary: 'Adicionar ao dicionário',
    exitFullScreen: 'Sair da tela cheia',
    emoji: 'Emoji'
  };

  // Popups herdam as opções da janela principal (sem moldura, com titleBarOverlay); sem
  // sobrescrever, aparecem como uma faixa preta só com os botões do sistema.
  function opcoesPopup() {
    return {
      frame: true,
      titleBarStyle: 'default',
      titleBarOverlay: false,
      show: true,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      ...(fs.existsSync(ICONE) ? { icon: ICONE } : {}),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    };
  }

  function atalhosPopup(win) {
    win.webContents.on('before-input-event', (evento, input) => {
      if (input.type !== 'keyDown') return;
      const wc = win.webContents;
      const ctrl = input.control || input.meta;
      const tecla = input.key.length === 1 ? input.key.toLowerCase() : input.key;
      let tratado = true;
      if (tecla === 'F5' || (ctrl && tecla === 'r')) wc.reload();
      else if (tecla === 'F12') wc.toggleDevTools();
      else if (ctrl && (tecla === '=' || tecla === '+')) wc.setZoomFactor(Math.min(5, wc.getZoomFactor() + 0.1));
      else if (ctrl && tecla === '-') wc.setZoomFactor(Math.max(0.25, wc.getZoomFactor() - 0.1));
      else if (ctrl && tecla === '0') wc.setZoomFactor(1);
      else if (ctrl && tecla === 'p') impressao.imprimir(wc, win);
      else if (ctrl && tecla === 's') downloads.salvarPdf(wc, win);
      else if (ctrl && !input.alt && tecla === 'f') busca.abrir(win, wc);
      else if (ctrl && input.shift && !input.alt && tecla === 'e') require('./claude').enviar(wc, win);
      else if (tecla === 'F3') busca.proxima(win, wc, () => 0, !input.shift);
      else tratado = false;
      if (tratado) evento.preventDefault();
    });
  }

  // ---- páginas internas só por dentro -----------------------------------------------------------

  const ehInterna = (url) => /^pje:/i.test(String(url || ''));

  // Quem começou a navegação: o frame que a pediu. Se o evento não disser (o frame já saiu da
  // página), a origem é desconhecida, e quem não se sabe quem é não abre página interna. A barra
  // e os menus não passam por aqui: navegam pelo processo principal.
  function origemDaNavegacao(evento) {
    try {
      const frame = evento.initiator;
      if (frame && !frame.isDestroyed() && frame.url) return frame.url;
    } catch {
      /* frame já descartado */
    }
    return '';
  }

  // Uma página da web não leva ninguém a uma página interna (pje://downloads/, pje://senhas/):
  // nem por link, redirecionamento, window.open ou iframe. Só a barra do navegador, os menus e
  // as próprias páginas internas abrem página interna.
  function recusarInterna(destino, origem) {
    if (!ehInterna(destino) || ehInterna(origem)) return false;
    console.warn(`[pje://] recusada a abertura de ${destino} a partir de ${origem || '(sem origem)'}`);
    return true;
  }

  // A página avisa que há algo não salvo (beforeunload). Sem tratar o evento, o Electron mantém a
  // página aberta sem dizer nada: a aba não fecha, a página não recarrega e o app não encerra.
  function aoImpedirSaida(evento, wc) {
    const janela = JanelaPJe.deWebContents(wc);
    const win = (janela && janela.window) || BrowserWindow.fromWebContents(wc);
    if (janela && JanelaPJe.abaDeWebContents(wc)) janela.selecionar(wc.id);
    const opcoes = {
      type: 'question',
      title: marca.nome,
      message: 'Sair desta página?',
      detail: 'A página avisou que há alterações que podem não ter sido salvas.',
      buttons: ['Sair da página', 'Ficar na página'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    };
    if (janela) janela.tabs.pausarPrazo(wc.id);
    const sair = (win && !win.isDestroyed() ? dialog.showMessageBoxSync(win, opcoes) : dialog.showMessageBoxSync(opcoes)) === 0;
    if (sair) {
      evento.preventDefault();
      if (janela) janela.tabs.retomarPrazo(wc.id);
      return;
    }
    JanelaPJe.desistirDeEncerrar();
    if (janela) janela.tabs.manter(wc.id);
  }

  function aoCriarWebContents(_evento, wc) {
    impressao.observar(wc);
    require('./dicas').observar(wc);
    wc.on('before-input-event', (evento, input) => {
      const comando = comandoExtensao(input);
      if (!comando) return;
      evento.preventDefault();
      dispararComando(comando);
    });

    wc.on('will-frame-navigate', (evento) => {
      if (recusarInterna(evento.url, origemDaNavegacao(evento))) evento.preventDefault();
    });
    // Redirecionamento de um servidor para pje:// nunca é legítimo.
    wc.on('will-redirect', (evento) => {
      if (recusarInterna(evento.url, '')) evento.preventDefault();
    });
    wc.on('will-prevent-unload', (evento) => aoImpedirSaida(evento, wc));

    wc.setWindowOpenHandler((detalhes) => {
      const { url, disposition, features } = detalhes;
      if (disposition === 'save-to-disk') return { action: 'deny' };
      if (recusarInterna(url, wc.getURL())) return { action: 'deny' };

      // window.open com tamanho/posição: janela popup real, para preservar window.opener.
      if (disposition === 'new-window' && features) {
        return { action: 'allow', overrideBrowserWindowOptions: opcoesPopup() };
      }

      const ativa = disposition !== 'background-tab';
      return {
        action: 'allow',
        outlivesOpener: true,
        createWindow: (opcoes) => {
          const janela = janelaPara(wc);
          const tab = janela.abaDeAbertura({ webContents: opcoes.webContents, url, ativa, opener: wc });
          return tab.webContents;
        }
      };
    });

    wc.on('did-create-window', (win) => {
      win.setMenuBarVisibility(false);
      atalhosPopup(win);
    });

    wc.on('context-menu', (_e, params) => {
      if (!extensions) return;
      let itensExtensao = [];
      try {
        itensExtensao = extensions.getContextMenuItems(wc, params);
      } catch {
        itensExtensao = [];
      }
      const menu = buildChromeContextMenu({
        params,
        webContents: wc,
        labels: ROTULOS_MENU,
        extensionMenuItems: itensExtensao,
        openLink: (url, disposicao) => {
          // Link de uma página da web só abre endereço da web (nada de file: nem de pje://).
          if (!/^https?:/i.test(String(url || '')) && !(ehInterna(url) && ehInterna(wc.getURL()))) return;
          if (disposicao === 'new-window') {
            new JanelaPJe({ url });
            return;
          }
          const janela = janelaPara(wc);
          const origem = JanelaPJe.abaDeWebContents(wc);
          janela.novaAba(url, {
            ativa: disposicao !== 'background-tab',
            groupKey: origem ? origem.groupKey : null,
            apos: origem ? origem.id : null
          });
        }
      });
      menu.popup({ frame: params.frame, sourceType: params.menuSourceType });
    });
  }

  app.on('web-contents-created', aoCriarWebContents);

  // ---- ready ----------------------------------------------------------------------------------

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    require('./tema').aplicar();

    sessao = session.fromPartition(PARTICAO);

    const ua = sessao
      .getUserAgent()
      .replace(/\sElectron\/\S+/g, '')
      .replace(new RegExp(`\\s(${[app.getName(), 'navegador-pje', 'Navegador PJe', marca.nome, nomePacote()]
        .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|')})/\\S+`, 'gi'), '');
    sessao.setUserAgent(ua);
    app.userAgentFallback = ua;

    sessao.protocol.handle('pje', servirPje);

    sessao.registerPreloadScript({ id: 'pje-internal', type: 'frame', filePath: PRELOAD_INTERNO });
    sessao.registerPreloadScript({ id: 'pje-senhas', type: 'frame', filePath: PRELOAD_SENHAS });
    sessao.registerPreloadScript({ id: 'pje-otp', type: 'frame', filePath: PRELOAD_OTP });
    sessao.registerPreloadScript({ id: 'pje-sessao', type: 'frame', filePath: PRELOAD_SESSAO });
    if (fs.existsSync(PRELOAD_IMPRIMIR)) {
      sessao.registerPreloadScript({ id: 'pje-imprimir', type: 'frame', filePath: PRELOAD_IMPRIMIR });
    } else {
      console.warn('[impressão] dist/preload-imprimir.js ausente: rode "npm run build:preload".');
    }
    for (const tipo of ['frame', 'service-worker']) {
      sessao.registerPreloadScript({ id: `pje-compat-${tipo}`, type: tipo, filePath: PRELOAD_COMPAT });
    }

    configurarPermissoes(sessao);

    tribunais.agendarAtualizacao({ userData: app.getPath('userData'), fetcher: (url, op) => sessao.fetch(url, op), store });
    tribunais.carregar();
    pjeoffice.configurar(sessao);
    // net.fetch de pjeoffice.status() usa a sessão padrão (sondas https em 8801/9000).
    pjeoffice.configurar(session.defaultSession);
    downloads.configurar(sessao);
    certificates.configurar(app, store);

    extensions = criarExtensoes(sessao);
    ElectronChromeExtensions.handleCRXProtocol(sessao);
    // Depois das extensões: a sessão aceita um único ouvinte de onBeforeRequest, e este
    // precisa ser o que fica (bloqueia páginas fora de *.jus.br de falar com o PJe Office).
    pjeoffice.protegerRedeLocal(sessao);

    impressao.configurar();
    busca.configurar();
    JanelaPJe.configurar({ session: sessao, extensions, store, tribunais, downloads, impressao, busca });
    ipcInterno.configurar({ store, tribunais, downloads, pjeoffice, abrirUrl });
    require('./senhas-ipc').configurar({ JanelaPJe });
    require('./sessao').configurar({ JanelaPJe, store });
    configurarOtp(sessao);

    await carregarAuthenticator(sessao);
    limparWebSigner(sessao);

    abrirJanelasIniciais(urlDoArgv(process.argv));
    avisarProblemaDoStore();
    resolverPronto();
  }).catch((erro) => {
    console.error('[app] falha na inicialização:', erro);
    app.exit(1);
  });
}
