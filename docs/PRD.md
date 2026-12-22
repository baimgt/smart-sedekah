# Smart Sedekah

**Dokumen Persyaratan Produk (PRD) · Versi 1.0 · 22 Desember 2026**

> Catatan repositori: Penomoran bab dirapikan dari naskah sumber (bagian `3.1`/`3.2` dan `4.1`/`4.2`) tanpa mengubah isi persyaratan.

## 1. Ringkasan eksekutif dan latar belakang

Smart Sedekah membantu donatur memilih kampanye yang telah diperiksa, membayar melalui Midtrans, dan mengikuti penyaluran dana. Satu akun dapat digunakan untuk berdonasi sekaligus mengajukan kampanye dari Android, iOS, atau web.

Donatur perlu tahu siapa yang menerima bantuan dan berapa dana yang sudah disalurkan. Penggalang perlu tahu surat apa yang kurang. Tim operasional perlu menelusuri setiap keputusan dan mencocokkan pembayaran dengan mutasi dana.

### Keputusan produk untuk rilis pertama

| Prinsip | Konsekuensi bagi pengguna dan sistem |
| --- | --- |
| Donasi ringkas | Katalog terbuka untuk umum. Usulan MVP mewajibkan login sebelum membuat pesanan agar bukti tersimpan lintas perangkat. Pilihan kampanye dan nominal tetap tersimpan selama login. |
| Publikasi terkendali | Hanya versi yang lolos pemeriksaan dokumen dan disetujui Admin boleh tampil. Label verifikasi memuat tanggal serta ruang lingkup pemeriksaan. |
| Privasi sejak awal | Identitas donatur dapat disamarkan di ruang publik. KTP dan surat hanya dapat dibuka melalui akses privat yang tercatat. |
| Dana terlacak | Pisahkan dana terkumpul, biaya, pengembalian, dan penyaluran. Setiap angka dapat ditelusuri ke transaksi atau bukti transfer. |

### Batas keputusan

Dokumen ini mengusulkan pembayaran satu kali dalam rupiah dan pencairan melalui transfer bank yang dicatat petugas. Nominal minimum, biaya, batas berkas, dan target layanan merupakan asumsi untuk uji coba. Persetujuan produksi dijelaskan di bagian 8.

### Panduan penggunaan

Tim desain memakai bagian 2–5 untuk menyusun layar dan kondisi kesalahan. Tim teknik dan QA memakai ID fitur di bagian 3–4, kontrak data di bagian 6, serta ambang uji di bagian 7. Bagian 8 memetakan pekerjaan ke sprint dan pemilik keputusan.

## 2. Target pengguna dan kebutuhan antarmuka

Tiga persona berikut adalah hipotesis desain. Uji dengan calon pengguna sebelum menetapkan alur akhir, terutama pada koneksi lambat dan perangkat dengan layar kecil.

| Persona | Situasi dan hambatan | Hasil yang diharapkan |
| --- | --- | --- |
| Rani, donatur | Ingin berdonasi saat bepergian. Khawatir identitas tampil atau uang terpotong dua kali. | Melihat tujuan, progres dan biaya. Memilih “Hamba Allah”, membayar satu kali, lalu menemukan bukti di perangkat lain. |
| Yusuf, penggalang | Mengurus bantuan warga lewat ponsel. Surat berasal dari beberapa instansi dan belum semuanya tersedia. | Menyimpan draf, memotret surat, melihat kekurangan per berkas, dan memperbaiki bagian yang diminta. |
| Maya, Admin | Meninjau banyak pengajuan. Perlu membedakan berkas yang sulit dibaca dari informasi yang saling bertentangan. | Membandingkan versi, membaca hasil pemeriksaan, dan memberi keputusan dengan alasan yang dapat diaudit. |

### Peta layar untuk desain

| Area | Layar dan aksi utama | Kondisi yang wajib didesain |
| --- | --- | --- |
| Donasi | Beranda, hasil pencarian, detail, nominal, ringkasan, Snap, status, riwayat, bukti. | Hasil kosong, kampanye tutup, pembayaran tertunda, kembali dari dompet digital, bukti diperbarui. |
| Penggalang | Kampanye Saya, editor bertahap, daftar berkas, pratinjau, linimasa, laporan penggunaan. | Draf tersimpan, unggahan putus, berkas ditolak, revisi, publikasi dijeda. |
| Operasional web | Antrean, penampil dokumen, pembanding versi, keputusan, transaksi, pencairan, pengguna, laporan. | Akses ditolak, sesi habis, data berubah, selisih dana, transfer belum pasti. |

### Navigasi konsisten

Gunakan Beranda, Jelajahi, Kampanye Saya, dan Akun pada kedua platform. Tautkan Riwayat Donasi dari Akun dan layar hasil pembayaran. Di web Admin, tampilkan menu sesuai izin dan sediakan pencarian berdasarkan ID.

## 3. Prioritas MoSCoW

### 3.1 Platform pengguna

