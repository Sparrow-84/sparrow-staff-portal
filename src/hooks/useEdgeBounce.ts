import { useEffect, type RefObject } from 'react';

/**
 * Phone "bounce" at the edges of a screen, like iPhone Messages.
 *
 * When a finger starts a drag while the list under it is already at its top
 * (pulling down) or at its bottom (pushing up), the whole element behind `ref`
 * follows the finger with resistance (0.4x, capped at 120px) and springs back
 * on release. It only says "you've hit the edge" — nothing else happens.
 *
 * Kept out of the way on purpose:
 * - Only touch input, and only when the drag STARTS at an edge. A drag that
 *   starts mid-list is ordinary scrolling and is left alone.
 * - Mostly-sideways drags, pinch (two fingers), and drags that start in a text
 *   box, a select, or anything marked `data-no-bounce` (the message composer)
 *   are ignored.
 * - Off when the phone has "Reduce motion" turned on.
 * - In a regular browser tab, pulling down at the top is left to the browser
 *   so its own pull-to-refresh keeps working. In the installed (home-screen)
 *   app there is no browser pull-to-refresh, so both edges bounce there.
 * - touchstart/touchend are passive. touchmove can't be: once a bounce is
 *   under way it has to stop the browser's own overscroll so the two don't
 *   fight. It does nothing at all unless a bounce is under way.
 */
export function useEdgeBounce(
  ref: RefObject<HTMLElement | null>,
  { enabled = true, factor = 0.4, max = 120 }: { enabled?: boolean; factor?: number; max?: number } = {},
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || typeof window === 'undefined') return;

    type Mode = 'idle' | 'pending' | 'top' | 'bottom';
    let mode: Mode = 'idle';
    let startX = 0;
    let startY = 0;
    let anchorY = 0;
    let base = 0;
    let offset = 0;
    let scroller: HTMLElement | null = null; // null = the page itself
    let settleTimer: number | undefined;
    let clickGuardTimer: number | undefined;

    const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const installedApp = () =>
      (window.matchMedia?.('(display-mode: standalone)').matches ?? false) ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;

    function findScroller(from: EventTarget | null): HTMLElement | null {
      let node = from instanceof Element ? from : null;
      while (node && node !== document.body && node !== document.documentElement) {
        if (node instanceof HTMLElement) {
          const oy = getComputedStyle(node).overflowY;
          if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight + 1) {
            return node;
          }
        }
        node = node.parentElement;
      }
      return null;
    }

    function edges(): { atTop: boolean; atBottom: boolean } {
      if (scroller) {
        return {
          atTop: scroller.scrollTop <= 0,
          atBottom: scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1,
        };
      }
      const page = document.scrollingElement ?? document.documentElement;
      return {
        atTop: page.scrollTop <= 0,
        atBottom: page.scrollTop + window.innerHeight >= page.scrollHeight - 1,
      };
    }

    function currentTranslate(): number {
      const t = getComputedStyle(el!).transform;
      if (!t || t === 'none') return 0;
      try { return new DOMMatrixReadOnly(t).m42; } catch { return 0; }
    }

    function clearStyles() {
      el!.style.transform = '';
      el!.style.transition = '';
      el!.style.willChange = '';
    }

    function setOffset(y: number) {
      offset = y;
      el!.style.transition = 'none';
      el!.style.willChange = 'transform';
      el!.style.transform = `translate3d(0, ${y}px, 0)`;
    }

    function springBack() {
      el!.style.transition = 'transform 450ms cubic-bezier(0.2, 0.9, 0.3, 1)';
      el!.style.transform = 'translate3d(0, 0, 0)';
      offset = 0;
      window.clearTimeout(settleTimer);
      // Drop the transform entirely once settled, so fixed-position menus
      // inside the screen position against the window again.
      settleTimer = window.setTimeout(clearStyles, 500);
    }

    // A drag that bounced shouldn't also count as a tap on whatever row was under the finger.
    function swallowNextClick() {
      const stop = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
      el!.addEventListener('click', stop, { capture: true, once: true });
      window.clearTimeout(clickGuardTimer);
      clickGuardTimer = window.setTimeout(() => el!.removeEventListener('click', stop, { capture: true }), 400);
    }

    function onStart(e: TouchEvent) {
      mode = 'idle';
      if (e.touches.length !== 1 || reducedMotion()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [data-no-bounce]')) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      scroller = findScroller(target);
      mode = 'pending';
    }

    function onMove(e: TouchEvent) {
      if (mode === 'idle') return;
      if (e.touches.length !== 1) { if (mode !== 'pending') springBack(); mode = 'idle'; return; }
      const t = e.touches[0];

      if (mode === 'pending') {
        const dy = t.clientY - startY;
        const dx = t.clientX - startX;
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        if (Math.abs(dx) > Math.abs(dy)) { mode = 'idle'; return; }
        const { atTop, atBottom } = edges();
        if (dy > 0 && atTop && installedApp()) mode = 'top';
        else if (dy < 0 && atBottom) mode = 'bottom';
        else { mode = 'idle'; return; } // normal scrolling: stay out of the way
        if (!e.cancelable) { mode = 'idle'; return; } // the browser already took this gesture
        window.clearTimeout(settleTimer);
        anchorY = t.clientY;
        base = currentTranslate();
      }

      if (!e.cancelable) { springBack(); mode = 'idle'; return; }
      e.preventDefault();
      const moved = (t.clientY - anchorY) * factor + base;
      const y = mode === 'top' ? Math.min(Math.max(moved, 0), max) : Math.max(Math.min(moved, 0), -max);
      setOffset(y);
    }

    function onEnd() {
      if (mode === 'top' || mode === 'bottom') {
        if (Math.abs(offset) > 4) swallowNextClick();
        springBack();
      }
      mode = 'idle';
    }

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      window.clearTimeout(settleTimer);
      window.clearTimeout(clickGuardTimer);
      clearStyles();
    };
  }, [ref, enabled, factor, max]);
}
