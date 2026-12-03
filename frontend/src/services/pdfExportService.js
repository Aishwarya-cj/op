import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as Crypto from 'expo-crypto';
import {
  savePdfExportRecord, markPdfExportRecorded, getPendingPdfExportRecords,
} from '../storage/localDatabase';
import { recordPdfExport } from '../tracking/sessionTracking';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeReferenceCode(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const suffix = Crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return `SHP-${y}${m}${d}-${suffix}`;
}

export function buildConfigurationSummaryHtml({
  product, selectedAccessories, salesperson, referenceCode, generatedAt,
}) {
  const formattedDate = new Date(generatedAt).toLocaleString();
  const accessoriesHtml = selectedAccessories.length > 0
    ? selectedAccessories.map((acc) => `
        <tr>
          <td>${escapeHtml(acc.code || acc.id)}</td>
          <td>${escapeHtml(acc.name)}</td>
          <td style="text-align:right;">1</td>
        </tr>`).join('')
    : `<tr><td colspan="3" style="color:#6B7280;">Standard base configuration — no optional accessories selected.</td></tr>`;

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif; color: #111827; padding: 32px; margin: 0; }
      .header { border-bottom: 3px solid #D90416; padding-bottom: 16px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
      .brand { font-size: 22px; font-weight: 900; letter-spacing: 3px; color: #D90416; }
      .sub { font-size: 12px; color: #4B5563; margin-top: 2px; }
      .doc-title { font-size: 18px; font-weight: 700; text-align: right; }
      .ref { font-size: 12px; color: #6B7280; margin-top: 4px; text-align: right; }
      .section { margin-bottom: 22px; }
      .section-title { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #4B5563; margin-bottom: 8px; }
      .card { border: 1px solid #E5E7EB; border-radius: 8px; padding: 14px; background: #F9FAFB; }
      .grid { width: 100%; border-collapse: collapse; }
      .grid td { padding: 4px 0; font-size: 13px; }
      .label { color: #6B7280; width: 38%; }
      .value { color: #111827; font-weight: 600; }
      table.items { width: 100%; border-collapse: collapse; margin-top: 6px; }
      table.items th { text-align: left; font-size: 12px; color: #4B5563; border-bottom: 1px solid #D1D5DB; padding: 8px 6px; }
      table.items td { font-size: 13px; border-bottom: 1px solid #E5E7EB; padding: 9px 6px; }
      .notice { margin-top: 28px; padding: 12px; border: 1px solid #E5E7EB; border-radius: 6px; font-size: 11px; color: #6B7280; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="header">
      <div>
        <div class="brand">SHARP</div>
        <div class="sub">Digital Product Catalogue</div>
      </div>
      <div>
        <div class="doc-title">Product Configuration Summary</div>
        <div class="ref">Reference: ${escapeHtml(referenceCode)}</div>
        <div class="ref">Generated: ${escapeHtml(formattedDate)}</div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Product</div>
      <div class="card">
        <table class="grid">
          <tr><td class="label">Product Name</td><td class="value">${escapeHtml(product.name)}</td></tr>
          <tr><td class="label">Model Number</td><td class="value">${escapeHtml(product.modelNumber || product.id)}</td></tr>
          <tr><td class="label">Category</td><td class="value">${escapeHtml(product.category || '—')}</td></tr>
        </table>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Selected Accessories</div>
      <table class="items">
        <thead>
          <tr>
            <th>Code</th>
            <th>Accessory</th>
            <th style="text-align:right;">Qty</th>
          </tr>
        </thead>
        <tbody>
          ${accessoriesHtml}
        </tbody>
      </table>
    </div>

    <div class="section">
      <div class="section-title">Prepared By</div>
      <div class="card">
        <table class="grid">
          <tr><td class="label">Salesperson</td><td class="value">${escapeHtml(salesperson.name)}</td></tr>
          <tr><td class="label">Email</td><td class="value">${escapeHtml(salesperson.email || '—')}</td></tr>
          <tr><td class="label">Country</td><td class="value">${escapeHtml(salesperson.country)}</td></tr>
          <tr><td class="label">Subsidiary</td><td class="value">${escapeHtml(salesperson.subsidiary)}</td></tr>
        </table>
      </div>
    </div>

    <div class="notice">
      This document is a non-binding product configuration summary generated from the Sharp Digital Product Catalogue.
      Pricing, taxes, and commercial terms are not included because authoritative pricing is not configured in this catalogue build.
    </div>
  </body>
</html>`;
}

// Generates an actual PDF file, persists the durable export record BEFORE
// recording analytics so a crash cannot cause regeneration or double-counting,
// and records pdf_exported only after confirmed file creation.
export async function generateConfigurationPdf({ product, selectedAccessories, salesperson }) {
  const exportId = Crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const referenceCode = makeReferenceCode(new Date(createdAt));
  const html = buildConfigurationSummaryHtml({
    product, selectedAccessories, salesperson, referenceCode, generatedAt: createdAt,
  });

  // 1. Actual PDF generation. If this throws or cancels, NO pdf_exported event is recorded.
  const printed = await Print.printToFileAsync({ html });
  if (!printed?.uri) {
    throw new Error('PDF file was not created.');
  }

  // 2. Persist durable export record with analytics_recorded = 0.
  await savePdfExportRecord({
    exportId,
    userId: salesperson.user_id,
    productId: product.id,
    productName: product.name,
    accessories: selectedAccessories.map((a) => ({ id: a.id, name: a.name })),
    referenceCode,
    fileUri: printed.uri,
    createdAt,
  });

  // 3. Record analytics using the stable exportId. If this fails, the durable record
  //    stays pending (analytics_recorded = 0) and reconcilePendingPdfAnalytics() retries
  //    with the SAME exportId without regenerating the PDF or double-counting.
  let analyticsRecorded = false;
  try {
    await recordPdfExport(product.id, exportId);
    await markPdfExportRecorded(exportId);
    analyticsRecorded = true;
  } catch {
    analyticsRecorded = false;
  }

  return {
    exportId,
    referenceCode,
    fileUri: printed.uri,
    createdAt,
    analyticsRecorded,
  };
}

export async function sharePdfFile(fileUri, referenceCode) {
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    return { shared: false, reason: 'Sharing is not available on this device.' };
  }
  await Sharing.shareAsync(fileUri, {
    mimeType: 'application/pdf',
    UTI: '.pdf',
    dialogTitle: `Configuration Summary ${referenceCode || ''}`.trim(),
  });
  return { shared: true };
}

export async function reconcilePendingPdfAnalytics(userId) {
  if (!userId) return 0;
  const pending = await getPendingPdfExportRecords(userId);
  let reconciled = 0;
  for (const row of pending) {
    try {
      await recordPdfExport(row.product_id, row.export_id);
      await markPdfExportRecorded(row.export_id);
      reconciled += 1;
    } catch {
      // Leave analytics_recorded = 0 for the next reconciliation opportunity.
    }
  }
  return reconciled;
}
