import { useEffect, useState, type CSSProperties } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useDragToPan } from '../../hooks/useDragToPan';
import { useWheelScrollOutsidePreview } from '../../hooks/useWheelScrollOutsidePreview';

export interface StandardPreviewPagesProps {
  pages: string[];
  paperWidthMm: number;
  paperHeightMm: number;
  zoom: number;
  error?: string | null;
  emptyMessage?: string;
  className?: string;
  /** Changes only when the user switches to a different document, not when its pages refresh. */
  resetKey?: string | number;
}

/**
 * Shared zoomable, click-and-drag viewport for paginated document images.
 * The displayed paper width is the actual paper width multiplied by zoom;
 * the page image always fills that measured page box (so it is never clipped
 * by a smaller, unscaled parent).
 */
export function StandardPreviewPages({
  pages,
  paperWidthMm,
  paperHeightMm,
  zoom,
  error,
  emptyMessage = 'Preparing document preview…',
  className = '',
  resetKey,
}: StandardPreviewPagesProps) {
  const { panHandlers, isDragging } = useDragToPan();
  const [activePage, setActivePage] = useState(0);
  const isZoomedIn = zoom > 100;
  const previewViewportRef = useWheelScrollOutsidePreview(isZoomedIn);
  const safeActivePage = pages.length ? Math.min(activePage, pages.length - 1) : 0;
  const pageWidth = zoom === 100
    ? `min(100%, ${paperWidthMm}mm)`
    : `${paperWidthMm * zoom / 100}mm`;

  // Preserve the selected page when updated preview images arrive. Only reset
  // when a different document is loaded; clamp if the refreshed document has fewer pages.
  useEffect(() => {
    setActivePage(0);
  }, [resetKey]);

  useEffect(() => {
    setActivePage((current) => Math.min(current, Math.max(0, pages.length - 1)));
  }, [pages.length]);

  return (
    <div
      className="min-w-0"
      data-sk-preview-pages="true"
      data-sk-preview-ready={pages.length > 0 ? 'true' : 'false'}
      data-sk-preview-width-mm={paperWidthMm}
      data-sk-preview-height-mm={paperHeightMm}
    >

      <style>{`
        .sk-document-paper,
        .sk-document-paper * {
          box-sizing: border-box;
        }
        .sk-document-paper table {
          width: 100% !important;
          max-width: 100% !important;
          table-layout: fixed !important;
          border-collapse: collapse;
        }
        .sk-document-paper th,
        .sk-document-paper td {
          min-width: 0 !important;
          max-width: 100%;
          height: auto !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          word-break: break-word !important;
          vertical-align: top;
        }
        .sk-document-paper th *,
        .sk-document-paper td * {
          min-width: 0 !important;
          max-width: 100% !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          word-break: break-word !important;
        }
        .sk-document-paper p,
        .sk-document-paper span,
        .sk-document-paper div,
        .sk-document-paper li {
          max-width: 100%;
          white-space: normal;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
      `}</style>
      {pages.length > 0 && (
        <div
          className="sk-preview-pagination sticky top-2 z-30 mx-auto mb-3 flex w-fit items-center justify-center gap-2 print:hidden"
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
          <button type="button" aria-label="Previous page" onClick={() => setActivePage((page) => Math.max(0, page - 1))} disabled={safeActivePage === 0} className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40">&lt; Previous</button>
          <span className="sk-preview-pagination-label min-w-[90px] text-center text-xs font-medium">Page {safeActivePage + 1} of {pages.length}</span>
          <button type="button" aria-label="Next page" onClick={() => setActivePage((page) => Math.min(Math.max(0, pages.length - 1), page + 1))} disabled={safeActivePage >= pages.length - 1} className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40">Next &gt;</button>
        </div>
      )}
      <div
        ref={previewViewportRef}
        {...(isZoomedIn ? panHandlers : {})}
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
        className={`sk-unified-preview-viewport min-w-0 overflow-auto rounded-xl ${className} ${isZoomedIn ? `${isDragging ? 'cursor-grabbing select-none' : 'cursor-grab'}` : ''} print:overflow-visible print:rounded-none`}
        style={{ touchAction: isZoomedIn ? 'none' : 'auto' }}
        aria-busy={pages.length === 0 && !error}
      >
      <div className={`flex flex-col gap-6 print:items-center print:gap-0 ${isZoomedIn ? 'w-max min-w-full items-start' : 'w-full min-w-0 items-center'}`}>
        {pages.length > 0 ? pages.map((page, index) => (
          <div
            key={`standard-preview-page-${index}`}
            className={`sk-document-paper sk-print-page relative shrink-0 overflow-hidden bg-white shadow-lg ring-1 ring-slate-900/10 print:w-full print:shadow-none print:ring-0 ${index === safeActivePage ? 'block' : 'hidden print:block'}`}
            style={{
              width: pageWidth,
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
        )) : (
          <div
            className="sk-document-paper flex shrink-0 flex-col items-center justify-center gap-2 bg-white px-8 text-center text-xs text-slate-500 shadow-lg ring-1 ring-slate-900/10"
            style={{ width: pageWidth, aspectRatio: `${paperWidthMm} / ${paperHeightMm}` }}
          >
            {error ? (
              <>
                <span className="font-semibold text-rose-600">Preview failed</span>
                <span className="max-w-full break-words">{error}</span>
              </>
            ) : (
              <div className="flex w-full flex-col items-center gap-4" role="status" aria-label="Preparing document preview">
                <span className="flex items-center gap-2 font-medium text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />{emptyMessage}</span>
                <div className="w-full space-y-4 px-[8%] opacity-70">
                  <div className="flex items-center justify-center gap-3 border-b border-slate-200 pb-4">
                    <div className="skdesk-skeleton h-10 w-10 rounded-full" />
                    <div className="w-2/3 space-y-2"><div className="skdesk-skeleton h-3 w-full" /><div className="skdesk-skeleton mx-auto h-3 w-3/4" /></div>
                    <div className="skdesk-skeleton h-10 w-10 rounded-full" />
                  </div>
                  <div className="skdesk-skeleton mx-auto h-4 w-3/4" />
                  <div className="space-y-2">{Array.from({ length: 8 }).map((_, row) => <div key={row} className="skdesk-skeleton h-5 w-full rounded-sm" />)}</div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
