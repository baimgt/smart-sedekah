import {
  computeMidtransSignatureKey,
  parseMidtransAmountToIdr,
  verifyMidtransSignatureKey,
} from './midtrans.util';

describe('Midtrans Signature & Amount Parser (PRD 5.1 & 6.3)', () => {
  it('memvalidasi signature_key SHA-512 memakai representasi gross_amount asli', () => {
    const serverKey = 'SB-Mid-server-secret-test-key';
    const sig = computeMidtransSignatureKey({
      orderId: 'SS-ORD-20261223-ABC12',
      statusCode: '200',
      grossAmount: '25000.00',
      serverKey,
    });

    expect(
      verifyMidtransSignatureKey({
        orderId: 'SS-ORD-20261223-ABC12',
        statusCode: '200',
        grossAmount: '25000.00',
        signatureKey: sig,
        serverKey,
      }),
    ).toBe(true);

    // Mengubah format string gross_amount ("25000" vs "25000.00") harus gagal
    expect(
      verifyMidtransSignatureKey({
        orderId: 'SS-ORD-20261223-ABC12',
        statusCode: '200',
        grossAmount: '25000',
        signatureKey: sig,
        serverKey,
      }),
    ).toBe(false);
  });

  it('mengurai nominal Midtrans ke Int64 rupiah bulat dan menolak pecahan non-nol', () => {
    expect(parseMidtransAmountToIdr('25000')).toBe(25000n);
    expect(parseMidtransAmountToIdr('25000.00')).toBe(25000n);
    expect(parseMidtransAmountToIdr('25000.50')).toBeNull();
    expect(parseMidtransAmountToIdr('25.000')).toBeNull();
    expect(parseMidtransAmountToIdr('')).toBeNull();
  });
});
