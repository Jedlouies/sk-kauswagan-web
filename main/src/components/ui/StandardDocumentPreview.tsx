import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useDragToPan } from '../../hooks/useDragToPan';
import { useWheelScrollOutsidePreview } from '../../hooks/useWheelScrollOutsidePreview';
import { inlineStylesIntoClone } from '../../lib/captureStyles';

export interface StandardDocumentPreviewProps {
  children: ReactNode;
  /** Physical paper width in millimeters, after orientation is applied. */
  paperWidthMm: number;
  /** Physical paper height in millimeters, after orientation is applied. */
  paperHeightMm: number;
  /** Printable content margin applied consistently to every page. */
  marginMm?: number;
  className?: string;
  /** Show zoom controls for previews that need them. */
  showZoom?: boolean;
  /** Optional controlled zoom, allowing toolbar controls outside the preview component. */
  zoom?: number;
  onZoomChange?: (nextZoom: number) => void;
  /** Explicit content version; avoids restarting capture on every parent render. */
  refreshKey?: string | number;
  /** Receives the exact rasterized pages currently shown in the preview. */
  onPagesChange?: (pages: string[]) => void;
  /** Captures a saved database record inside one physical sheet, matching the original form preview. */
  fixedPage?: boolean;
  /** Optional capture scale used by saved-record preview callers. */
  renderScale?: number;
  /** Optional externally controlled page index. */
  activePage?: number;
  onActivePageChange?: (nextPage: number) => void;
}

function findSafePageCutForPreview(
  canvas: HTMLCanvasElement,
  readbackContext: CanvasRenderingContext2D | null,
  startY: number,
  pageHeightPx: number,
  hints?: DocumentPageBreakHints
): number {
  const targetY = Math.min(startY + pageHeightPx, canvas.height);
  if (targetY >= canvas.height) return targetY;

  // If a compact card/table begins on this page but would cross its bottom,
  // end the page before that block so it starts intact on the next page.
  // Keep a bordered note/card together even when it begins near the top
  // of this page slice. Cutting through it is worse than leaving extra white
  // space at the bottom of the previous page.
  const crossingBlock = hints?.keepTogether
    .filter((block) =>
      block.top > startY + 1 &&
      block.top < targetY &&
      block.bottom > targetY
    )
    .sort((a, b) => a.top - b.top)[0];
  if (crossingBlock) return crossingBlock.top;

  const minProgress = Math.max(24, Math.floor(pageHeightPx * 0.18));

  // For long tables, choose the last complete row boundary before the page
  // edge. The row and all its cells move together to the following page.
  const safeRowCut = hints?.safeCuts
    .filter((cut) => cut >= startY + minProgress && cut <= targetY)
    .sort((a, b) => b - a)[0];
  if (safeRowCut !== undefined) return safeRowCut;

  if (!readbackContext) return targetY;

  const searchStart = Math.max(
    startY + Math.floor(pageHeightPx * 0.55),
    startY + 1
  );
  const sampleStep = 5;
  const maxInkSamples = Math.max(
    24,
    Math.ceil(((canvas.width - 4) / sampleStep) * 0.12)
  );

  let blankRunStart = -1;
  let bestCut = targetY;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let row = searchStart; row < targetY - 1; row += 1) {
    let pixels: Uint8ClampedArray;
    try {
      readbackContext.clearRect(0, 0, canvas.width, 1);
      readbackContext.drawImage(
        canvas,
        0, row, canvas.width, 1,
        0, 0, canvas.width, 1
      );
      pixels = readbackContext.getImageData(0, 0, canvas.width, 1).data;
    } catch {
      // A cross-origin asset may taint the canvas; use the physical page boundary.
      return targetY;
    }

    let inkSamples = 0;
    for (let x = 2; x < canvas.width - 2; x += sampleStep) {
      const offset = x * 4;
      if (
        pixels[offset] < 238 ||
        pixels[offset + 1] < 238 ||
        pixels[offset + 2] < 238
      ) {
        inkSamples += 1;
        if (inkSamples > maxInkSamples) break;
      }
    }

    const isWhitespaceRow = inkSamples <= maxInkSamples;
    if (isWhitespaceRow && blankRunStart < 0) blankRunStart = row;

    if (!isWhitespaceRow && blankRunStart >= 0) {
      const runEnd = row - 1;
      if (runEnd - blankRunStart + 1 >= 4) {
        const candidate = Math.floor((blankRunStart + runEnd) / 2);
        const distance = targetY - candidate;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestCut = candidate;
        }
      }
      blankRunStart = -1;
    }
  }

  if (blankRunStart >= 0 && targetY - 2 - blankRunStart + 1 >= 4) {
    const candidate = Math.floor((blankRunStart + targetY - 2) / 2);
    if (targetY - candidate < bestDistance) bestCut = candidate;
  }

  return bestCut;
}

