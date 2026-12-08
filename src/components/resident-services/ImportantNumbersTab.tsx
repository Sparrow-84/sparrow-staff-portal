import { useCallback, useEffect, useState } from 'react';
import {
  NUMBER_GROUPS,
  createNumber,
  deleteNumber,
  groupNumbers,
  longDate,
  markNumbersChecked,
  numbersCheckTone,
  setNumberTicked,
  tddReady,
  todayISO,
  twoYearsFrom,
  updateNumber,
  type NumbersCheck,
  type NumberGroup,
  type NumberInput,
  type ResidentNumber,
} from '@/lib/resident-numbers';
import { PrintNumbers } from './PrintList';

/** Resident Services → "Essential Phone Numbers": a plain phone list, not linked to the Directory. */
export function ImportantNumbersTab({
  numbers,
  missing,
  check,
  currentUserId,
  nameFor,
  onChanged,
}: {
  numbers: ResidentNumber[];
  missing: boolean;
  /** The whole-list check (migration 0226); null until it runs. */
  check: NumbersCheck | null;
  currentUserId: string;
  nameFor: (id: string | null) => string | null;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const endPrint = useCallback(() => setPrinting(false), []);
  // The TDD box (migration 0252) only shows once the database has the column.
  const [tddOk, setTddOk] = useState(false);
  useEffect(() => { void tddReady().then(setTddOk); }, []);
  // Tick boxes (migration 0248): a full check can be spread over several days. Ticks show
  // instantly here and save in the background; hidden until 0248 adds the column.
  const [tickOverride, setTickOverride] = useState<Map<string, boolean>>(new Map());
  const [tickError, setTickError] = useState<string | null>(null);
  const ticksReady = numbers.some((n) => n.checked_on !== undefined);
  const isTicked = (n: ResidentNumber) => tickOverride.get(n.id) ?? !!n.checked_on;
  const tickedCount = ticksReady ? numbers.filter(isTicked).length : 0;

  const toggleTick = async (n: ResidentNumber) => {
    const next = !isTicked(n);
    setTickError(null);
    setTickOverride((m) => new Map(m).set(n.id, next));
    try {
      await setNumberTicked(n.id, next, currentUserId);
    } catch (e) {
      setTickOverride((m) => { const c = new Map(m); c.delete(n.id); return c; });
      setTickError(e instanceof Error ? e.message : 'Could not save that tick.');
    }
  };

  if (missing) {
    return (
      <p className="mt-6 rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
        This tab is waiting on a database update (migration 0220). It will start working as soon as that runs.
      </p>
    );
  }

  return (
    <div className="mt-6 space-y-5">
      {check && (
        <CheckBar
          check={check}
          currentUserId={currentUserId}
          nameFor={nameFor}
          ticks={ticksReady ? { done: tickedCount, total: numbers.length } : null}
          onChanged={() => { setTickOverride(new Map()); onChanged(); }}
        />
      )}
      {tickError && <p className="text-xs text-priority-p1">{tickError}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <p className="mr-auto max-w-xl text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          Numbers anyone can call. There's nothing to qualify for, and the list is the same for every resident. Not linked to the Partnerships Directory.
        </p>
        <button onClick={() => setPrinting(true)} disabled={numbers.length === 0} className="btn-secondary px-3 py-1.5 text-sm">
          Print
        </button>
        <button onClick={() => { setAdding(true); setEditingId(null); }} className="btn-primary">
          + Add a number
        </button>
      </div>

      {adding && (
        <NumberForm
          tddOk={tddOk}
          onCancel={() => setAdding(false)}
          onSave={async (input) => { await createNumber(input); setAdding(false); onChanged(); }}
        />
      )}

      {numbers.length === 0 && !adding && (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No numbers yet. Click "+ Add a number" to add the first one.</p>
      )}

      {groupNumbers(numbers).map((g) => (
        <section key={g.key}>
          <h2 className="mb-1.5 text-sm font-semibold text-sparrow-green dark:text-sparrow-dark-green">{g.label}</h2>
          <div className="overflow-hidden rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface">
            {g.rows.map((n) =>
              editingId === n.id ? (
                <div key={n.id} className="border-t border-sparrow-rule dark:border-sparrow-dark-border p-3 first:border-t-0">
                  <NumberForm
                    tddOk={tddOk}
                    initial={n}
                    onCancel={() => setEditingId(null)}
                    onSave={async (input) => {
                      await updateNumber(n.id, input);
                      // Editing a number ticks it (0248); drop any on-screen tick so the saved one shows.
                      setTickOverride((m) => { const c = new Map(m); c.delete(n.id); return c; });
                      setEditingId(null);
                      onChanged();
                    }}
                    onRemove={async () => { await deleteNumber(n.id); setEditingId(null); onChanged(); }}
                  />
                </div>
              ) : (
                <div key={n.id} className={`grid ${ticksReady ? 'grid-cols-[auto_minmax(0,1fr)_auto_auto]' : 'grid-cols-[minmax(0,1fr)_auto_auto]'} items-center gap-x-4 border-t border-sparrow-rule dark:border-sparrow-dark-border px-4 py-2.5 text-sm first:border-t-0`}>
                  {ticksReady && (
                    <input
                      type="checkbox"
                      checked={isTicked(n)}
                      onChange={() => void toggleTick(n)}
                      aria-label={`Checked ${n.name}`}
                      title={n.checked_on && isTicked(n)
                        ? `Checked ${longDate(n.checked_on)}${nameFor(n.checked_by ?? null) ? ` by ${nameFor(n.checked_by ?? null)}` : ''}`
                        : 'Tick once you\'ve checked this number'}
                      className="h-4 w-4 accent-sparrow-green"
                    />
                  )}
                  <div className="min-w-0">
                    <span className="font-medium">{n.name}</span>
                    {n.on_services_list && (
                      <span className="ml-2 rounded-full bg-sparrow-green/10 px-2 py-0.5 text-[11px] font-semibold text-sparrow-green dark:text-sparrow-dark-green">
                        Also on every Assistance Programs printout
                      </span>
                    )}
                    {n.note && <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{n.note}</span>}
                  </div>
                  <span className="select-text whitespace-nowrap text-right tabular-nums">
                    <span className="block font-semibold">{n.phone}</span>
                    {n.tdd_phone && <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">TDD {n.tdd_phone}</span>}
                  </span>
                  <button
                    onClick={() => { setEditingId(n.id); setAdding(false); }}
                    className="text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green hover:underline"
                  >
                    Edit
                  </button>
                </div>
              ),
            )}
          </div>
        </section>
      ))}

      {printing && <PrintNumbers numbers={numbers} lastChecked={check?.last_checked_on ?? null} onDone={endPrint} />}
    </div>
  );
}

const BAR_TONE = {
  fresh: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
  due: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200',
  overdue: 'border-red-300 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
  never: 'border-sparrow-rule bg-sparrow-mist text-sparrow-ink dark:border-sparrow-dark-border dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-ink',
} as const;

/** The whole list is checked together every 2 years. Same colors as the Assistance Programs
 *  stamps: green, amber from two weeks before the Next check (a task arrives), red once it's
 *  overdue (a higher-priority task). */
function CheckBar({
  check,
  currentUserId,
  nameFor,
  ticks,
  onChanged,
}: {
  check: NumbersCheck;
  currentUserId: string;
  nameFor: (id: string | null) => string | null;
  /** Tick-box progress (migration 0248); null before it runs. */
  ticks: { done: number; total: number } | null;
  onChanged: () => void;
}) {
  const tone = numbersCheckTone(check);
  const unticked = ticks ? ticks.total - ticks.done : 0;
  // "✓ All checked" asks for the next check date. It's the only way to set that date (any time,
  // early is fine), and it can't be more than 2 years out -- so the check can't just be pushed
  // back again and again (decided 2026-11-13; the database enforces it too).
  const [asking, setAsking] = useState(false);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const maxDate = twoYearsFrom(todayISO());

  const open = () => {
    setAsking(true);
    setError(null);
    setDate(maxDate);
  };

  const save = async () => {
    if (!date) { setError('Pick a date.'); return; }
    if (date <= todayISO()) { setError('Pick a date after today.'); return; }
    if (date > maxDate) { setError('The next check can be 2 years away at most.'); return; }
    setBusy(true); setError(null);
    try {
      await markNumbersChecked(currentUserId, date);
      setAsking(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const who = nameFor(check.last_checked_by);
  const last = check.last_checked_on ? `All numbers last checked ${longDate(check.last_checked_on)}${who ? ` by ${who}` : ''}` : null;
  const next = check.next_check_on ? longDate(check.next_check_on) : null;

  let message: string;
  if (tone === 'never') message = ticks
    ? "The full list hasn't been checked yet. Tick each number as you check it; your ticks are saved, so you can finish another day. Then click ✓ All checked."
    : "The full list hasn't been checked yet. Once you've called or looked up every number, click ✓ All checked.";
  else if (tone === 'due') message = `Time to check every number. Due ${next}. Call or look up each one, fix any that changed, then click ✓ All checked.`;
  else if (tone === 'overdue') message = `Overdue: every number should have been checked by ${next}. Call or look up each one, fix any that changed, then click ✓ All checked.`;
  else message = `${last} · Next check ${next}`;

  return (
    <div className={`rounded-xl border px-4 py-3 text-sm ${BAR_TONE[tone]}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="mr-auto flex min-w-0 items-start gap-2">
          {tone !== 'never' && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-current" aria-hidden />}
          <span>
            {message}
            {tone !== 'fresh' && last && <span className="block text-xs opacity-80">{last}</span>}
            {ticks && ticks.done > 0 && (
              <span className="block text-xs font-medium">{ticks.done} of {ticks.total} checked so far</span>
            )}
          </span>
        </span>
        {!asking && (
          <button type="button" onClick={open} className="btn-primary px-3 py-1.5 text-sm">
            ✓ All checked
          </button>
        )}
      </div>
      {asking && (
        <form
          onSubmit={(e) => { e.preventDefault(); void save(); }}
          className="mt-3 flex flex-wrap items-end gap-2 border-t border-current/15 pt-3"
        >
          <label className="block">
            <span className="field-label">When should the next check be? (2 years at most)</span>
            <input type="date" value={date} min={todayISO()} max={maxDate} onChange={(e) => setDate(e.target.value)} className="field-input" />
          </label>
          {unticked > 0 && (
            <p className="w-full text-xs font-medium">
              {unticked} number{unticked === 1 ? " isn't" : "s aren't"} ticked yet. Saving marks the whole list checked anyway and clears the ticks.
            </p>
          )}
          <button type="button" onClick={() => setAsking(false)} className="btn-secondary px-3 py-1.5 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="btn-primary">{busy ? 'Saving…' : unticked > 0 ? 'Mark all checked anyway' : 'Save'}</button>
          {error && <p className="w-full text-xs text-priority-p1">{error}</p>}
        </form>
      )}
    </div>
  );
}

function NumberForm({
  tddOk,
  initial,
  onSave,
  onCancel,
  onRemove,
}: {
  /** Migration 0252 has run: show the TDD box and save it. */
  tddOk: boolean;
  initial?: ResidentNumber;
  onSave: (input: NumberInput) => Promise<void>;
  onCancel: () => void;
  onRemove?: () => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [tdd, setTdd] = useState(initial?.tdd_phone ?? '');
  // No default group: whoever adds it picks one.
  const [group, setGroup] = useState<NumberGroup | ''>(initial?.group_key ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [pin, setPin] = useState(initial?.on_services_list ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const missingName = !name.trim();
  const missingPhone = !phone.trim();
  const missingGroup = !group;

  const save = async () => {
    setTried(true);
    if (missingName || missingPhone || missingGroup) return;
    setBusy(true); setError(null);
    try {
      await onSave({
        name: name.trim(), phone: phone.trim(), group_key: group as NumberGroup, note: note.trim() || null, on_services_list: pin,
        // Only sent once 0252 adds the column, so saving works before then.
        ...(tddOk ? { tdd_phone: tdd.trim() || null } : {}),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!onRemove) return;
    setBusy(true); setError(null);
    try { await onRemove(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not remove.'); setBusy(false); }
  };

  const err = (bad: boolean) => (tried && bad ? ' field-input-error' : '');

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      className="grid gap-3 rounded-xl border border-sparrow-gold bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10 p-4"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="field-label field-label-required">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={`field-input${err(missingName)}`} placeholder="e.g. Corvallis Police" />
        </label>
        <div className="space-y-2">
          <label className="block">
            <span className="field-label field-label-required">Phone</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className={`field-input${err(missingPhone)}`} placeholder="e.g. 541-766-6924" />
          </label>
          {tddOk && (
            <label className="block">
              <span className="field-label">TDD number (optional)</span>
              <input value={tdd} onChange={(e) => setTdd(e.target.value)} className="field-input" placeholder="e.g. 711" />
              <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                The line a Deaf caller uses with a TDD (text telephone). Shows right under the main number.
              </span>
            </label>
          )}
        </div>
        <label className="block">
          <span className="field-label field-label-required">Group</span>
          <select value={group} onChange={(e) => setGroup(e.target.value as NumberGroup)} className={`field-input${err(missingGroup)}`}>
            <option value="" disabled>Pick a group…</option>
            {NUMBER_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Short note (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} className="field-input" placeholder="e.g. Non-emergency · Fax 541-766-6011" />
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} className="mt-0.5 h-4 w-4 accent-sparrow-green" />
        <span>
          Also put it at the bottom of every Assistance Programs printout
          <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">For numbers everyone should keep, like 911 and 988.</span>
        </span>
      </label>
      {tried && (missingName || missingPhone || missingGroup) && (
        <p className="text-xs text-priority-p1">Name, phone and group are required.</p>
      )}
      {error && <p className="text-xs text-priority-p1">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {onRemove && !confirmRemove && (
          <button type="button" onClick={() => setConfirmRemove(true)} className="mr-auto text-xs font-medium text-priority-p1 hover:underline">
            Remove this number
          </button>
        )}
        {onRemove && confirmRemove && (
          <span className="mr-auto flex flex-wrap items-center gap-2 text-xs">
            Remove {initial?.name}?
            <button type="button" onClick={() => setConfirmRemove(false)} className="btn-secondary px-2 py-1 text-xs">Keep it</button>
            <button type="button" onClick={() => void remove()} disabled={busy} className="rounded-lg bg-priority-p1 px-2 py-1 text-xs font-medium text-white disabled:opacity-50">Remove it</button>
          </span>
        )}
        <span className={onRemove ? '' : 'ml-auto'} />
        <button type="button" onClick={onCancel} className="btn-secondary px-3 py-1.5 text-sm">Cancel</button>
        <button type="submit" disabled={busy} className="btn-primary">{initial ? 'Save' : 'Add number'}</button>
      </div>
    </form>
  );
}
