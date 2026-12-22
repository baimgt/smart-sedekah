# Kesiapan Pilot & Runbook Operasional — Sprint 5 (PRD 7.1 & 8)

Dokumen ini merupakan daftar periksa go-live dan *runbook* operasional **Smart Sedekah MVP** sebelum menerima dana publik di lingkungan produksi.

> [!IMPORTANT]
> Sebelum keempat keputusan wajib pada Bagian 1 berstatus `APPROVED` beserta referensi bukti tertulis (`evidenceRef`), status `readyForPublicFunds` pada `GET /v1/admin/system/readiness` bernilai `false` dan sistem **belum boleh** dibuka untuk dana publik.

---

## 1. Register 4 Keputusan Wajib PRD 7.1

Pengelolaan status dan bukti arsip tersedia pada dasbor Admin tab **S5 · Kesiapan & Kontrol** (`PUT /v1/admin/system/readiness/:key`, wajib peran `ADMIN` dan tercatat di `audit_logs`):

| Kunci Gate | Ruang Lingkup Wajib | Pemilik | Syarat `APPROVED` |
| --- | --- | --- | --- |
| `LEGAL_PUB` | Badan penyelenggara, peran pemohon perorangan, cakupan wilayah, perizinan/pengecualian PUB (Permensos 8/2021 & 8/2024), dan bukti keputusan legal | Legal & Operasional | Nomor surat/tautan opini legal & salinan izin/pengecualian PUB |
| `PRIVACY_PDP` | Jadwal retensi per kategori data, penghapusan terjadwal & *legal hold* sengketa, respons insiden, dan pemberitahuan kebocoran data UU PDP 27/2022 | Privasi & Keamanan | Referensi SOP retensi, DPIA, dan rencana respons insiden |
| `FINANCE_MERCHANT` | Persetujuan merchant Midtrans produksi, pemegang dana, beban biaya kanal, tenggat penyaluran, kebijakan target tak tercapai, kelebihan dana, *refund*, dan sengketa | Keuangan & Produk | Nomor PKS/MID Midtrans produksi & kebijakan keuangan tertandatangani |
| `OPS_QA_DRILLS` | Simulasi dokumen palsu, pencabutan staf, donasi ganda, koreksi pasca-transfer, gangguan penyedia, serta uji *kill switch* terpisah | Operasional & QA | Tautan laporan berita acara simulasi & hasil uji beban/kontras |

---

## 2. Jadwal Retensi Data & Pengecualian Sengketa (UU PDP 27/2022)

| Kategori Data | Masa Retensi Operasional | Penyimpanan | Penghapusan / Arsip |
| --- | --- | --- | --- |
| Identitas penggalang (KTP, surat resmi, foto selfie) | Selama kampanye aktif + **90 hari** pasca-tutup atau pasca-penolakan (kecuali sengketa) | Objek privat terenkripsi (AES-256-GCM / SSE-KMS) | Penghapusan terjadwal; dikecualikan bila *legal hold* aktif |
| Nomor rekening tujuan pencairan | Selama proses pencairan aktif + **5 tahun** (bukti akuntansi/audit) | Tersandi field-level AES-256-GCM; hanya versi tersamarkan di UI/API | Dibatasi hanya staf `FINANCE_MAKER`/`FINANCE_APPROVER` |
| Buku transaksi (`ledger_entries`), donasi, pencairan, bukti transfer | **10 tahun** sesuai kewajiban pembukuan & audit keuangan | MongoDB Replica Set terenkripsi + objek privat | Tidak dihapus selama kewajiban hukum berlaku |
| Log audit (`audit_logs`) & `verification_logs` | **5 tahun** (tanpa PII mentah; *redaction* aktif) | MongoDB terenkripsi *append-only* | Diarsipkan dingin setelah 1 tahun |
| Analitik non-PII (`analytics_events`) | **24 bulan** bergulir | ID samaran HMAC-SHA256 tanpa email/nama/pesan | Agregasi KPI & pembersihan terjadwal |
| Bukti penggunaan publik & media publik | Selama kampanye tayang | Bucket publik `/approved/` (EXIF di-strip) | Diturunkan bila kampanye dicabut/sengketa privasi |