Must-Have wajib lolos sebelum peluncuran MVP. Should-Have menjadi prioritas setelah alur utama stabil. Could-Have diuji bila kapasitas tersedia. Won’t-Have berada di luar cakupan rilis pertama.

| Prioritas | ID dan fitur | Cakupan Android, iOS, dan web |
| --- | --- | --- |
| Must-Have | U01 Akun | Daftar dengan email dan kata sandi, verifikasi email, masuk, keluar, lupa dan atur ulang kata sandi. |
| Must-Have | U02 Eksplorasi | Cari judul, filter kategori, lihat foto, penyelenggara, penerima yang disamarkan sesuai kebutuhan, target, tanggal akhir, rincian anggaran dan progres. |
| Must-Have | U03 Donasi | Nominal cepat atau manual, pilihan anonim, doa atau pesan opsional, rincian biaya dan total sebelum bayar. |
| Must-Have | U04 Pembayaran | Snap untuk QRIS, virtual account (VA), dan dompet digital yang diaktifkan. Tampilkan instruksi, batas waktu, status, dan cara melanjutkan pembayaran. |
| Must-Have | U05 Riwayat | Daftar transaksi pribadi, filter status, detail, unduh bukti berhasil dan lihat koreksi atau pengembalian dana. |
| Must-Have | U06 Pengajuan | Draf otomatis, identitas penggalang, tujuan, penerima, anggaran, target, tenggat, berkas wajib, pratinjau publik, pernyataan kebenaran dan kirim. |
| Must-Have | U07 Pelacakan | Status, waktu keputusan, catatan per berkas, kirim ulang revisi, pemberitahuan dalam aplikasi dan email. |
| Must-Have | U08 Transparansi | Lihat dana disalurkan dan pembaruan penggunaan. Penggalang mengirim laporan dan bukti privat. Pengunjung dapat melaporkan dugaan penyalahgunaan. |
| Should-Have | U09 Pengingat | Notifikasi push berdasarkan persetujuan dan pengingat masa berlaku pembayaran. |
| Could-Have | U10 Favorit | Simpan kampanye dan bagikan tautan publik. |
| Won’t-Have | U11 Di luar MVP | Donasi berulang, saldo tersimpan, mata uang asing, fitur zakat, serta komentar publik tanpa moderasi. |

#### Aturan tampilan publik

Doa atau pesan hanya terlihat oleh donatur dan penggalang dalam MVP. Jelaskan bahwa isi pesan dapat mengungkap identitas. Jangan tampilkan daftar nama donatur pada halaman publik.

### 3.2 Dasbor Admin

Dasbor hanya tersedia melalui aplikasi web administratif. API memeriksa identitas staf, izin tindakan, dan cakupan data pada setiap permintaan.

| Prioritas | ID dan fitur | Cakupan web administratif |
| --- | --- | --- |
| Must-Have | A01 Antrean | Filter status, kategori, umur pengajuan dan petugas. Ambil tugas, telusuri versi, periksa berkas, catat konfirmasi penerbit dan rekomendasi. |
| Must-Have | A02 Keputusan | Setujui, minta revisi, atau tolak dengan catatan. Jeda kampanye bila ada laporan. Catat alasan, pemilik kasus, dan tindak lanjut. |
| Must-Have | A03 Transaksi | Pantau pembaruan otomatis, cari ID pesanan, saring metode dan status, lihat waktu sinkronisasi, jalankan pemeriksaan ulang dan kelola selisih. |
| Must-Have | A04 Pencairan | Verifikasi tujuan transfer, buat permintaan, tahan saldo, setujui secara terpisah, catat transfer, bukti, referensi bank dan hasil rekonsiliasi. |
| Must-Have | A05 Pengguna | Cari akun, tangguhkan atau pulihkan dengan alasan, kelola peran, cabut sesi, dan telusuri riwayat akses. |
| Must-Have | A06 Laporan | Total donasi, kampanye aktif, grafik harian, biaya, pengembalian dan pencairan. Tinjau versi publik laporan penggunaan sebelum terbit. |
| Should-Have | A07 Ekspor | CSV tersaring tanpa identitas sensitif dan pengingat antrean melewati target layanan. |
| Could-Have | A08 Penugasan | Distribusi otomatis berdasarkan beban pemeriksa. |
| Won’t-Have | A09 Di luar MVP | Aplikasi Admin seluler, persetujuan otomatis oleh AI, dan transfer otomatis tanpa pemeriksaan petugas. |

#### Pemisahan wewenang

Verifikator memeriksa berkas yang ditugaskan dan memberi rekomendasi. Admin memutuskan publikasi dan mengelola akun. Petugas Keuangan menyiapkan transfer. Penyetuju Keuangan yang berbeda melepasnya. Hak Admin tidak otomatis memberikan hak pencairan.

Larang persetujuan kampanye sendiri, perubahan peran sendiri, dan persetujuan transfer oleh pembuatnya. Perubahan hak istimewa memerlukan persetujuan Admin kedua serta pencabutan sesi lama.

## 4. Cerita pengguna dan kriteria penerimaan

### 4.1 Donatur dan penggalang dana

