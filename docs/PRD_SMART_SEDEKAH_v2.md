# Smart Sedekah — Dokumen Persyaratan Produk (PRD)

**Versi Dokumen:** 2.0 (Implementasi Aktual & Roadmap Produksi)  
**Tanggal:** 23 Desember 2026  
**Domain Produksi:** https://si.ibrahimabdullah.biz.id  
**Portal Admin:** https://si.ibrahimabdullah.biz.id/admin/masuk  
**API Endpoint:** https://si.ibrahimabdullah.biz.id/v1  
**Status:** MVP Sprint 1–5 Selesai · Pilot Produksi Render.com

> Dokumen ini memperbarui PRD v1.0 dengan seluruh keputusan produk, arsitektur, desain antarmuka, dan alur pembayaran terkini yang sudah diterapkan pada monorepo Smart Sedekah (Web, Portal Admin, Backend API, dan Aplikasi Mobile Android/iOS).

---

## 1. Ringkasan Eksekutif dan Latar Belakang

**Smart Sedekah** adalah platform penggalangan dana dan sedekah digital transparan yang menghubungkan donatur, penggalang dana warga, dan tim operasional terisolasi dalam satu ekosistem terverifikasi. Satu akun publik dapat digunakan untuk berdonasi sekaligus mengajukan kampanye dari **Web**, **Android**, dan **iOS**.

Platform ini menjawab tiga masalah utama filantropi digital:
1. **Kepercayaan Donatur:** donatur perlu memastikan kampanye benar-benar diperiksa, identitasnya dapat disamarkan sebagai *"Hamba Allah"*, dan setiap rupiah yang masuk dapat dilacak hingga bukti penyaluran.
2. **Kemudahan Penggalang Dana:** penggalang warga membutuhkan editor draf bertahap, unggahan berkas dari ponsel, serta umpan balik revisi per dokumen yang jelas.
3. **Akuntabilitas Operasional:** tim Verifikator, Admin, dan Keuangan membutuhkan pemisahan wewenang (*Segregation of Duties*), catatan audit tahan ubah, pencocokan mutasi otomatis, serta persetujuan pencairan ganda (*dual-control*).

### 1.1 Identitas Visual dan Bahasa Desain

| Elemen | Ketentuan Produk |
| --- | --- |
| Logo Resmi | Hati kuning emas (`#FEC502`) di atas tangan putih menengadah dengan latar hijau zamrud tua (`#016559`) |
| Tipografi | `Plus Jakarta Sans` (antarmuka & judul) dan `JetBrains Mono` (nominal, ID pesanan, kode MFA, & hash) |
| Gaya Antarmuka | **Liquid Glass** — navbar melayang dengan refleksi kaca spekular, tombol berkilau dengan animasi pegas (*spring*), dan navigasi geser interaktif (*draggable lens*) di aplikasi HP |
| Aksesibilitas | Standar kontras **WCAG 2.2 AA** (terverifikasi otomatis 24/24 kombinasi warna melalui `scripts/check-contrast.mjs`) |
| Kebersihan UI | Seluruh kode teknis internal (`U01`–`U09`, `A01`–`A06`) **tidak ditampilkan** di layar pengguna akhir maupun Admin |

### 1.2 Keputusan Produk Utama (v2.0)

| Prinsip | Konsekuensi bagi Pengguna dan Sistem |
| --- | --- |
| **Sedekah Inklusif** | Tanpa batas minimum kaku Rp10.000; donatur dapat bersedekah bebas mulai **Rp1.000** menggunakan QRIS dinamis merchant. |
| **Pembayaran QRIS Merchant** | Menggunakan **ShopeePay Merchant QRIS Dinamis** melalui `shoppepay-api-gateway` (*stateless*, tanpa menunggu verifikasi Midtrans). Kode unik anti-bentrok menjaga ketepatan pencocokan mutasi. |
| **Autentikasi Modern** | Pendaftaran email wajib verifikasi **OTP 6 digit via Resend** (berlaku 10 menit), ditambah opsi **Google Sign-In** (sudah aktif di Web; roadmap native Android). |
| **Publikasi Terkendali** | Hanya versi kampanye (`publicVersionId`) yang lolos pemeriksaan 4 berkas wajib dan disetujui Admin yang tampil di katalog publik. |
| **Privasi Sejak Awal** | Identitas donatur *"Hamba Allah"* disembunyikan hingga level respons API. Dokumen KTP/surat resmi tersimpan privat terenkripsi AES-256-GCM dan diberi *watermark* saat pratinjau staf. |
| **Arsitektur Efisien** | Deploy terpadu **1 server Node.js** di Render.com menyatukan Web (`/`), Admin static export (`/admin`), dan REST API (`/v1`). |

