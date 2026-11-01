# Segurança

O Navegador PJe guarda senhas de tribunais, lê códigos de verificação em duas etapas e
conversa com o PJe Office e o Shodõ na máquina do usuário. Falhas nessas partes podem expor
o acesso de advogados e servidores ao processo eletrônico, por isso pedimos que sejam
relatadas em particular.

## Como relatar uma falha

Não abra uma issue pública. Use o relato privado do GitHub: aba **Security** do repositório,
botão **Report a vulnerability**. Descreva o problema, os passos para reproduzir e a versão
do app (menu ⋮ > Sobre).

O projeto é mantido por uma pessoa, sem prazo garantido de resposta. A correção é publicada
antes de qualquer divulgação pública dos detalhes.

## O que interessa em especial

- O cofre de senhas: captura e preenchimento fora de `https` em `.jus.br` e `.gov.br`, ou
  leitura das senhas por outra página.
- O código de verificação: leitura ou envio do código do Authenticator para um site que não
  seja de tribunal.
- O PJe Office e o Shodõ: acesso a `localhost`/`127.0.0.1` a partir de sites que não sejam
  `.jus.br`.
- As páginas internas `pje://` e os canais de IPC: chamadas aceitas de uma origem que não
  deveria ter acesso.

## Fora do escopo

- Falhas dos sistemas dos tribunais (PJe, PDPJ, SSO). Relate ao tribunal ou ao CNJ.
- Falhas da extensão Authenticator em si. Relate em
  https://github.com/Authenticator-Extension/Authenticator.