/**
 * DOM-derived pagination hints. `keepTogether` ranges represent cards/boxes
 * that fit on one page and should be moved intact when they straddle a boundary.
 * `safeCuts` are table-row bottoms where a long table may continue.
 */
export interface DocumentPageBreakHints {
  safeCuts: number[];
  keepTogether: Array<{ top: number; bottom: number }>;
}

export function collectDocumentPageBreakHints(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  pageWidthMm: number,
  pageHeightMm: number,
  marginMm = 12
): DocumentPageBreakHints {
  const rootRect = root.getBoundingClientRect();
  if (!rootRect.width || !canvas.width) {
    return { safeCuts: [], keepTogether: [] };
  }

  const scale = canvas.width / rootRect.width;
  const pageHeightPx = Math.round((canvas.width * pageHeightMm) / pageWidthMm);
  const marginPx = Math.round((canvas.width * marginMm) / pageWidthMm);
  const usableHeightPx = Math.max(1, pageHeightPx - marginPx * 2);
  const safeCuts = new Set<number>();
  const keepTogether: Array<{ top: number; bottom: number }> = [];

  const yOf = (element: Element, edge: 'top' | 'bottom') => {
    const rect = element.getBoundingClientRect();
    return Math.round(((edge === 'top' ? rect.top : rect.bottom) - rootRect.top) * scale);
  };

  // A table row is the smallest safe continuation unit. The paginator will
  // move the complete row to the next page rather than cutting through cells.
  root.querySelectorAll<HTMLTableRowElement>('tr').forEach((row) => {
    const bottom = yOf(row, 'bottom');
    if (bottom > 0 && bottom < canvas.height) safeCuts.add(bottom);
  });

  // Keep compact tables and visually distinct cards/boxes together. If a box
  // is taller than a page, its inner table rows remain eligible break points.
  const candidates = root.querySelectorAll<HTMLElement>(
    'table, [data-sk-page-break="avoid"], [data-page-break="avoid"], .sk-page-break-avoid, .sk-document-card, .sk-document-box, .sk-card'
  );

  candidates.forEach((element) => {
    const rect = element.getBoundingClientRect();
    const height = rect.height * scale;
    if (!height || height > usableHeightPx) return;

    const style = window.getComputedStyle(element);
    const className = typeof element.className === 'string' ? element.className : '';
    const hasBoxStyle =
      /(?:^|\s)(?:rounded(?:-[^\s]+)?|shadow(?:-[^\s]+)?|border(?:\s|$)|card|panel|box)(?:\s|$)/i.test(className) ||
      style.borderTopStyle !== 'none' ||
      style.borderRightStyle !== 'none' ||
      style.borderBottomStyle !== 'none' ||
      style.borderLeftStyle !== 'none' ||
      style.borderRadius !== '0px' ||
      style.boxShadow !== 'none' ||
      (
        style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        style.backgroundColor !== 'transparent' &&
        (
          parseFloat(style.paddingTop) > 0 ||
          parseFloat(style.paddingRight) > 0 ||
          parseFloat(style.paddingBottom) > 0 ||
          parseFloat(style.paddingLeft) > 0
        )
      );

    const explicitlyAvoid =
      element.getAttribute('data-sk-page-break') === 'avoid' ||
      element.getAttribute('data-page-break') === 'avoid' ||
      element.classList.contains('sk-page-break-avoid') ||
      element.classList.contains('sk-document-box');

    if (element.tagName.toLowerCase() !== 'table' && !explicitlyAvoid && !hasBoxStyle) {
      return;
    }

    const top = yOf(element, 'top');
    const bottom = yOf(element, 'bottom');
    if (bottom > top && top >= 0 && bottom <= canvas.height) {
      keepTogether.push({ top, bottom });
    }
  });

  return {
    safeCuts: Array.from(safeCuts).sort((a, b) => a - b),
    keepTogether: keepTogether.sort((a, b) => a.top - b.top),
  };
}

