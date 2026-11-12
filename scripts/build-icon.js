'use strict';

// Gera icon.png (512) e icon.ico (16–256) a partir de icon.svg, em assets/ ou na pasta indicada
// (ícone de outra marca).
// Uso: npx electron scripts/build-icon.js [--pasta=<caminho>]

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const argPasta = process.argv.find((a) => a.startsWith('--pasta='));
const DIR = argPasta ? path.resolve(argPasta.slice('--pasta='.length)) : path.join(__dirname, '..', 'assets');
const SVG = fs.readFileSync(path.join(DIR, 'icon.svg'), 'utf8');
const TAMANHOS_ICO = [16, 24, 32, 48, 64, 128, 256];

// ICO com imagens PNG embutidas (aceito pelo Windows Vista em diante).
function montarIco(pngs) {
  const cabecalho = Buffer.alloc(6);
  cabecalho.writeUInt16LE(0, 0);
  cabecalho.writeUInt16LE(1, 2);
  cabecalho.writeUInt16LE(pngs.length, 4);
  const entradas = [];
  let deslocamento = 6 + 16 * pngs.length;
  for (const { tamanho, dados } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(tamanho >= 256 ? 0 : tamanho, 0);
    e.writeUInt8(tamanho >= 256 ? 0 : tamanho, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(dados.length, 8);
    e.writeUInt32LE(deslocamento, 12);
    deslocamento += dados.length;
    entradas.push(e);
  }
  return Buffer.concat([cabecalho, ...entradas, ...pngs.map((p) => p.dados)]);
}

// O canvas rasteriza o SVG em cada tamanho (fica mais nítido que reduzir o de 512).
async function renderizar(win, tamanho) {
  const svg = Buffer.from(SVG).toString('base64');
  const dataUrl = await win.webContents.executeJavaScript(`new Promise((ok, erro) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = ${tamanho};
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, ${tamanho}, ${tamanho});
      ok(c.toDataURL('image/png'));
    };
    img.onerror = () => erro(new Error('SVG inválido'));
    img.src = 'data:image/svg+xml;base64,${svg}';
  })`);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  try {
    fs.writeFileSync(path.join(DIR, 'icon.png'), await renderizar(win, 512));
    const pngs = [];
    for (const tamanho of TAMANHOS_ICO) pngs.push({ tamanho, dados: await renderizar(win, tamanho) });
    fs.writeFileSync(path.join(DIR, 'icon.ico'), montarIco(pngs));
    console.log(`[ícone] gerados ${path.join(DIR, 'icon.png')} e icon.ico`);
  } catch (erro) {
    console.error('[ícone] falha:', erro);
    process.exitCode = 1;
  }
  app.quit();
});
