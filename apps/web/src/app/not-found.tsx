import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <div
      className="card"
      style={{
        maxWidth: 540,
        margin: '32px auto',
        textAlign: 'center',
        padding: 36,
      }}
    >
      <span className="badge badge-warning" style={{ marginBottom: 12 }}>
        404 · Halaman Tidak Ditemukan
      </span>
      <h1 style={{ margin: '0 0 10px', fontSize: '1.6rem' }}>
        Halaman yang Anda cari tidak tersedia
      </h1>
      <p className="muted" style={{ margin: '0 0 22px' }}>
        Tautan mungkin sudah berpindah atau kampanye sudah tidak aktif.
      </p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link href="/" className="btn btn-primary">
          Kembali ke Beranda
        </Link>
        <Link href="/jelajahi" className="btn btn-secondary">
          Jelajahi Kampanye
        </Link>
      </div>
    </div>
  );
}