**Pengecualian sengketa (*legal hold*):** Setiap kampanye dengan status `PAUSED` karena laporan `A02a`, `payoutFrozen = true`, atau transaksi `UNDER_REVIEW` / *chargeback* tidak masuk jadwal penghapusan otomatis hingga sengketa ditutup secara tertulis.

---

## 3. Target Cadangan (Backup) & Uji Pemulihan

- **RPO (Recovery Point Objective):** **≤ 15 menit** (*point-in-time recovery* MongoDB Replica Set / Atlas continuous backup + replikasi objek privat terenkripsi).
- **RTO (Recovery Time Objective):** **≤ 4 jam** untuk memulihkan API, database, dan penyimpanan objek privat pada lingkungan cadangan.
- **Uji pemulihan (*restore drill*):** Dilaksanakan **setiap kuartal** pada lingkungan terisolasi dengan memverifikasi:
  1. Kecocokan jumlah dokumen dan checksum saldo `ledger_entries` vs `donations` vs `payouts`.
  2. Kemampuan membuka kembali berkas terenkripsi menggunakan kunci KMS cadangan.
  3. Dokumentasi waktu pemulihan aktual ke register `OPS_QA_DRILLS`.

---

## 4. Respons Insiden & Pemberitahuan Kebocoran Data (UU PDP 27/2022)

1. **Deteksi & Isolasi (0–1 jam):** Aktifkan *kill switch* yang relevan (`ordersPaused`, `publicationsPaused`, atau `payoutsPaused`), cabut sesi staf terkait (`status = SUSPENDED` + kenaikan `sessionVersion`), dan kunci bukti log audit.
2. **Penilaian Dampak (1–24 jam):** Tentukan kategori data terdampak, jumlah subjek data, dan apakah melibatkan dokumen identitas (`private/`), rekening tersandi, atau transaksi.
3. **Pemberitahuan Resmi (≤ 3 × 24 jam):** Sesuai UU PDP No. 27 Tahun 2022, sampaikan pemberitahuan tertulis kepada subjek data terdampak dan otoritas pelindungan data pribadi bila terjadi kegagalan pelindungan data pribadi.
4. **Pemulihan & Pasca-Insiden:** Rotasi kunci enkripsi/secret (`JWT_*`, `MFA_ENCRYPTION_KEY_HEX`, `STORAGE_*`), verifikasi ulang *hash* & rekonsiliasi saldo, serta catat tindakan korektif permanen.

---

## 5. Runbook Tombol Penghentian Terpisah (*Kill Switch*)

Tersedia melalui dasbor Admin tab **S5 · Kesiapan & Kontrol** (`PUT /v1/admin/system/controls`, wajib `ADMIN` dan alasan ≥ 10 karakter, tercatat di `audit_logs`):

| Kunci Kontrol | Dampak Saat Aktif (`paused = true`) | Yang **TETAP** Berjalan |
| --- | --- | --- |
| `ordersPaused` | `POST /v1/donations` mengembalikan `503 SERVICE_PAUSED_ORDERS`; banner peringatan muncul di halaman kampanye; `/v1/health` melaporkan `ordersPaused: true` | **Webhook Midtrans (`POST /v1/webhooks/midtrans`)**, GET Status, rekonsiliasi, & pembacaan riwayat/bukti |
| `publicationsPaused` | Keputusan Admin `APPROVE` pada kampanye mengembalikan `503 SERVICE_PAUSED_PUBLICATIONS` | Keputusan `NEEDS_REVISION`, `REJECT`, pratinjau dokumen, dan penanganan laporan `A02a` |
| `payoutsPaused` | `POST /v1/admin/payouts`, `/approve`, dan `/record-transfer` mengembalikan `503 SERVICE_PAUSED_PAYOUTS` | Penolakan (`/reject`) untuk melepas *hold* saldo, verifikasi rekening, & rekonsiliasi harian |

