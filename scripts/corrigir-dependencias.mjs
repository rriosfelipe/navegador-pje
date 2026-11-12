// Correções pontuais em dependências, aplicadas depois do npm install (postinstall). Cada uma é
// idempotente; se o trecho original sumir (biblioteca atualizada), o script avisa e segue.
//
// electron-chrome-extensions 4.10, native messaging (extensão que chama um programa instalado,
// como o Certisign WebSigner):
// 1. No Windows, a chave do registro é lida com "reg query" e a biblioteca procura a linha
//    "(Default)". No Windows em português a linha é "(padrão)", e o programa nunca é achado. A
//    correção procura a linha do valor pelo tipo (REG_SZ / REG_EXPAND_SZ), que não muda com o idioma.
// 2. O "path" do manifesto do programa pode ser relativo (".\\Programa.exe"). O Chrome resolve a
//    partir da pasta do manifesto; a biblioteca resolvia a partir da pasta atual do app.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Procura como o Node procura: node_modules do projeto ou de uma pasta acima (num worktree).
let pacote = null;
for (let dir = raiz; ; dir = path.dirname(dir)) {
  const candidato = path.join(dir, 'node_modules', 'electron-chrome-extensions');
  if (existsSync(path.join(candidato, 'package.json'))) { pacote = candidato; break; }
  if (path.dirname(dir) === dir) break;
}
if (!pacote) {
  console.warn('[corrigir-dependencias] electron-chrome-extensions não instalado; nada a corrigir.');
  process.exit(0);
}

const CORRECOES = [
  {
    nome: 'registro em Windows de outro idioma',
    original: 'line.includes("(Default)")',
    corrigido: '/\\sREG_(?:EXPAND_)?SZ(\\s|$)/.test(line)'
  },
  {
    nome: 'caminho relativo do programa nativo',
    original: 'd7("read config in %s", filePath, config);',
    corrigido:
      'if (!path2.isAbsolute(config.path)) config.path = path2.resolve(path2.dirname(filePath), config.path);\n' +
      '        d7("read config in %s", filePath, config);'
  }
];

for (const rel of ['dist/cjs/index.js', 'dist/esm/index.mjs']) {
  const arquivo = path.join(pacote, rel);
  if (!existsSync(arquivo)) continue;
  let texto = readFileSync(arquivo, 'utf8');
  let mudou = false;
  for (const c of CORRECOES) {
    if (texto.includes(c.corrigido)) continue;
    if (!texto.includes(c.original)) {
      console.warn(`[corrigir-dependencias] ${c.nome}: trecho não encontrado em ${rel}; revise a correção.`);
      continue;
    }
    texto = texto.replace(c.original, c.corrigido);
    mudou = true;
    console.log(`[corrigir-dependencias] ${c.nome}: ${rel}`);
  }
  if (mudou) writeFileSync(arquivo, texto);
}
