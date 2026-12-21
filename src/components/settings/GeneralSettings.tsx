import { useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { updateMyProfile } from '@/lib/team';
import { prefsFromProfile, type ThemeMode } from '@/lib/theme';

// Settings → General: Appearance (Light / Dark / Match my device / Set times)
// and the phone calendar's "Hide weekends". Both need migration 0271; until it
// runs, saving shows a plain message instead of failing silently.

const NEEDS_UPDATE = 'This setting will work after the next database update.';

const CHOICES: { mode: ThemeMode; label: string; hint: string; swatch: string }[] = [
  { mode: 'light', label: 'Light', hint: 'Always light', swatch: 'bg-sparrow-mist border border-sparrow-rule' },
  { mode: 'dark', label: 'Dark', hint: 'Always dark', swatch: 'bg-sparrow-dark-bg' },
  { mode: 'system', label: 'Match my device', hint: 'Follows your phone or computer', swatch: 'bg-gradient-to-r from-sparrow-mist from-50% to-sparrow-dark-bg to-50%' },
  { mode: 'scheduled', label: 'Set times', hint: 'Dark in the evening, light in the morning', swatch: 'bg-gradient-to-r from-sparrow-mist from-50% to-sparrow-dark-bg to-50%' },
];

export function AppearanceSettings() {
  const { profile, patchProfile } = useAuth();
  const prefs = prefsFromProfile(profile ?? {});
  const [error, setError] = useState<string | null>(null);

  if (!profile) return null;

  async function save(patch: { theme_mode?: ThemeMode; theme_dark_from?: string; theme_dark_until?: string }) {
    setError(null);
    // Keep the old on/off switch in step for Light/Dark, so anything still reading it agrees.
    const full = {
      ...patch,
      ...(patch.theme_mode === 'light' ? { dark_mode: false } : patch.theme_mode === 'dark' ? { dark_mode: true } : {}),
    };
    const before = { theme_mode: profile!.theme_mode, theme_dark_from: profile!.theme_dark_from, theme_dark_until: profile!.theme_dark_until, dark_mode: profile!.dark_mode };
    patchProfile(full); // applies right away (App watches these)
    try {
      await updateMyProfile(profile!.id, full);
    } catch (e) {
      patchProfile(before);
      const msg = e instanceof Error ? e.message : '';
      setError(/theme_|schema cache|column/i.test(msg) ? NEEDS_UPDATE : 'Could not save. Please try again.');
    }
  }

  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
      <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Appearance</p>
      <div role="radiogroup" aria-label="Appearance" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CHOICES.map((c) => {
          const active = prefs.mode === c.mode;
          return (
            <button
              key={c.mode}
              role="radio"
              aria-checked={active}
              onClick={() => void save({ theme_mode: c.mode })}
              className={`flex flex-col gap-1.5 rounded-xl p-2.5 text-left transition ${
                active
                  ? 'border-2 border-sparrow-green bg-sparrow-sage/60 dark:border-sparrow-dark-green dark:bg-sparrow-green/15'
                  : 'border border-sparrow-rule hover:border-sparrow-green dark:border-sparrow-dark-border'
              }`}
            >
              <span className={`h-9 rounded-lg ${c.swatch}`} aria-hidden />
              <span className={`text-sm font-semibold ${active ? 'text-sparrow-green dark:text-sparrow-dark-green' : 'text-sparrow-ink dark:text-sparrow-dark-ink'}`}>
                {c.label}
                {active ? ' ✓' : ''}
              </span>
              <span className="text-[11px] leading-snug text-sparrow-gray dark:text-sparrow-dark-gray">{c.hint}</span>
            </button>
          );
        })}
      </div>

      {prefs.mode === 'scheduled' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-sparrow-green/25 bg-sparrow-sage/40 p-3 text-sm dark:bg-sparrow-green/10">
          <label htmlFor="dark-from">Turn dark at</label>
          <input
            id="dark-from"
            type="time"
            className="field-input !mt-0 w-auto py-1"
            value={prefs.darkFrom}
            onChange={(e) => e.target.value && void save({ theme_dark_from: e.target.value })}
          />
          <label htmlFor="dark-until">and back to light at</label>
          <input
            id="dark-until"
            type="time"
            className="field-input !mt-0 w-auto py-1"
            value={prefs.darkUntil}
            onChange={(e) => e.target.value && void save({ theme_dark_until: e.target.value })}
          />
        </div>
      )}

      <p className="mt-3 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Want it light for a while? Pick Light. Pick Set times again whenever you want the schedule back.
      </p>
      {error && <p className="mt-2 text-xs text-priority-p1">{error}</p>}
    </section>
  );
}

export function PhoneCalendarSettings() {
  const { profile, patchProfile } = useAuth();
  const [error, setError] = useState<string | null>(null);
  if (!profile) return null;
  const on = !!profile.hide_weekends_phone;

  async function toggle() {
    setError(null);
    const next = !on;
    patchProfile({ hide_weekends_phone: next });
    try {
      await updateMyProfile(profile!.id, { hide_weekends_phone: next });
    } catch (e) {
      patchProfile({ hide_weekends_phone: on });
      const msg = e instanceof Error ? e.message : '';
      setError(/hide_weekends|schema cache|column/i.test(msg) ? NEEDS_UPDATE : 'Could not save. Please try again.');
    }
  }

  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
      <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Calendar</p>
      <label className="mt-3 flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={on} onChange={() => void toggle()} className="mt-0.5 h-4 w-4 accent-sparrow-green" />
        <span>
          <span className="block text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Hide weekends on my phone</span>
          <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            The month shows Mon–Fri only, so each day is bigger, and the day view skips Saturday and Sunday.
          </span>
        </span>
      </label>
      {error && <p className="mt-2 text-xs text-priority-p1">{error}</p>}
    </section>
  );
}
