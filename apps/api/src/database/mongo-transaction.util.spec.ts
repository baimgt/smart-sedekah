import type { ClientSession, Connection } from 'mongoose';
import {
  runInMongoTransaction,
  sessionOpt,
} from './mongo-transaction.util';

describe('runInMongoTransaction', () => {
  it('menjalankan transaksi ACID ketika MongoDB adalah Replica Set', async () => {
    const fakeSession = {
      withTransaction: jest.fn(async (cb: () => Promise<void>) => {
        await cb();
      }),
      endSession: jest.fn(async () => undefined),
    } as unknown as ClientSession;

    const fakeConn = {
      getClient: () => ({
        topology: { description: { type: 'ReplicaSetWithPrimary' } },
      }),
      startSession: jest.fn(async () => fakeSession),
    } as unknown as Connection;

    const seenSessions: Array<ClientSession | undefined> = [];
    const out = await runInMongoTransaction(fakeConn, async (s) => {
      seenSessions.push(s);
      expect(sessionOpt(s)).toEqual({ session: fakeSession });
      return 'ok-rs';
    });

    expect(out).toBe('ok-rs');
    expect(seenSessions).toEqual([fakeSession]);
    expect(fakeConn.startSession).toHaveBeenCalledTimes(1);
    expect(fakeSession.endSession).toHaveBeenCalledTimes(1);
  });

  it('otomatis beralih ke mode kompatibel standalone ketika hello.setName kosong', async () => {
    const fakeConn = {
      getClient: () => ({
        topology: { description: { type: 'Single' } },
      }),
      db: {
        admin: () => ({
          command: jest.fn(async () => ({ isWritablePrimary: true })),
        }),
      },
      startSession: jest.fn(),
    } as unknown as Connection;

    const out = await runInMongoTransaction(fakeConn, async (s) => {
      expect(s).toBeUndefined();
      expect(sessionOpt(s)).toEqual({});
      return 'ok-standalone';
    });

    expect(out).toBe('ok-standalone');
    expect(fakeConn.startSession).not.toHaveBeenCalled();
  });

  it('menangkap MongoServerError code 20 dan langsung fallback ke mode standalone', async () => {
    const code20 = Object.assign(
      new Error(
        'Transaction numbers are only allowed on a replica set member or mongos',
      ),
      { code: 20, codeName: 'IllegalOperation' },
    );

    const fakeSession = {
      withTransaction: jest.fn(async () => {
        throw code20;
      }),
      endSession: jest.fn(async () => undefined),
    } as unknown as ClientSession;

    const fakeConn = {
      getClient: () => ({
        topology: { description: { type: 'Unknown' } },
      }),
      startSession: jest.fn(async () => fakeSession),
    } as unknown as Connection;

    const first = await runInMongoTransaction(fakeConn, async (s) =>
      s ? 'tx' : 'fallback-1',
    );
    const second = await runInMongoTransaction(fakeConn, async (s) =>
      s ? 'tx' : 'fallback-2',
    );

    expect(first).toBe('fallback-1');
    expect(second).toBe('fallback-2');
    // Panggilan kedua memakai cache sehingga tidak lagi memanggil startSession
    expect(fakeConn.startSession).toHaveBeenCalledTimes(1);
    expect(fakeSession.endSession).toHaveBeenCalledTimes(1);
  });
});