---

## 2. Target Pengguna (Persona) dan Peta Layar

### 2.1 Persona Pengguna

| Persona | Situasi dan Hambatan | Hasil yang Diharapkan |
| --- | --- | --- |
| **Rani (Donatur)** | Ingin bersedekah cepat dari HP mulai Rp1.000 tanpa takut identitas tampil atau terpotong dua kali. | Melihat cerita & foto asli kampanye, memilih *"Hamba Allah"*, memindai QRIS langsung di layar, status otomatis lunas dalam hitungan detik, serta menyimpan bukti resmi lintas perangkat. |
| **Yusuf (Penggalang Dana)** | Mengurus bantuan warga dari ponsel dengan berkas resmi dari beberapa instansi. | Menyimpan draf otomatis, memotret berkas wajib, memantau status dan catatan revisi per dokumen, serta mengirim laporan penggunaan dana beserta bukti. |
| **Maya (Admin & Verifikator)** | Meninjau pengajuan, mengelola foto publik kampanye, dan memantau transaksi harian. | Memeriksa berkas ber-watermark, membandingkan versi, mengunggah foto publik via Cloudinary, memberi keputusan yang teraudit, dan memantau kesiapan sistem. |
| **Agus & Dewi (Keuangan)** | Menjaga saldo tersedia dan memproses pencairan manual ke penerima manfaat. | Memisahkan pembuat transfer (*Maker*) dari penyetuju (*Approver*), memverifikasi rekening, dan mencocokkan rekonsiliasi harian tanpa selisih. |

### 2.2 Peta Layar Lintas Platform

| Platform / Area | Layar Utama | Kondisi Wajib yang Didukung |
| --- | --- | --- |
| **Web Publik (`/`)** | Beranda hero Liquid Glass, Jelajahi (`/jelajahi`), Detail kampanye (`/kampanye/[slug]`) dengan galeri & *lightbox*, Donasi, QRIS dinamis (`/pembayaran-qris/[id]`), Riwayat & PDF (`/riwayat`), Kampanye Saya (`/kampanye-saya`), Akun (`/akun`), Masuk/Daftar/OTP/Lupa Sandi. | Memuat, hasil kosong, kampanye dijeda/tutup, `ordersPaused` banner, QRIS menunggu/lunas/kedaluwarsa, halaman 404. |
| **Mobile App (Android/iOS)** | 4 tab dengan **Liquid Glass draggable navbar** (**Beranda**, **Jelajahi**, **Kampanye**, **Akun**) + **AuthScreen** layar penuh terpisah (Masuk, Daftar, 6 kotak OTP, Lupa Sandi) + cerita lipat *"Baca Selengkapnya"* + QRIS in-app. | Transisi tab halus, efek pegas, toast notifikasi, polling QRIS tiap 10 detik, tombol Back Android, tampilan tamu bersih tanpa form login inline. |
| **Portal Admin (`/admin`)** | Login 2 tahap (Email/Sandi + **MFA TOTP 6 digit**), Antrean Verifikasi & Foto Cloudinary, Transaksi Real-Time (SSE + polling), Pencairan Dual-Control & Rekonsiliasi, Pengguna & Staf, Audit Log, Laporan & Grafik, Laporan Penyalahgunaan, serta **Kesiapan Pilot & Kill Switch**. | Akses ditolak (403), konflik versi (409), sesi diam 15 menit, selisih nominal, transfer tertunda. |

---

## 3. Prioritas Fitur (MoSCoW) dan Status Implementasi

### 3.1 Platform Pengguna (Web, Android, iOS)

