# Smart Sedekah — MVP Monorepo (Sprint 1 – Sprint 5)

Platform penggalangan dana dan sedekah transparan berbasis TypeScript monorepo sesuai [PRD v1.0](docs/PRD.md).

## Struktur Monorepo

- `packages/shared` (`@smart-sedekah/shared`): kontrak Zod, validasi & helper rupiah `Int64` (string desimal), matriks pemisahan wewenang (SoD), enum domain, dan token desain WCAG 2.2 AA (terverifikasi otomatis lewat `scripts/check-contrast.mjs`).
- `apps/api` (`@smart-sedekah/api`): API modular NestJS berawalan `/v1` (OpenAPI `v1.4.0` di `/v1/docs`), seluruh **20 skema & indeks MongoDB MVP** (termasuk `notifications`, `reconciliation_runs`, `platform_controls`, `analytics_events`, dan `launch_readiness_gates`), U01 Akun Pengguna, A05 Autentikasi Staf (MFA TOTP, batas diam 15 menit, dual-Admin approval), U06/U07 Pengajuan & Pelacakan Kampanye Berversi, A01/A02 Antrean Verifikasi & Keputusan Optimistik (`409`), penyimpanan objek privat terenkripsi (`STORAGE_DRIVER=local|s3`), pratinjau dokumen ber-watermark ≤60 detik, U02–U05 Donasi & Midtrans Snap (`MIDTRANS_DRIVER=mock|sandbox`, `Idempotency-Key` + `409`, webhook SHA-512 + GET Status, buku transaksi `ledger_entries`, bukti PDF), A03 Pemantauan Transaksi SSE real-time, A04 Pencairan Manual Dual-Control & Reservasi Saldo Atomik + Rekonsiliasi Harian, A06 Laporan/Grafik/Breakdown, U08 Transparansi & Laporan Penggunaan Dana, A02a Laporan Penyalahgunaan & Jeda Kampanye, **Sprint 5** (*kill switch* terpisah `ordersPaused`/`publicationsPaused`/`payoutsPaused` tanpa pernah memblokir webhook Midtrans, analitik non-PII `analytics_events` anti-spoofing, 6 KPI PRD Bagian 8, register 4 keputusan wajib PRD 7.1, `/v1/health` terperinci, dan sinkronisasi pesanan `PENDING`), Audit Log dengan redaksi PII, CSRF, dan rate limiting.
- `apps/web` (`@smart-sedekah/web`): Aplikasi web publik untuk donatur & penggalang dana (Next.js App Router, port `3000`), termasuk banner `ordersPaused` real-time dan pelacakan analitik klien non-PII.
- `apps/admin` (`@smart-sedekah/admin`): Dasbor operasional terpisah untuk staf (Next.js App Router, port `3001`), termasuk tab **S5 · Kesiapan & Kontrol** (`SystemReadinessPanel`).
- `apps/mobile` (`@smart-sedekah/mobile`): Aplikasi seluler React Native (Expo TypeScript) dengan 4 tab identik dan penyimpanan token aman (`expo-secure-store`).
- `infra/docker-compose.yml`: MongoDB Replica Set, MinIO (penyimpanan objek privat), dan Mailpit (uji email lokal).
- `docs/SPRINT5_PILOT_READINESS.md`: Checklist go-live & *runbook* operasional PRD 7.1 (4 keputusan wajib, retensi data, RPO 15 mnt / RTO 4 jam, respons insiden UU PDP, SOP *kill switch*, simulasi keamanan, kontras WCAG 2.2 AA, dan uji beban).

## Cara Menjalankan Lokal

1. Instal dependensi:
   ```powershell
   npm install
   npm run build:shared
   ```
2. Salin `.env.example` menjadi `.env` (default `USE_MEMORY_MONGO=true` agar langsung jalan tanpa Docker/MongoDB lokal; ubah ke `false` dan isi `MONGODB_URI` jika menggunakan Docker atau MongoDB Atlas).
3. Jalankan backend & frontend di terminal terpisah:
   ```powershell
   npm run dev:api    # http://localhost:4000/v1 (Swagger: /v1/docs)
   npm run dev:web    # http://localhost:3000
   npm run dev:admin  # http://localhost:3001
   ```
4. Jalankan pengujian lengkap Sprint 1–5 (unit shared/API + E2E U01–U08, A01–A06, & kesiapan pilot):
   ```powershell
   npm test
   ```
5. Konfigurasi **OTP Email Resend** & **Daftar/Masuk Google** di `.env`:
   ```env
   # Resend OTP 6 digit
   MAIL_DRIVER=resend
   RESEND_API_KEY=re_xxxxxxxxx
   MAIL_FROM="Smart Sedekah <no-reply@domain-anda.com>"

   # Google Identity Services (OAuth 2.0 Web Client ID)
   GOOGLE_CLIENT_ID=xxxxx.apps.googleusercontent.com
   NEXT_PUBLIC_GOOGLE_CLIENT_ID=xxxxx.apps.googleusercontent.com
   GOOGLE_AUTH_DRIVER=google

   # Opsi Pembayaran QRIS Merchant (ShopeePay Gateway) bila Midtrans belum verified
   PAYMENT_PROVIDER=shopeepay_gateway
   SHOPEEPAY_GATEWAY_URL=http://localhost:3005
   SHOPEEPAY_GATEWAY_API_KEY=kunci-gateway-anda
   QRIS_STATIC=000201010211...
   QRIS_UNIQUE_CODE_ENABLED=true
   ```
   *(Jika belum mengisi `RESEND_API_KEY` atau `GOOGLE_CLIENT_ID` di mode pengembangan lokal, OTP tercetak di log console API dan tombol Google otomatis menggunakan mode simulasi lokal.)*

6. Jalankan skrip verifikasi Sprint 5:
   ```powershell
   # Audit kontras WCAG 2.2 AA pada token desain
   node scripts/check-contrast.mjs

   # Uji beban 100 pengguna serentak (pastikan API sedang berjalan)
   $env:API_URL = "http://localhost:4000/v1"; node scripts/load-test.mjs
   ```

## Menjalankan Aplikasi Mobile via Android Studio

### Opsi A — Emulator Android Studio / HP Fisik (USB) + Expo Dev Server
1. Buka **Android Studio → Virtual Device Manager** dan jalankan Emulator (atau hubungkan HP Android dengan *USB Debugging* aktif).
2. Khusus HP fisik lewat USB, teruskan port API & Metro:
   ```powershell
   adb reverse tcp:4000 tcp:4000
   adb reverse tcp:8081 tcp:8081
   ```
3. Jalankan dari `c:\desy`:
   ```powershell
   $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
   # Emulator otomatis memakai http://10.0.2.2:4000/v1; untuk HP USB tambahkan:
   # $env:EXPO_PUBLIC_API_URL = "http://localhost:4000/v1"
   npm run android --workspace=@smart-sedekah/mobile
   ```

### Opsi B — Buka Project Gradle Native di Android Studio
```powershell
cd c:\desy\apps\mobile
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
npx expo prebuild --platform android
```
Lalu buka folder `c:\desy\apps\mobile\android` di **Android Studio**, pastikan Metro berjalan (`npm run dev:mobile`), pilih Emulator/HP USB, dan klik **Run (▶)**.
# smart-sedekah
