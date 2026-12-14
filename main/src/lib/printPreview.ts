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
 * NOTE: Browsers expose no print-success / print-cancel result: `afterprint`
 * fires both after a job is submitted and when the dialog is cancelled. So
 * once the dialog closes we ask the user to confirm, and `afterPrint` (used by
 * the callers to increment the print counter) only runs when they confirm.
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

  // Use a hidden same-page iframe instead of window.open so printing does not
  // leave an extra about:blank/PDF tab behind.
  const printFrame = document.createElement('iframe');
  printFrame.setAttribute('title', 'SK Desk print document');
  printFrame.setAttribute('aria-hidden', 'true');
  Object.assign(printFrame.style, {
    position: 'fixed', left: '0', bottom: '0', width: '1px', height: '1px',
    border: '0', opacity: '0', pointerEvents: 'none',
  });
  document.body.appendChild(printFrame);
  const printWindow = printFrame.contentWindow;
  const printDocument = printFrame.contentDocument;
  if (!printWindow || !printDocument) {
    printFrame.remove();
    throw new Error('The browser could not prepare the document for printing.');
  }

  let finished = false;
  let timeoutId: number | undefined;
  let parentAfterPrint: (() => void) | null = null;
  let resolveFinished: (() => void) | null = null;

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
    if (parentAfterPrint) window.removeEventListener('afterprint', parentAfterPrint);
    let printed = false;
    try {
      printed = window.confirm(
        'Does the printing successful?'
      );
    } catch {
      printed = false;
    }
    try {
      if (printed) afterPrint?.();
    } finally {
      window.setTimeout(() => {
        printFrame.remove();
      }, 200);
    }
  };

  const printFinished = new Promise<void>((resolve, reject) => {
    printWindow.addEventListener('afterprint', () => {
      complete();
      resolve();
    }, { once: true });
    // Some browsers fire afterprint on the top window instead of the iframe.
    parentAfterPrint = () => {
      complete();
      resolve();
    };
    window.addEventListener('afterprint', parentAfterPrint, { once: true });
    resolveFinished = resolve;

    timeoutId = window.setTimeout(() => {
      if (finished) return;
      finished = true;
      printFrame.remove();
      reject(new Error('The print window did not report that its print preview was closed.'));
    }, 10 * 60 * 1000);
  });

  try {
    printDocument.open();
    printDocument.write(html);
    printDocument.close();

    await waitForPrintImages(printWindow);
    await (printDocument.fonts?.ready ?? Promise.resolve());

    printWindow.focus();
    onPrint?.();
    // Invoke the native dialog from the iframe without opening another tab.
    const printStartedAt = Date.now();
    printWindow.print();
    // Desktop browsers block inside print() until the dialog closes. If
    // afterprint never arrived, treat that blocking return as "dialog closed".
    if (Date.now() - printStartedAt > 300) {
      window.setTimeout(() => {
        if (finished) return;
        complete();
        resolveFinished?.();
      }, 600);
    }

    await printFinished;
  } catch (error) {
    if (!finished) {
      finished = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      printFrame.remove();
    }
    throw error;
  }
}
