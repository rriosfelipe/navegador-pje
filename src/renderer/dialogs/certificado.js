'use strict';

(() => {
  const api = window.certDialog;
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const lista = $('lista');
  const btnOk = $('ok');

  let certs = [];
  let selecionado = -1;
  let respondido = false;

  function el(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined && texto !== null) n.textContent = texto;
    return n;
  }

  // subjectName pode vir como "FULANO DE TAL:12345678900" ou como DN ("CN=..., OU=..., O=ICP-Brasil").
  function extrairCN(nome) {
    const s = String(nome || '').trim();
    const m = /(?:^|[,/]\s*)CN\s*=\s*("([^"]*)"|[^,/]+)/i.exec(s);
    if (m) return (m[2] !== undefined ? m[2] : m[1]).trim();
    return s;
  }

  function formatarDoc(d) {
    if (d.length === 11) return `CPF ${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
    if (d.length === 14) return `CNPJ ${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
    return d;
  }

  function separarTitular(subject) {
    const cn = extrairCN(subject);
    const m = /^(.*?)\s*:\s*(\d{11}|\d{14})\s*$/.exec(cn);
    if (m) return { nome: m[1], doc: formatarDoc(m[2]) };
    return { nome: cn || '(sem nome)', doc: '' };
  }

  function data(ms) {
    return ms ? new Date(ms).toLocaleDateString('pt-BR') : '—';
  }

  function vencido(c) {
    const agora = Date.now();
    return (c.validoAte && c.validoAte < agora) || (c.validoDe && c.validoDe > agora);
  }

  function iconeCert() {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', '20');
    s.setAttribute('height', '20');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'cert-icone');
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', 'M4 5h16v11H4z M7 9h6 M7 12h4 M15 16l-.5 4 1.8-1 1.8 1-.6-4');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.6');
    p.setAttribute('stroke-linejoin', 'round');
    p.setAttribute('stroke-linecap', 'round');
    s.appendChild(p);
    return s;
  }

  function selecionar(i) {
    if (i < 0 || i >= certs.length || certs[i].desabilitado) return;
    selecionado = i;
    lista.querySelectorAll('.cert').forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    const li = lista.children[i];
    if (li) {
      lista.setAttribute('aria-activedescendant', li.id);
      li.scrollIntoView({ block: 'nearest' });
    }
    btnOk.disabled = false;
  }

  function mover(passo) {
    if (!certs.length) return;
    let i = selecionado;
    for (let n = 0; n < certs.length; n++) {
      i = i < 0 ? (passo > 0 ? 0 : certs.length - 1) : i + passo;
      if (i < 0 || i >= certs.length) return;
      if (!certs[i].desabilitado) { selecionar(i); return; }
    }
  }

  function responder(indice) {
    if (respondido || !api) return;
    respondido = true;
    api.escolher(indice, indice === null ? false : $('lembrar').checked);
  }

  function confirmar() {
    if (selecionado < 0) return;
    responder(certs[selecionado].indice);
  }

  function render(dados) {
    $('host').textContent = dados.host || dados.url || '—';
    certs = (dados.certificados || []).map((c) => ({ ...c, desabilitado: vencido(c) }));
    lista.replaceChildren();
    selecionado = -1;
    btnOk.disabled = true;

    certs.forEach((c, i) => {
      const li = el('li', 'cert');
      li.id = `cert-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      if (c.desabilitado) {
        li.classList.add('vencido');
        li.setAttribute('aria-disabled', 'true');
      }
      li.appendChild(iconeCert());

      const txt = el('div', 'cert-texto');
      const t = separarTitular(c.titular);
      const titular = el('span', 'cert-titular', t.nome);
      if (t.doc) titular.appendChild(el('span', 'cert-doc', t.doc));
      if (c.desabilitado) titular.appendChild(el('span', 'selo', c.validoDe > Date.now() ? 'Ainda não válido' : 'Vencido'));
      titular.title = c.titular || '';
      txt.appendChild(titular);

      const emissor = el('span', 'cert-linha', `Emissor: ${extrairCN(c.emissor) || '—'}`);
      emissor.title = c.emissor || '';
      txt.appendChild(emissor);

      const val = el('span', 'cert-linha validade', `Válido de ${data(c.validoDe)} até ${data(c.validoAte)}`);
      if (c.serial) val.title = `Número de série: ${c.serial}`;
      txt.appendChild(val);
      li.appendChild(txt);

      li.addEventListener('click', () => selecionar(i));
      li.addEventListener('dblclick', () => { if (!c.desabilitado) { selecionar(i); confirmar(); } });
      lista.appendChild(li);
    });

    $('vazio').hidden = certs.length > 0;
    lista.hidden = certs.length === 0;

    const primeiro = certs.findIndex((c) => !c.desabilitado);
    if (primeiro >= 0) selecionar(primeiro);
    lista.focus();
  }

  lista.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); mover(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mover(-1); }
    else if (e.key === 'Home') { e.preventDefault(); selecionado = -1; mover(1); }
    else if (e.key === 'End') { e.preventDefault(); selecionado = -1; mover(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); responder(null); }
  });

  $('form').addEventListener('submit', (e) => { e.preventDefault(); confirmar(); });
  $('cancelar').addEventListener('click', () => responder(null));

  if (api) api.onDados(render);
})();
