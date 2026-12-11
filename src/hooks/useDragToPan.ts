import {
  useCallback,
  useRef,
  useState,
  type PointerEvent,
  type DragEvent,
} from 'react';

type ActivePan = {
  element: HTMLDivElement;
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  startScrollTop: number;
  moved: boolean;
  originalTouchAction: string;
  originalUserSelect: string;
  originalWebkitUserSelect: string;
};

/**
 * Adds click-and-drag panning to scrollable document preview containers.
 * Interactive form controls remain usable and native image dragging is blocked.
 */
export function useDragToPan(enabled = true) {
  const activePanRef = useRef<ActivePan | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!enabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      const target = event.target as HTMLElement;

      // Do not intercept interactive controls or editable content.
      if (
        target.closest(
          'button, a, input, textarea, select, option, [contenteditable="true"], [role="textbox"], [data-no-pan]'
        )
      ) {
        return;
      }

      const element = event.currentTarget;
      event.preventDefault();

      activePanRef.current = {
        element,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startScrollLeft: element.scrollLeft,
        startScrollTop: element.scrollTop,
        moved: false,
        originalTouchAction: element.style.touchAction,
        originalUserSelect: element.style.userSelect,
        originalWebkitUserSelect: element.style.webkitUserSelect,
      };

      // Disable browser gestures and selection for the duration of this drag.
      element.style.touchAction = 'none';
      element.style.userSelect = 'none';
      element.style.webkitUserSelect = 'none';

      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may be unavailable in older browsers.
      }
    },
    [enabled]
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const pan = activePanRef.current;
      if (!enabled || !pan || pan.pointerId !== event.pointerId) return;

      const deltaX = event.clientX - pan.startX;
      const deltaY = event.clientY - pan.startY;

      if (!pan.moved && Math.hypot(deltaX, deltaY) < 3) return;

      pan.moved = true;
      event.preventDefault();
      setIsDragging(true);

      pan.element.scrollLeft = pan.startScrollLeft - deltaX;
      pan.element.scrollTop = pan.startScrollTop - deltaY;
    },
    [enabled]
  );

  const finishPan = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const pan = activePanRef.current;
      if (!pan || pan.pointerId !== event.pointerId) return;

      // Clear before releasing capture to avoid duplicate cleanup.
      activePanRef.current = null;

      try {
        if (pan.element.hasPointerCapture(event.pointerId)) {
          pan.element.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors during unmount or pointer cancellation.
      }

      pan.element.style.touchAction = pan.originalTouchAction;
      pan.element.style.userSelect = pan.originalUserSelect;
      pan.element.style.webkitUserSelect = pan.originalWebkitUserSelect;

      setIsDragging(false);
    },
    []
  );

  return {
    isDragging: enabled && isDragging,
    panHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPan,
      onPointerCancel: finishPan,
      onLostPointerCapture: finishPan,
      // Inline handler deliberately avoids adding another React hook.
      onDragStart: (event: DragEvent<HTMLDivElement>) => {
        if (enabled) event.preventDefault();
      },
    },
  };
}
