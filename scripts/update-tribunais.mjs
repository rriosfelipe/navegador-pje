// Atualiza data/estados.json e data/tribunais.json a partir da lista oficial do PJe.
// Os arquivos só são gravados se AMBOS forem baixados e validados com sucesso.
import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pastaDados = path.join(raiz, 'data');
const BASE = 'https://www.pje.jus.br/navegador/data/';

async function baixar(nome) {
  const url = new URL(nome, BASE);
  const resposta = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(30000),
  });
  if (!resposta.ok) throw new Error(`${url}: HTTP ${resposta.status}`);
  const texto = (await resposta.text()).replace(/^\uFEFF/, '');
  try {
    return JSON.parse(texto);
  } catch (erro) {
    throw new Error(`${url}: JSON inválido (${erro.message})`);
  }
}

function linkValido(link) {
  if (typeof link !== 'string') return false;
  try {
    const u = new URL(link.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function validarEstados(estados) {
  if (!Array.isArray(estados) || estados.length === 0) throw new Error('estados.json: esperado um array não vazio');
  estados.forEach((e, i) => {
    if (!e || typeof e !== 'object') throw new Error(`estados.json[${i}]: item não é objeto`);
    if (typeof e.Sigla !== 'string' || !e.Sigla.trim()) throw new Error(`estados.json[${i}]: Sigla ausente`);
    if (typeof e.Nome !== 'string' || !e.Nome.trim()) throw new Error(`estados.json[${i}]: Nome ausente`);
  });
}

function validarTribunais(tribunais) {
  if (!tribunais || typeof tribunais !== 'object' || Array.isArray(tribunais)) {
    throw new Error('tribunais.json: esperado um objeto { UF: [...] }');
  }
  const ufs = Object.keys(tribunais);
  if (ufs.length === 0) throw new Error('tribunais.json: objeto vazio');
  let total = 0;
  for (const uf of ufs) {
    const lista = tribunais[uf];
    if (!Array.isArray(lista)) throw new Error(`tribunais.json["${uf}"]: esperado um array`);
    lista.forEach((t, i) => {
      if (!t || typeof t !== 'object') throw new Error(`tribunais.json["${uf}"][${i}]: item não é objeto`);
      if (!linkValido(t.Link)) throw new Error(`tribunais.json["${uf}"][${i}]: Link inválido (${t.Link})`);
    });
    total += lista.length;
  }
  if (total === 0) throw new Error('tribunais.json: nenhum tribunal listado');
  return total;
}

function gravar(nome, dados) {
  const destino = path.join(pastaDados, nome);
  const tmp = `${destino}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(dados, null, 2)}\n`, 'utf8');
  renameSync(tmp, destino);
}

try {
  console.log(`[tribunais] Baixando de ${BASE}...`);
  const [estados, tribunais] = await Promise.all([baixar('estados.json'), baixar('tribunais.json')]);
  validarEstados(estados);
  const total = validarTribunais(tribunais);

  mkdirSync(pastaDados, { recursive: true });
  gravar('estados.json', estados);
  gravar('tribunais.json', tribunais);
  console.log(`[tribunais] Atualizado: ${estados.length} estados, ${Object.keys(tribunais).length} UFs, ${total} tribunais.`);
} catch (erro) {
  console.error(`[tribunais] Falha; arquivos em data/ mantidos sem alteração. ${erro.message}`);
  process.exit(1);
}