| Prioritas | Kode | Fitur | Cakupan Utama | Status v2.0 |
| --- | --- | --- | --- | --- |
| Must-Have | U01 | Akun & Autentikasi | Daftar email + **OTP 6 digit Resend**, Google OAuth (Web), login/logout, lupa & reset sandi sekali pakai (15 menit), `AuthScreen` layar penuh di HP. | Selesai *(Google native Android: roadmap)* |
| Must-Have | U02 | Eksplorasi & Detail | Pencarian judul, filter kategori, sampul & galeri foto **Cloudinary**, penerima tersamarkan, target, progres, rincian anggaran, cerita lipat di HP. | Selesai |
| Must-Have | U03 | Formulir Sedekah | Nominal cepat & input bebas mulai **Rp1.000**, opsi anonim *"Hamba Allah"*, doa/pesan opsional (maks. 250 karakter), rincian biaya transparan. | Selesai |
| Must-Have | U04 | Pembayaran QRIS | Generate **QRIS Dinamis EMVCo** (ShopeePay Merchant) + kode unik anti-bentrok, tampilan QR in-app/web, polling status otomatis tiap 10 detik, idempotensi `orderId`. | Selesai |
| Must-Have | U05 | Riwayat & Bukti | Daftar transaksi pribadi, filter status, unduh bukti resmi **PDF**, tampilan koreksi/pengembalian dana. | Selesai |
| Must-Have | U06 | Pengajuan Kampanye | Draf otomatis, 4 kelompok berkas wajib (KTP, surat resmi, proposal, dokumentasi), pratinjau publik, pernyataan kebenaran, penguncian versi. | Selesai |
| Must-Have | U07 | Pelacakan & Revisi | Status pengajuan, catatan per kolom/berkas, kirim ulang membuat versi baru (`CampaignVersions`), notifikasi in-app & email. | Selesai |
| Must-Have | U08 | Transparansi & Laporan | Ringkasan dana disalurkan, unggah laporan penggunaan dana & bukti privat oleh penggalang, pelaporan dugaan penyalahgunaan oleh pengunjung. | Selesai |
| Should-Have | U09 | Pengingat & Push | Notifikasi push persetujuan dan pengingat masa berlaku QRIS sebelum kedaluwarsa. | Roadmap |
| Could-Have | U10 | Favorit & Berbagi | Simpan kampanye favorit dan tautan berbagi sosial. | Roadmap |
| Won’t-Have | U11 | Di Luar MVP | Donasi berulang otomatis, saldo dompet tersimpan, mata uang asing, fitur zakat khusus, komentar publik tanpa moderasi. | Di luar cakupan |

### 3.2 Portal Operasional Admin (`/admin`)

| Prioritas | Kode | Fitur | Cakupan Utama | Status v2.0 |
| --- | --- | --- | --- | --- |
| Must-Have | A01 | Antrean Verifikasi | Filter status/kategori/petugas, klaim tugas, pratinjau berkas ber-watermark ≤60 detik, konfirmasi penerbit, rekomendasi Verifikator. | Selesai |
| Must-Have | A02 | Keputusan & Foto | Setujui/Revisi/Tolak dengan *optimistic locking* (`409`), jeda/lanjutkan kampanye akibat laporan (`A02a`), unggah/hapus **foto publik Cloudinary**. | Selesai |
| Must-Have | A03 | Pemantauan Transaksi | Pembaruan otomatis SSE (fallback polling 15 detik), cari `orderId`, periksa ulang mutasi gateway, konfirmasi manual QRIS teraudit, manajemen selisih. | Selesai |
| Must-Have | A04 | Pencairan Dual-Control | Verifikasi rekening tujuan terenkripsi, reservasi saldo atomik, pemisahan Maker & Approver, bukti & referensi bank unik, rekonsiliasi harian. | Selesai |
| Must-Have | A05 | Manajemen Akses & Audit | Isolasi `staff_users` vs `users`, **MFA TOTP 6 digit** (+ toleransi *clock skew* UTC), batas sesi diam 15 menit, approval peran dual-Admin, log audit tahan ubah. | Selesai |
| Must-Have | A06 | Laporan, Analitik & Kontrol | Kartu & grafik harian, breakdown transaksi, review laporan penggunaan dana publik, **Kill Switch terpisah** (`ordersPaused`, `publicationsPaused`, `payoutsPaused`), checklist kesiapan pilot PRD 7.1. | Selesai |
| Should-Have | A07 | Ekspor CSV | Ekspor laporan tersaring tanpa data sensitif & peringatan SLA antrean. | Roadmap |
| Could-Have | A08 | Penugasan Otomatis | Distribusi antrean otomatis berdasarkan beban kerja Verifikator. | Roadmap |
| Won’t-Have | A09 | Di Luar MVP | Aplikasi Admin seluler, persetujuan otomatis berbasis AI, transfer bank otomatis tanpa verifikasi petugas. | Di luar cakupan |

### 3.3 Matriks Pemisahan Wewenang (*Segregation of Duties*)