/**
 * Shared pagination engine for every SK Desk paper preview and PDF export.
 * Each output canvas has the exact physical paper aspect ratio. Continuation
 * pages get a new top margin, and all pages reserve a bottom margin.
 */
export function paginateCanvasWithMargins(
  canvas: HTMLCanvasElement,
  pageWidthMm: number,
  pageHeightMm: number,
  marginMm = 12,
  hints?: DocumentPageBreakHints
): HTMLCanvasElement[] {
  const pageHeightPx = Math.max(
    1,
    Math.round((canvas.width * pageHeightMm) / pageWidthMm)
  );

  const createPageCanvas = () => {
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = canvas.width;
    pageCanvas.height = pageHeightPx;
    const context = pageCanvas.getContext('2d');
    if (!context) throw new Error('Canvas not supported.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
    return { pageCanvas, context };
  };

  if (canvas.height <= pageHeightPx) {
    const { pageCanvas, context } = createPageCanvas();
    const drawHeight = Math.min(canvas.height, pageHeightPx);
    context.drawImage(
      canvas,
      0,
      0,
      canvas.width,
      drawHeight,
      0,
      0,
      canvas.width,
      drawHeight
    );
    return [pageCanvas];
  }

  const marginPx = Math.max(
    1,
    Math.round((canvas.width * marginMm) / pageWidthMm)
  );
  // Use a dedicated one-row readback canvas so repeated getImageData calls
  // opt into willReadFrequently without duplicating the entire document bitmap.
  const readbackCanvas = document.createElement('canvas');
  readbackCanvas.width = canvas.width;
  readbackCanvas.height = 1;
  const readbackContext = readbackCanvas.getContext('2d', {
    willReadFrequently: true,
  });
  const pages: HTMLCanvasElement[] = [];
  let sourceY = 0;

  while (sourceY < canvas.height) {
    const topInsetPx = pages.length === 0 ? 0 : marginPx;
    const bottomInsetPx = marginPx;
    const availableSliceHeight = Math.max(
      1,
      pageHeightPx - topInsetPx - bottomInsetPx
    );
    const remainingHeight = canvas.height - sourceY;
    const sliceHeight =
      remainingHeight <= availableSliceHeight
        ? remainingHeight
        : Math.max(
            1,
            Math.min(
              findSafePageCutForPreview(
                canvas,
                readbackContext,
                sourceY,
                availableSliceHeight,
                hints
              ) - sourceY,
              availableSliceHeight
            )
          );

    const { pageCanvas, context } = createPageCanvas();
    context.drawImage(
      canvas,
      0,
      sourceY,
      canvas.width,
      sliceHeight,
      0,
      topInsetPx,
      canvas.width,
      sliceHeight
    );

    pages.push(pageCanvas);
    sourceY += sliceHeight;
  }

  return pages;
}

/**
 * Capture a document source element and return every generated paper page as a
 * PNG data URL. Used by Cash & Bank for its live preview and PDF export so the
 * feature can share the same pagination engine as StandardDocumentPreview.
 */
export async function capturePaginatedDocumentPages(
  source: HTMLElement,
  paperWidthMm: number,
  paperHeightMm: number,
  marginMm = 12
): Promise<string[]> {
  if (!source || !source.isConnected) {
    throw new Error('The document source is not mounted.');
  }
  if (!(paperWidthMm > 0) || !(paperHeightMm > 0)) {
    throw new Error('The selected paper dimensions are invalid.');
  }

  const { default: html2canvas } = await import('html2canvas-pro');
  const captureHost = document.createElement('div');
  captureHost.style.position = 'fixed';
  captureHost.style.left = '0';
  captureHost.style.top = '0';
  captureHost.style.zIndex = '2147483000';
  captureHost.style.opacity = '0';
  captureHost.style.pointerEvents = 'none';
  captureHost.style.background = '#ffffff';
  captureHost.style.width = `${paperWidthMm}mm`;
  captureHost.style.maxWidth = `${paperWidthMm}mm`;
  captureHost.style.boxSizing = 'border-box';
  captureHost.style.display = 'block';

  const clone = source.cloneNode(true) as HTMLElement;
          clearEmptyCellDashPlaceholders(clone);
  clone.style.position = 'static';
  clone.style.left = 'auto';
  clone.style.top = 'auto';
  clone.style.right = 'auto';
  clone.style.bottom = 'auto';
  clone.style.zIndex = 'auto';
  clone.style.margin = '0';
  clone.style.boxShadow = 'none';
  clone.style.transform = 'none';
  clone.style.visibility = 'visible';
  clone.style.width = `${paperWidthMm}mm`;
  clone.style.minWidth = `${paperWidthMm}mm`;
  clone.style.maxWidth = `${paperWidthMm}mm`;
  clone.style.minHeight = `${paperHeightMm}mm`;
  clone.style.height = 'auto';
  clone.style.overflow = 'visible';
  clone.style.boxSizing = 'border-box';

  clone.querySelectorAll<HTMLElement>('*').forEach((node) => {
    node.style.boxSizing = 'border-box';
  });
  clone.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
    table.style.width = '100%';
    table.style.maxWidth = '100%';
    table.style.tableLayout = 'fixed';
  });
  clone.querySelectorAll<HTMLElement>('th, td').forEach((cell) => {
    cell.style.minWidth = '0';
    cell.style.maxWidth = '100%';
    cell.style.overflowWrap = 'anywhere';
    cell.style.wordBreak = 'break-word';
    cell.style.whiteSpace = 'normal';
  });
  clone.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    img.style.maxWidth = '100%';
    img.style.height = 'auto';
    img.style.objectFit = 'contain';
    img.style.objectPosition = 'top center';
  });
  clone.querySelectorAll<HTMLElement>('p, span, div, li, td, th').forEach((element) => {
    if (element.closest('[data-sk-banner]')) return;
    element.style.maxWidth = '100%';
    element.style.overflowWrap = 'anywhere';
    element.style.wordBreak = 'break-word';
  });

  captureHost.appendChild(clone);
  document.body.appendChild(captureHost);

  try {
    await (document.fonts?.ready ?? Promise.resolve());
    await Promise.all(
      Array.from(clone.querySelectorAll('img')).map((img) => {
        if (img.complete && img.naturalWidth > 0) {
          return typeof img.decode === 'function'
            ? img.decode().catch(() => undefined)
            : Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        });
      })
    );
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => resolve())
      );
    });

    const rect = clone.getBoundingClientRect();
    const width = Math.ceil(rect.width || clone.offsetWidth);
    const height = Math.ceil(Math.max(clone.scrollHeight, rect.height));
    if (!width || !height) {
      throw new Error('The document has no measurable content to capture.');
    }

    const canvas = await html2canvas(clone, {
      scale: Math.min(3, Math.max(2, window.devicePixelRatio || 2)),
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      width,
      height,
      windowWidth: width,
      windowHeight: height,
      onclone: inlineStylesIntoClone,
    });

    const hints = collectDocumentPageBreakHints(
      clone,
      canvas,
      paperWidthMm,
      paperHeightMm,
      marginMm
    );
    return paginateCanvasWithMargins(
      canvas,
      paperWidthMm,
      paperHeightMm,
      marginMm,
      hints
    ).map((page) => page.toDataURL('image/png'));
  } finally {
    captureHost.remove();
  }
}