> [!CAUTION]
> **Aturan non-negosiasi:** Webhook pembayaran (`POST /v1/webhooks/midtrans`) tidak boleh pernah diblokir oleh *kill switch* atau mode pemeliharaan agar tidak terjadi kehilangan notifikasi *settlement*, *refund*, atau *chargeback*.

### Sinkronisasi Berkala Pesanan Tertunda
Jadwalkan cron eksternal (tiap **5 menit** sesuai PRD 7.1) untuk memanggil:
```powershell
Invoke-RestMethod -Method Post -Uri "https://api.domain-anda/v1/admin/system/sync-pending-orders" -Headers @{ Authorization = "Bearer $STAFF_TOKEN" }
```
Endpoint ini memeriksa hingga 50 pesanan `PENDING` tertua terhadap status resmi Midtrans, lalu memutakhirkan saldo/status atau menandai `UNDER_REVIEW` bila ada selisih.

---

## 6. Simulasi Operasional & Keamanan (Automated & Drill Matrix)

Seluruh skenario inti diverifikasi otomatis oleh suite E2E `npm test` (`apps/api/test/sprint1.e2e-spec.ts` – `sprint5.e2e-spec.ts`):

| Skenario Simulasi | Cakupan Pengujian | Status Otomatis |
| --- | --- | --- |
| Dokumen palsu / MIME mismatch / EXIF GPS | Magic-byte inspector, pemindai malware, strip EXIF | Teruji (`file-inspector.spec.ts`, `sprint2`, `sprint4`) |
| Pencabutan akun staf & batas `users` vs `staff_users` | Revokasi `sessionVersion`, idle 15 menit, `403` + audit di `/v1/admin/*` | Teruji (`sprint1.e2e-spec.ts`) |
| Donasi ganda & idempotensi | `Idempotency-Key` + `409`, webhook `settlement` 3x + *stale pending*, kredit tunggal `ledger_entries` | Teruji (`sprint3.e2e-spec.ts`) |
| Koreksi/refund pasca-pencairan | `partial_refund`, `refund` besar memicu `payoutFrozen = true`, `UNDER_REVIEW` | Teruji (`sprint3`, `sprint4`) |
| Dual-control & reservasi saldo atomik | Uji QA Rp390.000, dua request serentak Rp250.000 (tepat 1 berhasil), reset persetujuan ubah rekening | Teruji (`sprint4.e2e-spec.ts`) |
| Kill switch terpisah & webhook tetap hidup | `ordersPaused` (`503` pada order baru, `200` pada webhook), `publicationsPaused`, `payoutsPaused` | Teruji (`sprint5.e2e-spec.ts`) |
| Analitik non-PII & anti-spoofing | Event klien (`campaign_view`, `donate_start`, `checkout_open`), tolak spoofing event uang (`400`), hash HMAC | Teruji (`sprint5.e2e-spec.ts`) |

---

## 7. Audit Aksesibilitas WCAG 2.2 AA & Uji Beban

### Audit Kontras Warna Otomatis
Perubahan penting pada Sprint 5:
- Aksen dasbor Admin diperbaiki dari `#0D9488` (~3,74:1 di atas putih — gagal AA teks normal) menjadi `#0F766E` (**5,47:1** — lulus AA teks normal) pada `packages/shared/src/tokens/design-tokens.ts` dan `apps/admin/src/app/globals.css`.

Jalankan pemeriksaan otomatis kapan saja dari root monorepo:
```powershell
node scripts/check-contrast.mjs
```

### Uji Beban 100 Pengguna Serentak
Target PRD 7.1:
- `p95` katalog publik (`GET /v1/campaigns`) **≤ 500 ms**
- `p95` simpan draf kampanye (`POST /v1/campaigns`) **≤ 800 ms**
- Tingkat error **< 1%**

Jalankan terhadap server staging/lokal yang sedang aktif:
```powershell
$env:API_URL = "http://localhost:4000/v1"
$env:CONCURRENCY = "100"
node scripts/load-test.mjs
# Opsional termasuk skenario simpan draf:
# $env:USER_BEARER_TOKEN = "<jwt_pengguna>"
# node scripts/load-test.mjs
```