| Peran Staf | Izin Utama | Larangan Tegas |
| --- | --- | --- |
| **VERIFIER** | Melihat antrean, membuka dokumen ber-watermark, mencatat hasil pemeriksaan & rekomendasi. | Tidak boleh menyetujui publikasi, mengubah peran, atau mencairkan dana. |
| **ADMIN** | Memutuskan publikasi, mengelola foto Cloudinary, menjeda kampanye, mengelola akun pengguna & staf. | Tidak boleh menyetujui kampanye miliknya, mengubah perannya sendiri, atau mengeksekusi pencairan tanpa hak Keuangan. |
| **FINANCE_MAKER** | Memverifikasi tujuan transfer, menyiapkan permintaan pencairan, mencatat bukti transfer. | Tidak boleh menyetujui pencairan yang ia buat sendiri. |
| **FINANCE_APPROVER** | Menyetujui atau menolak pencairan yang dibuat petugas berbeda, memvalidasi rekonsiliasi. | Tidak boleh merangkap sebagai pembuat permintaan pencairan yang sama. |

---

## 4. Kriteria Penerimaan Kunci (Ringkasan QA)

| ID | Skenario | Kriteria Lulus |
| --- | --- | --- |
| U01 | Registrasi, OTP, & Reset Sandi | Email unik ternormalisasi; kode OTP 6 digit wajib diverifikasi sebelum akun email aktif; respons lupa sandi seragam untuk semua email; token sekali pakai kedaluwarsa 15 menit & mencabut sesi lama. |
| U02 | Katalog Publik | Pencarian & filter kategori dapat digabung; hanya `status: 'ACTIVE'` dengan `publicVersionId != null` dan `endsAt > now` yang tampil; draf tidak pernah bocor. |
| U03 | Nominal & Privasi Anonim | Nominal bulat mulai Rp1.000 diterima; pecahan/nol/negatif ditolak; saat `anonymous: true`, nama & kontak donatur dihilangkan hingga respons API penggalang; pesan maks. 250 karakter. |
| U04 | Anti-Ganda & QRIS Dinamis | Dua ketukan dengan `Idempotency-Key` sama menghasilkan satu `orderId`; isi berbeda dengan key sama menghasilkan `409 Conflict`; kode unik mencegah bentrok nominal; status *pending* dapat dilanjutkan tanpa membuat order baru. |
| U05 | Bukti Donasi PDF | Hanya pemilik sah yang dapat mengunduh; memuat ID, waktu, kampanye, nominal, kanal, nomor bukti, dan status; terbit setelah `SETTLEMENT` terverifikasi. |
| U06–U07 | Pengajuan & Revisi Berversi | Draf tersinkronisasi lintas perangkat; unggahan gagal/berkas rusak ditolak dengan penunjukan berkas terkait; revisi menghasilkan versi baru sementara riwayat lama tetap dapat diaudit. |
| U08 | Transparansi Penggunaan | Total laporan penggunaan disetujui tidak boleh melebihi total dana tersalurkan; media publik sudah disamarkan. |
| A01–A02 | Verifikasi & Optimistic Lock | Rekomendasi ditolak bila ada cek wajib kosong; dua keputusan paralel pada versi sama hanya meloloskan satu (lainnya `409`); jeda kampanye otomatis memblokir pesanan baru & pencairan. |
| A03 | Idempotensi Mutasi | Notifikasi/pengecekan *settlement* berulang 3× hanya menambah saldo 1× (`sourceKey` unik di `ledger_entries`); selisih nominal ditahan sebagai kasus Keuangan. |
| A04 | Reservasi Saldo Atomik | Contoh uji QA: terkumpul cocok Rp1.000.000 − refund Rp100.000 − biaya Rp10.000 − transfer Rp300.000 − ditahan Rp200.000 = tersedia **Rp390.000**. Pengajuan **Rp400.000** wajib ditolak tanpa reservasi. |
| A05 | Isolasi Akses | Token `users` selalu ditolak pada seluruh rute `/v1/admin/*`; pencabutan peran berlaku seketika (`sessionVersion`); setiap penolakan masuk `audit_logs`. |
| A06 | Akurasi Grafik & Kontrol | Filter tanggal & kategori konsisten antara kartu ringkasan, grafik, dan tabel rincian; saat *kill switch* `ordersPaused` aktif, pesanan baru berhenti dengan banner jelas sementara pengecekan status tetap berjalan. |

---

## 5. Alur Utama Sistem

### 5.1 Alur Sedekah & Pembayaran QRIS ShopeePay Gateway

