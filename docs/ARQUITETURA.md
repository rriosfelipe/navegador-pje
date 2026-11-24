# Navegador PJe — Arquitetura e contratos

Navegador Electron (v45, CommonJS, sem TypeScript) dedicado ao PJe, com a extensão
[Authenticator](https://github.com/Authenticator-Extension/Authenticator) (MV3) embutida
via `electron-chrome-extensions` (v4.10).

Idioma da interface e dos comentários: português do Brasil.

## Estrutura

```
package.json                      main = src/main/index.js
data/estados.json                 [{ID, Sigla, Nome}]  (cópia oficial do CNJ)
data/tribunais.json               { "UF": [{Nome, Apelido, Link}] }
extensions/authenticator/         extensão compilada (gerada por scripts/build-authenticator.mjs)
vendor/Authenticator-src/         clone do repositório da extensão (deps já instaladas)
scripts/build-authenticator.mjs   compila a extensão e copia para extensions/authenticator
scripts/build-preload.mjs         esbuild: src/preload/{chrome,imprimir}.js -> dist/preload-*.js
scripts/update-tribunais.mjs      baixa data/*.json de https://www.pje.jus.br/navegador/data/
src/main/index.js                 bootstrap, sessão, extensões, janela, protocolo pje://
src/main/window.js                classe BrowserWindowPJe (UI + abas)
src/main/tabs.js                  Tab / Tabs (WebContentsView) com grupos por tribunal
src/main/tribunais.js             carrega data/, resolve hostname -> tribunal
src/main/store.js                 persistência JSON (favoritos, recentes, preferências)
src/main/certificates.js          seleção de certificado digital (A1/A3)
src/main/downloads.js             gerenciador de downloads
src/main/impressao.js             imprimir: pergunta PDF ou impressora; window.print() da página e dos iframes
src/main/busca.js                 localizar na página (Ctrl+F): barra em WebContentsView, findInPage
src/main/dicas.js                 atrasa os balões do Angular Material (PJe 2) em *.jus.br: CSS de visibility no mat-tooltip-component
src/main/claude.js                enviar ao Claude: copia seleção/texto da aba e abre claude.ai no navegador padrão
src/main/pjeoffice.js             compatibilidade PJe Office / Shodõ (localhost)
src/main/ipc-internal.js          handlers IPC das páginas pje://
src/preload/chrome.js             preload da UI do navegador (bundled; usa browser-action)
src/preload/internal.js           preload das páginas pje:// (window.pje)
src/preload/dialog.js             preload do diálogo de certificado (window.certDialog)
src/preload/imprimir.js           troca o window.print() do quadro principal (bundled; usa ./retrato)
src/preload/retrato.js            retrato de um quadro (HTML, estilos, campos, canvas) para o PDF
src/preload/busca.js              preload da barra de localizar (window.busca)
src/renderer/chrome/              index.html, chrome.css, chrome.js  (barra de abas + toolbar)
src/renderer/home/                index.html, home.css, home.js       (pje://inicio)
src/renderer/downloads/           index.html, downloads.css, downloads.js (pje://downloads)
src/renderer/senhas/              index.html, senhas.css, senhas.js   (pje://senhas)
src/renderer/configuracoes/       index.html, configuracoes.css, configuracoes.js (pje://configuracoes)
src/renderer/dialogs/             certificado.*, senha.*, sessao.*, busca.* (barra de localizar)
```

## Módulos acrescentados depois do contrato inicial

| Módulo | Função |
|---|---|
| `src/main/senhas.js`, `senhas-ipc.js`, `src/preload/senhas.js`, `bolha.js` | Cofre de senhas (safeStorage assíncrono), captura do login e bolha "Salvar senha?" |
| `src/main/otp.js`, `src/preload/otp.js` | Código do Authenticator lido do popup da extensão; vínculo conta↔host em `otpVinculos` |
| `src/main/sessao.js`, `src/preload/sessao.js`, `faixa-sessao.js` | Aviso de expiração por inatividade; renova via `seam/resource/rest/api/sincronia/sessao` |
| `src/main/guias.js` | Botões Depósito e Custas: acha o número do processo (seleção, título ou cabeçalho da página do processo, com dígito verificador), lê o polo passivo em `/pje-comum-api/api/processos/id/{id}/partes` (ou no quadro de partes aberto na tela) para o CPF/CNPJ da GRU, abre a GRU JT ou o SIF (`pje.trtNN.jus.br/sif/boleto/novo`) e preenche os campos digitando (`insertText`) |
| `src/main/extensoes-loja.js` | Extensões de assinatura do catálogo (Certisign WebSigner): baixa o CRX da Chrome Web Store, confere a assinatura CRX3 com a chave que gera o ID, descompacta em `userData/extensoes/<id>`, carrega na abertura, verifica atualização uma vez por dia (aplicada na abertura seguinte) e oferece instalar quando uma aba abre a página de instalação do fornecedor |
| `src/main/marca.js`, `src/renderer/marca.css`, `src/renderer/marca.js` | Marca do app. Padrão: Navegador PJe. Outra marca vem de `marca/marca.json` (nome, appId, cor da faixa, nome no cabeçalho, extensões de fábrica) e ícones em `marca/`, mais um `src/renderer/marca.css` próprio, colocados pelo build dessa marca (fora do repositório). As páginas pje:// recebem `data-marca` e o nome da marca do processo principal (servirPje); a barra e os diálogos recebem `?marca=` e `marca.js` marca a raiz. `marca.css` só troca valores de variáveis, separado por tema |
| `src/main/tema.js` | Tema claro, escuro ou do sistema (`nativeTheme.themeSource`), chave `tema` no store |
| `scripts/corrigir-dependencias.mjs` | `postinstall`: corrige o native messaging da electron-chrome-extensions 4.10 no Windows (linha "(padrão)" do `reg query` em português e caminho relativo do programa nativo) |
| `src/preload/extensao-compat.js` | `chrome.tabs.captureVisibleTab` e `chrome.identity` (stub) para o Authenticator |
| `src/renderer/senhas/` | Página `pje://senhas/` (só ela lê senhas: canais `pje:senhas*`, `pje:otp-*`, `pje:nunca-salvar`, `pje:remover-nunca`) |
| `src/renderer/configuracoes/` | Página `pje://configuracoes/` (só ela lê e altera as opções: canais `pje:config`, `pje:config-definir`) |

Chaves no `store`: `sessao` (janelas e abas para restaurar), `confirmarFechar`, `restaurarSessao`,
`senhas`, `senhasNunca`, `senhasPreencherAoAbrir`, `senhasEntrarAutomatico`, `otpVinculos`,
`otpEnviarAutomatico`,
`tribunaisAtualizados`, `sessaoMinutos`, `sessaoAvisoMinutos`, `sessaoManterAtivo`,
`extensoesLoja` (por ID: versão, verificação de atualização, versão pendente), `tema`.

A lista de tribunais baixada fica em `userData/dados/` e tem prioridade sobre `data/`.

## Sessão e segurança

- Sessão única persistente: `session.fromPartition('persist:pje')`. Extensões, abas,
  popup e páginas internas usam a mesma sessão.
- User-Agent: o do Chromium sem os tokens `Electron/x` e `navegador-pje/x`.
- Todas as webContents: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
- Protocolo interno `pje://` registrado como privilegiado (`standard`, `secure`,
  `supportFetchAPI`) servindo arquivos de `src/renderer/` e `data/`:
  - `pje://inicio/` -> `src/renderer/home/index.html` (e demais arquivos do diretório)
  - `pje://downloads/` -> `src/renderer/downloads/index.html`
  - `pje://senhas/` -> `src/renderer/senhas/index.html`
  - `pje://configuracoes/` -> `src/renderer/configuracoes/index.html`
  - `pje://data/estados.json`, `pje://data/tribunais.json`
  - O host é o nome do diretório; caminho vazio -> `index.html`. Bloquear `..`.
- O preload `src/preload/internal.js` é registrado na sessão (`session.registerPreloadScript`,
  type `frame`) e só expõe `window.pje` quando `location.protocol === 'pje:'`.
- A UI do navegador (chrome) é uma `BrowserWindow` sem moldura (`titleBarStyle: 'hidden'`,
  `titleBarOverlay` com altura 36 e cor `#1f3a5f`, símbolos brancos) carregando
  `src/renderer/chrome/index.html` via `file://` com preload `dist/preload-chrome.js`
  (sandbox: true; o esbuild empacota o preload, então ele só pode `require('electron')`).
  A janela usa a mesma sessão `persist:pje`.

## Layout da janela

- Faixa de abas: 36 px no topo (área arrastável; os botões do sistema ficam à direita, reservar 140 px).
- Barra de ferramentas: 44 px abaixo (voltar, avançar, recarregar/parar, início, endereço,
  favoritar tribunal, `<browser-action-list>`, downloads, menu).
- `TOOLBAR_HEIGHT = 80` (exportado por `src/main/tabs.js`). Cada aba é uma `WebContentsView`
  posicionada em `{x:0, y:80, width, height-80}` do `contentView` da janela.

## Grupos por tribunal

Cada aba tem `groupKey` derivado do hostname da URL atual por `tribunais.resolverHost(host)`:
- Se o host bate com o host de algum `Link` em `tribunais.json` -> grupo do tribunal.
  Agrupar pelo host; rótulo = `Apelido` (se o mesmo host aparece em vários UFs, usar o primeiro).
- Páginas `pje://` -> grupo `null` (sem grupo).
- Outros hosts -> grupo `null`, a menos que a aba tenha sido aberta a partir de uma aba
  de um grupo (herda o grupo do opener até navegar para outro tribunal conhecido).
- Cor do grupo: determinística a partir da chave (paleta de 8 cores).
- Grupos podem ser recolhidos (`collapsed`). A faixa de abas desenha as abas agrupadas
  contíguas, com um "chip" do grupo à esquerda; abas novas do mesmo grupo são inseridas
  logo após a última aba desse grupo.

## Módulos do processo principal (interfaces)

### `src/main/tribunais.js`
```js
module.exports = {
  carregar(),                    // lê data/*.json (síncrono), idempotente
  estados(),                     // [{Sigla, Nome}]
  tribunais(),                   // { UF: [{Nome, Apelido, Link}] }
  resolverHost(hostname),        // -> { key: hostname, label: Apelido, nome: Nome, uf, link } | null
  resolverUrl(url),              // idem a partir de URL (string); null se inválida
}
```

### `src/main/store.js`
Arquivo `app.getPath('userData')/navegador-pje.json`, gravação atômica (tmp + rename),
debounce de 300 ms.
```js
module.exports = {
  get(chave, padrao), set(chave, valor),
  favoritos(),                         // [{link, apelido, nome, uf}]
  adicionarFavorito(t), removerFavorito(link), ehFavorito(link),
  recentes(),                          // [{link, apelido, nome, uf, quando}] máx. 10, mais recente primeiro
  registrarRecente(t), limparRecentes(),
  on('favoritos', cb), on('recentes', cb) // EventEmitter
}
```
Recente é registrado pelo `window.js` quando uma aba conclui navegação (`did-navigate`)
para um host resolvido por `tribunais.resolverHost` (usar `t.link` do tribunal, não a URL
da página).

### `src/main/certificates.js`
```js
module.exports = { configurar(app, store) }
```
Trata `app.on('select-client-certificate', (event, webContents, url, list, callback))`:
- `event.preventDefault()`.
- Se houver 1 certificado e a preferência `certificado.lembrar[host]` apontar para o mesmo
  `fingerprint`, usar direto. Se a lista estiver vazia, `callback()`.
- Senão abre `BrowserWindow` modal (pai = janela da aba; 520x420; sem menu; sessão padrão
  separada não é necessária) com `src/renderer/dialogs/certificado.html` e preload
  `src/preload/dialog.js`. Envia `cert-dialog:dados` com
  `{ url, host, certificados: [{indice, titular, emissor, validoDe, validoAte, serial, fingerprint}] }`
  (datas em ms epoch; `titular` = `subjectName`, `emissor` = `issuerName`).
- Recebe `cert-dialog:escolher` com `{ indice: number|null, lembrar: boolean }`.
  `null` ou janela fechada -> `callback()` (sem certificado). Lembrar grava
  `certificado.lembrar[host] = fingerprint`.
- Token A3: o Chromium usa o repositório de certificados do Windows (CAPI/CNG); o PIN é
  pedido pelo middleware do token, nada a fazer aqui.

### `src/main/downloads.js`
```js
module.exports = { configurar(session), lista(), acao(id, acao), on('atualizar', cb),
  opcoes(), definirAcao(v), definirAbrirAoConcluir(v), escolherPasta(), usarPastaPadrao(),
  salvarPdf(webContents, janela) }
```
- `salvarPdf` (Ctrl+S, menu "Salvar como PDF…"): `showSaveDialog` e `webContents.printToPDF` +
  `fs.promises.writeFile`, registrado na lista de downloads. Se a aba mostra o visualizador de PDF,
  baixa a URL original com a janela de salvar (`pedirLocal`). Existe porque `webContents.print()`
  com driver de PDF bloqueia o processo principal.
- Pasta: `downloadsPasta` no store (absoluta) ou, se vazia ou indisponível, `Downloads/PJe`.
- `downloadsAcao`: `salvar` (direto na pasta, nome único `arquivo (1).pdf`), `perguntar-local`
  (`item.setSaveDialogOptions`, a janela de salvar do Electron) ou `perguntar` (baixa em
  `%TEMP%/Navegador PJe/abertos` enquanto pergunta Abrir/Salvar/Salvar como…/Cancelar e move o
  arquivo no fim; a pasta temporária é limpa de arquivos com mais de 3 dias ao iniciar).
- `downloadsAbrirAoConcluir` (padrão desligado) e o botão Abrir só valem para extensões de
  documento, planilha, imagem, mídia e arquivo compactado (`EXTENSOES_ABRIVEIS`).
- Item:
  `{id, nome, caminho, url, recebidos, total, estado: 'progresso'|'concluido'|'cancelado'|'interrompido', pausado, inicio, fim}`.
- `acao(id, 'abrir'|'mostrar'|'cancelar'|'pausar'|'retomar'|'remover')` (`shell.openPath`,
  `shell.showItemInFolder`).
- Emite `atualizar` (throttle 250 ms) com a lista completa. Mantém os últimos 100 itens em memória
  e persiste os concluídos no `store` (`downloads`).

### `src/main/pjeoffice.js`
```js
module.exports = { aplicarFlags(app), configurar(session), protegerRedeLocal(session), permitir(permissao, url), status() }
```
- `aplicarFlags(app)` (antes de `ready`): `app.commandLine.appendSwitch('disable-features',
  'BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,LocalNetworkAccessChecks')`
  para que páginas https do PJe falem com o PJe Office/Shodõ em `http://localhost:8800` e
  `https://localhost:8801`.
- `configurar(session)`: `session.setCertificateVerifyProc` aceitando certificado
  autoassinado **somente** para `localhost`/`127.0.0.1` (a API não informa a porta); demais
  hosts: `callback(-3)` (usar verificação padrão do Chromium). `permitir()` libera permissões
  `local-network-access`/`local-network`, se existirem, para hosts `*.jus.br`.
- `protegerRedeLocal(session)`: como as features `LocalNetworkAccess*` ficam desligadas para
  todo site, é o `webRequest.onBeforeRequest` que impede uma página qualquer de alcançar o
  PJe Office. Requisições a `localhost`/`127.0.0.1`/`[::1]`/`0.0.0.0` (http, https, ws, wss)
  só passam quando vêm do próprio processo principal (sem `webContentsId`) ou de um frame
  cuja URL seja `https` de `*.jus.br`, `pje://` ou a própria rede local. `about:blank` e URL
  vazia não contam (um popup `about:blank` roda com a origem de quem o abriu). A sessão aceita
  um único ouvinte de `onBeforeRequest`: chamar depois de `new ElectronChromeExtensions`.
- `status()` -> `Promise<{ pjeoffice: boolean, detalhe: string }>`: tenta
  `GET http://127.0.0.1:8800/pjeOffice/` (timeout 1500 ms, `net.fetch` ou `http`); qualquer
  resposta HTTP = ativo. Shodõ usa as mesmas portas; o detalhe pode indicar qual respondeu se
  o corpo identificar.

### `src/main/tabs.js`
```js
exports.TOOLBAR_HEIGHT = 80
class Tab { id, view, webContents, groupKey, groupLabel, openerGroupKey, ... }
class Tabs extends EventEmitter {
  constructor(browserWindow, { session, preload })
  create({ url, webContents?, webPreferences?, ativa = true, groupKey? }) -> Tab
  remove(id); select(id); get(id); lista; selecionada
  setGroup(id, key, label); toggleGroup(key) ; grupos() -> [{key,label,cor,recolhido}]
  ordenar()                // mantém abas do mesmo grupo contíguas
  // eventos: 'tab-created', 'tab-selected', 'tab-destroyed', 'tab-updated', 'empty'
}
```

### `src/main/window.js`
Classe `JanelaPJe` (uma `BrowserWindow` + `Tabs`): carrega a UI, envia estado para a UI,
recebe comandos da UI, registra abas no `ElectronChromeExtensions` (`addTab`/`selectTab`),
registra recentes, trata `setWindowOpenHandler` (links `_blank` viram abas, herdando grupo),
`page-title-updated`, `page-favicon-updated`, `did-start-loading`, `did-stop-loading`,
`did-navigate`, `did-navigate-in-page`, menu de contexto (`electron-chrome-context-menu`
com itens das extensões), atalhos (Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+L, F5,
Ctrl+R, Alt+Esquerda/Direita, Ctrl+J downloads, Ctrl+, configurações, F12 devtools da aba,
Ctrl+ +/-/0 zoom).

### `src/main/ipc-internal.js`
```js
module.exports = { configurar({ store, tribunais, downloads, pjeoffice, abrirUrl }) }
```
`abrirUrl(url, { novaAba })` é fornecido por `index.js`.

## Contrato IPC: UI do navegador (`src/preload/chrome.js` -> `window.navegador`)

Do renderer para o main (`ipcRenderer.invoke` / `send`), canais prefixados `chrome:`:

| API em `window.navegador`         | canal                      | payload |
|-----------------------------------|----------------------------|---------|
| `novaAba(url?)`                   | `chrome:nova-aba`          | `{url}` (sem url -> `pje://inicio/`) |
| `fecharAba(id)`                   | `chrome:fechar-aba`        | `{id}` |
| `selecionarAba(id)`               | `chrome:selecionar-aba`    | `{id}` |
| `moverAba(id, indice)`            | `chrome:mover-aba`         | `{id, indice}` |
| `alternarGrupo(key)`              | `chrome:alternar-grupo`    | `{key}` |
| `navegar(texto)`                  | `chrome:navegar`           | `{texto}` (URL, host ou busca -> se não for URL, busca no Google) |
| `voltar()` `avancar()` `recarregar()` `parar()` `inicio()` | `chrome:voltar` ... `chrome:inicio` | — |
| `abrirGuia(tipo)`                 | `chrome:guia`              | `{tipo: 'deposito' | 'custas'}` |
| `alternarFavorito()`              | `chrome:alternar-favorito` | — (tribunal da aba ativa) |
| `abrirDownloads()`                | `chrome:abrir-downloads`   | — |
| `abrirMenu(x, y)`                 | `chrome:menu`              | `{x, y}` (menu nativo: nova janela, zoom, imprimir, devtools, sobre) |
| `pronto()`                        | `chrome:pronto`            | — (UI carregada; main responde com estado) |

Do main para o renderer (`webContents.send`):

- `chrome:estado` -> 
  ```js
  {
    abas: [{ id, titulo, url, favicon, carregando, podeVoltar, podeAvancar,
             groupKey, zoom }],
    selecionada: id,
    grupos: [{ key, label, cor, recolhido }],
    favoritoAtivo: boolean,      // tribunal da aba ativa está nos favoritos
    tribunalAtivo: {label, link} | null
  }
  ```
  Enviado sempre que algo muda (debounce 16 ms).
- `chrome:downloads` -> `{ ativos: number, progresso: 0..1 | null }`
- `chrome:focar-endereco` -> — (Ctrl+L / nova aba)

O preload expõe também `onEstado(cb)`, `onDownloads(cb)`, `onFocarEndereco(cb)` e chama
`injectBrowserAction()` de `electron-chrome-extensions/browser-action` para habilitar
`<browser-action-list>` (atributos: `alignment="bottom left"`). A UI precisa definir o atributo
`tab` com o id da aba selecionada a cada mudança. `index.js` chama
`ElectronChromeExtensions.handleCRXProtocol(sessão)`.

## Contrato IPC: páginas internas (`src/preload/internal.js` -> `window.pje`)

Todos via `ipcRenderer.invoke`, canais `pje:`; os handlers validam que
`event.senderFrame.url` começa com `pje://`.

| API                                   | canal                   | retorno |
|---------------------------------------|-------------------------|---------|
| `estados()`                           | `pje:estados`           | `[{Sigla, Nome}]` |
| `tribunais(uf)`                       | `pje:tribunais`         | `[{Nome, Apelido, Link}]` |
| `buscarTribunais(texto)`              | `pje:buscar-tribunais`  | `[{Nome, Apelido, Link, uf}]` (busca sem acento em Nome/Apelido/UF) |
| `favoritos()`                         | `pje:favoritos`         | `[{link, apelido, nome, uf}]` |
| `adicionarFavorito(t)`                | `pje:adicionar-favorito`| lista atualizada |
| `removerFavorito(link)`               | `pje:remover-favorito`  | lista atualizada |
| `recentes()`                          | `pje:recentes`          | `[{link, apelido, nome, uf, quando}]` |
| `limparRecentes()`                    | `pje:limpar-recentes`   | `[]` |
| `abrir(url, novaAba=false)`           | `pje:abrir`             | — (só http/https) |
| `downloads()`                         | `pje:downloads`         | lista (formato de `downloads.js`) |
| `acaoDownload(id, acao)`              | `pje:acao-download`     | — |
| `statusPjeOffice()`                   | `pje:status-pjeoffice`  | `{pjeoffice, detalhe}` |
| `onDownloads(cb)`                     | evento `pje:downloads-atualizados` | lista |
| `onFavoritos(cb)` / `onRecentes(cb)`  | eventos `pje:favoritos-atualizados` / `pje:recentes-atualizados` | lista |

Eventos são enviados pelo main a todas as webContents cuja URL começa com `pje://`.

### Configurações (só a página `pje://configuracoes/`)

| API | canal | retorno |
|---|---|---|
| `config()` | `pje:config` | `{restaurarSessao, confirmarFechar, senhasPreencherAoAbrir, senhasEntrarAutomatico, otpEnviarAutomatico, sessaoManterAtivo, downloadsAbrirAoConcluir}` (booleanos), `sessaoLimiteHoras` (`8`/`12`/`24`/`0` = sem limite), `downloadsAcao` (`salvar`/`perguntar-local`/`perguntar`), `downloadsPasta` e `downloadsPastaPadrao` (só leitura) |
| `definirConfig(chave, valor)` | `pje:config-definir` | o mesmo objeto, já atualizado; recusa chave fora da lista, valor não booleano e ação fora da lista |
| `escolherPastaDownloads()` | `pje:config-pasta-downloads` | abre a janela de escolher pasta no processo principal; devolve o objeto de `config()` |
| `pastaDownloadsPadrao()` | `pje:config-pasta-downloads-padrao` | volta para `Downloads/PJe`; devolve o objeto de `config()` |

## Contrato IPC: diálogo de certificado (`src/preload/dialog.js` -> `window.certDialog`)

- `onDados(cb)` <- `cert-dialog:dados`
- `escolher(indice|null, lembrar)` -> `cert-dialog:escolher`

## Extensão Authenticator

- Carregada de `extensions/authenticator` (dev) ou `process.resourcesPath/extensions/authenticator`
  (empacotado) com `session.extensions.loadExtension(caminho, { allowFileAccess: true })`;
  depois `session.serviceWorkers.startWorkerForScope(extension.url)`.
- `new ElectronChromeExtensions({ session, createTab, selectTab, removeTab, createWindow,
  removeWindow, requestPermissions })` (v4.10 não tem opção `license`).
- `requestPermissions` deve aprovar as `optional_permissions` (`clipboardWrite`, `contextMenus`)
  e `optional_host_permissions` declaradas no manifesto da extensão.
- `chrome.identity` (backup Google Drive/OneDrive) não existe no Electron; o restante
  (TOTP/HOTP, QR, autofill, senha, backup em arquivo, Dropbox) deve funcionar.
