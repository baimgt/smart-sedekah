import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  formatIdrDisplay,
  type DonationReceiptDto,
} from '@smart-sedekah/shared';

export async function generateDonationReceiptPdf(
  receipt: DonationReceiptDto,
): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]); // A4
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  let y = 790;
  const left = 52;

  const drawHeading = (text: string, size = 18) => {
    page.drawText(text, {
      x: left,
      y,
      size,
      font: fontBold,
      color: rgb(0.04, 0.43, 0.31),
    });
    y -= size + 10;
  };

  const drawRow = (label: string, value: string) => {
    page.drawText(label, {
      x: left,
      y,
      size: 10.5,
      font: fontBold,
      color: rgb(0.2, 0.25, 0.33),
    });
    page.drawText(value.slice(0, 75), {
      x: 215,
      y,
      size: 10.5,
      font: fontRegular,
      color: rgb(0.06, 0.09, 0.16),
    });
    y -= 20;
  };

  drawHeading('SMART SEDEKAH — BUKTI DONASI RESMI', 16);
  page.drawText(
    'Diterbitkan setelah konfirmasi settlement terverifikasi server Midtrans.',
    {
      x: left,
      y,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.35, 0.4, 0.48),
    },
  );
  y -= 26;

  drawRow('Nomor Bukti', receipt.receiptNumber);
  drawRow('Order ID', receipt.orderId);
  drawRow('Transaction ID', receipt.transactionId || '-');
  drawRow('Status Transaksi', receipt.status);
  drawRow('Waktu Settlement (UTC)', receipt.settledAt);
  drawRow('Waktu Terbit Bukti', receipt.issuedAt);
  y -= 8;

  drawRow('Kampanye', receipt.campaignTitle);
  drawRow('Penyelenggara', receipt.organizerDisplayName);
  drawRow(
    'Donatur',
    receipt.anonymous ? 'Hamba Allah (Anonim)' : receipt.donorDisplayName,
  );
  drawRow('Kanal Pembayaran', receipt.method || '-');
  y -= 8;

  drawRow('Pokok Donasi', formatIdrDisplay(receipt.amountIdr));
  drawRow('Biaya Donatur', formatIdrDisplay(receipt.feeIdr));
  drawRow('Total Dibayar', formatIdrDisplay(receipt.grossIdr));
  drawRow('Total Pengembalian', formatIdrDisplay(receipt.refundedIdr));
  drawRow('Pokok Donasi Bersih', formatIdrDisplay(receipt.netPrincipalIdr));

  if (receipt.corrections.length > 0) {
    y -= 14;
    drawHeading('Catatan Koreksi / Pengembalian Dana', 12);
    for (const corr of receipt.corrections) {
      if (y < 90) break;
      page.drawText(
        `- [${corr.recordedAt}] ${corr.type}: ${formatIdrDisplay(corr.amountIdr)} — ${corr.reason}`.slice(
          0,
          95,
        ),
        {
          x: left,
          y,
          size: 9.5,
          font: fontRegular,
          color: rgb(0.6, 0.1, 0.1),
        },
      );
      y -= 16;
    }
  }

  page.drawText(
    'Dokumen ini sah secara elektronik dan dapat diverifikasi melalui riwayat akun Smart Sedekah.',
    {
      x: left,
      y: 48,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.56),
    },
  );

  return Buffer.from(await pdfDoc.save());
}