```mermaid
sequenceDiagram
    autonumber
    actor Donatur
    participant App as Web / Android App
    participant API as Smart Sedekah API (/v1)
    participant DB as MongoDB Atlas
    participant GW as ShopeePay Gateway (Render)
    participant SP as ShopeePay Partner

    Donatur->>App: Pilih kampanye & nominal (>= Rp1.000) + opsi Hamba Allah
    App->>API: POST /v1/donations (Idempotency-Key)
    API->>DB: Simpan donation (PENDING) + kode unik nominal
    API->>GW: POST /create-qris (X-API-Key, X-Shopee-Token)
    GW-->>API: Dynamic QRIS EMVCo (CRC16) / fallback lokal EMVCo
    API-->>App: orderId, amountUnique, qrisDataUrl, expiresAt

    loop Tiap 10 detik selama PENDING
        App->>API: POST /v1/donations/:id/check-status
        API->>GW: POST /check-payment { amount, startTime }
        GW->>SP: Cek mutasi masuk ShopeePay Merchant
        SP-->>GW: List & detail transaksi (OVO/DANA/SeaBank/BCA/dll)
        GW-->>API: { paid: true, transaction }
        API->>DB: Mutex per-order + simpan payment_events + ledger_entries + SETTLEMENT
        API-->>App: Status SETTLEMENT + nomor bukti PDF
    end
```

**Penanganan Status Pembayaran:**
- `PENDING` — menampilkan kode QRIS dinamis, hitung mundur masa berlaku, nominal unik tepat, dan tombol *"Cek Status Sekarang"*.
- `SETTLEMENT` — saldo kampanye bertambah satu kali secara aman (kompatibel baik MongoDB Replica Set maupun standalone melalui `mongo-transaction.util.ts`), bukti PDF otomatis tersedia.
- `EXPIRE` / `CANCEL` / `DENY` / `FAILURE` — menampilkan sebab penutupan; donatur dapat membuat pesanan baru selama kampanye masih `ACTIVE`.
- `REFUND` / `PARTIAL_REFUND` / `REVERSAL` — mencatat koreksi debit terpisah tanpa menghapus entri buku asli.
- *Timeout / Gateway Tidur / Selisih Nominal* — menahan kredit, mencatat di `payment_events`, dan menampilkan status *"Sedang diperiksa"* tanpa memvonis gagal secara prematur.

### 5.2 Alur Pengajuan, Verifikasi, dan Publikasi Kampanye

1. **Mulai Draf:** pengguna terverifikasi email mengisi informasi tujuan, kategori (`KESEHATAN`, `PENDIDIKAN`, `BENCANA`, `SOSIAL`, `INFRASTRUKTUR`, `LAINNYA`), lokasi umum, hubungan penerima, cerita, target, tenggat, dan rincian anggaran (total anggaran harus sama dengan target).
2. **Unggah 4 Berkas Wajib:** KTP penggalang, surat resmi (RT/RW/kelurahan/lembaga), proposal singkat, dan dokumentasi kebutuhan (PDF/JPEG/PNG, maks. 5 MB/berkas, maks. 10 berkas/versi) masuk ke penyimpanan karantina privat terenkripsi.
3. **Kunci & Kirim:** penggalang meninjau pratinjau publik dan menyetujui pernyataan kebenaran → status menjadi `PENDING_VERIFICATION` dengan nomor pengajuan unik.
4. **Tinjauan & Foto Publik:** Verifikator menghubungi penerbit secara independen dan memberi rekomendasi. Admin meninjau, dapat mengunggah foto sampul & galeri publik via **Cloudinary**, lalu memutuskan `ACTIVE`, `NEEDS_REVISION`, atau `REJECTED`.
5. **Pengawasan Berjalan:** penggalang mengirim laporan penggunaan dana; pengunjung dapat mengirim laporan dugaan penyalahgunaan yang memungkinkan Admin menjeda kampanye (`PAUSED`).

### 5.3 Alur Pencairan Manual (*Dual-Control*)

1. Petugas Keuangan (`FINANCE_MAKER`) memverifikasi nomor rekening, nama pemilik, dan mandat penerima (disimpan terenkripsi).
2. Pembuatan permintaan pencairan **menahan saldo tersedia secara atomik** (`balanceLockVersion`).
3. Penyetuju Keuangan berbeda (`FINANCE_APPROVER`) memeriksa & menyetujui pencairan (penolakan otomatis melepas reservasi saldo).
4. Setelah transfer bank dilakukan, petugas mengunggah bukti transfer dan nomor referensi bank unik untuk mengunci status final.

---

## 6. Arsitektur Teknis, Data, dan Deployment

### 6.1 Arsitektur Terpadu (*Unified Single-Port Deployment*)