Setiap baris dapat dijadikan satu tiket induk. Gunakan setiap kondisi terukur sebagai skenario uji pada web, Android, dan iOS.

| ID | Cerita pengguna | Kriteria penerimaan |
| --- | --- | --- |
| U01 | Sebagai donatur, saya ingin memulihkan akses tanpa kehilangan riwayat. | Email unik setelah normalisasi. Akun yang belum terverifikasi dapat meminta tautan baru. Respons lupa kata sandi sama untuk semua alamat. Tautan sekali pakai berlaku 15 menit. Reset mencabut sesi lama. |
| U02 | Saya ingin menemukan kampanye aktif sesuai tujuan saya. | Pencarian dan kategori digabung. Hasil hanya memuat versi aktif dalam periode yang sah. Saat kosong, tombol hapus filter tersedia. Tautan draf tidak menampilkan isi. |
| U03 | Saya ingin memilih nominal dan menyembunyikan nama. | Sediakan Rp10.000, Rp25.000, Rp50.000 dan input manual. Tolak pecahan, nominal di bawah minimum atau di atas batas kanal. Saat anonim, nama dan kontak disembunyikan dari penggalang termasuk di respons API. Pesan maksimal 250 karakter. |
| U04 | Saya ingin membayar tanpa membuat pesanan ganda. | Dua ketukan untuk maksud bayar yang sama menghasilkan satu order_id. Bila sesi masih berlaku, buka kembali sesi tersebut. Kembali dari Snap tanpa konfirmasi server menampilkan “Menunggu konfirmasi”. |
| U05 | Saya ingin mengunduh bukti donasi saya. | Hanya pemilik dapat membuka bukti. Bukti memuat ID, waktu, kampanye, nominal, kanal dan status. Bukti terbit setelah settlement terverifikasi. Pengembalian menambah catatan koreksi. |
| U06 | Sebagai penggalang, saya ingin mengirim berkas secara bertahap. | Buka ulang draf di perangkat lain untuk melihat data tersimpan. Jika satu berkas belum lolos pemeriksaan teknis, server menolak pengiriman dan menunjuk berkas terkait. |
| U07 | Saya ingin memahami revisi yang diminta. | Setiap catatan mengarah ke kolom atau berkas yang perlu diganti. Kirim ulang membuat versi baru. Versi yang ditinjau sebelumnya tetap dapat diaudit sesuai masa retensi. |
| U08 | Saya ingin menunjukkan penggunaan dana. | Laporan berisi tanggal, nominal, uraian dan bukti. Total laporan yang disetujui tidak boleh melebihi dana tersalurkan. Publik hanya melihat ringkasan yang disetujui dan media yang sudah disamarkan. |

### 4.2 Kriteria penerimaan operasional

| ID | Cerita staf | Kriteria penerimaan |
| --- | --- | --- |
| A01 | Sebagai Verifikator, saya ingin memeriksa versi yang tepat. | Hanya petugas berizin dapat membuka berkas. Sistem mencatat akses, versi, hasil per dokumen, sumber konfirmasi dan waktu. Rekomendasi belum dapat dikirim jika ada pemeriksaan wajib yang kosong. |
| A02 | Sebagai Admin, saya ingin memutuskan kelayakan publikasi. | Persetujuan memerlukan semua hasil valid dan versi terkini. Dua keputusan bersamaan hanya menghasilkan satu perubahan. Permintaan kedua mendapat konflik 409. Revisi atau penolakan tanpa alasan ditolak. |
| A02a | Saya ingin menanggapi laporan dugaan penyalahgunaan. | Pelapor menerima ID kasus. Saat Admin menjeda kampanye, sistem menghentikan pesanan baru dan pencairan, menyimpan alasan, lalu memberi tahu penggalang. Pemulihan memerlukan keputusan tercatat. |
| A03 | Sebagai petugas Keuangan, saya ingin melihat pembayaran yang benar. | Kirim notifikasi settlement yang sama tiga kali, lalu pending lama. Saldo bertambah satu kali dan status tetap berhasil. Selisih nominal tidak menambah saldo dan memunculkan kasus. |
| A04 | Saya ingin menyalurkan dana sesuai saldo. | Dua permintaan yang secara gabungan melebihi saldo tidak dapat sama-sama diterima. Pembuat tidak bisa menyetujui. Status dibayar memerlukan referensi bank unik dan bukti terverifikasi. |
| A05 | Sebagai Admin, saya ingin membatasi akses staf. | Token pengguna umum ditolak pada API staf. Verifikator tidak dapat mengubah peran atau mencairkan dana. Pencabutan peran berlaku pada permintaan berikutnya. Upaya ditolak masuk audit. |
| A06 | Saya ingin mencocokkan grafik dengan rincian transaksi. | Filter tanggal dan kategori berlaku pada kartu dan grafik. Total dapat diurai per transaksi. Tanpa transaksi, tampilkan nol. Jika sinkronisasi gagal, tampilkan waktu data terakhir dan peringatan. |

#### Contoh uji saldo untuk QA

