import { capturePaginatedDocumentPages } from '../components/ui/StandardDocumentPreview';

export interface PrintPreviewPagesOptions {
  pages?: string[];
  sourceElement?: HTMLElement | null;
  pageWidthMm: number;
  pageHeightMm: number;
  onPrint?: () => void;
  afterPrint?: () => void;
  title?: string;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

async function waitForPrintImages(printWindow: Window): Promise<void> {
  const images = Array.from(printWindow.document.images);
  await Promise.all(
    images.map(async (image) => {
      if (typeof image.decode === 'function') {
        await image.decode();
        return;
      }
      if (image.complete && image.naturalWidth > 0) return;
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('A document page image could not be loaded for printing.'));
      });
    })
  );
}

/**
 * Prints the exact rasterized page images shown in StandardDocumentPreview.
 * One image equals one physical sheet, so browser pagination cannot split rows
 * or add a nearly-empty extra page.
 *
 * NOTE: Browser afterprint fires both after a print job is submitted and when
 * the print preview is simply closed/cancelled. The web platform exposes no
 * print-success / print-cancel result.
 */
export async function printPreviewPages({
  pages: providedPages,
  sourceElement,
  pageWidthMm,
  pageHeightMm,
  onPrint,
  afterPrint,
  title = 'SK Desk Document',
}: PrintPreviewPagesOptions): Promise<void> {
  if (!(pageWidthMm > 0) || !(pageHeightMm > 0)) {
    throw new Error('The selected paper dimensions are invalid.');
  }

  const pages = providedPages?.filter(Boolean) ??
    (sourceElement
      ? await capturePaginatedDocumentPages(sourceElement, pageWidthMm, pageHeightMm, 10)
      : []);

  if (!pages.length) {
    throw new Error('No preview pages are available. Wait for the document preview to finish rendering.');
  }

  // Open the print window synchronously from the user's button click to avoid
  // popup-blocker rejection after asynchronous work.
  const printWindow = window.open('', '_blank', 'width=1100,height=850');
  if (!printWindow) {
    throw new Error('The browser blocked the print window. Allow pop-ups for this SK Desk site and try again.');
  }

  let finished = false;
  let timeoutId: number | undefined;

  const pageMarkup = pages.map((page, index) => `
    <section class="print-page" aria-label="Page ${index + 1}">
      <img src="${escapeAttribute(page)}" alt="Document page ${index + 1}" />
    </section>
  `).join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeAttribute(title)}</title>
  <style>
    @page {
      size: ${pageWidthMm}mm ${pageHeightMm}mm;
      margin: 0;
    }
    html, body {
      width: ${pageWidthMm}mm;
      margin: 0 !important;
      padding: 0 !important;
      background: #fff !important;
      color: #000;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body { display: block; }
    .print-page {
      position: relative;
      display: block;
      width: ${pageWidthMm}mm;
      height: ${pageHeightMm}mm;
      min-width: ${pageWidthMm}mm;
      min-height: ${pageHeightMm}mm;
      max-width: ${pageWidthMm}mm;
      max-height: ${pageHeightMm}mm;
      margin: 0;
      padding: 0;
      overflow: hidden;
      background: #fff;
      page-break-after: always;
      break-after: page;
    }
    .print-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .print-page img {
      display: block;
      width: ${pageWidthMm}mm;
      height: ${pageHeightMm}mm;
      max-width: none;
      object-fit: fill;
      margin: 0;
      padding: 0;
    }
    @media screen {
      body { background: #e5e7eb !important; }
      .print-page { margin: 12px auto; box-shadow: 0 1px 6px rgba(0,0,0,.18); }
    }
  </style>
</head>
<body>${pageMarkup}</body>
</html>`;

  const complete = () => {
    if (finished) return;
    finished = true;
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    try {
      afterPrint?.();
    } finally {
      window.setTimeout(() => {
        try { printWindow.close(); } catch { /* browser may already close it */ }
      }, 200);
    }
  };

  const printFinished = new Promise<void>((resolve, reject) => {
    printWindow.addEventListener('afterprint', () => {
      complete();
      resolve();
    }, { once: true });

    timeoutId = window.setTimeout(() => {
      if (finished) return;
      finished = true;
      try { printWindow.close(); } catch { /* ignore */ }
      reject(new Error('The print window did not report that its print preview was closed.'));
    }, 10 * 60 * 1000);
  });

  try {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();

    await waitForPrintImages(printWindow);
    await (printWindow.document.fonts?.ready ?? Promise.resolve());

    printWindow.focus();
    onPrint?.();
    // The window was opened synchronously from the user interaction; the
    // loaded raster pages are now ready for the native print dialog.
    printWindow.print();

    await printFinished;
  } catch (error) {
    if (!finished) {
      finished = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      try { printWindow.close(); } catch { /* ignore */ }
    }
    throw error;
  }
}