/**
 * Optional list of edited values. Only the Activity Log / notification document
 * view provides this. When present, matching text is highlighted in the
 * temporary capture copy of the document, so the normal document views, the
 * live editor preview and printed or downloaded files always stay clean.
 */
export const ChangedFieldHighlightContext = createContext<string[] | null>(null);

function normalizeHighlightText(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim().toLowerCase();
  const numeric = collapsed.replace(/[₱,\s]|php/g, '');
  if (numeric && /^-?\d+(\.\d+)?$/.test(numeric)) return String(Number(numeric));
  return collapsed;
}

function highlightChangedValues(root: HTMLElement, values: string[]): void {
  const wanted = Array.from(new Set(values.map(normalizeHighlightText).filter(Boolean)));
  if (!wanted.length) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text;
    const parent = textNode.parentElement;
    if (!parent || parent.closest('[data-sk-banner], script, style')) continue;
    if (textNode.data.trim()) textNodes.push(textNode);
  }

  const markStyle = 'background-color:#fde047;color:inherit;border-radius:2px;';
  for (const textNode of textNodes) {
    const original = textNode.data;
    const normalized = normalizeHighlightText(original);
    let start = -1;
    let end = -1;

    if (wanted.includes(normalized)) {
      start = original.length - original.trimStart().length;
      end = original.trimEnd().length;
    } else {
      // Longer edited text may share one text node with other words.
      const lower = original.toLowerCase();
      for (const value of wanted) {
        if (value.length < 8) continue;
        const index = lower.indexOf(value);
        if (index >= 0) {
          start = index;
          end = index + value.length;
          break;
        }
      }
    }
    if (start < 0 || end <= start) continue;

    const matched = textNode.splitText(start);
    matched.splitText(end - start);
    const mark = document.createElement('mark');
    mark.setAttribute('data-sk-changed', 'true');
    mark.setAttribute('style', markStyle);
    matched.parentNode?.replaceChild(mark, matched);
    mark.appendChild(matched);
  }
}

