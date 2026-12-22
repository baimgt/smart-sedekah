# Panduan Deploy Terpadu ke Render.com (`si.ibrahimabdullah.biz.id`)

Smart Sedekah kini dapat dijalankan dalam **1 Web Service Render.com** yang melayani ketiga aplikasi sekaligus dalam satu domain & satu sertifikat HTTPS:

| Layanan | Alamat Publik |
| --- | --- |
| **Web Donatur & Penggalang** | `https://si.ibrahimabdullah.biz.id/` |
| **Dasbor Admin (MFA)** | `https://si.ibrahimabdullah.biz.id/admin/masuk` |
| **REST API v1 & Health Check** | `https://si.ibrahimabdullah.biz.id/v1/health` |

## 1. Persiapan Repository GitHub
Pastikan `.env` dan folder `shoppepay-api-gateway/` tidak ikut di-commit (sudah terdaftar di `.gitignore`), lalu push repository ke GitHub.

## 2. Buat 1 Web Service di Render.com
Anda dapat memakai **Blueprint (`render.yaml`)** atau buat manual **New → Web Service**:
- **Build Command:** `npm ci --include=dev && npm run build:unified`
- **Start Command:** `npm run start:unified`
- **Health Check Path:** `/v1/health`
- **Region:** Singapore (terdekat dengan Indonesia)

## 3. Isi Environment Variables di Render Dashboard
Pastikan variabel penting berikut terisi di tab **Environment** Render:
- `NODE_ENV=production`
- `USE_MEMORY_MONGO=false`
- `COOKIE_SECURE=true`
- `WEB_ORIGIN=https://si.ibrahimabdullah.biz.id`
- `ADMIN_ORIGIN=https://si.ibrahimabdullah.biz.id`
- `NEXT_PUBLIC_API_URL=/v1`
- `MONGODB_URI=mongodb+srv://...` *(Di MongoDB Atlas → **Network Access** → tambahkan `0.0.0.0/0` agar IP Render diizinkan).*
- `JWT_USER_SECRET`, `JWT_STAFF_SECRET`, `JWT_MFA_CHALLENGE_SECRET`, `CSRF_SECRET` *(minimal 32 karakter acak, berbeda satu sama lain — otomatis dibuat bila pakai `render.yaml`)*.
- `MFA_ENCRYPTION_KEY` & `STORAGE_ENCRYPTION_KEY` *(tepat 64 karakter hex; bisa generate lewat `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).*
- `BOOTSTRAP_ADMIN_EMAIL=baimgt24@gmail.com`, `BOOTSTRAP_ADMIN_PASSWORD=<sandi kuat>`, `BOOTSTRAP_ADMIN_MFA_SECRET=JBSWY3DPEHPK3PXP` *(otomatis membuat akun Admin pertama jika belum ada di MongoDB Atlas)*.
- `RESEND_API_KEY`, `MAIL_FROM`, `GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `QRIS_STATIC`, `SHOPEEPAY_GATEWAY_URL`, `SHOPEEPAY_GATEWAY_API_KEY`, `SHOPEEPAY_TOKEN`

> **Catatan penting `SHOPEEPAY_GATEWAY_URL`:** Render berjalan di cloud sehingga tidak dapat menghubungi `http://localhost:3005` di laptop Anda. Jika ingin verifikasi mutasi otomatis online 24 jam, deploy gateway ShopeePay ke server/VPS/Render terpisah lalu isi URL HTTPS publiknya di `SHOPEEPAY_GATEWAY_URL`. Jika sementara dikosongkan, kode QRIS dinamis tetap tampil dari `QRIS_STATIC` dan Admin dapat melakukan konfirmasi manual dari Dasbor Admin.

## 4. Hubungkan Subdomain `si.ibrahimabdullah.biz.id`
1. Di Render Dashboard → buka service **smart-sedekah** → **Settings → Custom Domains** → klik **Add Custom Domain**.
2. Ketik: `si.ibrahimabdullah.biz.id` → klik **Save**. Render akan menampilkan target domain default Anda, misalnya `smart-sedekah.onrender.com`.
3. Buka panel DNS tempat domain `ibrahimabdullah.biz.id` dikelola (Cloudflare / Niagahoster / Rumahweb / DomaiNesia / Registrar Anda), lalu tambahkan **1 record CNAME**:
   - **Type:** `CNAME`
   - **Name / Host:** `si`
   - **Target / Value:** `<nama-service-anda>.onrender.com` *(sesuai yang ditampilkan Render)*
   - **Proxy (jika pakai Cloudflare):** pilih **DNS only (awan abu-abu)** dulu hingga SSL Render berstatus *Verified*, baru boleh diaktifkan atau dibiarkan DNS only.
4. Kembali ke Render → klik **Verify** → tunggu 1–5 menit hingga sertifikat HTTPS (Let's Encrypt) otomatis terbit.

## 5. Update Google OAuth (Jika Login Google Aktif)
Di **Google Cloud Console → Credentials → OAuth 2.0 Client ID**, tambahkan pada **Authorized JavaScript origins**:
- `https://si.ibrahimabdullah.biz.id`
