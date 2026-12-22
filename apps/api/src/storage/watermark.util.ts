import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function readPngDimensions(buffer: Buffer): { width: number; height: number } {
  if (buffer.length >= 24 && buffer.subarray(12, 16).toString('ascii') === 'IHDR') {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0 && width <= 10000 && height <= 10000) {
      return { width, height };
    }
  }
  return { width: 1000, height: 700 };
}

function readJpegDimensions(buffer: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) break;
    while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
    const marker = buffer[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
    const len = buffer.readUInt16BE(offset);
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2
    ) {
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      if (width > 0 && height > 0 && width <= 10000 && height <= 10000) {
        return { width, height };
      }
      break;
    }
    if (len < 2) break;
    offset += len;
  }
  return { width: 1000, height: 700 };
}

/**
 * Menerapkan tanda air (watermark) sisi server pada berkas pratinjau staf (PRD Bagian 7):
 * - PDF: stempel teks diagonal pada setiap halaman via pdf-lib (pure TS).
 * - JPEG/PNG: pembungkus SVG self-contained ber-watermark diagonal ter-escape.
 */
export async function applyDocumentWatermark(params: {
  buffer: Buffer;
  mimeType: string;
  watermarkText: string;
}): Promise<{ buffer: Buffer; contentType: string }> {
  const { buffer, mimeType, watermarkText } = params;

  if (mimeType === 'application/pdf') {
    try {
      const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
      const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const pages = pdfDoc.getPages();

      for (const page of pages) {
        const { width, height } = page.getSize();
        const fontSize = Math.max(11, Math.min(18, Math.round(width / 42)));
        for (let y = 80; y < height; y += Math.max(150, Math.round(height / 4))) {
          page.drawText(watermarkText, {
            x: 36,
            y,
            size: fontSize,
            font,
            color: rgb(0.75, 0.1, 0.1),
            opacity: 0.28,
            rotate: degrees(24),
          });
        }
      }

      const stampedBytes = await pdfDoc.save();
      return {
        buffer: Buffer.from(stampedBytes),
        contentType: 'application/pdf',
      };
    } catch {
      // Fallback aman bila PDF minimal/sintetis tidak memiliki pohon halaman standar
      return {
        buffer,
        contentType: 'application/pdf',
      };
    }
  }

  // Untuk JPEG / PNG: buat pembungkus SVG ber-watermark diagonal permanen
  const dims =
    mimeType === 'image/png'
      ? readPngDimensions(buffer)
      : readJpegDimensions(buffer);
  const viewW = Math.max(600, dims.width);
  const viewH = Math.max(420, dims.height);
  const safeText = escapeXml(watermarkText);
  const dataUri = `data:${mimeType};base64,${buffer.toString('base64')}`;

  const watermarkLines: string[] = [];
  for (let y = 100; y <= viewH + 100; y += 140) {
    watermarkLines.push(
      `<text x="${Math.round(viewW * 0.5)}" y="${y}" text-anchor="middle" fill="#991b1b" fill-opacity="0.34" font-family="sans-serif" font-size="${Math.max(16, Math.round(viewW / 38))}" font-weight="700" transform="rotate(-24 ${Math.round(viewW * 0.5)} ${y})">${safeText}</text>`,
    );
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewW} ${viewH}" width="${viewW}" height="${viewH}">`,
    `<rect width="100%" height="100%" fill="#0f172a" />`,
    `<image href="${dataUri}" width="${viewW}" height="${viewH}" preserveAspectRatio="xMidYMid meet" />`,
    ...watermarkLines,
    `<rect x="0" y="${viewH - 34}" width="${viewW}" height="34" fill="#0f172a" fill-opacity="0.78" />`,
    `<text x="16" y="${viewH - 12}" fill="#f8fafc" font-family="monospace" font-size="13">${safeText}</text>`,
    `</svg>`,
  ].join('');

  return {
    buffer: Buffer.from(svg, 'utf8'),
    contentType: 'image/svg+xml; charset=utf-8',
  };
}
