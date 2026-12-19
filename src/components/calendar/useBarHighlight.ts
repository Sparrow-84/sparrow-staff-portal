import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * Hover (mouse) or tap (touch) a multi-day bar to light up every segment of that same event
 * across all week rows; the other bars dim a little.
 *
 * On touch, the first tap only highlights (and shows the tooltip); a second tap on the same
 * bar does the normal action. Tapping anywhere else clears it.
 */
export function useBarHighlight(onClear: () => void) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const lastPointer = useRef<string>('mouse');
  const onClearRef = useRef(onClear);
  onClearRef.current = onClear;

  useEffect(() => {
    if (!pinnedId) return;
    function onDown(e: PointerEvent) {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-cal-bar]')) return;
      setPinnedId(null);
      onClearRef.current();
    }
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [pinnedId]);

  const activeId = hoverId ?? pinnedId;

  function barStateClass(eventId: string): string {
    if (!activeId) return '';
    return activeId === eventId
      ? 'z-20 ring-2 ring-current saturate-200 brightness-95 dark:brightness-125 shadow-md'
      : 'opacity-50';
  }

  function barProps(
    eventId: string,
    handlers: {
      onShow: (e: ReactMouseEvent | ReactPointerEvent) => void;
      onHide: () => void;
      onOpen: (e: ReactMouseEvent) => void;
    },
  ) {
    return {
      'data-cal-bar': '',
      onPointerDown: (e: ReactPointerEvent) => { lastPointer.current = e.pointerType; },
      onPointerEnter: (e: ReactPointerEvent) => {
        if (e.pointerType === 'touch') return;
        setHoverId(eventId);
        handlers.onShow(e);
      },
      onPointerLeave: (e: ReactPointerEvent) => {
        if (e.pointerType === 'touch') return;
        setHoverId(null);
        handlers.onHide();
      },
      onClick: (e: ReactMouseEvent) => {
        if (lastPointer.current === 'touch' && pinnedId !== eventId) {
          setPinnedId(eventId);
          handlers.onShow(e);
          return;
        }
        setPinnedId(null);
        setHoverId(null);
        handlers.onHide();
        handlers.onOpen(e);
      },
    };
  }

  return { activeId, barStateClass, barProps };
}
