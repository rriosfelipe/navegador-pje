'use strict';

// Retrato de um quadro da página para gerar o PDF fora dela (ver src/main/impressao.js): o HTML
// atual com os estilos (inclusive regras inseridas por script), o que foi digitado nos campos e
// canvas e imagens blob: como data:, sem scripts. Roda na página: pelo preload de impressão (quadro
// principal) ou via executeJavaScript (iframes), por isso não usa nada de fora da função.
module.exports = function retratoDaPagina() {
  const doc = document.documentElement.cloneNode(true);

  const pares = (seletor) => {
    const originais = document.documentElement.querySelectorAll(seletor);
    const copias = doc.querySelectorAll(seletor);
    return [...originais].map((el, i) => [el, copias[i]]).filter(([, c]) => !!c);
  };

  const comoImagem = (el, dataUrl, largura, altura) => {
    const img = document.createElement('img');
    img.src = dataUrl;
    if (el.id) img.id = el.id;
    if (el.className && typeof el.className === 'string') img.className = el.className;
    const estilo = el.getAttribute('style');
    if (estilo) img.setAttribute('style', estilo);
    if (largura) img.style.width = `${largura}px`;
    if (altura) img.style.height = `${altura}px`;
    return img;
  };

  for (const [el, copia] of pares('canvas')) {
    try {
      copia.replaceWith(comoImagem(el, el.toDataURL('image/png'), el.clientWidth, el.clientHeight));
    } catch {
      /* canvas com conteúdo de outra origem: fica em branco */
    }
  }

  for (const [el, copia] of pares('img')) {
    const src = el.currentSrc || el.src || '';
    if (!src.startsWith('blob:') || !el.complete || !el.naturalWidth) continue;
    try {
      const c = document.createElement('canvas');
      c.width = el.naturalWidth;
      c.height = el.naturalHeight;
      c.getContext('2d').drawImage(el, 0, 0);
      copia.removeAttribute('srcset');
      copia.setAttribute('src', c.toDataURL('image/png'));
    } catch {
      /* imagem que não dá para copiar */
    }
  }

  for (const [el, copia] of pares('input, textarea, select')) {
    const tag = el.tagName;
    if (tag === 'INPUT') {
      if (el.type === 'checkbox' || el.type === 'radio') {
        if (el.checked) copia.setAttribute('checked', '');
        else copia.removeAttribute('checked');
      } else if (el.type !== 'password' && el.type !== 'file') {
        copia.setAttribute('value', el.value);
      }
    } else if (tag === 'TEXTAREA') {
      copia.textContent = el.value;
    } else {
      [...el.options].forEach((o, i) => {
        const oc = copia.options && copia.options[i];
        if (!oc) return;
        if (o.selected) oc.setAttribute('selected', '');
        else oc.removeAttribute('selected');
      });
    }
  }

  for (const [el, copia] of pares('style')) {
    try {
      const regras = el.sheet && el.sheet.cssRules;
      if (regras && regras.length) copia.textContent = [...regras].map((r) => r.cssText).join('\n');
    } catch {
      /* folha de outra origem */
    }
  }

  let head = doc.querySelector('head');
  if (!head) {
    head = document.createElement('head');
    doc.insertBefore(head, doc.firstChild);
  }

  const adotadas = [];
  for (const folha of document.adoptedStyleSheets || []) {
    try {
      adotadas.push(...[...folha.cssRules].map((r) => r.cssText));
    } catch {
      /* folha inacessível */
    }
  }
  if (adotadas.length) {
    const estilo = document.createElement('style');
    estilo.textContent = adotadas.join('\n');
    head.appendChild(estilo);
  }

  doc.querySelectorAll('script, noscript, base, meta[http-equiv], link[rel="preload"], link[rel="modulepreload"]').forEach((e) => e.remove());

  const base = document.createElement('base');
  base.href = document.baseURI;
  head.insertBefore(base, head.firstChild);
  const charset = document.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  head.insertBefore(charset, head.firstChild);

  return { html: `<!DOCTYPE html>\n${doc.outerHTML}`, titulo: document.title || '' };
};
