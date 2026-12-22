# Panduan Pindah Laptop & Prompt Lanjutan — Smart Sedekah MVP

Gunakan dokumen ini saat memindahkan proyek `c:\desy` ke laptop baru agar Anda bisa langsung melanjutkan pengembangan dari **Sprint 2** tanpa kehilangan konteks PRD, arsitektur, maupun progres **Sprint 1**.

---

## 1. Checklist Pindah ke Laptop Baru

1. **Yang perlu disalin / di-push ke Git:** seluruh isi folder `c:\desy` **kecuali** `node_modules/`, `.next/`, `dist/`, `.expo/`, dan `.env` (semua sudah tercantum di `.gitignore`).
2. **Prasyarat di laptop baru:**
   - **Node.js v22+ / v24+** (Node 24.7+ disarankan karena Argon2id memakai `node:crypto` bawaan tanpa kompilasi native addon).
   - **Android Studio + Android SDK** (jika ingin menjalankan `apps/mobile` di Emulator/HP).
   - *(Opsional)* Docker Desktop jika ingin menjalankan `infra/docker-compose.yml` (MongoDB Replica Set, MinIO, Mailpit), atau cukup pakai `USE_MEMORY_MONGO=true` / URI MongoDB Atlas.
3. **Inisialisasi cepat di laptop baru (PowerShell):**
   ```powershell
   cd <folder-proyek>
   Copy-Item .env.example .env
   npm install
   npm test
   ```
   Pastikan `npm test` lulus **5/5 unit test `@smart-sedekah/shared`** dan **6/6 E2E test `@smart-sedekah/api`**.

---

## 2. Prompt Siap Salin (Copy-Paste ke AI Agent di Laptop Baru)

Salin seluruh isi blok di bawah ini dan tempelkan sebagai pesan pertama saat membuka folder proyek ini di laptop baru:

````markdown
Kita sedang melanjutkan pengembangan proyek **Smart Sedekah MVP** di workspace ini berdasarkan dokumen PRD resmi yang tersimpan di `docs/PRD.md` (PRD Versi 1.0 · 22 Desember 2026).

### 1. Konteks Arsitektur & Teknologi Monorepo
Proyek ini adalah TypeScript monorepo berbasis **npm workspaces**:
- `packages/shared` (`@smart-sedekah/shared`):
  - Enum domain lengkap, validasi Zod (`U01`, `A05`, `donationIntent`), normalisasi email.
  - Helper uang `Int64` rupiah bulat (`parseIdrDecimalString`, `formatIdrDecimalString`, `formatIdrDisplay`, `computeAvailableBalanceIdr`, `computeCampaignProgress`). Kontrak API mengirim nominal sebagai string desimal tanpa pemisah ribuan (contoh `"25000"`).
  - Matriks pemisahan wewenang staf (SoD): `VERIFIER`, `ADMIN`, `FINANCE_MAKER`, `FINANCE_APPROVER`.
  - Token desain aksesibel lintas kanal (WCAG 2.2 AA, kontras >= 4,5:1).
- `apps/api` (`@smart-sedekah/api` — NestJS 11, prefix `/v1`, port `4000`, Swagger `/v1/docs`):
  - Hashing kata sandi menggunakan **Argon2id bawaan `node:crypto`** (Node v24+ / OpenSSL 3.5+, tanpa C++ native addon).
  - TOTP MFA (RFC 6238) + enkripsi AES-256-GCM murni TypeScript di `src/common/crypto/totp.util.ts`.
  - Seluruh **15 skema Mongoose & indeks MVP** sudah dibuat di `src/database/schemas/`:
    `users`, `staff_users`, `auth_tokens`, `role_change_requests`, `audit_logs`, `campaigns`, `campaign_versions`, `documents`, `verification_logs`, `donations`, `payment_events`, `ledger_entries`, `payouts`, `outbox`, `reports`.
  - Mendukung `USE_MEMORY_MONGO=true` (`MongoMemoryReplSet`) untuk dev/uji instan maupun `MONGODB_URI` (MongoDB Replica Set / Atlas) dan `infra/docker-compose.yml` (MongoDB + MinIO + Mailpit).
  - Kontrak OpenAPI 3.0 diekspor ke `docs/openapi.json`.
- `apps/web` (`@smart-sedekah/web` — Next.js 15 App Router, port `3000`):
  - Situs publik donatur & penggalang dengan 4 navigasi konsisten (`Beranda`, `Jelajahi`, `Kampanye Saya`, `Akun` + `Riwayat Donasi`).
  - Alur `U01` terhubung ke API dengan cookie `HttpOnly`, CSRF double-submit, dan preservasi pilihan kampanye/nominal lintas login.
- `apps/admin` (`@smart-sedekah/admin` — Next.js 15 App Router terpisah, port `3001`):
  - Domain/port & sesi staf terpisah dari situs publik.
  - Login staf 2 tahap + MFA TOTP, pencarian cepat berbasis ID, menu berbasis izin peran, dan halaman `A05` (Pengguna, Staf & Persetujuan Dual-Admin, Riwayat Audit).
- `apps/mobile` (`@smart-sedekah/mobile` — React Native + Expo SDK 53 TypeScript):
  - 4 tab identik dengan web, alur `U01`, penyimpanan token aman di `expo-secure-store`, berbagi kontrak & token desain via `@smart-sedekah/shared`.

