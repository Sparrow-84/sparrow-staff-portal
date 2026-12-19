import { useEffect, useState } from 'react';

/** Live result of a CSS media query (re-renders when it flips, e.g. on rotate/resize). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Narrower than Tailwind's `sm` breakpoint (640px) — where month cells are too small to use. */
export function useIsPhone(): boolean {
  return useMediaQuery('(max-width: 639.98px)');
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}
