# Navegador PJe no Linux

Pacotes gerados pelo electron-builder para x64:

| Arquivo | Para quem | Como instalar |
|---|---|---|
| `Navegador-PJe-<versão>-amd64.deb` | Ubuntu, Debian, Mint, Pop!_OS | `sudo apt install ./Navegador-PJe-<versão>-amd64.deb` |
| `Navegador-PJe-<versão>-x86_64.AppImage` | qualquer distribuição, sem instalar | `chmod +x` no arquivo e abrir |

O `.deb` é o caminho recomendado. O `apt` instala as dependências e o menu de aplicativos
ganha o atalho "Navegador PJe". Para remover: `sudo apt remove navegador-pje`.

O AppImage precisa da FUSE 2: `sudo apt install libfuse2` no Ubuntu 22.04, ou `libfuse2t64` no
24.04 em diante. No Ubuntu 24.04 em diante, o AppArmor pode impedir o sandbox do Chromium de subir
a partir de um AppImage. Nesse caso use o `.deb`. Não rode com `--no-sandbox`: o navegador abre
sites de terceiros e o sandbox é a barreira entre eles e o sistema.

Os dados ficam em `~/.config/Navegador PJe` (no Windows, em `%APPDATA%\Navegador PJe`). Os
downloads vão por padrão para `~/Downloads/PJe`.

## Certificado digital

No Windows, o navegador lê os certificados do repositório do sistema. No Linux, o Chromium (e
portanto o app) lê o banco NSS do usuário, em `~/.pki/nssdb`. É o mesmo banco do Google Chrome e
do Chromium: se o certificado já funciona no Chrome dessa máquina, funciona no Navegador PJe.

Ferramentas: `sudo apt install libnss3-tools` (`certutil`, `pk12util`, `modutil`). O `.deb`
já recomenda esse pacote.

Se o banco ainda não existe:

```bash
mkdir -p ~/.pki/nssdb && certutil -d sql:$HOME/.pki/nssdb -N --empty-password
```

### A1 (arquivo `.pfx` ou `.p12`)

```bash
pk12util -d sql:$HOME/.pki/nssdb -i /caminho/do/certificado.pfx
```

O `pk12util` pede a senha do arquivo. Para conferir:

```bash
certutil -d sql:$HOME/.pki/nssdb -L
```

O certificado aparece com atributos `u,u,u`. Ao entrar no PJe, ele aparece na janela "Selecione
um certificado digital" do app.

### A3 (token USB ou cartão)

1. Instale o leitor de cartão e o serviço PC/SC: `sudo apt install pcscd libccid`.
2. Instale o driver do fabricante do token, que traz o módulo PKCS#11 (um arquivo `.so`).
   Exemplos comuns: SafeNet/Thales (`/usr/lib/libeToken.so`), Watchdata e GD Starsign
   (`/usr/lib/libaetpkss.so`). Use o caminho que o instalador do driver indicar.
3. Registre o módulo no NSS, com o navegador fechado:

   ```bash
   modutil -dbdir sql:$HOME/.pki/nssdb -add "Token" -libfile /usr/lib/libeToken.so
   modutil -dbdir sql:$HOME/.pki/nssdb -list
   ```

4. Com o token conectado, o certificado aparece em `certutil -d sql:$HOME/.pki/nssdb -L -h all`.

**Não testado:** o pedido do PIN do token. No Windows, quem pede o PIN é o driver. No Linux, o
NSS pede ao navegador, e o Chrome mostra uma janela própria para isso que talvez não exista no
Electron. Se o certificado A3 aparecer na lista mas o login falhar sem pedir o PIN, é esse ponto.
Drivers com "caminho de autenticação protegido", que mostram a própria janela de PIN, não
dependem disso. Antes de adotar o Linux no escritório, teste com o token real.

## Senhas salvas

O gerenciador de senhas cifra cada senha com o chaveiro do sistema (GNOME Keyring ou KWallet, pelo
Secret Service). Sem chaveiro, o Chromium usaria uma chave fixa e conhecida, o que equivale a
guardar a senha em texto puro. Por isso, nesse caso o app desliga o gerenciador de senhas e avisa
no log. Ubuntu com GNOME e KDE já vêm com chaveiro. Em ambientes mínimos, instale o
`gnome-keyring`.

## Assinatura de peças

O PJe Office Pro tem versão para Linux e roda fora do navegador, como no Windows. O indicador
"PJe Office ativo" da página inicial funciona do mesmo jeito.

## Gerar os pacotes

Numa máquina Linux (ou no WSL 2), com Node.js 24:

```bash
npm ci
npm run dist:linux
```

O `dist:linux` compila o Authenticator na versão fixada e gera o `.deb` e o AppImage em `release/`.
No Windows, o electron-builder não gera pacotes Linux: use o WSL 2. Para não sujar o `node_modules`
do Windows, copie o projeto para dentro do Linux (por exemplo `~/build`) e rode lá.

Os pacotes Linux não levam assinatura de código. A assinatura Authenticode do instalador do
Windows ([ASSINATURA.md](ASSINATURA.md)) não se aplica. Assinatura GPG só faz sentido se o app
for distribuído por um repositório `apt`.

## O que foi testado (5 de novembro de 2026, WSL 2 com Ubuntu e WSLg)

- Instalação do `.deb` pelo `apt`, com as dependências. Sem `libasound2` o app não abria, e ela
  entrou na lista do pacote.
- Abertura do app instalado e do AppImage: página inicial, barra de abas, Authenticator com o
  mesmo ID do Windows, lista de tribunais atualizada.
- Login com certificado A1 de teste importado num NSS isolado. A janela do app listou o
  certificado, e o servidor https local recebeu e validou o certificado.
- Gerenciador de senhas desligado sem chaveiro (o WSL não tem um).

Não testado: token A3, PJe real de tribunal, AppImage no Ubuntu 24.04 com AppArmor, Wayland nativo
e Fedora (o `.rpm` não é gerado).