/** Remove dash-only placeholder values from document table cells before capture.
 * Table borders and actual entered values are preserved.
 */
function clearEmptyCellDashPlaceholders(root: HTMLElement): void {
  root.querySelectorAll<HTMLTableCellElement>('td, th').forEach((cell) => {
    const value = (cell.textContent ?? '').trim();
    if (/^(?:—|–|-|−)+$/u.test(value)) cell.replaceChildren();
  });
}

export function StandardDocumentPreview({
  children,
  paperWidthMm,
  paperHeightMm,
  marginMm = 12,
  className = '',
  showZoom = false,
  zoom: controlledZoom,
  onZoomChange,
  refreshKey,
  onPagesChange,
  fixedPage = false,
  renderScale,
  activePage: controlledActivePage,
  onActivePageChange,
}: StandardDocumentPreviewProps) {
  const sourceRef = useRef<HTMLDivElement | null>(null);
  const changedHighlightValues = useContext(ChangedFieldHighlightContext);
  const [pages, setPages] = useState<string[]>([]);
  const [internalActivePage, setInternalActivePage] = useState(0);
  const activePage = controlledActivePage ?? internalActivePage;
  const setActivePage = (nextValue: number | ((current: number) => number)) => {
    const next = typeof nextValue === 'function' ? nextValue(activePage) : nextValue;
    if (controlledActivePage === undefined) setInternalActivePage(next);
    onActivePageChange?.(next);
  };
  const [internalZoom, setInternalZoom] = useState(100);
  const zoom = controlledZoom ?? internalZoom;
  const setZoom = (updater: number | ((current: number) => number)) => {
    const current = controlledZoom ?? internalZoom;
    const next = typeof updater === 'function' ? updater(current) : updater;
    const bounded = Math.min(200, Math.max(50, next));
    if (controlledZoom === undefined) setInternalZoom(bounded);
    onZoomChange?.(bounded);
  };
  const [previewError, setPreviewError] = useState<string | null>(null);
  const { panHandlers, isDragging } = useDragToPan();
  const previewViewportRef = useWheelScrollOutsidePreview(zoom > 100);

  useEffect(() => {
    const source = sourceRef.current;
    if (!source) return;
    setPages([]);
    setActivePage(0);
    onPagesChange?.([]);

    let timer: ReturnType<typeof window.setTimeout> | undefined;
    let renderSequence = 0;
    let disposed = false;

    const renderPreview = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const thisRender = ++renderSequence;
        let captureHost: HTMLDivElement | null = null;
        let pageBreakHints: DocumentPageBreakHints | undefined;

        try {
          const { default: html2canvas } = await import('html2canvas-pro');

          captureHost = document.createElement('div');
          captureHost.style.position = 'fixed';
          captureHost.style.left = '0';
          captureHost.style.top = '0';
          captureHost.style.zIndex = '2147483000';
          captureHost.style.opacity = '0';
          captureHost.style.pointerEvents = 'none';
          captureHost.style.background = '#ffffff';
          captureHost.style.width = `${paperWidthMm}mm`;
          captureHost.style.maxWidth = `${paperWidthMm}mm`;
          captureHost.style.boxSizing = 'border-box';
          captureHost.style.display = 'block';

          const clone = source.cloneNode(true) as HTMLDivElement;
          clone.style.position = 'static';
          clone.style.left = 'auto';
          clone.style.top = 'auto';
          clone.style.right = 'auto';
          clone.style.bottom = 'auto';
          clone.style.zIndex = 'auto';
          clone.style.margin = '0';
          clone.style.boxShadow = 'none';
          clone.style.transform = 'none';
          clone.style.visibility = 'visible';
          clone.style.width = `${paperWidthMm}mm`;
          clone.style.minWidth = `${paperWidthMm}mm`;
          clone.style.maxWidth = `${paperWidthMm}mm`;
          clone.style.minHeight = `${paperHeightMm}mm`;
          clone.style.height = fixedPage ? `${paperHeightMm}mm` : 'auto';
          clone.style.maxHeight = fixedPage ? `${paperHeightMm}mm` : 'none';
          clone.style.overflow = fixedPage ? 'hidden' : 'visible';
          clone.style.boxSizing = 'border-box';

          clone.querySelectorAll<HTMLElement>('*').forEach((node) => {
            node.style.boxSizing = 'border-box';
          });

          clone.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
            table.style.width = '100%';
            table.style.maxWidth = '100%';
            table.style.tableLayout = 'fixed';
          });

          clone.querySelectorAll<HTMLElement>('th, td').forEach((cell) => {
            cell.style.overflowWrap = 'anywhere';
            cell.style.wordBreak = 'break-word';
          });

          clone.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
            img.style.maxWidth = '100%';
            img.style.height = 'auto';
            img.style.objectFit = 'contain';
            img.style.objectPosition = 'top center';
          });

          clone
            .querySelectorAll<HTMLElement>('p, span, div, li, td, th')
            .forEach((element) => {
              if (element.closest('[data-sk-banner]')) return;
              element.style.maxWidth = '100%';
              element.style.overflowWrap = 'anywhere';
              element.style.wordBreak = 'break-word';
            });

          if (changedHighlightValues?.length) highlightChangedValues(clone, changedHighlightValues);

          captureHost.appendChild(clone);
          document.body.appendChild(captureHost);

          let canvas: HTMLCanvasElement;
          try {
            await (document.fonts?.ready ?? Promise.resolve());
            await Promise.all(
              Array.from(clone.querySelectorAll('img')).map((img) => {
                if (img.complete && img.naturalWidth > 0) {
                  return typeof img.decode === 'function'
                    ? img.decode().catch(() => undefined)
                    : Promise.resolve();
                }

                return new Promise<void>((resolve) => {
                  img.addEventListener('load', () => resolve(), { once: true });
                  img.addEventListener('error', () => resolve(), { once: true });
                });
              })
            );

            // Wait for table cells, wrapping, and font metrics to settle before
            // measuring the page. A pair of animation frames is not sufficient
            // when table rows expand after content has been laid out.
            const waitForLayoutFrame = () => new Promise<void>((resolve) => {
              window.requestAnimationFrame(() => resolve());
            });
            const measureLayout = () => {
              const root = clone.getBoundingClientRect();
              const tables = Array.from(clone.querySelectorAll('table')).map((table) => {
                const tableRect = table.getBoundingClientRect();
                return `${tableRect.width.toFixed(2)}:${tableRect.height.toFixed(2)}:${table.rows.length}`;
              });
              return `${root.width.toFixed(2)}:${root.height.toFixed(2)}:${clone.scrollHeight}|${tables.join('|')}`;
            };
            let previousLayout = '';
            let stableFrames = 0;
            for (let frame = 0; frame < 12 && stableFrames < 3; frame += 1) {
              await waitForLayoutFrame();
              const currentLayout = measureLayout();
              if (currentLayout === previousLayout) stableFrames += 1;
              else stableFrames = 0;
              previousLayout = currentLayout;
            }
            if (stableFrames < 3) {
              throw new Error('The document tables are still changing size. Please wait and try again.');
            }

            // Inventory Reports and Property & Equipment Cards are fixed-form
            // documents. Fit their marked content into the available sheet
            // instead of letting the paginator create a second page.
            if (fixedPage) {
              const fitPaper = clone.querySelector<HTMLElement>('[data-sk-fit-one-page="true"]');
              const fitContent = fitPaper?.querySelector<HTMLElement>('[data-sk-fit-one-page-content="true"]');
              if (fitPaper && fitContent) {
                const computed = window.getComputedStyle(fitPaper);
                const verticalPadding =
                  (parseFloat(computed.paddingTop) || 0) +
                  (parseFloat(computed.paddingBottom) || 0);
                const availableHeight = Math.max(1, fitPaper.clientHeight - verticalPadding);
                const contentHeight = Math.max(fitContent.scrollHeight, fitContent.getBoundingClientRect().height);
                const fitScale = Math.min(1, availableHeight / Math.max(1, contentHeight));
                if (fitScale < 0.999) {
                  fitContent.style.transformOrigin = 'top left';
                  fitContent.style.transform = `scale(${fitScale})`;
                  fitContent.style.width = `${100 / fitScale}%`;
                }
              }
            }

            const rect = clone.getBoundingClientRect();
            const width = Math.ceil(rect.width || clone.offsetWidth);
            const height = Math.ceil(fixedPage ? rect.height : Math.max(clone.scrollHeight, rect.height));
            if (!width || !height) {
              throw new Error('The document page has no measurable size yet.');
            }

            canvas = await html2canvas(clone, {
              scale: renderScale == null
                ? Math.min(3, Math.max(2, window.devicePixelRatio || 2))
                : Math.min(3, Math.max(1, renderScale)),
              useCORS: true,
              backgroundColor: '#ffffff',
              logging: false,
              width,
              height,
              windowWidth: width,
              windowHeight: height,
              onclone: inlineStylesIntoClone,
            });
            pageBreakHints = collectDocumentPageBreakHints(
              clone,
              canvas,
              paperWidthMm,
              paperHeightMm,
              marginMm
            );
          } finally {
            captureHost.remove();
            captureHost = null;
          }

          if (disposed || thisRender !== renderSequence || canvas.width === 0) return;

          const pageCanvases = paginateCanvasWithMargins(
            canvas,
            paperWidthMm,
            paperHeightMm,
            marginMm,
            pageBreakHints
          );
          const nextPages = pageCanvases.map((page) =>
            page.toDataURL('image/png')
          );

          if (!disposed && thisRender === renderSequence) {
            setPages(nextPages);
            onPagesChange?.(nextPages);
            setActivePage(0);
            setPreviewError(null);
          }
        } catch (error) {
          captureHost?.remove();
          console.error('Could not create standard document preview:', error);
          if (!disposed && thisRender === renderSequence) {
            setPages([]);
            onPagesChange?.([]);
            setPreviewError(
              error instanceof Error
                ? error.message
                : 'Could not render the document preview.'
            );
          }
        }
      }, 180);
    };

    // Capture only when the caller's content key or paper geometry changes.
    // Mutation/resize observers here can observe the component's own hidden
    // render tree and repeatedly schedule state updates, creating a render loop.
    renderPreview();

    return () => {
      disposed = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [paperWidthMm, paperHeightMm, marginMm, refreshKey, onPagesChange, fixedPage, renderScale, changedHighlightValues]);

  const safeActivePage = pages.length
    ? Math.min(Math.max(0, activePage), pages.length - 1)
    : 0;

  return (
    <div
      className={`w-full min-w-0 ${className}`}
      data-sk-standard-preview="true"
      data-sk-preview-ready={pages.length > 0 && !previewError ? 'true' : 'false'}
      data-sk-preview-width-mm={paperWidthMm}
      data-sk-preview-height-mm={paperHeightMm}
      data-sk-preview-margin-mm={marginMm}
    >
      <div
        className="sk-preview-pagination sticky top-2 z-30 mx-auto mb-3 flex w-fit flex-wrap items-center justify-center gap-2 print:hidden"
        aria-label="Document preview page controls"
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setActivePage((page) => Math.max(0, page - 1));
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setActivePage((page) => Math.min(Math.max(0, pages.length - 1), page + 1));
          }
        }}
      >
        <button
          type="button"
          onClick={() => setActivePage((page) => Math.max(0, page - 1))}
          disabled={safeActivePage === 0 || pages.length === 0}
          className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
        >
          &lt; Previous
        </button>
        <span className="sk-preview-pagination-label min-w-[100px] text-center text-xs font-medium" aria-live="polite">
          {pages.length ? `Page ${safeActivePage + 1} of ${pages.length}` : 'Preparing pages…'}
        </span>
        <button
          type="button"
          onClick={() =>
            setActivePage((page) => Math.min(Math.max(0, pages.length - 1), page + 1))
          }
          disabled={pages.length === 0 || safeActivePage >= pages.length - 1}
          className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next &gt;
        </button>
        {showZoom && (
          <>
            <button
              type="button"
              onClick={() => setZoom((value) => Math.max(50, value - 10))}
              disabled={zoom <= 50}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40"
              aria-label="Zoom out"
            >−</button>
            <button
              type="button"
              onClick={() => setZoom(100)}
              className="min-w-[54px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700"
              aria-label="Reset zoom"
            >{zoom}%</button>
            <button
              type="button"
              onClick={() => setZoom((value) => Math.min(200, value + 10))}
              disabled={zoom >= 200}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40"
              aria-label="Zoom in"
            >+</button>
          </>
        )}
      </div>

      <div
        ref={previewViewportRef}
        {...(zoom > 100 ? panHandlers : {})}
        tabIndex={0}
        aria-label="Document preview. Use left and right arrow keys to change pages."
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setActivePage((page) => Math.max(0, page - 1));
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setActivePage((page) => Math.min(Math.max(0, pages.length - 1), page + 1));
          }
        }}
        className={`sk-unified-preview-viewport w-full min-w-0 overflow-auto rounded-lg bg-slate-200/80 p-4 ${zoom > 100 ? `${isDragging ? 'cursor-grabbing select-none' : 'cursor-grab'}` : ''} print:overflow-visible`}
        style={{ touchAction: zoom > 100 ? 'none' : 'auto' }}
        aria-busy={pages.length === 0 && !previewError}
      >
        <div className={`flex flex-col items-center gap-5 print:items-center print:gap-0 ${zoom > 100 ? 'w-max min-w-full items-start' : 'w-full min-w-0'}`}>
          {pages.length > 0 ? (
            pages.map((page, index) => (
              <div
                key={`standard-document-page-${index}`}
                className={`governance-preview-page sk-print-page sk-document-paper relative shrink-0 overflow-hidden bg-white shadow-lg ring-1 ring-slate-900/10 print:w-full print:shadow-none print:ring-0 ${
                  zoom > 100 ? 'max-w-none' : 'w-full max-w-full'
                } ${index === safeActivePage ? 'block' : 'hidden print:block'}`}
                style={{
                  width: zoom === 100 ? `min(100%, ${paperWidthMm}mm)` : `${paperWidthMm * zoom / 100}mm`,
                  aspectRatio: `${paperWidthMm} / ${paperHeightMm}`,
                  '--sk-print-width': `${paperWidthMm}mm`,
                  '--sk-print-height': `${paperHeightMm}mm`,
                } as CSSProperties}
              >
                <img
                  src={page}
                  alt={`Document preview page ${index + 1}`}
                  data-sk-preview-page-image="true"
                  data-sk-preview-page-index={index}
                  className="sk-dark-document-preview block h-full w-full select-none object-fill"
                  draggable={false}
                />
              </div>
            ))
          ) : (
            <div
              className={`flex ${zoom > 100 ? 'max-w-none' : 'w-full max-w-full'} flex-col items-center justify-center gap-2 bg-white px-8 text-center text-xs text-slate-500 shadow-lg ring-1 ring-slate-900/10`}
              style={{
                width: zoom === 100 ? `min(100%, ${paperWidthMm}mm)` : `${paperWidthMm * zoom / 100}mm`,
                aspectRatio: `${paperWidthMm} / ${paperHeightMm}`,
              }}
            >
              {previewError ? (
                <>
                  <span className="font-semibold text-rose-600">Preview failed</span>
                  <span className="max-w-full break-words">{previewError}</span>
                </>
              ) : (
                <div className="flex w-full flex-col items-center gap-4" role="status" aria-label="Preparing document preview">
                  <span className="flex items-center gap-2 font-medium text-slate-500">
                    <LoaderCircle className="h-4 w-4 animate-spin" /> Preparing paginated preview…
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        ref={sourceRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-10000px',
          top: '0',
          zIndex: -1,
          width: `${paperWidthMm}mm`,
          minHeight: `${paperHeightMm}mm`,
          height: 'auto',
          padding: `${marginMm}mm`,
          boxSizing: 'border-box',
          visibility: 'hidden',
        }}
        className="sk-document-paper bg-white text-slate-900 print:hidden"
      >
        {children}
      </div>
    </div>
  );
}