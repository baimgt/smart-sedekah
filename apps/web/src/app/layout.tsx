import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandLogoIcon } from '@/components/Icons';
import { Navbar } from '@/components/Navbar';
import './globals.css';

export const metadata: Metadata = {
  title: 'Smart Sedekah — Donasi Terverifikasi & Transparan',
  description:
    'Pilih kampanye yang telah diperiksa, berdonasi secara aman melalui QRIS, dan pantau penyaluran dana secara transparan.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
        />
      </head>
      <body>
        <div className="app-frame">
          <Navbar />
          <main id="konten-utama" className="container">
            {children}
          </main>
          <footer className="site-footer">
            <div className="footer-inner">
              <div>
                <div className="footer-brand">
                  <BrandLogoIcon size={28} />
                  <span>Smart Sedekah</span>
                </div>
                <p className="footer-note">
                  Platform filantropi digital dengan verifikasi berkas berlapis,
                  buku transaksi teraudit, dan pelindungan privasi sesuai UU PDP.
                </p>
              </div>
              <div className="footer-links">
                <Link href="/jelajahi">Jelajahi Kampanye</Link>
                <Link href="/kampanye-saya">Ajukan Kampanye</Link>
                <Link href="/riwayat">Riwayat &amp; Bukti PDF</Link>
                <Link href="/akun">Akun Saya</Link>
              </div>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
