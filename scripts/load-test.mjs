/**
 * Skrip uji beban sintetis Smart Sedekah MVP (PRD Bagian 7.1):
 * - Target p95 katalog publik (GET /v1/campaigns) <= 500 ms
 * - Target p95 simpan draf kampanye (POST /v1/campaigns, opsional dengan USER_BEARER_TOKEN) <= 800 ms
 * - Target tingkat kegagalan < 1%
 *
 * Contoh pemakaian:
 *   node scripts/load-test.mjs
 *   $env:API_URL = "http://localhost:4000/v1"; $env:CONCURRENCY = "100"; node scripts/load-test.mjs
 *   $env:USER_BEARER_TOKEN = "<jwt>"; node scripts/load-test.mjs
 */

const API_URL = (process.env.API_URL || 'http://localhost:4000/v1').replace(
  /\/$/,
  '',
);
const CONCURRENCY = Number(process.env.CONCURRENCY || '100');
const REQUESTS_PER_WORKER = Number(process.env.REQUESTS_PER_WORKER || '5');
const USER_BEARER_TOKEN = process.env.USER_BEARER_TOKEN || '';

const TARGET_CATALOG_P95_MS = 500;
const TARGET_DRAFT_SAVE_P95_MS = 800;
const TARGET_MAX_ERROR_RATE = 0.01;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

async function runScenario({ name, targetP95Ms, workerFn }) {
  const latencies = [];
  let errors = 0;
  let total = 0;

  const startAll = performance.now();
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async (_, workerIdx) => {
      for (let i = 0; i < REQUESTS_PER_WORKER; i += 1) {
        total += 1;
        const t0 = performance.now();
        try {
          const ok = await workerFn(workerIdx, i);
          if (!ok) errors += 1;
        } catch {
          errors += 1;
        } finally {
          latencies.push(performance.now() - t0);
        }
      }
    }),
  );
  const elapsedSec = Math.max((performance.now() - startAll) / 1000, 0.001);

  latencies.sort((a, b) => a - b);
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const max = latencies[latencies.length - 1] ?? 0;
  const errRate = total > 0 ? errors / total : 1;
  const pass = p95 <= targetP95Ms && errRate < TARGET_MAX_ERROR_RATE;

  console.log(`\n=== ${name} ===`);
  console.log(
    `Worker: ${CONCURRENCY} | Permintaan: ${total} | RPS: ${(total / elapsedSec).toFixed(1)}`,
  );
  console.log(
    `Latensi: p50=${p50.toFixed(1)}ms | p95=${p95.toFixed(1)}ms (target <= ${targetP95Ms}ms) | p99=${p99.toFixed(1)}ms | max=${max.toFixed(1)}ms`,
  );
  console.log(
    `Error: ${errors}/${total} (${(errRate * 100).toFixed(2)}%, target < 1.00%)`,
  );
  console.log(`Status: ${pass ? 'PASS' : 'FAIL'}`);
  return pass;
}

async function main() {
  console.log(`Menjalankan uji beban Smart Sedekah ke ${API_URL}`);
  let allPass = true;

  const catalogPass = await runScenario({
    name: 'Katalog Publik (GET /campaigns)',
    targetP95Ms: TARGET_CATALOG_P95_MS,
    workerFn: async () => {
      const res = await fetch(`${API_URL}/campaigns`, {
        signal: AbortSignal.timeout(10_000),
      });
      await res.arrayBuffer();
      return res.ok;
    },
  });
  allPass = allPass && catalogPass;

  const healthPass = await runScenario({
    name: 'Pemeriksaan Kesehatan (GET /health)',
    targetP95Ms: TARGET_CATALOG_P95_MS,
    workerFn: async () => {
      const res = await fetch(`${API_URL}/health`, {
        signal: AbortSignal.timeout(10_000),
      });
      await res.arrayBuffer();
      return res.ok;
    },
  });
  allPass = allPass && healthPass;

  if (USER_BEARER_TOKEN) {
    const endsAt = new Date(Date.now() + 30 * 86400_000).toISOString();
    const draftPass = await runScenario({
      name: 'Simpan Draf Kampanye (POST /campaigns)',
      targetP95Ms: TARGET_DRAFT_SAVE_P95_MS,
      workerFn: async (w, i) => {
        const res = await fetch(`${API_URL}/campaigns`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${USER_BEARER_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: `Uji Beban Draf ${w}-${i}`,
            category: 'PENDIDIKAN',
            organizerType: 'INDIVIDUAL',
            purpose: 'Pengujian beban penyimpanan draf kampanye otomatis.',
            generalLocation: 'Bandung',
            beneficiaryRelation: 'Panitia Lokal',
            maskedBeneficiaryLabel: 'Siswa SD***',
            story:
              'Cerita sintetis untuk menguji kinerja penyimpanan draf kampanye pada 100 pengguna serentak.',
            targetIdr: '1000000',
            endsAt,
            budgetItems: [{ label: 'Alat tulis', amountIdr: '1000000' }],
          }),
          signal: AbortSignal.timeout(10_000),
        });
        await res.arrayBuffer();
        return res.status === 201;
      },
    });
    allPass = allPass && draftPass;
  } else {
    console.log(
      '\n[INFO] Skenario simpan draf (POST /campaigns, target p95 <= 800ms) dilewati. Set USER_BEARER_TOKEN untuk mengaktifkannya.',
    );
  }

  if (!allPass) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Gagal menjalankan uji beban:', err);
  process.exit(1);
});