Dari Rp1.000.000 yang sudah cocok dengan laporan penerimaan, kurangi pengembalian Rp100.000, biaya aktual Rp10.000, transfer selesai Rp300.000, dan dana ditahan Rp200.000. Saldo tersedia Rp390.000. Permintaan Rp400.000 harus ditolak, tanpa membuat reservasi baru.

## 5. Alur utama

### 5.1 Alur donasi dan konfirmasi Midtrans

1. **Pilih kampanye.** Donatur membuka rincian, memeriksa tujuan dana, tenggat, target, jumlah terkumpul, penyaluran, dan tanggal verifikasi. Tombol “Sedekah sekarang” hanya aktif selama kampanye terbuka.
2. **Isi nominal.** Donatur memilih atau mengetik nominal, memilih “Hamba Allah” bila perlu, lalu mengisi pesan opsional. Usulan minimum Rp10.000 mengikuti batas kanal yang berlaku. Setelah login, tampilkan kembali ringkasan.
3. **Konfirmasi total.** Tampilkan nominal, biaya yang dibayar donatur, dan total debit. Usulan awal biaya donatur Rp0. Jelaskan bila biaya penyedia mengurangi hasil bersih. Backend menghitung ulang semua nilai dan mengecek status kampanye.
4. **Buat pesanan.** Simpan pesanan lokal dengan kunci idempotensi, lalu minta sesi Snap dari server. Jika respons terputus, periksa pesanan lama sebelum membuat sesi lain. Simpan referensi sesi secara privat. [1]
5. **Bayar melalui Snap.** Web membuka halaman pembayaran. Aplikasi membuka peramban sistem dan menyediakan tautan kembali yang tervalidasi. Donatur memilih QRIS, VA atau dompet digital yang tersedia sesuai akun merchant dan perangkat.
6. **Terima notifikasi.** Endpoint HTTPS memvalidasi signature_key dengan Server Key sesuai [2]. Simpan peristiwa secara tahan lama sebelum membalas 200. Pekerja latar memeriksa status melalui GET Status serta mencocokkan merchant, order_id, transaksi, nominal dan mata uang.
7. **Perbarui hasil.** Jika status sah, jalankan aturan di bawah dalam transaksi basis data. Terbitkan pembaruan ke dasbor, riwayat dan email melalui antrean setelah commit. Aplikasi membaca status server saat dibuka kembali.

| Status penyedia | Tampilan dan tindakan sistem |
| --- | --- |
| pending | Menunggu pembayaran. Tampilkan tenggat dan lanjutkan sesi. Jika sudah membayar, sediakan “Cek status” tanpa membuat order baru. |
| settlement | Berhasil setelah validasi dan pemeriksaan fraud bila tersedia. Catat satu kredit dan terbitkan satu bukti. Dana masih perlu rekonsiliasi sebelum dicairkan. |
| expire, cancel, deny, failure | Tampilkan kedaluwarsa, dibatalkan, atau gagal sesuai sebab. Izinkan pesanan baru setelah status akhir dipastikan dan kampanye masih aktif. |
| refund, partial_refund, reversal | Catat koreksi sebesar selisih terkonfirmasi. Jika settlement berubah menjadi deny, tahan pencairan dan periksa pembalikan. Jangan hapus catatan awal. |
| Tidak dikenal atau berbeda | Tampilkan “Sedang diperiksa”. Tahan kredit dan buat kasus untuk Keuangan. Jangan menyatakan pembayaran gagal hanya karena koneksi terputus. |

### 5.2 Alur pengajuan dan verifikasi kampanye

1. **Mulai draf.** Pengguna terverifikasi memilih “Buat kampanye”. Jelaskan tujuan pengumpulan data, pihak yang dapat mengaksesnya, masa penyimpanan dan saluran bantuan sebelum meminta dokumen.
2. **Lengkapi informasi.** Isi judul, kategori, lokasi umum, hubungan dengan penerima, cerita, target rupiah positif, tenggat mendatang, rincian anggaran dan foto publik. Jumlah rincian anggaran harus sama dengan target.
3. **Unggah berkas.** Empat kelompok berikut wajib untuk MVP. Tampilkan progres dan hasil per berkas. Jika unggahan gagal, pengguna cukup mengulangi berkas tersebut.

| Berkas | Pemeriksaan petugas | Contoh alasan revisi |
| --- | --- | --- |
| KTP penggalang | Identitas terbaca dan sesuai penanggung jawab. | Foto terpotong atau data tidak sesuai formulir. |
| Surat resmi | Penerbit RT/RW, kelurahan atau lembaga relevan. Periksa tanggal, perihal, pengesahan dan konfirmasi penerbit. | Tujuan surat tidak sesuai atau penerbit belum dapat dikonfirmasi. |
| Proposal singkat | Penerima, kebutuhan, rencana penggunaan, jadwal dan rincian biaya. | Jumlah anggaran berbeda dari target. |
| Dokumentasi | Kesesuaian bukti dengan kebutuhan dan izin publikasi media penerima. | Foto mengekspos data pribadi atau tidak relevan. |

