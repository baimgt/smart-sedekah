import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runStep(label, command, extraEnv = {}) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, {
    cwd: rootDir,
    shell: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...extraEnv,
    },
  });
  if (result.status !== 0) {
    console.error(`Gagal pada tahap: ${label} (exit ${result.status})`);
    process.exit(result.status || 1);
  }
}

// Bersihkan cache build sebelumnya agar mode unified & static export selalu bersih
for (const dir of [
  path.join(rootDir, 'apps', 'web', '.next'),
  path.join(rootDir, 'apps', 'admin', '.next'),
  path.join(rootDir, 'apps', 'admin', 'out'),
]) {
  fs.rmSync(dir, { recursive: true, force: true });
}

const unifiedApiUrl = process.env.NEXT_PUBLIC_API_URL || '/v1';

runStep('1/4 Build @smart-sedekah/shared', 'npm run build:shared');
runStep('2/4 Build @smart-sedekah/api', 'npm run build:api');
// Next.js `next build` WAJIB berjalan dengan NODE_ENV=production agar prerender /404 & /_error tidak gagal
runStep('3/4 Build @smart-sedekah/web (API -> /v1)', 'npm run build:web', {
  NODE_ENV: 'production',
  NEXT_PUBLIC_API_URL: unifiedApiUrl,
});
runStep(
  '4/4 Build @smart-sedekah/admin (basePath=/admin, static export)',
  'npm run build:admin',
  {
    NODE_ENV: 'production',
    UNIFIED_DEPLOY: 'true',
    NEXT_PUBLIC_API_URL: unifiedApiUrl,
  },
);

console.log('\nBuild terpadu (Web + Admin + API) selesai! Jalankan dengan: npm run start:unified');
