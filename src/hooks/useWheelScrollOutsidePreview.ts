import { useEffect, useRef, type RefObject } from 'react';

/** Sends wheel input over a zoomed document to the page scroll container. */
export function useWheelScrollOutsidePreview(active: boolean, externalRef?: RefObject<HTMLDivElement | null>) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const ref = externalRef ?? internalRef;

  useEffect(() => {
    const preview = ref.current;
    if (!active || !preview) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();

      let container = preview.parentElement;
      while (container && container !== document.body && container !== document.documentElement) {
        const style = window.getComputedStyle(container);
        const canScrollY = /auto|scroll|overlay/.test(style.overflowY) && container.scrollHeight > container.clientHeight;
        const canScrollX = /auto|scroll|overlay/.test(style.overflowX) && container.scrollWidth > container.clientWidth;
        if ((event.deltaY !== 0 && canScrollY) || (event.deltaX !== 0 && canScrollX)) {
          container.scrollBy({
            top: event.deltaY,
            left: event.deltaX,
            behavior: 'auto',
          });
          return;
        }
        container = container.parentElement;
      }

      window.scrollBy({ top: event.deltaY, left: event.deltaX, behavior: 'auto' });
    };

    preview.addEventListener('wheel', onWheel, { passive: false });
    return () => preview.removeEventListener('wheel', onWheel);
  }, [active, ref]);

  return ref;
}