4. **Kirim untuk diperiksa.** Penggalang memeriksa pratinjau publik dan menyatakan data benar. Server mengunci versi lengkap, memberi nomor pengajuan dan menampilkan “Menunggu Verifikasi”.
5. **Tinjau dan putuskan.** Verifikator menghubungi penerbit melalui kontak independen dan mencatat hasil. Admin menilai rekomendasi, kelayakan penyelenggara serta cakupan izin. Pisahkan catatan internal dari pesan untuk pemohon.
6. **Sampaikan keputusan.** “Perlu Revisi” membuka kolom terkait untuk dikirim ulang. “Ditolak” menutup versi dengan alasan dan kanal keberatan. “Disetujui” menjadi “Aktif” saat syarat publikasi dan periode terpenuhi. Kirim notifikasi setiap perubahan.
7. **Kendalikan perubahan.** Perubahan tujuan, penerima, target atau dokumen setelah aktif menjeda penerimaan dan memerlukan pemeriksaan ulang. Saat tenggat atau target tercapai, tutup pesanan baru. Pembayaran sah yang terlambat tetap dicatat dan ditahan untuk keputusan sesuai kebijakan kelebihan dana.

## 6. Arsitektur, data, dan integritas finansial

### 6.1 Arsitektur dan batas akses

Gunakan React Native dan dua aplikasi Next.js berbasis TypeScript. Situs publik dapat merender detail kampanye di server agar tautan mudah dibagikan. Aplikasi Admin memiliki domain, sesi, konfigurasi rilis, dan izin tersendiri.

| Komponen | Tanggung jawab | Batas integrasi |
| --- | --- | --- |
| React Native dan Next.js pengguna | Menampilkan katalog, draf, pembayaran, bukti dan laporan. | Pakai kontrak API, validasi formulir dan token desain bersama. Tidak menyimpan Server Key. |
| Next.js Admin | Antrean, keputusan, pencairan, audit, dan pembaruan transaksi melalui SSE. | Akses staf lewat penyedia identitas dengan MFA dan perangkat terkelola. Sesi staf tidak berlaku di situs publik. |
| NestJS pada Node.js | API modular untuk akun, kampanye, dokumen, pembayaran, keuangan dan laporan. | Validasi skema, otorisasi per objek, kontrol versi, pembatasan trafik dan OpenAPI. |
| MongoDB replica set | Data operasional, buku transaksi, reservasi, audit dan antrean outbox. | Transaksi lintas koleksi untuk perubahan finansial. Indeks unik mencegah duplikasi. |
| Penyimpanan objek privat | Karantina, pemindaian, penyimpanan terenkripsi dan pratinjau terbatas. | API mengeluarkan izin unggah sementara. Hanya turunan yang disetujui masuk penyimpanan publik. |
| Midtrans dan pekerja latar | Snap, webhook, GET Status, rekonsiliasi dan pengiriman pesan. | Pisahkan sandbox dan produksi. Pekerja memproses ulang tugas gagal dengan jeda bertambah. |

#### Kontrak API minimum

Semua rute memakai awalan /v1. GET /campaigns menerima q, category dan cursor. POST /campaigns membuat draf. POST /documents/upload-url mengikat berkas ke draf milik pemohon. POST /campaigns/{id}/submit mengunci versi.

POST /donations menerima campaignId, amount, anonymous dan message serta header Idempotency-Key. Balasan memuat orderId dan checkoutUrl. GET /donations/{id} hanya melayani pemilik atau petugas yang berizin.

POST /webhooks/midtrans menerima notifikasi server. POST /admin/campaigns/{id}/decision menerima version, action dan notes. POST /admin/payouts dan POST /admin/payouts/{id}/approve memisahkan pembuatan dari persetujuan.

### 6.2 Rancangan koleksi MongoDB

Gunakan ObjectId untuk referensi internal, Date dalam UTC untuk waktu, dan Int64 rupiah bulat untuk uang. Kirim nominal melalui API sebagai string desimal tanpa pemisah ribuan. Terapkan validasi skema dan enum di server serta MongoDB.

| Koleksi | Bidang utama | Indeks dan aturan |
| --- | --- | --- |
| Users | _id, emailNormalized, passwordHash, displayName, roles[], status, emailVerifiedAt, sessionVersion, createdAt | Email unik. Peran donatur dan penggalang dapat bersamaan. Akun staf terpisah. |
| Campaigns | _id, ownerId, slug, title, category, targetIdr, endsAt, status, version, publicVersionId, raisedIdr, paidOutIdr, approvedBy, approvedAt | Slug unik. Indeks status + category + endsAt dan ownerId + updatedAt. Angka ringkasan diturunkan dari buku transaksi. |
| Donations | _id, donorId, campaignId, orderId, transactionId, amountIdr, feeIdr, grossIdr, refundedIdr, anonymous, message, method, status, idemKey, settledAt, createdAt | orderId unik. transactionId unik jika terisi. donorId + idemKey unik. Indeks campaignId + status + settledAt. |
| VerificationLogs | _id, campaignId, version, actorId, role, action, fromStatus, toStatus, checks[], publicNote, internalNote, createdAt, requestId | Indeks campaignId + version + createdAt. Hanya tambah. Catatan publik dan internal dipisahkan di API. |