```mermaid
flowchart LR
    User["Browser Web (/)"] --> Render["Render.com: smart-sedekah (1 Node Process)"]
    Admin["Browser Admin (/admin)"] --> Render
    Mobile["Android / iOS App"] --> Render

    Render -->|/v1/*| API["NestJS API Modular"]
    Render -->|/admin/*| AdminStatic["Next.js Admin Static Export"]
    Render -->|/*| WebSSR["Next.js Web SSR/Client"]

    API --> Atlas["MongoDB Atlas (20 Koleksi)"]
    API --> Cloud["Cloudinary (Foto Publik)"]
    API --> Resend["Resend API (Email OTP & Reset)"]
    API --> Google["Google OAuth2 (Token Verify)"]
    API --> SPGW["Render Service ke-2: shoppepay-api-gateway"]
    SPGW --> Shopee["ShopeePay Partner API"]
```

| Lapisan | Teknologi & Peran |
| --- | --- |
| **Monorepo** | `npm workspaces` (`packages/shared`, `apps/api`, `apps/web`, `apps/admin`, `apps/mobile`) |
| **Shared Contract** | `@smart-sedekah/shared`: skema Zod, helper rupiah `Int64` string desimal, matriks RBAC/SoD, enum domain, token warna WCAG 2.2 AA |
| **Backend API** | NestJS pada Node.js 22 (`apps/api`), prefix `/v1`, Swagger `/v1/docs`, `helmet`, `cookie-parser`, CSRF guard, rate limiting (`@nestjs/throttler`) |
| **Web Publik** | Next.js 15 App Router (`apps/web`), React 19, desain Liquid Glass, Google Fonts `<link>` |
| **Admin Console** | Next.js 15 (`apps/admin`), `basePath: '/admin'`, `output: 'export'` saat `UNIFIED_DEPLOY=true`, sidebar obsidian Liquid Glass |
| **Mobile App** | React Native `0.79.6`, Expo SDK 53 (`~53.0.27`), React 19, `expo-secure-store`, `expo-document-picker`, `@expo/vector-icons`, Hermes |
| **Database** | MongoDB Atlas (20 koleksi: `users`, `staff_users`, `auth_tokens`, `campaigns`, `campaign_versions`, `documents`, `donations`, `payment_events`, `ledger_entries`, `payouts`, `reconciliation_runs`, `verification_logs`, `reports`, `notifications`, `outbox`, `audit_logs`, `role_change_requests`, `platform_controls`, `analytics_events`, `launch_readiness_gates`) |
| **Media & Komunikasi** | Cloudinary (foto publik kampanye + retry otomatis *Stale request*), penyimpanan privat terenkripsi lokal/S3 (KTP & surat), Resend (OTP & notifikasi email) |
| **Gateway Pembayaran** | `shoppepay-api-gateway` (Express stateless di Render service terpisah, diamankan `X-API-Key` & `X-Shopee-Token`) |
| **Operasional Deploy** | `scripts/build-unified.mjs`, `apps/api/src/unified.ts`, `render.yaml`, `scripts/seed-render.mjs` (seed Admin + 1 kampanye aktif idempoten) |

### 6.2 Ringkasan Endpoint API Utama (`/v1`)

| Domain | Endpoint Kunci |
| --- | --- |
| Kesehatan & Analitik | `GET /v1/health`, `POST /v1/analytics/events` |
| Autentikasi Publik | `GET /v1/auth/providers`, `POST /v1/auth/register`, `POST /v1/auth/verify-email`, `POST /v1/auth/resend-verification`, `POST /v1/auth/google`, `POST /v1/auth/login`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `POST /v1/auth/forgot-password`, `POST /v1/auth/reset-password`, `GET /v1/auth/me` |
| Kampanye & Dokumen | `GET /v1/campaigns`, `GET /v1/campaigns/:idOrSlug`, `POST /v1/campaigns`, `PATCH /v1/campaigns/:id`, `POST /v1/campaigns/:id/submit`, `POST /v1/campaigns/:id/revisions`, `POST /v1/documents/upload-url`, `PUT /v1/documents/:id/upload`, `DELETE /v1/documents/:id` |
| Donasi & Transparansi | `POST /v1/donations`, `GET /v1/donations/mine`, `GET /v1/donations/:id`, `POST /v1/donations/:id/check-status`, `GET /v1/donations/:id/receipt.pdf`, `GET /v1/campaigns/:idOrSlug/transparency`, `POST /v1/campaigns/:idOrSlug/abuse-reports`, `POST /v1/campaigns/:id/usage-reports` |
| Admin & Keuangan | `POST /v1/admin/auth/login`, `POST /v1/admin/auth/mfa/verify`, `GET /v1/admin/campaigns/queue`, `POST /v1/admin/campaigns/:id/decision`, `POST /v1/admin/campaigns/:id/photos`, `DELETE /v1/admin/campaigns/:id/photos`, `GET /v1/admin/transactions/stream`, `POST /v1/admin/transactions/:id/confirm-qris`, `POST /v1/admin/payouts`, `POST /v1/admin/payouts/:id/approve`, `POST /v1/admin/reconciliation/run`, `PUT /v1/admin/system/controls`, `GET /v1/admin/audit-logs` |

