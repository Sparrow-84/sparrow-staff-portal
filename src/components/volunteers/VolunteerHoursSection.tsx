// Hours for one volunteer, with a small form so staff can log time for people
// who don't use the volunteer app (or a one-time work crew).
import { useCallback, useEffect, useState } from 'react';
import { localDate } from '@/lib/date';
import { fetchStaffHours, staffDeleteHours, staffLogHours, type StaffHoursView } from '@/lib/volunteers';

function fmt(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function VolunteerHoursSection({ partnerId, onChanged }: { partnerId: string; onChanged?: () => void }) {
  const [data, setData] = useState<StaffHoursView | null | undefined>(undefined);
  const [date, setDate] = useState(localDate());
  const [hours, setHours] = useState('');
  const [what, setWhat] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await fetchStaffHours(partnerId)); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load hours.'); }
  }, [partnerId]);
  useEffect(() => { void load(); }, [load]);

  if (data === undefined) return null;
  if (data === null) return <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Hours switch on once database update 0262 is run.</p>;

  async function add() {
    const h = Number(hours);
    if (!date) return setErr('Pick the date.');
    if (!(h > 0) || h > 24) return setErr('Enter the hours (more than 0).');
    setBusy(true);
    setErr(null);
    try {
      await staffLogHours(partnerId, date, h, what);
      setHours('');
      setWhat('');
      await load();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-baseline justify-between">
        <span className="field-label">Hours</span>
        <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{Number(data.this_year)} this year</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="field-label" htmlFor={`sh-d-${partnerId}`}>Date</label>
          <input id={`sh-d-${partnerId}`} type="date" max={localDate()} className="field-input" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="w-20">
          <label className="field-label" htmlFor={`sh-h-${partnerId}`}>Hours</label>
          <input id={`sh-h-${partnerId}`} inputMode="decimal" className="field-input" value={hours} onChange={(e) => setHours(e.target.value)} />
        </div>
        <div className="min-w-0 flex-[1_1_160px]">
          <label className="field-label" htmlFor={`sh-w-${partnerId}`}>What they did</label>
          <input id={`sh-w-${partnerId}`} className="field-input" value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. Saturday work crew" />
        </div>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void add()}>Log hours</button>
      </div>
      {err && <p className="text-priority-p1">{err}</p>}
      {data.recent.length > 0 && (
        <ul className="divide-y divide-sparrow-rule dark:divide-sparrow-dark-border rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border">
          {data.recent.map((h) => (
            <li key={h.id} className="flex items-center gap-3 px-3 py-1.5">
              <span className="min-w-0 flex-1">{h.what ?? 'Volunteering'}{h.entered_by === 'staff' ? <span className="text-xs text-sparrow-gray"> · logged by staff</span> : null}</span>
              <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{fmt(h.date)}</span>
              <b>{Number(h.hours)}</b>
              <button type="button" className="text-xs text-sparrow-gray hover:text-priority-p1" aria-label="Remove these hours" disabled={busy}
                onClick={() => { if (window.confirm('Remove these hours?')) void staffDeleteHours(h.id).then(load).then(() => onChanged?.()).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'That didn\'t remove.')); }}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