#### Koleksi pendukung yang dibutuhkan sejak MVP

CampaignVersions menyimpan isi formulir, anggaran dan daftar ID berkas per versi. Documents memuat ownerId, campaignId, jenis, objectKey, checksum, scanStatus, waktu unggah dan batas retensi. Data biner berada di penyimpanan objek privat.

PaymentEvents menyimpan identitas peristiwa, status dan waktu penerimaan. LedgerEntries mencatat kredit dan debit dengan sourceKey unik. Payouts menyimpan jumlah, tujuan terenkripsi, pembuat, penyetuju, status, referensi bank dan proofId.

AuditLogs merekam aktivitas staf. Outbox menyimpan tugas pascatransaksi dengan kunci unik dan jumlah percobaan. Reports memisahkan laporan penggunaan dari laporan dugaan penyalahgunaan melalui field type dan aturan akses.

#### Konsistensi versi

Keputusan menggunakan filter _id, version dan status saat ini. Perubahan status, catatan verifikasi dan tugas notifikasi disimpan bersama. API publik hanya membaca versi yang dirujuk oleh publicVersionId dan lolos aturan visibilitas.

### 6.3 Integritas pembayaran dan pencairan

#### Pemrosesan yang aman saat peristiwa berulang

Gunakan kunci berbeda untuk permintaan pengguna dan dampak finansial. Kunci checkout yang sama dengan isi berbeda menghasilkan 409. Untuk kredit, tetapkan satu kunci unik per order dan jenis kredit. Untuk pengembalian, gunakan ID refund atau selisih nilai kumulatif yang sudah dikonfirmasi.

Cocokkan tanda tangan memakai representasi nilai asli sesuai dokumentasi Midtrans. Rahasia hanya tersedia di server. Abaikan status dari parameter URL aplikasi. Jika notifikasi datang tidak berurutan, baca ulang status resmi sebelum membukukan perubahan. [2]

Dalam satu transaksi, simpan entri buku, perbarui status donasi dan ringkasan kampanye, lalu tambahkan tugas penerbitan bukti. Bila proses gagal di tengah, ulangi tanpa menggandakan kredit. Pengiriman ulang notifikasi sah yang sudah diproses mendapat respons sukses.

#### Definisi angka yang ditampilkan

| Angka | Perhitungan |
| --- | --- |
| Terkumpul | Pokok donasi settlement sah dikurangi pengembalian pokok dan pembalikan. Progres = terkumpul ÷ target × 100%. Batasi panjang batang pada 100% dan tetap tampilkan angka aktual. |
| Tersedia | Pokok yang sudah cocok dengan laporan penerimaan dikurangi koreksi, biaya aktual yang ditanggung kampanye, pencairan selesai, reservasi dan penahanan lain yang tidak tumpang tindih. |
| Tersalurkan | Jumlah transfer keluar yang dikonfirmasi bank. Tampilkan tanggal dan penerima tersamarkan. Laporan penggunaan memiliki status terpisah. |

#### Prosedur pencairan manual

1. **Validasi.** Keuangan memeriksa rekening, nama, mandat penerima, bukti bank, dan status kasus. Perubahan rekening membatalkan persetujuan lama dan memicu verifikasi ulang.
2. **Reservasi.** Tahan saldo secara atomik saat permintaan dibuat. Penyetuju kedua memeriksa tujuan dan jumlah. Penolakan melepas reservasi.
3. **Transfer.** Petugas berwenang menjalankan transfer melalui bank. Simpan bukti dan referensi unik. Jika hasil belum jelas, pertahankan reservasi dan cek mutasi sebelum mencoba lagi.
4. **Cocokkan.** Konfirmasi bank mengubah reservasi menjadi debit final. Gagal definitif melepasnya. Jika ada koreksi setelah pencairan yang menyebabkan defisit, bekukan pembayaran berikutnya dan buka kasus pemulihan.

## 7. Persyaratan nonfungsional dan keamanan

### Perlindungan KTP dan surat resmi

Usulan batas awal per berkas adalah 5 MB untuk PDF, JPEG atau PNG, maksimal 10 berkas per versi. Cocokkan ekstensi, MIME dan isi berkas. Pakai nama acak, karantina setiap unggahan dan pindai malware. Tolak berkas terkunci atau rusak dengan pesan perbaikan. Jika pemindai gagal, status tetap menunggu. [3]

Enkripsi saat transit dan penyimpanan dengan kunci terkelola. Tautan unggah terikat satu objek dan berlaku lima menit. Pratinjau staf melalui API yang memeriksa izin setiap kali, berumur paling lama 60 detik, diberi tanda air, dan memakai cache privat no-store. Blokir akses publik dan unduhan massal.

