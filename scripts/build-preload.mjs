// Empacota os preloads que usam outros módulos (src/preload/<nome>.js -> dist/preload-<nome>.js):
// o da UI do navegador (chrome) e o de impressão das páginas (imprimir, com ./retrato).
// Com sandbox: true o preload só pode require('electron'); todo o resto (inclusive
// electron-chrome-extensions/browser-action) precisa ir embutido no bundle.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOMES = ['chrome', 'imprimir'];

for (const nome of NOMES) {
  const entrada = path.join(raiz, 'src', 'preload', `${nome}.js`);
  const saida = path.join(raiz, 'dist', `preload-${nome}.js`);

  if (!existsSync(entrada)) {
    console.warn(`[preload] ${path.relative(raiz, entrada)} ainda não existe; nada a empacotar.`);
    continue;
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
    console.error(`[preload] Falha ao empacotar ${nome}:`, erro.message);
    process.exit(1);
  }
}
