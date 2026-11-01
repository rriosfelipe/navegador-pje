// Compila a extensão Authenticator (equivalente a `scripts/build.sh chrome` do repositório
// original, sem bash, prettier, eslint nem o aviso interativo de fork) e copia o resultado
// para extensions/authenticator.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, cpSync, copyFileSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fonte = path.join(raiz, 'vendor', 'Authenticator-src');
const destino = path.join(raiz, 'extensions', 'authenticator');
const REPO = 'https://github.com/Authenticator-Extension/Authenticator.git';
// Versão compilada da extensão: tag e commit fixados para o build ser reproduzível e não
// embarcar o que estiver no ramo principal no dia (a extensão guarda as sementes TOTP).
// Ao atualizar, troque os dois valores juntos e reveja src/main/otp.js, que lê o DOM do popup
// (`[data-x-role="entry"]`, `.issuer`, `.code`).
const VERSAO = { tag: 'v8.0.2', commit: '6c30495bacc90ca27409f055342cb81db50c7608' };

function log(msg) {
  console.log(`[authenticator] ${msg}`);
}

function falhar(msg) {
  console.error(`[authenticator] ERRO: ${msg}`);
  process.exit(1);
}

function executar(comando, args, { cwd = fonte, env = {} } = {}) {
  log(`> ${comando} ${args.join(' ')}`);
  const r = spawnSync(comando, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32' && !comando.endsWith('.exe') && comando !== process.execPath,
  });
  if (r.error) falhar(`não foi possível executar ${comando}: ${r.error.message}`);
  return r.status ?? 1;
}

function exigir(comando, args, opcoes) {
  const status = executar(comando, args, opcoes);
  if (status !== 0) falhar(`comando terminou com código ${status}: ${comando} ${args.join(' ')}`);
}

function node(script, args = [], opcoes) {
  return executar(process.execPath, [script, ...args], opcoes);
}

function saidaDe(comando, args, { cwd = fonte } = {}) {
  const r = spawnSync(comando, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0 ? String(r.stdout || '').trim() : '';
}

// Deixa vendor/Authenticator-src exatamente no commit fixado em VERSAO.
function fixarVersao() {
  const atual = saidaDe('git', ['rev-parse', 'HEAD']);
  if (atual === VERSAO.commit) return;
  log(`Fonte em ${atual || '(desconhecido)'}; trocando para ${VERSAO.tag} (${VERSAO.commit})...`);
  exigir('git', ['fetch', '--depth', '1', 'origin', VERSAO.commit]);
  exigir('git', ['checkout', '--force', '--detach', VERSAO.commit]);
  // As dependências podem mudar entre versões: reinstala do zero.
  rmSync(path.join(fonte, 'node_modules'), { recursive: true, force: true });
  const depois = saidaDe('git', ['rev-parse', 'HEAD']);
  if (depois !== VERSAO.commit) falhar(`não foi possível posicionar a fonte em ${VERSAO.commit} (HEAD: ${depois || '?'})`);
}

// O Electron não concede `activeTab` ao clicar no ícone, então chrome.scripting só injeta
// o content script (autofill / scan QR) com host_permissions explícitas. Além disso,
// electron-chrome-extensions guarda as permissões opcionais concedidas só em memória
// (perdidas ao reiniciar); por isso as opcionais viram obrigatórias. A sincronização de
// relógio com www.google.com continua opcional para não fazer requisições sem o usuário pedir.
const ORIGEM_OPCIONAL = 'https://www.google.com/';

// Chave pública fixa: sem ela, o Chromium deriva o ID da extensão do caminho da pasta, e o ID
// (e com ele os dados das contas) mudaria entre o código-fonte e cada instalação. A chave não é
// segredo; só define o ID (godlgelljlejanohkjndgbfjfmcikghb). Não há chave privada: a extensão não é publicada.
const CHAVE_MANIFESTO = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA2PABR0WPJcVLR/bUT0p4Ip67yFG9Iyfpx2qnIL3j1NV0xZneo0feHvIHqV4n6kcUCvYhdbkkarKVF9BBN+wigGxAlIB+tGQnzKlVus9HXqUFZu6bjtSyAb+xu+PJ24k+zPZBmj666yLI2g0RQAP3h3aVSfMuVIoOcISHhbO5O/EgZWkw63De2/WtYL9j23PsvEuaupJNZhF25wVpuqI5gY6kR+B7vBSzSD7RkFJmjYeYeDgD+cvdP3bfhubfgYvHJRIpQ2PtRtNQu+CbBQBDHadgdaVYO0QHRVTRrRhpcdgH1DQcKCZCDpBxAnwR3ZHEjXZSEWQep4crTHIEgzwGmQIDAQAB';
function adaptarManifestoElectron(m) {
  m.key = CHAVE_MANIFESTO;
  const opcionais = m.optional_permissions || [];
  m.permissions = [...new Set([...(m.permissions || []), ...opcionais])];
  delete m.optional_permissions;

  const hosts = (m.optional_host_permissions || []).filter((o) => o !== ORIGEM_OPCIONAL);
  m.host_permissions = [...new Set([...(m.host_permissions || []), 'https://*/*', 'http://*/*', ...hosts])];
  m.optional_host_permissions = [ORIGEM_OPCIONAL];
  log('Manifesto adaptado ao Electron (host_permissions e permissões opcionais promovidas).');
}

// 1. Código-fonte e dependências
if (!existsSync(fonte)) {
  log(`Clonando o repositório da extensão (${VERSAO.tag})...`);
  mkdirSync(path.dirname(fonte), { recursive: true });
  exigir('git', ['clone', '--depth', '1', '--branch', VERSAO.tag, REPO, fonte], { cwd: raiz });
}
fixarVersao();

if (!existsSync(path.join(fonte, 'node_modules'))) {
  log('Instalando dependências (sem scripts, sem download do Chromium do Puppeteer)...');
  exigir('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], {
    env: { PUPPETEER_SKIP_DOWNLOAD: '1' },
  });
}

