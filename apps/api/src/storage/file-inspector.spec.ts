import { PDFDocument } from 'pdf-lib';
import {
  FileInspectionError,
  inspectUploadedFile,
} from './file-inspector.util';
import { applyDocumentWatermark } from './watermark.util';

function makeMinimalJpegWithExif(): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  // APP1 EXIF segment containing fake GPS coordinates
  const exifPayload = Buffer.from('Exif\0\0GPS_LAT=-6.200000_LON=106.816666', 'ascii');
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);

  // Minimal SOF0 frame header (100x80)
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x50, 0x00, 0x64, 0x01, 0x01, 0x11, 0x00,
  ]);
  // Minimal SOS + dummy scan data + EOI
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0xd9,
  ]);
  return Buffer.concat([soi, app1, sof0, sos]);
}

function makeMinimalPngWithExifChunk(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); // CRC dummy untuk uji struktur chunk
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(200, 0);
  ihdrData.writeUInt32BE(150, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type RGB

  const ihdr = makeChunk('IHDR', ihdrData);
  const textChunk = makeChunk('tEXt', Buffer.from('Location\0GPS_SECRET_HOME', 'ascii'));
  const idat = makeChunk('IDAT', Buffer.from([0x08, 0xd7, 0x63, 0x00, 0x00]));
  const iend = makeChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdr, textChunk, idat, iend]);
}

describe('File Inspector & Watermark Utility (PRD Bagian 7)', () => {
  it('menerima PDF valid, menolak PDF terkunci (/Encrypt) dan PDF rusak', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([400, 300]);
    const validPdf = Buffer.from(await pdfDoc.save());

    const inspected = inspectUploadedFile({
      buffer: validPdf,
      fileName: 'proposal.pdf',
      declaredMimeType: 'application/pdf',
      isPublicPhoto: false,
    });
    expect(inspected.detectedMimeType).toBe('application/pdf');
    expect(inspected.checksumSha256).toHaveLength(64);

    // PDF terkunci
    const lockedPdf = Buffer.from(
      '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Encrypt 2 0 R >>\n%%EOF',
      'latin1',
    );
    expect(() =>
      inspectUploadedFile({
        buffer: lockedPdf,
        fileName: 'terkunci.pdf',
        declaredMimeType: 'application/pdf',
        isPublicPhoto: false,
      }),
    ).toThrow(FileInspectionError);

    // PDF terpotong tanpa %%EOF
    const corruptPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Broken >>', 'latin1');
    expect(() =>
      inspectUploadedFile({
        buffer: corruptPdf,
        fileName: 'rusak.pdf',
        declaredMimeType: 'application/pdf',
        isPublicPhoto: false,
      }),
    ).toThrow(FileInspectionError);
  });

  it('menghapus metadata EXIF/GPS pada foto publik JPEG dan chunk metadata pada PNG', () => {
    const jpegWithExif = makeMinimalJpegWithExif();
    expect(jpegWithExif.toString('ascii')).toContain('GPS_LAT');

    const cleanedJpeg = inspectUploadedFile({
      buffer: jpegWithExif,
      fileName: 'foto-publik.jpg',
      declaredMimeType: 'image/jpeg',
      isPublicPhoto: true,
    });
    expect(cleanedJpeg.metadataStripped).toBe(true);
    expect(cleanedJpeg.cleanedBuffer.toString('ascii')).not.toContain('GPS_LAT');

    const pngWithText = makeMinimalPngWithExifChunk();
    expect(pngWithText.toString('ascii')).toContain('GPS_SECRET_HOME');

    const cleanedPng = inspectUploadedFile({
      buffer: pngWithText,
      fileName: 'foto-publik.png',
      declaredMimeType: 'image/png',
      isPublicPhoto: true,
    });
    expect(cleanedPng.metadataStripped).toBe(true);
    expect(cleanedPng.cleanedBuffer.toString('ascii')).not.toContain(
      'GPS_SECRET_HOME',
    );
  });

  it('menolak ketidakcocokan magic bytes dengan ekstensi/MIME', () => {
    const fakePdf = Buffer.from('MZ_EXECUTABLE_CONTENT_NOT_A_PDF', 'ascii');
    expect(() =>
      inspectUploadedFile({
        buffer: fakePdf,
        fileName: 'surat.pdf',
        declaredMimeType: 'application/pdf',
        isPublicPhoto: false,
      }),
    ).toThrow(FileInspectionError);
  });

  it('menerapkan watermark sisi server pada pratinjau PDF dan gambar', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([500, 400]);
    const validPdf = Buffer.from(await pdfDoc.save());

    const wmPdf = await applyDocumentWatermark({
      buffer: validPdf,
      mimeType: 'application/pdf',
      watermarkText: 'RAHASIA | siti.verifier@smartsedekah.local | req-1',
    });
    expect(wmPdf.contentType).toBe('application/pdf');
    expect(wmPdf.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(wmPdf.buffer.length).toBeGreaterThan(validPdf.length);

    const jpeg = makeMinimalJpegWithExif();
    const wmImg = await applyDocumentWatermark({
      buffer: jpeg,
      mimeType: 'image/jpeg',
      watermarkText: 'RAHASIA | maya.admin@smartsedekah.local | req-2',
    });
    expect(wmImg.contentType).toContain('image/svg+xml');
    expect(wmImg.buffer.toString('utf8')).toContain(
      'maya.admin@smartsedekah.local',
    );
  });
});
