// Empacota o preload da UI do navegador (src/preload/chrome.js -> dist/preload-chrome.js).
// A janela usa sandbox: true, então o preload só pode require('electron'); todo o resto
// (inclusive electron-chrome-extensions/browser-action) precisa ir embutido no bundle.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entrada = path.join(raiz, 'src', 'preload', 'chrome.js');
const saida = path.join(raiz, 'dist', 'preload-chrome.js');

if (!existsSync(entrada)) {
  console.warn(`[preload] ${path.relative(raiz, entrada)} ainda não existe; nada a empacotar.`);
  process.exit(0);
}

try {
  const resultado = await build({
    entryPoints: [entrada],
    outfile: saida,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'chrome156', // Chromium do Electron 45
    external: ['electron'],
    sourcemap: 'inline',
    logLevel: 'warning',
  });
  if (resultado.warnings.length) console.warn(`[preload] ${resultado.warnings.length} aviso(s).`);
  console.log(`[preload] Gerado ${path.relative(raiz, saida)}`);
} catch (erro) {
  console.error('[preload] Falha ao empacotar o preload:', erro.message);
  process.exit(1);
}
