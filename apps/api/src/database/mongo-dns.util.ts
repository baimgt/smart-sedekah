import { Logger } from '@nestjs/common';
import * as dns from 'node:dns';
import { promises as dnsPromises } from 'node:dns';

const logger = new Logger('MongoDns');

/**
 * Memastikan resolusi DNS SRV untuk URI `mongodb+srv://` tetap berhasil
 * walaupun resolver lokal OS menolak kueri SRV (ECONNREFUSED pada beberapa ISP/Windows).
 */
export async function ensureMongoSrvDnsResolvable(
  mongoUri: string,
): Promise<void> {
  if (!mongoUri.startsWith('mongodb+srv://')) return;
  try {
    const hostMatch = mongoUri.match(/^mongodb\+srv:\/\/(?:[^@]+@)?([^/?]+)/);
    const host = hostMatch?.[1];
    if (!host) return;
    await dnsPromises.resolveSrv(`_mongodb._tcp.${host}`);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ECONNREFUSED' || code === 'ETIMEOUT' || code === 'SERVFAIL') {
      logger.warn(
        `DNS lokal menolak kueri SRV MongoDB (${code}); beralih ke resolver publik 1.1.1.1 / 8.8.8.8.`,
      );
      dns.setServers(['1.1.1.1', '8.8.8.8']);
    }
  }
}