Sembunyikan NIK, alamat, dan nomor rekening dari log, analitik, notifikasi serta halaman publik. Hapus metadata lokasi foto publik. Catat pemrosesan data, tujuan, dasar pemrosesan, dan prosedur permintaan akses, koreksi atau penghapusan. [4]

| Area | Target awal | Cara membuktikan |
| --- | --- | --- |
| Aksesibilitas | Web menargetkan WCAG 2.2 AA. Gunakan label pembaca layar, fokus terlihat, pesan teks untuk status, kontras teks biasa minimal 4,5 banding 1. [5] | Uji keyboard, TalkBack, VoiceOver, pembesaran dan kontras. |
| Kemudahan | Maksimal tiga layar internal dari detail ke Snap untuk akun yang sudah masuk, termasuk detail. | Uji lima donatur baru. Sedikitnya empat selesai tanpa bantuan. |
| Performa | Pada 100 pengguna serentak, p95 API katalog ≤500 ms dan p95 penyimpanan draf ≤800 ms di luar transfer berkas. | Uji beban 15 menit dengan 10.000 kampanye uji. Pantau galat server <1%. |
| Keamanan akun | MFA staf, kata sandi di-hash dengan Argon2id, pembatasan percobaan, cookie web Secure dan HttpOnly, proteksi CSRF, token seluler di penyimpanan aman. | Uji lintas akun, sesi dicabut, perangkat tak berizin dan sesi staf diam 15 menit. |
| Audit | Catat aktor, waktu, tindakan, objek, hasil, alasan, ID korelasi dan perubahan tersamarkan. Salin ke penyimpanan tahan ubah. | Telusuri sampel akses surat, perubahan peran, keputusan dan pencairan sampai bukti asal. |

### 7.1 Keandalan dan kesiapan peluncuran

#### Target layanan yang diusulkan

| Layanan | Ambang yang dipantau | Respons operasional |
| --- | --- | --- |
| API inti | Ketersediaan bulanan ≥99,5%. Ukur proporsi pemeriksaan sintetis yang berhasil setiap menit. | Beri peringatan untuk kegagalan beruntun. Hentikan checkout bila pencatatan pesanan tidak tersedia. |
| Pembaruan status | p95 ≤30 detik dari penerimaan webhook sah sampai status terlihat. Dasbor beralih ke polling 15 detik bila SSE putus. | Periksa pesanan tertunda setiap 5 menit dengan memperhatikan batas API. Tampilkan waktu sinkronisasi terakhir. |
| Rekonsiliasi | Setiap hari cocokkan buku internal, laporan Midtrans, dan mutasi bank per periode pencairan. | Pisahkan perbedaan waktu dari selisih nilai. Keuangan menindaklanjuti selisih lebih dari satu hari kerja. |
| Pemulihan | Sasaran kehilangan data maksimal 15 menit dan pemulihan layanan maksimal 4 jam. | Cadangan terenkripsi, uji pemulihan triwulanan, rekonsiliasi ulang sebelum pencairan dibuka. |

#### Keputusan wajib sebelum menerima dana publik

1. **Legal dan Operasional.** Tentukan badan penyelenggara dan peran pemohon perorangan. Tinjau cakupan wilayah, perizinan atau pengecualian, pengumpulan daring, masa berlaku dan pelaporan berdasarkan aturan PUB yang berlaku. Simpan bukti keputusan. Blokir publikasi jika cakupan belum jelas. [6–7]
2. **Privasi dan Keamanan.** Setujui jadwal retensi per kategori, termasuk draf terbengkalai, permohonan ditolak, transaksi, cadangan serta audit. Uji penghapusan terjadwal dan pengecualian karena sengketa. Siapkan respons insiden dan prosedur pemberitahuan sesuai UU PDP. [4]
3. **Keuangan dan Produk.** Pastikan persetujuan merchant untuk model penggalangan dana dan kanal produksi. Tetapkan pemegang dana, beban biaya, tenggat penyaluran, kebijakan target tidak tercapai, kelebihan dana, pengembalian dan penanganan sengketa. Tampilkan ketentuan sebelum pembayaran.
4. **Operasional dan QA.** Simulasikan dokumen palsu, akun staf dicabut, donasi ganda, koreksi setelah transfer dan gangguan penyedia. Sediakan tombol penghentian terpisah untuk pesanan, publikasi dan pencairan. Penerimaan webhook tetap berjalan.

## 8. KPI dan rencana rilis

Gunakan target berikut sebagai hipotesis untuk 30 hari pertama. Pisahkan data uji dari produksi, tampilkan ukuran sampel dan hitung per kanal. Tinjau mingguan bersama pemilik metrik sebelum menetapkan target kuartalan.

