# Navegador PJe

> **Projeto independente.** Este app não é o navegador oficial do PJe nem tem vínculo com o
> Conselho Nacional de Justiça (CNJ) ou com os tribunais. O navegador oficial do CNJ está em
> https://www.pje.jus.br/navegador/. "PJe" é o nome do sistema mantido pelo CNJ e aparece aqui
> só para indicar com que sistema o app funciona.

Navegador para Windows e Linux dedicado ao Processo Judicial Eletrônico, feito em Electron, com a
extensão [Authenticator](https://github.com/Authenticator-Extension/Authenticator) embutida
para gerar os códigos de verificação em duas etapas (TOTP) usados no login do PJe.

## Recursos

- Página inicial com o seletor de estado e tribunal (mesmos dados do
  [navegador oficial do CNJ](https://www.pje.jus.br/navegador/)), busca rápida, favoritos e
  acessos recentes.
- Abas agrupadas por tribunal: cada tribunal ganha um chip colorido, e os grupos podem ser
  recolhidos. A aba continua no grupo ao passar pelo SSO (`sso.cloud.pje.jus.br`). Com abas
  demais para a largura da janela, a faixa rola (roda do mouse) e um botão lista todas as abas.
- Número de processo digitado ou colado na barra de endereço (mesmo com um rótulo junto, como
  "Processo nº ...") não vai ao buscador: se for da Justiça do Trabalho, abre a consulta pública
  do TRT correspondente; de outro ramo, o navegador avisa.
- Authenticator na barra de ferramentas. O popup, a leitura de QR code, o preenchimento
  automático (`Ctrl+Shift+A`), a leitura de QR por atalho (`Ctrl+Shift+Q`), a senha e o
  backup em arquivo funcionam.
- Login com certificado digital A1/A3, com janela própria de escolha e a opção de lembrar o
  certificado por site (em Configurações > Certificado digital dá para esquecer a escolha).
- Compatibilidade com o PJe Office (`127.0.0.1:8800`/`8801`) e o Shodõ (`127.0.0.1:9000`),
  com indicador de status na página inicial.
- Botões **Depósito** e **Custas** na barra: abrem a guia oficial numa aba nova com o número do
  processo da aba atual (ou o que estiver selecionado na página) já preenchido. Custas: GRU JT
  (`gru.jt.jus.br`), com tribunal, categoria e serviço escolhidos e o CPF/CNPJ do reclamado (com
  mais de um, o navegador pergunta quem paga). Depósito recursal: abre o SIF do TRT, que oferece
  Caixa ou Banco do Brasil. Valor, conferência e emissão ficam com você; nada é enviado sozinho.
- Tema claro, escuro ou do sistema (Configurações > Aparência).
- Gerenciador de downloads (`Ctrl+J`). Em Configurações: a pasta (padrão `Downloads\PJe`), o que
  fazer ao baixar (salvar direto, perguntar onde salvar ou perguntar se abre ou salva) e abrir o
  arquivo ao terminar. Só documentos, planilhas, imagens e arquivos compactados abrem pelo
  navegador; programas e scripts nunca abrem sozinhos. Quando um download termina ou falha, a
  barra avisa; o que falhou fica na lista com "Tentar de novo"; e fechar o navegador com um
  download em andamento pergunta antes, porque fechar cancela o download.
- Gerenciador de senhas: oferece salvar o login (criptografado pela proteção de dados do
  Windows ou pelo chaveiro do sistema no Linux) e preenche usuário e senha na próxima visita, assim que a página de login abre, e
  entra sozinho em seguida; as duas coisas podem ser desligadas em Configurações.
  Só atua em `https` de `.jus.br` e `.gov.br`. Se a senha salva estiver errada, o envio
  automático não se repete por 2 minutos na mesma aba.
- Código de verificação em duas etapas preenchido a partir do Authenticator, só em sites
  `.jus.br`, em telas de login/SSO ou em campos `autocomplete="one-time-code"`, com a conta
  escolhida por site e envio automático (opcional, ligado por padrão). Na primeira vez em cada
  site o navegador pergunta antes de preencher.
- Só páginas `https` de `.jus.br` (e as internas) alcançam o PJe Office e o Shodõ; requisições
  de outros sites à própria máquina (`localhost`, `127.x.x.x`, os endereços da rede local dela,
  ou um domínio apontado para ela) são bloqueadas.
- As abas abertas são gravadas durante o uso: depois de um travamento ou queda de energia, o
  navegador volta com o que estava aberto. Página com texto não salvo avisa antes de fechar.
- As preferências (favoritos, senhas salvas, configurações) têm cópias de segurança diárias na
  pasta de dados; se o arquivo se corromper, o navegador recupera da cópia e avisa.
- Arquivo baixado que pode executar programas (instalador, script) não abre com um clique na
  lista de downloads: o navegador pergunta antes e, por padrão, só mostra o arquivo na pasta.
- Sessão do PJe mantida ativa: a cada 5 minutos o navegador renova, por dentro da própria
  página, a sessão de cada aba autenticada do PJe 1.x e simula presença do usuário em todas
  as abas do PJe, inclusive o PJe 2, que encerra por inatividade no front-end (ligado por
  padrão; desliga-se em Configurações). Vale enquanto a aba estiver aberta, por até 8 horas
  sem uso real (12 h, 24 h ou sem limite, em Configurações), e não passa do limite máximo que o
  tribunal impõe à sessão. Aviso antes de a
  sessão expirar por inatividade, com a opção de continuar conectado. Se a renovação descobrir
  que o tribunal já encerrou a sessão, a aba avisa na hora, e não só quando você envia algo.
- Configurações (menu ⋮ ou `Ctrl+,`, página `pje://configuracoes/`): ao abrir, continuar de onde
  parou ou abrir só a página inicial; ao fechar, perguntar ou não antes de fechar uma janela com
  várias abas; downloads (pasta, perguntar onde salvar ou se abre ou salva, abrir ao terminar);
  login automático (preencher, entrar e enviar o código); sessão do PJe mantida ativa.
- Salvar como PDF (menu ⋮ ou `Ctrl+S`): gera o PDF da aba sem passar por impressora. Imprimir
  para "Microsoft Print to PDF" ou outra impressora de PDF congela o app enquanto o driver grava
  o arquivo. Numa aba que já mostra um PDF, salva o arquivo original.
- Imprimir (`Ctrl+P`, menu ⋮ ou o botão "Imprimir" da própria página, como o da guia do
  PagTesouro): o navegador pergunta antes se salva em PDF ou abre a caixa de impressão do Windows.
  Quando quem pede é um quadro dentro da página (iframe), o PDF sai só com o conteúdo dele.
- Enviar ao Claude (botão "Claude" na barra, menu ⋮ ou `Ctrl+Shift+E`, também nas janelas abertas
  pelos sites): copia o trecho selecionado ou, sem seleção, o texto da página (com o dos quadros,
  onde o PJe mostra os documentos) e abre o Claude no navegador padrão, onde você cola com `Ctrl+V`.
  A IA não vê a aba e nada sai do navegador até você colar. Do endereço vai só o domínio (links do
  PJe podem levar chave de acesso ao documento). Numa aba com PDF, oferece salvar o arquivo para
  anexar.
- Localizar na página (`Ctrl+F`), nas abas e nas janelas abertas pelos sites: `Enter`/`F3` vai
  para a próxima ocorrência, `Shift+Enter`/`Shift+F3` para a anterior, `Esc` fecha.
- Dicas do PJe 2 só com o mouse parado: os balões pretos que o PJe mostra ao passar o mouse
  aparecem depois de 1 segundo parado sobre o item, e não a cada passagem. Continuam disponíveis
  para ler um nome cortado no campo. Desliga-se em Configurações > Aparência.
- A lista de tribunais é atualizada sozinha uma vez por dia a partir do site do CNJ.
- `window.open` do PJe (documentos, assinatura) abre como janela popup, preservando
  `window.opener`.

## Instalação

No Windows, baixe o `Navegador-PJe-Setup-<versão>.exe` da página
[Releases](https://github.com/rriosfelipe/navegador-pje/releases) e execute. A instalação é por
usuário (não pede administrador) e permite escolher a pasta.

O instalador não tem assinatura de código reconhecida pelo Windows. Na primeira execução, o
SmartScreen mostra "O Windows protegeu o computador": clique em **Mais informações** e depois em
**Executar assim mesmo**. Quem preferir pode gerar o próprio instalador a partir do código, como
abaixo.

No Linux, veja [`docs/LINUX.md`](docs/LINUX.md) (instalação e certificado digital pelo NSS).

## Uso a partir do código-fonte

Requer Windows ou Linux e Node.js (testado com a versão 24).

```powershell
npm install
npm run build:authenticator   # clona a extensão na versão fixada no script e compila em extensions/authenticator
npm start
```

Outros comandos:

- `npm run update:tribunais` atualiza `data/` com a lista oficial do CNJ.
- `npm run dist` gera o instalador do Windows (electron-builder, NSIS).
- Outra marca (nome, ícone, cores e pasta de dados próprios, com as mesmas funções) entra por uma
  pasta `marca/` na raiz do app e por `src/renderer/marca.css`, colocados por um script de build
  próprio, fora deste repositório; veja `src/main/marca.js`.
- `npm run dist:linux` gera o `.deb` e o AppImage (numa máquina Linux ou no WSL 2).
- `npm run dist:assinado` gera o instalador assinado com um certificado próprio; veja [`docs/ASSINATURA.md`](docs/ASSINATURA.md).
- `npm run build:icon` gera `assets/icon.ico` e `assets/icon.png` a partir de `assets/icon.svg`.
- `npx electron . --perfil=C:\pasta` abre com outro perfil (útil para testes).

## Limitações conhecidas

- Os backups do Authenticator em Google Drive, OneDrive e Dropbox não funcionam, porque o
  Electron não tem `chrome.identity` e o build não inclui credenciais OAuth. Use o backup
  em arquivo (Configurações > Backup) para trazer contas do Chrome ou do Edge.
- O manifesto da extensão é ajustado no build: as permissões opcionais viram obrigatórias e
  são adicionadas `host_permissions` para `http(s)://*/*`, já que o Electron não concede
  `activeTab`.
- `src/main/index.js` usa a API interna `ctx` da `electron-chrome-extensions` 4.10 para
  oferecer `captureVisibleTab` e os atalhos. Revise isso ao atualizar a biblioteca.

## Aviso sobre a automação

O preenchimento e o envio automáticos do login e do código, e a manutenção da sessão, agem em
nome de quem usa o app. Confira as regras de uso do seu tribunal antes de ligar esses recursos.
Todos podem ser desligados em Configurações. O app é fornecido sem garantia, nos termos da
licença.

## Segurança

Falhas de segurança devem ser relatadas em particular, como explica o [`SECURITY.md`](SECURITY.md).

## Licença

MIT. Veja o arquivo [`LICENSE`](LICENSE). A extensão Authenticator é baixada e compilada no
build a partir do [repositório oficial](https://github.com/Authenticator-Extension/Authenticator)
e segue a licença dela.

## Arquitetura

Os módulos e os contratos de IPC estão descritos em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md).
