import { Logger } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';

let sharedReplSet: MongoMemoryReplSet | null = null;
let sharedPersistentServer: MongoMemoryServer | null = null;
const logger = new Logger('MongoMemoryReplSet');

const DEV_REPL_SET_NAME = 'smartsedekah';

async function ensureSingleNodeReplSetPrimary(
  baseUri: string,
  replSetName: string,
): Promise<void> {
  const parsed = new URL(baseUri);
  const actualHost = `${parsed.hostname}:${parsed.port}`;

  // 1. Cek langsung koleksi local.system.replset (bebas race condition STARTUP)
  let action: 'INITIATE' | 'RECONFIG' | 'WAIT' = 'WAIT';
  let existingConfig: Record<string, unknown> | null = null;

  const inspectClient = new MongoClient(baseUri, {
    directConnection: true,
    serverSelectionTimeoutMS: 10_000,
  });
  await inspectClient.connect();
  try {
    const cfg = await inspectClient
      .db('local')
      .collection('system.replset')
      .findOne({});
    if (!cfg) {
      action = 'INITIATE';
    } else {
      existingConfig = cfg as Record<string, unknown>;
      const members = Array.isArray(cfg.members)
        ? (cfg.members as Array<{ host?: string }>)
        : [];
      if (members.length !== 1 || members[0]?.host !== actualHost) {
        action = 'RECONFIG';
      } else {
        action = 'WAIT';
      }
    }
  } finally {
    await inspectClient.close().catch(() => undefined);
  }

  // 2. Jalankan initiate atau forced reconfig bila perlu
  if (action === 'INITIATE' || action === 'RECONFIG') {
    const cmdClient = new MongoClient(baseUri, {
      directConnection: true,
      serverSelectionTimeoutMS: 10_000,
    });
    await cmdClient.connect();
    try {
      const adminDb = cmdClient.db('admin');
      if (action === 'INITIATE') {
        await adminDb.command({
          replSetInitiate: {
            _id: replSetName,
            members: [{ _id: 0, host: actualHost }],
            settings: { electionTimeoutMillis: 500 },
          },
        });
      } else if (existingConfig) {
        const nextConfig = {
          ...existingConfig,
          version: (Number(existingConfig.version) || 1) + 1,
          members: [{ _id: 0, host: actualHost }],
        };
        const reconfigDeadline = Date.now() + 10_000;
        while (Date.now() < reconfigDeadline) {
          try {
            await adminDb.command({
              replSetReconfig: nextConfig,
              force: true,
            });
            break;
          } catch (err: unknown) {
            const code = (err as { code?: number })?.code;
            const name = (err as { name?: string })?.name || '';
            // MongoDB menutup socket klien saat forced replSetReconfig — perilaku normal
            if (name === 'MongoNetworkError') {
              break;
            }
            // ReplCoord masih memuat konfigurasi dari disk pada startup — tunggu sebentar lalu ulangi
            if (code === 94) {
              await new Promise((r) => setTimeout(r, 200));
              continue;
            }
            throw err;
          }
        }
      }
    } finally {
      await cmdClient.close().catch(() => undefined);
    }
  }

  // 3. Tunggu sampai node berstatus PRIMARY agar transaksi multi-dokumen siap
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const checkClient = new MongoClient(baseUri, {
      directConnection: true,
      serverSelectionTimeoutMS: 5_000,
    });
    try {
      await checkClient.connect();
      const hello = await checkClient.db('admin').command({ hello: 1 });
      if (hello.isWritablePrimary || hello.ismaster) {
        return;
      }
    } catch {
      // Koneksi sementara bisa putus saat transisi ke PRIMARY; ulangi
    } finally {
      await checkClient.close().catch(() => undefined);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Timeout menunggu node MongoDB lokal menjadi PRIMARY');
}

export async function startMemoryReplSet(options?: {
  persistent?: boolean;
}): Promise<string> {
  if (options?.persistent) {
    if (!sharedPersistentServer) {
      // __dirname = apps/api/dist/database atau apps/api/src/database -> 4 tingkat ke root repo
      const repoRoot = path.resolve(__dirname, '../../../..');
      const devDataDir = process.env.DEV_MONGO_DATA_DIR
        ? path.resolve(repoRoot, process.env.DEV_MONGO_DATA_DIR)
        : path.resolve(repoRoot, '.mongo-dev-data');
      fs.mkdirSync(devDataDir, { recursive: true });

      const devPort = Number.parseInt(process.env.DEV_MONGO_PORT || '27019', 10);
      const port = Number.isFinite(devPort) && devPort > 0 ? devPort : 27019;

      logger.log(
        `Memulai MongoDB lokal persisten di ${devDataDir} (port ${port}) — data akun & transaksi tetap tersimpan saat restart...`,
      );
      sharedPersistentServer = await MongoMemoryServer.create({
        instance: {
          dbPath: devDataDir,
          port,
          storageEngine: 'wiredTiger',
          args: ['--replSet', DEV_REPL_SET_NAME],
        },
      });

      const baseUri = sharedPersistentServer.getUri();
      await ensureSingleNodeReplSetPrimary(baseUri, DEV_REPL_SET_NAME);
      const parsed = new URL(baseUri);
      const fullUri = `mongodb://${parsed.hostname}:${parsed.port}/smart_sedekah?replicaSet=${DEV_REPL_SET_NAME}&directConnection=true`;
      logger.log(`MongoDB lokal persisten siap: ${fullUri}`);
      return fullUri;
    }

    const parsed = new URL(sharedPersistentServer.getUri());
    return `mongodb://${parsed.hostname}:${parsed.port}/smart_sedekah?replicaSet=${DEV_REPL_SET_NAME}&directConnection=true`;
  }

  if (!sharedReplSet) {
    logger.log('Memulai MongoMemoryReplSet lokal untuk mode pengembangan/uji...');
    sharedReplSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    logger.log(`MongoMemoryReplSet siap: ${sharedReplSet.getUri()}`);
  }
  return sharedReplSet.getUri('smart_sedekah');
}

export async function stopMemoryReplSet(): Promise<void> {
  if (sharedPersistentServer) {
    await sharedPersistentServer.stop({ doCleanup: false });
    sharedPersistentServer = null;
  }
  if (sharedReplSet) {
    await sharedReplSet.stop({ doCleanup: true });
    sharedReplSet = null;
  }
}
