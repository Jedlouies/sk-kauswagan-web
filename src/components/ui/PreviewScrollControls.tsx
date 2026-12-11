import { useCallback, useEffect, useState, type RefObject } from 'react';

interface PreviewScrollControlsProps {
  viewportRef: RefObject<HTMLDivElement | null>;
}

/** Sticky, page-sized scroll controls for previews rendered as one zoomable sheet. */
export function PreviewScrollControls({ viewportRef }: PreviewScrollControlsProps) {
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);

  const updatePosition = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const count = Math.max(1, Math.ceil(viewport.scrollHeight / Math.max(1, viewport.clientHeight)));
    const current = Math.min(count, Math.floor((viewport.scrollTop + 2) / Math.max(1, viewport.clientHeight)) + 1);
    setPageCount(count);
    setPage(current);
  }, [viewportRef]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    updatePosition();
    viewport.addEventListener('scroll', updatePosition, { passive: true });
    const observer = new ResizeObserver(updatePosition);
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => {
      viewport.removeEventListener('scroll', updatePosition);
      observer.disconnect();
    };
  }, [updatePosition, viewportRef]);

  const scrollByPage = (direction: -1 | 1) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.scrollBy({ top: direction * Math.max(1, viewport.clientHeight * 0.85), behavior: 'smooth' });
  };

  return (
    <div
      className="sk-preview-pagination sticky top-2 z-30 mx-auto mb-3 flex w-fit items-center justify-center gap-2 print:hidden"
      aria-label="Document preview page controls"
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          scrollByPage(-1);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          scrollByPage(1);
        }
      }}
    >
      <button type="button" aria-label="Previous preview page" onClick={() => scrollByPage(-1)} disabled={page <= 1} className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40">&lt; Previous</button>
      <span className="sk-preview-pagination-label min-w-[90px] text-center text-xs font-medium">Page {page} of {pageCount}</span>
      <button type="button" aria-label="Next preview page" onClick={() => scrollByPage(1)} disabled={page >= pageCount} className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40">Next &gt;</button>
    </div>
  );
}
