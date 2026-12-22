import type { Metadata } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import Link from 'next/link';
import { Navbar } from '@/components/Navbar';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
  display: 'swap',
});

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
    <html
      lang="id"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <div className="app-frame">
          <Navbar />
          <main id="konten-utama" className="container">
            {children}
          </main>
          <footer className="site-footer">
            <div className="footer-inner">
              <div>
                <div className="footer-brand">Smart Sedekah</div>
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
