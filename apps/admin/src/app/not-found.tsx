import Link from 'next/link';

export default function AdminNotFoundPage() {
  return (
    <main className="admin-login-backdrop">
      <div
        className="card"
        style={{
          maxWidth: 460,
          width: '100%',
          textAlign: 'center',
          padding: 34,
          margin: 0,
        }}
      >
        <span className="badge badge-warning" style={{ marginBottom: 12 }}>
          404 · Portal Admin
        </span>
        <h1 style={{ margin: '0 0 10px', fontSize: '1.45rem' }}>
          Halaman tidak ditemukan
        </h1>
        <p style={{ color: '#475569', margin: '0 0 20px', fontSize: '0.92rem' }}>
          Silakan kembali ke Dasbor Operasional atau halaman Masuk Staf.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link href="/" className="btn btn-primary">
            Ke Dasbor Admin
          </Link>
          <Link href="/masuk" className="btn btn-secondary">
            Masuk Staf
          </Link>
        </div>
      </div>
    </main>
  );
}
