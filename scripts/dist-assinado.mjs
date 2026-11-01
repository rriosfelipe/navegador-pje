// Gera o instalador assinado com o certificado de assinatura de código do mantenedor.
//
// O certificado e a senha ficam fora do repositório, por padrão em
// %USERPROFILE%\.navegador-pje\assinatura (certificado.pfx e senha.txt), ou na pasta indicada
// em NAVEGADOR_PJE_ASSINATURA. O electron-builder recebe os dois por variáveis de ambiente
// (WIN_CSC_LINK e WIN_CSC_KEY_PASSWORD), que valem só para este processo.

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const pasta = process.env.NAVEGADOR_PJE_ASSINATURA || path.join(os.homedir(), '.navegador-pje', 'assinatura');
const pfx = path.join(pasta, 'certificado.pfx');
const arquivoSenha = path.join(pasta, 'senha.txt');

for (const arquivo of [pfx, arquivoSenha]) {
  if (!existsSync(arquivo)) {
    console.error(`[assinatura] não encontrado: ${arquivo}`);
    console.error('[assinatura] Sem certificado, use "npm run dist" para gerar o instalador sem assinatura.');
    process.exit(1);
  }
}

const env = {
  ...process.env,
  WIN_CSC_LINK: pfx,
  WIN_CSC_KEY_PASSWORD: readFileSync(arquivoSenha, 'utf8').trim()
};

console.log(`[assinatura] usando ${pfx}`);
const r = spawnSync('npm', ['run', 'dist'], { stdio: 'inherit', env, shell: true });
process.exit(r.status ?? 1);