| KPI | Definisi pengukuran | Target dan pemilik |
| --- | --- | --- |
| Konversi donasi | Pesanan unik yang berhasil dalam 24 jam dibagi pesanan yang dibuat pada periode sama dan sudah berumur 24 jam. | ≥75% • Produk |
| Kecepatan checkout | Median waktu dari ketukan “Sedekah sekarang” sampai Snap terbuka untuk akun yang sudah masuk. | ≤60 detik • UX |
| Kelengkapan awal | Pengajuan pertama yang lolos pemeriksaan kelengkapan tanpa revisi dibagi seluruh pengajuan pertama yang telah diperiksa. | ≥80% • Operasional |
| Waktu respons | Pengajuan lengkap dengan keputusan pertama dalam dua hari kerja dibagi pengajuan yang telah mencapai batas waktu atau sudah diputuskan. | ≥90% • Verifikasi |
| Akurasi dana | Jumlah kredit ganda, pencairan tanpa persetujuan, dan selisih nilai tanpa penjelasan setelah rekonsiliasi harian. | 0 kasus • Keuangan |
| Transparansi | Transfer terkonfirmasi dengan ringkasan publik dalam 24 jam dibagi seluruh transfer yang sudah berumur 24 jam. | ≥95% • Operasional |

### Instrumen pengukuran

Catat campaign_view, donate_start, checkout_open, order_created, payment_settled, submission_sent, review_decided, payout_confirmed dan update_published. Gunakan ID samaran, platform, waktu dan status. Peristiwa uang berasal dari server. Keluarkan pesan, isi surat dan data identitas dari analitik.

### Tahap peluncuran

Mulai dengan sandbox, lanjutkan ke pilot terbatas setelah seluruh prasyarat produksi terpenuhi, lalu tambah jumlah kampanye secara bertahap. Bila terjadi kredit ganda, paparan dokumen atau transfer tanpa otorisasi, hentikan fungsi terdampak dan lakukan rekonsiliasi sebelum dibuka kembali.

Setelah MVP stabil, prioritaskan U09 dan A07 berdasarkan tingkat pembayaran tertunda dan umur antrean. Uji U10 dan A08 hanya jika penggunaan berulang serta volume pemeriksaan mendukung kebutuhan tersebut.

### 8.1 Backlog sprint dan referensi

Rencana awal memakai lima sprint masing-masing dua minggu. Estimasi perlu dikalibrasi dengan kapasitas tim, aktivasi merchant dan hasil uji. Pekerjaan legal serta onboarding penyedia dimulai sejak sprint pertama.

| Sprint | Pekerjaan dan penanggung jawab | Syarat keluar |
| --- | --- | --- |
| 1 • Fondasi | Desain dan teknik menyusun prototipe lintas kanal, U01, A05, kontrak API, lingkungan uji dan audit. | Login dan pemulihan berhasil. Token pengguna umum ditolak oleh seluruh rute staf. |
| 2 • Pengajuan | Tim aplikasi dan backend mengerjakan U06, U07, A01, A02 serta penyimpanan privat. | Draf hingga keputusan dapat diuji. Versi lama tidak bisa disetujui. KTP tidak muncul di API publik. |
| 3 • Donasi | Tim web, seluler dan pembayaran mengerjakan U02–U05, A03, Snap sandbox serta buku transaksi. | QRIS, VA dan dompet digital diuji sesuai ketersediaan. Uji ulang webhook, putus koneksi dan selisih nominal lulus. |
| 4 • Penyaluran | Keuangan dan teknik mengerjakan A04, A06, U08, laporan kasus A02a dan rekonsiliasi. | Buku, grafik dan bukti bank cocok untuk data uji. Reservasi serentak dan transfer gagal tertangani. |
| 5 • Pilot | QA, keamanan, operasional dan produk menguji aksesibilitas, beban, pemulihan, analitik dan prosedur insiden. | Semua Must-Have lulus. Tidak ada cacat kritis atau tinggi yang terbuka. Seluruh keputusan pada bagian 7.1 tercatat. |

#### Definisi selesai untuk setiap tiket

Lampirkan rancangan kondisi normal, kosong, memuat dan gagal. Sertakan kontrak API, uji positif dan negatif, bukti pengujian izin, serta rencana pemulihan bila perubahan gagal. Untuk alur pengguna, uji di Android, iOS, dan web.

### Referensi implementasi dan peninjauan kebijakan

- [1] [Midtrans • Snap Advanced Feature](https://docs.midtrans.com/docs/snap-advanced-feature)
- [2] [Midtrans • HTTP(S) Notification / Webhooks](https://docs.midtrans.com/docs/https-notification-webhooks)
- [3] [OWASP • File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [4] [Republik Indonesia • UU Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi](https://peraturan.go.id/files/Salinan%2BUU%2BNomor%2B27%2BTahun%2B2022.pdf)
- [5] [W3C • Web Content Accessibility Guidelines 2.2](https://www.w3.org/TR/WCAG22/)
- [6] [JDIH BPK • Permensos Nomor 8 Tahun 2021 tentang Penyelenggaraan PUB](https://peraturan.bpk.go.id/Details/217212/permensos-no-8-tahun-2021)
- [7] [JDIH BPK • Permensos Nomor 8 Tahun 2024 tentang Perubahan atas Permensos 8/2021](https://peraturan.bpk.go.id/Details/311984/permensos-no-8-tahun-2024)
