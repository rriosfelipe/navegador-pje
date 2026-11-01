# Assinatura do instalador

O instalador pode ser assinado com um certificado próprio de assinatura de código
(`npm run dist:assinado`). Esse certificado não vem de uma autoridade reconhecida pelo Windows:
ele só é aceito nas máquinas em que for marcado como confiável. Serve para distribuir o app
dentro do escritório. Para distribuição pública, o caminho é um certificado reconhecido
(SignPath Foundation para projetos abertos, Certum Open Source ou um certificado OV comercial).

## Onde fica o certificado

Na máquina de quem gera o instalador, fora do repositório:

```
%USERPROFILE%\.navegador-pje\assinatura\
  certificado.pfx   chave privada e certificado, protegidos por senha (NÃO distribuir)
  senha.txt         senha do .pfx (NÃO distribuir)
  certificado.cer   só o certificado público, para instalar nas outras máquinas
```

Outra pasta pode ser indicada na variável `NAVEGADOR_PJE_ASSINATURA`.

O `senha.txt` não pode terminar em quebra de linha. O OpenSSL do Git para Windows grava `\r` no
fim da saída e usa esse caractere como parte da senha ao proteger o `.pfx`; o build descarta
espaços e quebras nas pontas, e a senha deixa de bater ("The specified PFX password is not
correct"). Ao gerar uma senha nova, use `openssl rand -hex 24 | tr -d '\r\n' > senha.txt`.

**Cuidado com a chave.** Nas máquinas que confiam no certificado, qualquer programa assinado
com ele passa por confiável. O `certificado.pfx` e o `senha.txt` não vão para e-mail,
OneDrive, pendrive ou repositório. Se vazarem, remova o certificado das máquinas (abaixo) e
gere outro. Faça uma cópia de segurança dos dois arquivos em local protegido: sem eles, as
próximas versões terão de ser assinadas com um certificado novo, instalado de novo em cada
máquina.

O certificado vale até novembro de 2031. Impressão digital (SHA-1):
`BB:AA:4F:91:95:6F:CB:93:D3:7F:13:A9:13:D8:EB:0F:D0:DE:33:45`.

## Como confiar no certificado numa máquina do escritório

Feito uma vez por máquina, por alguém com acesso de administrador. Copie o
`certificado.cer` para a máquina e confira a impressão digital acima antes de instalar.

Pelo PowerShell aberto como administrador:

```powershell
Import-Certificate -FilePath .\certificado.cer -CertStoreLocation Cert:\LocalMachine\Root
Import-Certificate -FilePath .\certificado.cer -CertStoreLocation Cert:\LocalMachine\TrustedPublisher
```

Ou pela interface: clique duas vezes no `certificado.cer` > **Instalar Certificado** >
**Máquina Local** > **Colocar todos os certificados no repositório a seguir** e escolha
**Autoridades de Certificação Raiz Confiáveis**. Repita escolhendo **Editores Confiáveis**.

Para conferir, clique com o botão direito no instalador > **Propriedades** > **Assinaturas
Digitais**: o assinante é "Navegador PJe (rriosfelipe)" e a assinatura aparece como válida.

## Como remover a confiança

PowerShell como administrador:

```powershell
Get-ChildItem Cert:\LocalMachine\Root, Cert:\LocalMachine\TrustedPublisher |
  Where-Object Thumbprint -eq 'BBAA4F91956FCB93D37F13A913D8EB0FD0DE3345' |
  Remove-Item
```

## SmartScreen

O aviso "O Windows protegeu o computador" depende da reputação do arquivo, não só da
assinatura, e aparece em arquivos baixados da internet. Copiado pela rede interna ou por
pendrive, o instalador normalmente não passa por esse aviso.
