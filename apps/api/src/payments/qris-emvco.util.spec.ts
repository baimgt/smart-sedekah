import {
  buildDynamicQrisPayload,
  computeEmvCrc16Ccitt,
  renderQrisPngDataUrl,
  renderQrisSvg,
  verifyQrisCrc,
} from './qris-emvco.util';

// Contoh QRIS statis sintetis berstruktur EMVCo valid (Tag 00, 01=11, 52, 53=360, 58=ID, 59, 60, 63)
function makeSyntheticStaticQris(): string {
  const body =
    '000201' +
    '010211' +
    '52045499' +
    '5303360' +
    '5802ID' +
    '5913SMART SEDEKAH' +
    '6007JAKARTA' +
    '6304';
  return body + computeEmvCrc16Ccitt(body);
}

describe('qris-emvco.util', () => {
  it('menyuntikkan nominal Tag 54, mengubah Tag 01 ke dinamis (12), dan menghasilkan CRC16-CCITT valid', () => {
    const staticQris = makeSyntheticStaticQris();
    expect(verifyQrisCrc(staticQris)).toBe(true);

    const dynamic = buildDynamicQrisPayload(staticQris, 50137n);
    expect(dynamic).toContain('010212');
    expect(dynamic).toContain('540550137');
    expect(verifyQrisCrc(dynamic)).toBe(true);
  });

  it('menolak QRIS statis rusak atau nominal <= 0', () => {
    expect(() => buildDynamicQrisPayload('INVALID_QRIS', 10000n)).toThrow();
    expect(() =>
      buildDynamicQrisPayload(makeSyntheticStaticQris(), 0n),
    ).toThrow();
  });

  it('merender payload QRIS menjadi SVG dan PNG Data URL yang dapat dipindai', async () => {
    const dynamic = buildDynamicQrisPayload(makeSyntheticStaticQris(), 25000n);
    const svg = await renderQrisSvg(dynamic);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');

    const pngDataUrl = await renderQrisPngDataUrl(dynamic);
    expect(pngDataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });
});