### 6.3 Integritas Finansial & Variabel Lingkungan Kritis

- **Tipe Uang:** seluruh nominal disimpan sebagai `Int64` (`BigInt` BSON Long) rupiah bulat dan ditransmisikan sebagai string desimal tanpa pemisah ribuan.
- **Definisi Saldo:**
  - *Terkumpul* = pokok donasi `SETTLEMENT` sah − refund/reversal.
  - *Tersedia* = terkumpul cocok rekonsiliasi − refund − biaya aktual − pencairan selesai − reservasi aktif.
  - *Tersalurkan* = total transfer bank yang telah dikonfirmasi beserta referensi unik.
- **Konfigurasi Produksi Wajib (`smart-sedekah`):** `NODE_ENV=production`, `MONGODB_URI`, `WEB_ORIGIN` & `ADMIN_ORIGIN` (`https://si.ibrahimabdullah.biz.id`), `NEXT_PUBLIC_API_URL=/v1`, `JWT_*` & `CSRF_SECRET` (≥32 karakter acak), `MFA_ENCRYPTION_KEY` & `STORAGE_ENCRYPTION_KEY` (64 karakter hex), `RESEND_API_KEY`, `GOOGLE_CLIENT_ID`, `CLOUDINARY_*`, `PAYMENT_PROVIDER=shopeepay_gateway`, `SHOPEEPAY_GATEWAY_URL`, `SHOPEEPAY_GATEWAY_API_KEY`, `SHOPEEPAY_TOKEN`, dan `QRIS_STATIC`.
- **Konfigurasi Mobile Build (`apps/mobile`):** `EXPO_PUBLIC_API_URL=https://si.ibrahimabdullah.biz.id/v1` (di `.env` dan fallback `theme.ts`). Untuk penggunaan mandiri tanpa Metro/USB, wajib build varian **`release`**.

---

## 7. Persyaratan Nonfungsional, Keamanan, dan Kesiapan Pilot

| Area | Target & Standar | Implementasi / Bukti |
| --- | --- | --- |
| **Keamanan Akun** | Hash kata sandi **Argon2id**, JWT terpisah untuk `users` vs `staff_users`, cookie web `Secure` & `HttpOnly`, proteksi CSRF, token mobile di `expo-secure-store`, **MFA TOTP 6 digit** staf, timeout diam 15 menit. | `password.util.ts`, `totp.util.ts`, `csrf.guard.ts`, `admin-auth.service.ts` |
| **Proteksi Berkas** | Maks. 5 MB (PDF/JPEG/PNG), maks. 10 berkas/versi, enkripsi AES-256-GCM di penyimpanan privat, pratinjau staf ≤60 detik ber-watermark dengan header `no-store`. | `documents.service.ts`, `field-crypto.util.ts`, `object-storage.service.ts` |
| **Pelindungan Data (UU PDP)** | NIK, alamat, dan rekening disembunyikan dari log, analitik, dan halaman publik; nama donatur anonim disembunyikan di API; prosedur retensi & respons insiden terdokumentasi. | `docs/SPRINT5_PILOT_READINESS.md` |
| **Aksesibilitas** | Target **WCAG 2.2 AA**, fokus terlihat, label ARIA, kontras teks ≥4,5:1. | `scripts/check-contrast.mjs` (**24/24 lulus**) |
| **Performa & Ketersediaan** | 100 pengguna serentak: p95 katalog ≤500 ms, p95 simpan draf ≤800 ms, galat <1%, ketersediaan target ≥99,5%, RPO 15 menit / RTO 4 jam. | `scripts/load-test.mjs`, `/v1/health` |
| **Audit & Ketahanan** | Log audit hanya tambah (*append-only*) dengan `requestId`; *kill switch* terpisah untuk pesanan, publikasi, dan pencairan. | `audit_logs`, `platform_controls` |

### 7.1 Empat Keputusan Wajib Sebelum Skala Penuh Publik

1. **Legal & Operasional:** menetapkan badan penyelenggara, izin/cakupan PUB sesuai wilayah, dan mekanisme pelaporan resmi.
2. **Privasi & Keamanan:** pengesahan jadwal retensi data, uji penghapusan terjadwal, dan SOP notifikasi insiden UU PDP.
3. **Keuangan & Merchant:** kepastian pemegang dana, beban biaya penyedia, kebijakan kelebihan dana/target tak tercapai, dan prosedur sengketa.
4. **Operasional & QA:** simulasi berkas palsu, pencabutan sesi staf, donasi ganda, koreksi pasca-transfer, serta monitoring ping `/api/health` untuk mencegah *cold start* Free Tier Render.

