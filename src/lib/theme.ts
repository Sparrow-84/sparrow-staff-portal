const STORAGE_KEY = 'sparrow.dark_mode';
const PREFS_KEY = 'sparrow.theme_prefs';

// Appearance (Settings → General, migration 0271):
//   light / dark            — always that
//   system                  — match the phone or computer's own setting
//   scheduled ("Set times") — dark from `darkFrom` until `darkUntil`, e.g. 7 PM–7 AM
export type ThemeMode = 'light' | 'dark' | 'system' | 'scheduled';

export interface ThemePrefs {
  mode: ThemeMode;
  darkFrom: string; // "HH:MM"
  darkUntil: string; // "HH:MM"
}

export const DEFAULT_DARK_FROM = '19:00';
export const DEFAULT_DARK_UNTIL = '07:00';

/** Profile → prefs. Before 0271 (or before someone picks), fall back to the old dark_mode switch. */
export function prefsFromProfile(p: {
  dark_mode?: boolean | null;
  theme_mode?: string | null;
  theme_dark_from?: string | null;
  theme_dark_until?: string | null;
}): ThemePrefs {
  const mode = (['light', 'dark', 'system', 'scheduled'] as const).includes(p.theme_mode as ThemeMode)
    ? (p.theme_mode as ThemeMode)
    : p.dark_mode
      ? 'dark'
      : 'light';
  return {
    mode,
    darkFrom: (p.theme_dark_from ?? DEFAULT_DARK_FROM).slice(0, 5),
    darkUntil: (p.theme_dark_until ?? DEFAULT_DARK_UNTIL).slice(0, 5),
  };
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Whether "Set times" is in its dark stretch right now (handles overnight ranges like 7 PM–7 AM). */
export function inDarkWindow(darkFrom: string, darkUntil: string, now = new Date()): boolean {
  const n = now.getHours() * 60 + now.getMinutes();
  const from = minutes(darkFrom);
  const until = minutes(darkUntil);
  if (from === until) return false;
  return from < until ? n >= from && n < until : n >= from || n < until;
}

export function isDarkNow(prefs: ThemePrefs, now = new Date()): boolean {
  switch (prefs.mode) {
    case 'dark':
      return true;
    case 'light':
      return false;
    case 'system':
      return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
    case 'scheduled':
      return inDarkWindow(prefs.darkFrom, prefs.darkUntil, now);
  }
}

// Cached locally so the correct theme applies immediately on load, before the
// profile fetch (which holds the real per-staff preference) resolves.
export function getCachedTheme(): boolean {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return isDarkNow(JSON.parse(raw) as ThemePrefs);
  } catch {
    /* fall through to the simple cache */
  }
  return localStorage.getItem(STORAGE_KEY) === '1';
}

export function applyTheme(dark: boolean | null | undefined): void {
  // Coerce explicitly — classList.toggle(token, force) treats an explicitly-passed
  // `undefined` as if force were omitted at all, which flips the class instead of
  // forcing it off. That previously turned dark mode on for everyone the moment
  // profile.dark_mode came back undefined (e.g. before the DB column existed).
  const isDark = dark === true;
  document.documentElement.classList.toggle('dark', isDark);
  localStorage.setItem(STORAGE_KEY, isDark ? '1' : '0');
}

/**
 * Applies the theme now and keeps it right: follows the device for "Match my
 * device", and re-checks every minute for "Set times". Returns a stop function.
 */
export function startThemeWatcher(prefs: ThemePrefs): () => void {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  const apply = () => applyTheme(isDarkNow(prefs));
  apply();
  if (prefs.mode === 'system' && window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }
  if (prefs.mode === 'scheduled') {
    const id = window.setInterval(apply, 60_000);
    // Coming back to a tab that slept through the switch time.
    document.addEventListener('visibilitychange', apply);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', apply);
    };
  }
  return () => {};
}
