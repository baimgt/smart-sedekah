import { Logger } from '@nestjs/common';
import type { ClientSession, Connection } from 'mongoose';

const logger = new Logger('MongoTransaction');
const txSupportCache = new WeakMap<Connection, boolean>();
const standaloneWarned = new WeakSet<Connection>();

function isStandaloneTransactionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: number; codeName?: string; message?: string };
  if (e.code === 20 || e.codeName === 'IllegalOperation') {
    const msg = String(e.message || '');
    if (
      msg.includes('Transaction numbers are only allowed') ||
      msg.includes('replica set')
    ) {
      return true;
    }
  }
  return false;
}

async function connectionSupportsTransactions(
  connection: Connection,
): Promise<boolean> {
  const cached = txSupportCache.get(connection);
  if (cached !== undefined) {
    return cached;
  }

  try {
    const client = connection.getClient() as {
      topology?: { description?: { type?: string } };
    };
    const topoType = client?.topology?.description?.type;
    if (
      topoType === 'ReplicaSetWithPrimary' ||
      topoType === 'ReplicaSetNoPrimary' ||
      topoType === 'Sharded' ||
      topoType === 'LoadBalanced'
    ) {
      txSupportCache.set(connection, true);
      return true;
    }

    if (connection.db) {
      const hello = (await connection.db.admin().command({ hello: 1 })) as {
        setName?: string;
        msg?: string;
      };
      const supported = Boolean(hello?.setName) || hello?.msg === 'isdbgrid';
      txSupportCache.set(connection, supported);
      return supported;
    }
  } catch {
    // Jika inspeksi topologi gagal, coba jalur transaksi standar dan tangkap code 20 bila standalone
  }

  return true;
}

/**
 * Helper opsi Mongoose agar tetap bersih baik dengan ClientSession maupun undefined (standalone).
 */
export function sessionOpt(
  session: ClientSession | undefined,
): { session: ClientSession } | Record<string, never> {
  return session ? { session } : {};
}

/**
 * Menjalankan operasi multi-dokumen dalam transaksi ACID MongoDB ketika server
 * mendukung transaksi (Replica Set / MongoDB Atlas / mongos).
 * Jika server adalah MongoDB lokal standalone tanpa replica set (MongoServerError code 20),
 * otomatis beralih ke eksekusi langsung tanpa transaksi agar seluruh fitur tetap berjalan lancar.
 */
export async function runInMongoTransaction<T>(
  connection: Connection,
  fn: (session: ClientSession | undefined) => Promise<T>,
): Promise<T> {
  const supportsTx = await connectionSupportsTransactions(connection);
  if (!supportsTx) {
    if (!standaloneWarned.has(connection)) {
      standaloneWarned.add(connection);
      logger.warn(
        'MongoDB standalone (tanpa replica set) terdeteksi. Operasi dijalankan dalam mode kompatibel standalone; aktifkan replica set atau gunakan MongoDB Atlas untuk produksi.',
      );
    }
    return fn(undefined);
  }

  const session = await connection.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    if (isStandaloneTransactionError(err)) {
      txSupportCache.set(connection, false);
      if (!standaloneWarned.has(connection)) {
        standaloneWarned.add(connection);
        logger.warn(
          'MongoDB menolak transaksi multi-dokumen (code 20 standalone). Beralih otomatis ke mode kompatibel standalone.',
        );
      }
      return fn(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
