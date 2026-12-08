// "Website changes waiting" (migration 0249, decided 2026-12-03). Someone other than the
// Resident Services room admin changed what a published program shows; the website still has
// the approved version until the room admin clicks Publish this change or Undo this change.
// Others with access see the list (so nobody is surprised) but can't decide.
import { useState } from 'react';
import { publishWebChange, undoWebChange, webDiff, type PendingWebChange } from '@/lib/website-approval';

const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function WebChangesBox({
  changes,
  canDecide,
  nameFor,
  onChanged,
}: {
  changes: PendingWebChange[];
  canDecide: boolean;
  nameFor: (id: string | null) => string | null;
  onChanged: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  // Both buttons take a second click to confirm (decided 2026-12-03).
  const [confirm, setConfirm] = useState<{ id: string; action: 'publish' | 'undo' } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id); setError(null);
    try { await fn(); setConfirm(null); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusyId(null); }
  };

  return (
    <section className="mt-6 rounded-xl border border-sky-300 bg-sky-50/70 dark:border-sky-500/30 dark:bg-sky-500/10 p-4">
      <h2 className="font-serif text-lg font-semibold">Website changes waiting ({changes.length})</h2>
      <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Someone changed details of a program that's on sparrowinc.org. The website still shows the old version until
        {canDecide ? ' you publish the change. Not sure it\'s right? Ask the person who made it before you decide.' : ' the Resident Services Coordinator publishes it.'}
      </p>
      {error && <p className="mt-2 text-xs text-priority-p1">{error}</p>}
      <div className="mt-3 space-y-3">
        {changes.map((c) => {
          const diff = webDiff(c);
          const who = (c.changed_by ?? []).map((id) => (id ? nameFor(id) ?? 'Someone' : 'The system')).join(', ');
          return (
            <div key={c.service_id} className="rounded-lg border border-sky-200 dark:border-sky-500/30 bg-white dark:bg-sparrow-dark-surface p-3">
              <p className="font-medium">{c.live.name} · {c.live.partner_name ?? c.live.provider_name}</p>
              <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                Changed by {who || 'someone'}{c.changed_at ? `, ${shortDay(c.changed_at)}` : ''}
              </p>
              <dl className="mt-2 space-y-1.5 text-sm">
                {diff.length === 0 && (
                  <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Nothing residents see changed (only how it's stored). Publishing is safe.</p>
                )}
                {diff.map((d) => (
                  <div key={d.field} className="grid gap-x-3 sm:grid-cols-[130px_minmax(0,1fr)]">
                    <dt className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{d.field}</dt>
                    <dd className="min-w-0">
                      <span className="block whitespace-pre-line text-sparrow-gray line-through dark:text-sparrow-dark-gray">{d.was || '(blank)'}</span>
                      <span className="block whitespace-pre-line font-medium">{d.now || '(blank)'}</span>
                    </dd>
                  </div>
                ))}
              </dl>
              {canDecide && (() => {
                const picked = confirm?.id === c.service_id ? confirm.action : null;
                const busy = busyId === c.service_id;
                if (picked === 'publish') {
                  return (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button onClick={() => void run(c.service_id, () => publishWebChange(c.service_id))} disabled={busy} className="btn-primary px-3 py-1.5 text-sm">
                        {busy ? 'Publishing…' : 'Confirm publish'}
                      </button>
                      <button onClick={() => setConfirm(null)} disabled={busy} className="btn-ghost px-3 py-1.5 text-sm">Cancel</button>
                      <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">The website will show the new details.</span>
                    </div>
                  );
                }
                if (picked === 'undo') {
                  return (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button onClick={() => void run(c.service_id, () => undoWebChange(c.service_id))} disabled={busy} className="btn-secondary px-3 py-1.5 text-sm">
                        {busy ? 'Undoing…' : 'Confirm undo'}
                      </button>
                      <button onClick={() => setConfirm(null)} disabled={busy} className="btn-ghost px-3 py-1.5 text-sm">Cancel</button>
                      <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">The old details go back everywhere, including the Partnerships Directory.</span>
                    </div>
                  );
                }
                return (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button onClick={() => setConfirm({ id: c.service_id, action: 'publish' })} className="btn-primary px-3 py-1.5 text-sm">
                      Publish this change
                    </button>
                    <button onClick={() => setConfirm({ id: c.service_id, action: 'undo' })} className="btn-secondary px-3 py-1.5 text-sm">
                      Undo this change
                    </button>
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
    </section>
  );
}