### 2. Aturan Keamanan & Bisnis Wajib Dipertahankan
- Pemisahan penuh akun/sesi: `users` vs `staff_users`, JWT secret & audience berbeda (`smart-sedekah-user` vs `smart-sedekah-staff`), cookie namespace berbeda. Token pengguna umum HARUS selalu ditolak (`403`) di seluruh rute `/v1/admin/*` dan dicatat ke `audit_logs`.
- Staf wajib MFA, batas diam 15 menit divalidasi server (`lastActivityAt`), dan dilarang mengubah peran sendiri; perubahan hak istimewa wajib persetujuan dua Admin berbeda dan langsung menaikkan `sessionVersion` target.
- Hak `ADMIN` TIDAK otomatis memberi hak pencairan dana (`FINANCE_MAKER` / `FINANCE_APPROVER`).
- `audit_logs` bersifat append-only dengan redaksi otomatis untuk field sensitif (`password`, `token`, `nik`, `alamat`, `nomorRekening`, dan pola NIK 16 digit).
- KTP dan surat resmi hanya disimpan di penyimpanan objek privat; pratinjau staf melalui API berizin berumur maksimal 60 detik, diberi watermark, `Cache-Control: private, no-store`, dan tidak pernah bocor ke API publik.

### 3. Status Progres Saat Ini (Sprint 1 Selesai & Terverifikasi)
- **Sprint 1 · Fondasi (SELESAI):**
  - `U01` Akun Pengguna, `A05` Staf/MFA/RBAC/Dual-Admin/Audit, 15 skema MongoDB, prototipe lintas kanal (`web`, `admin`, `mobile`), `docs/openapi.json`, dan panduan jalankan Web + Android Studio di `README.md`.
  - Seluruh verifikasi sudah lulus: `npm test` (5/5 unit test shared + 6/6 E2E test API), `npm run typecheck` (5 workspace), dan `npm run build` (`shared`, `api`, `web`, `admin`).

### 4. Roadmap Pekerjaan Berikutnya (Sesuai PRD Bagian 8.1)
- **Sprint 2 · Pengajuan & Verifikasi (PRIORITAS SEKARANG):**
  - `U06` Pengajuan kampanye: draf otomatis lintas perangkat, editor bertahap, validasi jumlah rincian anggaran == target, unggah 4 kelompok berkas wajib (KTP, Surat resmi, Proposal singkat, Dokumentasi; batas awal 5 MB PDF/JPEG/PNG, maks 10 berkas/versi, validasi ekstensi+MIME+magic bytes, karantina & scan status), pratinjau publik, pernyataan kebenaran, `POST /v1/campaigns/{id}/submit` mengunci versi.
  - `U07` Pelacakan: status, waktu keputusan, catatan per berkas, kirim ulang revisi membuat versi baru, riwayat versi lama tetap dapat diaudit, notifikasi dalam aplikasi & email.
  - `A01` Antrean Verifikasi: filter status/kategori/umur/petugas, ambil tugas, telusuri versi, pratinjau berkas privat berizin (<=60 detik, watermark, `no-store`, tercatat di `audit_logs`), catat konfirmasi penerbit & rekomendasi per berkas (tolak kirim rekomendasi jika ada cek wajib kosong).
  - `A02` Keputusan Publikasi: setujui/minta revisi/tolak dengan kontrol versi optimistik (`_id + version + status` -> keputusan bersamaan menghasilkan konflik `409`), wajib alasan untuk revisi/penolakan, versi lama tidak bisa disetujui, pisahkan `publicNote` vs `internalNote`, KTP/berkas privat tidak pernah tampil di API publik.
  - Integrasi penyimpanan objek privat (adapter S3/MinIO + adapter lokal privat untuk mode dev/uji tanpa Docker).
- **Sprint 3 · Donasi & Midtrans:** `U02`–`U05`, `A03`, Midtrans Snap sandbox, idempotency checkout (`Idempotency-Key` + `409` jika payload beda), webhook signature validation + GET Status + buku transaksi (`ledger_entries`).
- **Sprint 4 · Penyaluran & Transparansi:** `A04` pencairan manual dual-control & reservasi saldo atomik, `A06` laporan & grafik, `U08` laporan penggunaan dana, `A02a` laporan dugaan penyalahgunaan & jeda kampanye, rekonsiliasi harian.
- **Sprint 5 · Pilot & Kesiapan Produksi:** WCAG 2.2 AA, uji beban, pemulihan, analitik non-PII, kill switches, dan prasyarat PRD 7.1.

### Tugas Pertama Anda Sekarang
1. Baca `docs/PRD.md` (terutama bagian 3, 4, 5.2, 6, 7, 8.1) dan periksa struktur kode saat ini di `apps/api`, `apps/web`, `apps/admin`, `apps/mobile`, serta `packages/shared`.
2. Jalankan `npm test` untuk memverifikasi fondasi Sprint 1 berjalan normal di laptop ini.
3. Susun rencana implementasi detail untuk **Sprint 2 · Pengajuan & Verifikasi (`U06`, `U07`, `A01`, `A02`, dan penyimpanan dokumen privat)**, lalu tunggu persetujuan saya sebelum mulai menulis kode.
````
