import { createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { capturePaginatedDocumentPages } from '../components/ui/StandardDocumentPreview';
import { printPreviewPages } from './printPreview';
import { SkSystemProvider } from '../hooks/useSkSystem';
import { requestPdfSaveDestination, saveBlobToDevice } from './savePdfToDevice';

export interface SavedRecordOutputOptions {
  content: ReactNode;
  action: 'print' | 'download';
  fileName: string;
  pageWidthMm: number;
  pageHeightMm: number;
  orientation?: 'portrait' | 'landscape';
  marginMm?: number;
  onComplete?: () => Promise<void> | void;
}

function collectRenderedPreviewImages(host: HTMLElement): string[] {
  return Array.from(
    host.querySelectorAll<HTMLImageElement>('img[data-sk-preview-page-image="true"]')
  )
    .sort((a, b) => Number(a.dataset.skPreviewPageIndex) - Number(b.dataset.skPreviewPageIndex))
    .map((image) => image.currentSrc || image.src)
    .filter((src) => src.startsWith('data:image/'));
}

function waitForRenderedPreviewImages(host: HTMLElement, timeoutMs = 45000): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let observer: MutationObserver | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const finish = (error?: Error, pages: string[] = []) => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      if (timeout) clearTimeout(timeout);
      if (error) reject(error);
      else resolve(pages);
    };

    const inspect = () => {
      const preview = host.querySelector<HTMLElement>(
        '[data-sk-standard-preview="true"], [data-sk-preview-pages="true"]'
      );
      if (!preview) {
        finish(new Error('The saved document preview component did not mount.'));
        return;
      }
      const ready = preview.dataset.skPreviewReady === 'true';
      const pages = collectRenderedPreviewImages(host);
      if (ready && pages.length > 0) finish(undefined, pages);
    };

    inspect();
    if (settled) return;
    observer = new MutationObserver(inspect);
    observer.observe(host, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-sk-preview-ready', 'src'],
    });
    timeout = setTimeout(
      () => finish(new Error('Document pagination is taking too long. Retry after the preview has finished loading.')),
      timeoutMs
    );
  });
}

async function waitForImages(pages: string[]): Promise<void> {
  await Promise.all(
    pages.map(async (src) => {
      const image = new Image();
      image.src = src;
      if (typeof image.decode === 'function') {
        await image.decode().catch(() => undefined);
      } else if (!image.complete) {
        await new Promise<void>((resolve) => {
          image.onload = () => resolve();
          image.onerror = () => resolve();
        });
      }
    })
  );
}

export async function downloadPreviewPagesAsPdf(
  pages: string[],
  pageWidthMm: number,
  pageHeightMm: number,
  orientation: 'portrait' | 'landscape',
  fileName: string,
  destination?: Awaited<ReturnType<typeof requestPdfSaveDestination>>
): Promise<boolean> {
  const saveDestination = destination ?? await requestPdfSaveDestination(fileName);
  if (saveDestination.kind === 'cancelled') return false;

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    unit: 'mm',
    format: [pageWidthMm, pageHeightMm],
    orientation,
    compress: true,
  });
  pages.forEach((page, index) => {
    if (index > 0) pdf.addPage([pageWidthMm, pageHeightMm], orientation);
    pdf.addImage(page, 'PNG', 0, 0, pageWidthMm, pageHeightMm, undefined, 'FAST');
  });
  return saveBlobToDevice(pdf.output('blob'), fileName, saveDestination);
}

/**
 * Uses the exact image pages rendered by the document preview. Raw-paper
 * renderers are captured once through the same shared page-break engine.
 */
export async function outputSavedRecord(options: SavedRecordOutputOptions): Promise<void> {
  const {
    content,
    action,
    fileName,
    pageWidthMm,
    pageHeightMm,
    orientation = pageWidthMm > pageHeightMm ? 'landscape' : 'portrait',
    marginMm = 12,
    onComplete,
  } = options;

  if (!(pageWidthMm > 0) || !(pageHeightMm > 0)) {
    throw new Error('The selected paper dimensions are invalid.');
  }

  // Request the destination before any async DOM capture so browsers that
  // require a user gesture can show Save As reliably.
  const saveDestination = action === 'download'
    ? await requestPdfSaveDestination(fileName)
    : null;
  if (saveDestination?.kind === 'cancelled') return;

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.dataset.skSavedRecordOutputHost = 'true';
  Object.assign(host.style, {
    position: 'fixed',
    left: '-100000px',
    top: '0',
    zIndex: '-1',
    width: `${pageWidthMm}mm`,
    maxWidth: `${pageWidthMm}mm`,
    opacity: '1',
    visibility: 'visible',
    pointerEvents: 'none',
    background: '#ffffff',
    overflow: 'visible',
  });
  document.body.appendChild(host);

  const root = createRoot(host);
  let contentRoot: HTMLDivElement | null = null;

  try {
    flushSync(() => {
      root.render(
        createElement(
          SkSystemProvider,
          { enableRealtime: false, children: createElement(
            'div',
            {
              ref: (node: HTMLDivElement | null) => { contentRoot = node; },
              style: {
                width: `${pageWidthMm}mm`,
                minHeight: `${pageHeightMm}mm`,
                margin: 0,
                padding: 0,
                boxSizing: 'border-box',
                background: '#ffffff',
              },
            },
            content
          ) },
        )
      );
    });

    if (!contentRoot) throw new Error('Could not mount the saved document for output.');
    await (document.fonts?.ready ?? Promise.resolve());
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    const hasStandardRenderer = Boolean(
      host.querySelector('[data-sk-standard-preview="true"], [data-sk-preview-pages="true"]')
    );
    const pages = hasStandardRenderer
      ? await waitForRenderedPreviewImages(host)
      : await capturePaginatedDocumentPages(contentRoot, pageWidthMm, pageHeightMm, marginMm);

    if (!pages.length) throw new Error('No document pages were generated.');
    await waitForImages(pages);

    if (action === 'print') {
      await printPreviewPages({
        pages,
        pageWidthMm,
        pageHeightMm,
        title: fileName,
        afterPrint: () => {
          // The browser reports that the print dialog session has closed.
          // Its API cannot distinguish Print from Cancel.
          window.alert(
            `Print dialog closed successfully. The print request for "${fileName}" was sent to the browser.`
          );
          void Promise.resolve(onComplete?.()).catch((error) =>
            console.error('Could not record the completed print session:', error)
          );
        },
      });
    } else {
      const saved = await downloadPreviewPagesAsPdf(
        pages,
        pageWidthMm,
        pageHeightMm,
        orientation,
        fileName,
        saveDestination!
      );
      if (saved) await onComplete?.();
    }
  } finally {
    try {
      flushSync(() => root.unmount());
    } finally {
      host.remove();
    }
  }
}