const credenciais = path.join(fonte, 'src', 'models', 'credentials.ts');
if (!existsSync(credenciais)) {
  log('src/models/credentials.ts ausente; criando com credenciais vazias.');
  writeFileSync(
    credenciais,
    `export function getCredentials() {
  return {
    drive: {
      client_id: "", // Google client ID
      client_secret: "", // Google client secret
    },
    dropbox: {
      client_id: "", // Dropbox client ID
    },
    onedrive: {
      client_id: "", // Microsoft Identity client ID
      client_secret: "", // Microsoft Identity client secret
    },
  };
}
`,
  );
}

// 2. Limpeza dos artefatos anteriores
log('Removendo arquivos de build antigos...');
for (const d of ['build', 'dist', 'chrome', 'firefox', 'edge', 'release', 'test']) {
  rmSync(path.join(fonte, d), { recursive: true, force: true });
}

// 3. Webpack (produção; se falhar, tenta a configuração padrão de desenvolvimento)
const webpackCli = path.join(fonte, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
if (!existsSync(webpackCli)) falhar('webpack-cli não encontrado em node_modules.');

function webpack(args) {
  let status = node(webpackCli, args);
  if (status !== 0 && !String(process.env.NODE_OPTIONS || '').includes('openssl-legacy-provider')) {
    log('Webpack falhou; tentando novamente com NODE_OPTIONS=--openssl-legacy-provider...');
    const opcoes = `${process.env.NODE_OPTIONS || ''} --openssl-legacy-provider`.trim();
    status = node(webpackCli, args, { env: { NODE_OPTIONS: opcoes } });
  }
  return status;
}

log('Compilando com webpack (produção)...');
if (webpack(['--config', 'webpack.prod.js']) !== 0) {
  log('Build de produção falhou; usando a configuração padrão (desenvolvimento)...');
  rmSync(path.join(fonte, 'dist'), { recursive: true, force: true });
  if (webpack([]) !== 0) falhar('webpack não conseguiu compilar a extensão.');
}

// 4. Sass
log('Compilando estilos (sass)...');
const sass = path.join(fonte, 'node_modules', 'sass', 'sass.js');
if (node(sass, ['sass:css']) !== 0) falhar('sass não conseguiu compilar os estilos.');
mkdirSync(path.join(fonte, 'css'), { recursive: true });
for (const f of ['DroidSansMono.woff2', 'mocha.css']) {
  copyFileSync(path.join(fonte, 'sass', f), path.join(fonte, 'css', f));
}

// 5. Montagem de extensions/authenticator
log(`Montando ${path.relative(raiz, destino)}...`);
rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });
for (const item of ['dist', 'css', 'images', '_locales', 'LICENSE', 'view']) {
  const origem = path.join(fonte, item);
  if (!existsSync(origem)) falhar(`item esperado não encontrado: ${item}`);
  cpSync(origem, path.join(destino, item), { recursive: true });
}
const manifestos = path.join(fonte, 'manifests');
const manifesto = JSON.parse(readFileSync(path.join(manifestos, 'manifest-chrome.json'), 'utf8'));
adaptarManifestoElectron(manifesto);
writeFileSync(path.join(destino, 'manifest.json'), `${JSON.stringify(manifesto, null, 2)}\n`);
copyFileSync(path.join(manifestos, 'schema-chrome.json'), path.join(destino, 'schema.json'));
copyFileSync(path.join(manifestos, 'manifest-pwa.json'), path.join(destino, 'manifest-pwa.json'));

// Mapas de código (.map) não são necessários em runtime
for (const dir of ['dist', 'css']) {
  for (const f of readdirSync(path.join(destino, dir))) {
    if (f.endsWith('.map')) rmSync(path.join(destino, dir, f));
  }
}

// 6. Verificação
const obrigatorios = ['manifest.json', 'dist/background.js', 'view/popup.html'];
const faltando = obrigatorios.filter((f) => !existsSync(path.join(destino, f)));
if (faltando.length) falhar(`arquivos ausentes após o build: ${faltando.join(', ')}`);

log('Concluído com sucesso!');