---

## 8. KPI, Roadmap Lanjutan, dan Referensi

### 8.1 KPI Pilot 30 Hari Pertama

| KPI | Definisi Pengukuran | Target | Pemilik |
| --- | --- | --- | --- |
| **Konversi Donasi** | Pesanan unik `SETTLEMENT` dalam 24 jam ÷ total pesanan berusia 24 jam. | ≥ 75% | Produk |
| **Kecepatan Checkout** | Median waktu dari ketukan *"Sedekah sekarang"* hingga QRIS tampil (sudah login). | ≤ 60 detik | UX |
| **Kelengkapan Awal** | Pengajuan pertama lolos tanpa revisi ÷ total pengajuan pertama diperiksa. | ≥ 80% | Operasional |
| **Waktu Respons Verifikasi** | Pengajuan lengkap dengan keputusan pertama ≤ 2 hari kerja. | ≥ 90% | Verifikasi |
| **Akurasi Dana** | Kredit ganda, pencairan tanpa persetujuan, atau selisih rekonsiliasi tanpa penjelasan. | **0 kasus** | Keuangan |
| **Transparansi Penyaluran** | Transfer terkonfirmasi dengan ringkasan publik dalam 24 jam. | ≥ 95% | Operasional |

**Peristiwa Analitik Non-PII:** `campaign_view`, `donate_start`, `checkout_open`, `order_created`, `payment_settled`, `submission_sent`, `review_decided`, `payout_confirmed`, `update_published`.

### 8.2 Riwayat Sprint dan Roadmap Pasca-MVP

| Tahap | Ruang Lingkup | Status |
| --- | --- | --- |
| **Sprint 1 — Fondasi** | Monorepo TypeScript, kontrak Zod bersama, U01 akun, A05 staf + MFA + audit log, isolasi `users` vs `staff_users`. | Selesai |
| **Sprint 2 — Pengajuan** | U06/U07 draf & revisi berversi, penyimpanan privat terenkripsi, A01/A02 antrean & keputusan optimistik (`409`). | Selesai |
| **Sprint 3 — Donasi** | U02–U05 katalog, donasi anonim, QRIS dinamis, idempotensi, buku transaksi, bukti PDF, A03 monitoring SSE. | Selesai |
| **Sprint 4 — Penyaluran** | A04 pencairan dual-control atomik & rekonsiliasi, A06 laporan & grafik, U08 transparansi, A02a laporan penyalahgunaan & jeda. | Selesai |
| **Sprint 5 — Pilot & Produksi** | Kill switch, analitik non-PII, readiness checklist, Cloudinary, OTP Resend, ShopeePay QRIS, desain Liquid Glass, logo baru, deploy terpadu Render.com, script seed produksi. | Selesai |
| **Pasca-MVP (Berikutnya)** | **Google Sign-In Native Android** (`@react-native-google-signin/google-signin` + SHA-1 keystore), build APK `release` tertandatangani Play Store, notifikasi push & pengingat QRIS (`U09`), ekspor CSV (`A07`), penugasan otomatis Verifikator (`A08`), dan upgrade paket Render Always-On (bebas *cold start*). | Direncanakan |

### 8.3 Referensi

- [1] [OWASP — File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [2] [Republik Indonesia — UU Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi](https://peraturan.go.id/files/Salinan%2BUU%2BNomor%2B27%2BTahun%2B2022.pdf)
- [3] [W3C — Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/)
- [4] [JDIH BPK — Permensos Nomor 8 Tahun 2021 tentang Penyelenggaraan PUB](https://peraturan.bpk.go.id/Details/217212/permensos-no-8-tahun-2021)
- [5] [JDIH BPK — Permensos Nomor 8 Tahun 2024 tentang Perubahan atas Permensos 8/2021](https://peraturan.bpk.go.id/Details/311984/permensos-no-8-tahun-2024)
- [6] [Resend — Email API & Verification Documentation](https://resend.com/docs)
- [7] [Cloudinary — Signed Upload API Documentation](https://cloudinary.com/documentation/image_upload_api_reference)
- [8] [Expo SDK 53 & React Native Documentation](https://docs.expo.dev/)
- [9] Dokumen internal repositori: [DEPLOY_RENDER.md](DEPLOY_RENDER.md) dan [SPRINT5_PILOT_READINESS.md](SPRINT5_PILOT_READINESS.md)
