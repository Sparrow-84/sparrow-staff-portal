// The "To review" box at the top of the Assistance Programs tab (design B, picked 2026-12-03).
// With ~50 organizations waiting, the old always-open tiles pushed the programs list far down
// the page. Now it's one line -- "To review (43) · Oldest sent Nov 10 · Show list" -- and opens
// to a short, searchable list (one line each) that scrolls inside the box. Open or closed is
// remembered per person, in this browser. When nothing is waiting the box isn't shown at all.
import { useMemo, useState } from 'react';
import type { ServiceReview } from '@/lib/resident-services';

const OPEN_KEY = 'rs-review-inbox-open';

export const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function readOpen(): boolean {
  try { return window.localStorage.getItem(OPEN_KEY) === '1'; } catch { return false; }
}
function saveOpen(open: boolean) {
  try { window.localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* private window: just don't remember */ }
}

export function ReviewInbox({
  reviews,
  describe,
  onOpen,
}: {
  reviews: ServiceReview[];
  /** "Sent Nov 10 by Bethany · 2 programs added" */
  describe: (r: ServiceReview) => string;
  onOpen: (reviewId: string) => void;
}) {
  const [open, setOpen] = useState(readOpen);
  const [search, setSearch] = useState('');

  const sorted = useMemo(
    () => [...reviews].sort((a, b) => (a.partner?.name ?? '').localeCompare(b.partner?.name ?? '')),
    [reviews],
  );
  const oldest = useMemo(
    () => reviews.reduce<string | null>((min, r) => (!min || r.sent_at < min ? r.sent_at : min), null),
    [reviews],
  );
  const q = search.trim().toLowerCase();
  const shown = q ? sorted.filter((r) => (r.partner?.name ?? '').toLowerCase().includes(q)) : sorted;

  const toggle = () => { const next = !open; setOpen(next); saveOpen(next); };

  return (
    <section className="mt-6 rounded-xl border border-amber-300 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-serif text-lg font-semibold">To review ({reviews.length})</h2>
        {oldest && <span className="mr-auto text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Oldest waiting since {shortDay(oldest)}</span>}
        <button onClick={toggle} aria-expanded={open} className="btn-secondary px-3 py-1.5 text-sm">
          {open ? 'Hide list ▴' : 'Show list ▾'}
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Organizations sent over from Partnerships, or added here. Nothing here is checked or on the main list until you review it.
          </p>
          {reviews.length > 6 && (
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find an organization…"
              aria-label="Find an organization to review"
              className="field-input mt-0"
            />
          )}
          <div className="max-h-80 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-sparrow-dark-surface">
            {shown.length === 0 && <p className="px-3 py-2.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No organization matches "{search}".</p>}
            {shown.map((r) => (
              <button
                key={r.id}
                onClick={() => onOpen(r.id)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-sparrow-rule px-3 py-2 text-left first:border-t-0 transition hover:bg-sparrow-mist/60 dark:border-sparrow-dark-border dark:hover:bg-sparrow-dark-surface2"
              >
                <span className="truncate font-medium">{r.partner?.name ?? 'Organization'}</span>
                <span className="text-right text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{describe(r)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
