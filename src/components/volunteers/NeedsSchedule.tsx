// A program's volunteer needs: post one-time or repeating needs, set a regular
// for repeating ones, see the next 2 weeks or a month calendar, approve people
// asking to take a spot, and handle "can't make it" so someone else can fill in.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { MultiSelectDropdown } from '@/components/MultiSelectDropdown';
import { localDate } from '@/lib/date';
import {
  REPEAT_LABEL,
  addDays,
  addToDate,
  dayLabel,
  decideRequest,
  endNeed,
  fetchNeeds,
  jobsOf,
  markCantMakeIt,
  occurrencesBetween,
  removeFromDate,
  runNeedReminders,
  saveNeedOrJobs,
  skipDate,
  timeRange,
  type JobInput,
  type NeedApproval,
  type NeedInput,
  type NeedRepeat,
  type NeedsData,
  type Occurrence,
  type VolunteerNeed,
} from '@/lib/volunteer-needs';
import type { ProgramVolunteer, VolunteerRole } from '@/lib/volunteers';

const CHIP = {
  green: 'bg-sparrow-sage text-sparrow-green dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-green',
  gold: 'bg-sparrow-cream text-[#8A5E00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold',
  gray: 'bg-sparrow-mist text-sparrow-gray dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-gray',
};

export function NeedsSchedule({ program, people, roles }: { program: string; people: ProgramVolunteer[]; roles: VolunteerRole[] }) {
  const { profile } = useAuth();
  const [data, setData] = useState<NeedsData | null>(null);
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [editing, setEditing] = useState<VolunteerNeed | 'new' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = localDate();

  const load = useCallback(async () => {
    try {
      setData(await fetchNeeds(program));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load needs.');
    }
  }, [program]);

  useEffect(() => {
    void runNeedReminders().catch(() => undefined).then(load);
  }, [load]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusy(false);
    }
  }

  const nameOf = useCallback((id: string) => people.find((p) => p.partner_id === id)?.name ?? 'Former volunteer', [people]);
  const twoWeeks = useMemo(() => (data ? occurrencesBetween(data, today, addDays(today, 13)) : []), [data, today]);
  const monthStart = `${month}-01`;
  const monthEnd = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return `${month}-${String(last).padStart(2, '0')}`;
  }, [month]);
  const monthOcc = useMemo(() => (data ? occurrencesBetween(data, monthStart, monthEnd) : []), [data, monthStart, monthEnd]);

  if (!data) return <p className="py-4 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{err ?? 'Loading needs…'}</p>;
  if (!data.available) {
    return (
      <p className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-6 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        Needs & schedule switches on once the database update (0258) is run.
      </p>
    );
  }

  const soon = occurrencesBetween(data, today, addDays(today, 6));
  const needsYou: { key: string; occ: Occurrence; kind: 'request' | 'open'; partnerId?: string }[] = [];
  for (const o of twoWeeks) {
    for (const pid of o.requested) needsYou.push({ key: `r:${o.need.id}:${o.date}:${pid}`, occ: o, kind: 'request', partnerId: pid });
  }
  for (const o of soon) if (o.open > 0) needsYou.push({ key: `o:${o.need.id}:${o.date}`, occ: o, kind: 'open' });

  const series = data.needs.filter((n) => n.repeat !== 'none' && !n.is_group);
  const groups = data.needs.filter((n) => n.is_group);
  const shownDay = pickedDay ? occurrencesBetween(data, pickedDay, pickedDay) : [];

  return (
    <div className="space-y-5">
      {err && <p className="text-sm text-priority-p1">{err}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-1 text-sm">
          {([['list', 'Next 2 weeks'], ['calendar', 'Calendar']] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setView(k)}
              className={`rounded-md px-3 py-1 font-medium ${view === k ? 'bg-white dark:bg-sparrow-dark-surface shadow-sm' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>{l}</button>
          ))}
        </div>
        <button type="button" className="btn-primary ml-auto" onClick={() => setEditing('new')}>+ Post a need</button>
      </div>

      {editing && (
        <NeedForm
          program={program}
          need={editing === 'new' ? null : editing}
          regularIds={editing === 'new' ? [] : data.regulars.filter((r) => r.need_id === editing.id && (!r.until || r.until >= today)).map((r) => r.partner_id)}
          jobs={editing !== 'new' && editing.is_group ? jobsOf(data, editing.id) : []}
          people={people}
          roles={roles}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(input, regs, jobs) => run(async () => { await saveNeedOrJobs(input, regs, jobs, profile?.id ?? ''); setEditing(null); })}
        />
      )}

      {needsYou.length > 0 && (
        <section className="rounded-2xl border border-sparrow-gold/60 bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
          <h2 className="font-serif text-lg font-semibold">Needs you</h2>
          <ul className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
            {needsYou.map((n) => (
              <li key={n.key} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                <span className="min-w-0 flex-[1_1_320px]">
                  <b>{dayLabel(n.occ.date)} · {n.occ.need.title}.</b>{' '}
                  {n.kind === 'request'
                    ? <>{nameOf(n.partnerId!)} {n.occ.wantsRegular.includes(n.partnerId!) ? 'asked to be the regular from this date on.' : 'asked to take a spot.'}</>
                    : <>{n.occ.open} of {n.occ.need.spots} spot{n.occ.need.spots === 1 ? '' : 's'} still open{n.occ.off.length ? ` (${n.occ.off.map((o) => nameOf(o.partnerId)).join(', ')} can't make it)` : ''}.</>}
                </span>
                {n.kind === 'request' ? (
                  <>
                    <button type="button" className="btn-primary !py-1 text-xs" disabled={busy}
                      onClick={() => void run(() => decideRequest(n.occ.need.id, n.occ.date, n.partnerId!, true))}>Approve</button>
                    <button type="button" className="btn-secondary !py-1 text-xs" disabled={busy}
                      onClick={() => void run(() => decideRequest(n.occ.need.id, n.occ.date, n.partnerId!, false))}>Decline</button>
                  </>
                ) : (
                  <AddPerson occ={n.occ} people={people} busy={busy} onAdd={(pid) => run(() => addToDate(n.occ.need.id, n.occ.date, pid, profile?.id ?? ''))} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {view === 'list' ? (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
          <h2 className="font-serif text-lg font-semibold">Next 2 weeks</h2>
          {twoWeeks.length === 0 && <p className="mt-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Nothing scheduled. Use "Post a need" to add one.</p>}
          <DayGroups occ={twoWeeks} people={people} nameOf={nameOf} busy={busy} run={run} userId={profile?.id ?? ''} />
        </section>
      ) : (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
          <MonthGrid month={month} setMonth={(m) => { setMonth(m); setPickedDay(null); }} occ={monthOcc} picked={pickedDay} onPick={setPickedDay} today={today} />
          {pickedDay && (
            <div className="mt-4 border-t border-sparrow-rule dark:border-sparrow-dark-border pt-3">
              <h3 className="font-serif text-base font-semibold">{dayLabel(pickedDay)}</h3>
              {shownDay.length === 0 && <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Nothing that day.</p>}
              <DayGroups occ={shownDay} people={people} nameOf={nameOf} busy={busy} run={run} userId={profile?.id ?? ''} hideDate />
            </div>
          )}
        </section>
      )}

      {groups.length > 0 && (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
          <h2 className="font-serif text-lg font-semibold">Needs split into jobs</h2>
          <ul className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
            {groups.map((g) => {
              const jobs = jobsOf(data, g.id);
              return (
                <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm">
                  <div className="min-w-0 flex-[1_1_260px]">
                    <div className="font-semibold">{g.title}</div>
                    <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                      {jobs.map((j) => `${j.job_name ?? j.title} (${dayLabel(j.start_date)})`).join(' · ') || 'No jobs'}
                    </div>
                  </div>
                  <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setEditing(g)}>Edit</button>
                  <button type="button" className="btn-ghost !py-1 text-xs" disabled={busy}
                    onClick={() => { if (window.confirm(`Stop "${g.title}" and all its jobs? Past dates stay in history.`)) void run(() => endNeed(g.id)); }}>
                    Stop
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {series.length > 0 && (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
          <h2 className="font-serif text-lg font-semibold">Repeating needs</h2>
          <ul className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
            {series.map((n) => {
              const regs = data.regulars.filter((r) => r.need_id === n.id && (!r.until || r.until >= today));
              return (
                <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm">
                  <div className="min-w-0 flex-[1_1_200px]">
                    <div className="font-semibold">{n.title}</div>
                    <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                      {REPEAT_LABEL[n.repeat]}{n.repeat === 'monthly' ? '' : ` on ${new Date(`${n.start_date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })}s`}
                      {timeRange(n) ? ` · ${timeRange(n)}` : ''} · {n.spots} spot{n.spots === 1 ? '' : 's'}
                      {n.end_date ? ` · ends ${dayLabel(n.end_date)}` : ''}
                    </div>
                  </div>
                  <div className="flex-[1_1_160px] text-xs">Regular: {regs.length ? regs.map((r) => nameOf(r.partner_id)).join(', ') : 'none'}</div>
                  <div className="flex-[1_1_140px] text-xs">{n.approval === 'approve' ? 'You OK each person' : 'Anyone cleared can take it'}</div>
                  <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setEditing(n)}>Edit</button>
                  <button type="button" className="btn-ghost !py-1 text-xs" disabled={busy}
                    onClick={() => { if (window.confirm(`Stop "${n.title}"? Future dates disappear; past ones stay in history.`)) void run(() => endNeed(n.id)); }}>
                    Stop
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function eligible(occ: Occurrence, people: ProgramVolunteer[]): ProgramVolunteer[] {
  const on = new Set([...occ.regulars, ...occ.confirmed, ...occ.requested, ...occ.off.map((o) => o.partnerId)]);
  const roleSet = new Set(occ.need.role_ids);
  const seen = new Set<string>();
  return people.filter((p) => {
    if (p.status !== 'active' || on.has(p.partner_id) || seen.has(p.partner_id)) return false;
    if (roleSet.size && !(p.role_id && roleSet.has(p.role_id))) return false;
    seen.add(p.partner_id);
    return true;
  });
}

function AddPerson({ occ, people, busy, onAdd }: { occ: Occurrence; people: ProgramVolunteer[]; busy: boolean; onAdd: (pid: string) => void }) {
  const opts = eligible(occ, people);
  if (occ.open <= 0) return null;
  return (
    <select className="field-input !mt-0 !w-auto !py-1 text-xs" value="" disabled={busy || opts.length === 0}
      onChange={(e) => { if (e.target.value) onAdd(e.target.value); }} aria-label="Add someone to this date">
      <option value="">{opts.length ? '+ Add someone' : 'No one cleared to add'}</option>
      {opts.map((p) => <option key={p.partner_id} value={p.partner_id}>{p.name}</option>)}
    </select>
  );
}

function DayGroups({
  occ, people, nameOf, busy, run, userId, hideDate,
}: {
  occ: Occurrence[];
  people: ProgramVolunteer[];
  nameOf: (id: string) => string;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  userId: string;
  hideDate?: boolean;
}) {
  const dates = [...new Set(occ.map((o) => o.date))];
  return (
    <div className="mt-2 space-y-3">
      {dates.map((d) => (
        <div key={d} className="space-y-2">
          {!hideDate && <div className="pt-1 text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">{dayLabel(d)}</div>}
          {occ.filter((o) => o.date === d).map((o) => (
            <OccRow key={`${o.need.id}:${o.date}`} o={o} people={people} nameOf={nameOf} busy={busy} run={run} userId={userId} />
          ))}
        </div>
      ))}
    </div>
  );
}

function OccRow({
  o, people, nameOf, busy, run, userId,
}: {
  o: Occurrence;
  people: ProgramVolunteer[];
  nameOf: (id: string) => string;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  userId: string;
}) {
  const [offFor, setOffFor] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const chip = o.requested.length && o.open > 0
    ? { t: 'Needs your OK', c: CHIP.gold }
    : o.open > 0 ? { t: `${o.open} of ${o.need.spots} open`, c: CHIP.gold } : { t: 'Full', c: CHIP.green };
  return (
    <div className="space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-[1_1_220px]">
          <b>{o.need.title}</b>
          <span className="text-sparrow-gray dark:text-sparrow-dark-gray">
            {timeRange(o.need) ? ` · ${timeRange(o.need)}` : ''}{o.need.location ? ` · ${o.need.location}` : ''}{o.need.repeat !== 'none' ? ` · ${REPEAT_LABEL[o.need.repeat].toLowerCase()}` : ''}
          </span>
        </span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${chip.c}`}>{chip.t}</span>
        <AddPerson occ={o} people={people} busy={busy} onAdd={(pid) => void run(() => addToDate(o.need.id, o.date, pid, userId))} />
        <button type="button" className="btn-ghost !py-1 text-xs" disabled={busy}
          onClick={() => { if (window.confirm(`Skip ${o.need.title} on ${dayLabel(o.date)}?`)) void run(() => skipDate(o.need.id, o.date, true)); }}>
          Skip this date
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {o.regulars.map((pid) => (
          <Person key={pid} label={`${nameOf(pid)} (regular)`} action="Can't make it" busy={busy} onAction={() => { setOffFor(pid); setNote(''); }} />
        ))}
        {o.off.map((x) => (
          <Person key={x.partnerId} label={`${nameOf(x.partnerId)} can't make it${x.note ? `: "${x.note}"` : ''}`} struck action="Undo" busy={busy}
            onAction={() => void run(() => removeFromDate(o.need.id, o.date, x.partnerId))} />
        ))}
        {o.confirmed.map((pid) => (
          <Person key={pid} label={nameOf(pid)} action="Remove" busy={busy} onAction={() => void run(() => removeFromDate(o.need.id, o.date, pid))} />
        ))}
        {o.requested.map((pid) => (
          <span key={pid} className="inline-flex items-center gap-1.5 rounded-full bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-2.5 py-1 text-xs">
            {nameOf(pid)} {o.wantsRegular.includes(pid) ? 'asked to be the regular' : 'asked'}
            <button type="button" className="font-semibold text-sparrow-green hover:underline" disabled={busy}
              onClick={() => void run(() => decideRequest(o.need.id, o.date, pid, true))}>Approve</button>
            <button type="button" className="text-sparrow-gray hover:underline" disabled={busy}
              onClick={() => void run(() => decideRequest(o.need.id, o.date, pid, false))}>Decline</button>
          </span>
        ))}
        {o.regulars.length + o.off.length + o.confirmed.length + o.requested.length === 0 && (
          <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">No one yet.</span>
        )}
      </div>
      {offFor && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3">
          <div className="min-w-0 flex-[1_1_220px]">
            <label className="field-label" htmlFor={`off-${o.need.id}-${o.date}`}>{nameOf(offFor)} can't make it. Note (optional)</label>
            <input id={`off-${o.need.id}-${o.date}`} className="field-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <button type="button" className="btn-primary" disabled={busy}
            onClick={() => void run(async () => { await markCantMakeIt(o.need.id, o.date, offFor, note); setOffFor(null); })}>
            Open their spot
          </button>
          <button type="button" className="btn-ghost" onClick={() => setOffFor(null)}>Never mind</button>
        </div>
      )}
    </div>
  );
}

function Person({ label, action, onAction, busy, struck }: { label: string; action: string; onAction: () => void; busy: boolean; struck?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${struck ? 'bg-sparrow-mist text-sparrow-gray line-through decoration-1 dark:bg-sparrow-dark-surface2' : 'bg-sparrow-sage text-sparrow-green dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-green'}`}>
      {label}
      <button type="button" className="no-underline font-medium text-sparrow-ink/70 hover:underline dark:text-sparrow-dark-ink/70" style={{ textDecoration: 'none' }} disabled={busy} onClick={onAction}>
        {action}
      </button>
    </span>
  );
}

function MonthGrid({
  month, setMonth, occ, picked, onPick, today,
}: {
  month: string;
  setMonth: (m: string) => void;
  occ: Occurrence[];
  picked: string | null;
  onPick: (d: string) => void;
  today: string;
}) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  const shift = (n: number) => {
    const d = new Date(y, m - 1 + n, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <button type="button" className="btn-ghost" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
        <h2 className="font-serif text-lg font-semibold">{new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <button type="button" className="btn-ghost" onClick={() => shift(1)} aria-label="Next month">›</button>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d}>{d}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const dayOcc = occ.filter((o) => o.date === d);
          const open = dayOcc.some((o) => o.open > 0);
          return (
            <button key={d} type="button" onClick={() => onPick(d)}
              className={`flex min-h-[72px] flex-col gap-0.5 rounded-lg border p-1 text-left text-[11px] ${picked === d ? 'border-sparrow-green ring-1 ring-sparrow-green' : 'border-sparrow-rule dark:border-sparrow-dark-border'} ${d < today ? 'opacity-50' : ''}`}>
              <span className={`text-xs font-semibold ${d === today ? 'text-sparrow-green' : ''}`}>{Number(d.slice(8))}</span>
              {dayOcc.slice(0, 3).map((o) => (
                <span key={o.need.id} className={`truncate rounded px-1 ${o.open > 0 ? CHIP.gold : CHIP.green}`}>{o.need.title}</span>
              ))}
              {dayOcc.length > 3 && <span className="text-sparrow-gray">+{dayOcc.length - 3} more</span>}
              {open && <span className="sr-only">has open spots</span>}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Gold = open spots · green = filled. Click a day to see who's on and make changes.</p>
    </div>
  );
}

export function NeedForm({
  program, need, regularIds, jobs: initialJobs = [], people, roles, busy, onSave, onCancel,
}: {
  program: string;
  need: VolunteerNeed | null;
  regularIds: string[];
  /** The jobs already under this need, when it's split into jobs. */
  jobs?: VolunteerNeed[];
  people: ProgramVolunteer[];
  roles: VolunteerRole[];
  busy: boolean;
  /** jobs = null for a plain need. */
  onSave: (input: NeedInput, regulars: string[], jobs: JobInput[] | null) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<NeedInput>(() => ({
    id: need?.id,
    program_key: program,
    title: need?.title ?? '',
    role_ids: need?.role_ids ?? [],
    location: need?.location ?? '',
    notes: need?.notes ?? '',
    start_date: need?.start_date ?? '',
    start_time: need?.start_time?.slice(0, 5) ?? '',
    end_time: need?.end_time?.slice(0, 5) ?? '',
    repeat: need?.repeat ?? 'none',
    end_date: need?.end_date ?? '',
    spots: need?.spots ?? 1,
    approval: need?.approval ?? 'approve',
  }));
  const [regs, setRegs] = useState<string[]>(regularIds);
  // A big need (like a house flip) split into jobs; each has its own date and spots.
  const [split, setSplit] = useState(!!need?.is_group);
  const [jobs, setJobs] = useState<JobInput[]>(() =>
    initialJobs.length
      ? initialJobs.map((j) => ({ id: j.id, name: j.job_name ?? j.title, date: j.start_date, start_time: j.start_time?.slice(0, 5) ?? '', end_time: j.end_time?.slice(0, 5) ?? '', spots: j.spots }))
      : [{ name: '', date: '', start_time: '', end_time: '', spots: 1 }],
  );
  const setJob = (i: number, patch: Partial<JobInput>) => setJobs((js) => js.map((j, k) => (k === i ? { ...j, ...patch } : j)));
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof NeedInput>(k: K, v: NeedInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const roleSet = new Set(f.role_ids);
  const regularOpts = [...new Map(
    people.filter((p) => p.status === 'active' && (!roleSet.size || (p.role_id && roleSet.has(p.role_id)))).map((p) => [p.partner_id, p] as const),
  ).values()];

  function submit() {
    const role = roles.find((r) => r.id === f.role_ids[0]);
    if (!role) return setErr('Pick the role this need is for.');
    const input = { ...f, title: f.title.trim() || role.name };
    if (split) {
      const list = jobs.filter((j) => j.name.trim() || j.date);
      if (list.length === 0) return setErr('Add at least one job.');
      for (const j of list) {
        if (!j.name.trim()) return setErr('Every job needs a name.');
        if (!j.date) return setErr(`Pick a date for "${j.name.trim()}".`);
        if (j.end_time && j.start_time && j.end_time <= j.start_time) return setErr(`"${j.name.trim()}" ends before it starts.`);
      }
      return onSave(input, [], list);
    }
    if (!f.start_date) return setErr(f.repeat === 'none' ? 'Pick the date.' : 'Pick the first date.');
    if (f.end_time && f.start_time && f.end_time <= f.start_time) return setErr('The end time is before the start time.');
    if (regs.length > f.spots) return setErr('There are more regulars than spots.');
    onSave(input, regs, null);
  }

  return (
    <section className="space-y-3 rounded-2xl border border-sparrow-green/40 bg-white dark:bg-sparrow-dark-surface p-4 text-sm shadow-card sm:p-5">
      <h2 className="font-serif text-lg font-semibold">{need ? 'Edit need' : 'Post a need'}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="field-label field-label-required" htmlFor="nf-role">Role</label>
          <select id="nf-role" className="field-input" value={f.role_ids[0] ?? ''} onChange={(e) => set('role_ids', e.target.value ? [e.target.value] : [])}>
            <option value="">Pick a role…</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Only people cleared for this role see it.</p>
        </div>
        <div>
          <label className="field-label" htmlFor="nf-title">What is it?</label>
          <input id="nf-title" className="field-input" value={f.title} onChange={(e) => set('title', e.target.value)}
            placeholder={roles.find((r) => r.id === f.role_ids[0])?.name ?? 'e.g. Shiloh house flip'} />
        </div>
        {!need && (
          <label className="flex min-h-[36px] items-center gap-2 sm:col-span-2">
            <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
            <span><b>Split into jobs</b> <span className="text-sparrow-gray dark:text-sparrow-dark-gray">(for a big need like a house flip: sorting, cleaning, shopping, setting up; volunteers sign up for a job)</span></span>
          </label>
        )}
        {split && (
          <div className="space-y-2 rounded-xl bg-sparrow-mist/70 p-3 dark:bg-sparrow-dark-surface2 sm:col-span-2">
            {jobs.map((j, i) => (
              <div key={i} className="grid items-end gap-2 sm:grid-cols-[1.6fr_1fr_.8fr_.8fr_.6fr_auto]">
                <div><label className="field-label" htmlFor={`jb-n-${i}`}>Job {i + 1}</label><input id={`jb-n-${i}`} className="field-input" value={j.name} onChange={(e) => setJob(i, { name: e.target.value })} placeholder="e.g. Clean" /></div>
                <div><label className="field-label" htmlFor={`jb-d-${i}`}>Date</label><input id={`jb-d-${i}`} type="date" className="field-input" value={j.date} onChange={(e) => setJob(i, { date: e.target.value })} /></div>
                <div><label className="field-label" htmlFor={`jb-s-${i}`}>Start</label><input id={`jb-s-${i}`} type="time" className="field-input" value={j.start_time} onChange={(e) => setJob(i, { start_time: e.target.value })} /></div>
                <div><label className="field-label" htmlFor={`jb-e-${i}`}>End</label><input id={`jb-e-${i}`} type="time" className="field-input" value={j.end_time} onChange={(e) => setJob(i, { end_time: e.target.value })} /></div>
                <div><label className="field-label" htmlFor={`jb-p-${i}`}>Spots</label><input id={`jb-p-${i}`} type="number" min={1} max={50} className="field-input" value={j.spots} onChange={(e) => setJob(i, { spots: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} /></div>
                <button type="button" className="btn-ghost mb-1" aria-label={`Remove job ${i + 1}`} disabled={jobs.length === 1} onClick={() => setJobs((js) => js.filter((_, k) => k !== i))}>×</button>
              </div>
            ))}
            <button type="button" className="btn-ghost !px-0 text-sm" onClick={() => setJobs((js) => [...js, { name: '', date: '', start_time: '', end_time: '', spots: 1 }])}>+ Add a job</button>
          </div>
        )}
        {!split && <>
        <div>
          <label className="field-label field-label-required" htmlFor="nf-date">{f.repeat === 'none' ? 'Date' : 'First date'}</label>
          <input id="nf-date" type="date" className="field-input" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="field-label" htmlFor="nf-st">Start</label>
            <input id="nf-st" type="time" className="field-input" value={f.start_time} onChange={(e) => set('start_time', e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="nf-et">End</label>
            <input id="nf-et" type="time" className="field-input" value={f.end_time} onChange={(e) => set('end_time', e.target.value)} />
          </div>
        </div>
        <div>
          <label className="field-label" htmlFor="nf-rep">Repeats</label>
          <select id="nf-rep" className="field-input" value={f.repeat} onChange={(e) => set('repeat', e.target.value as NeedRepeat)}>
            {(Object.keys(REPEAT_LABEL) as NeedRepeat[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
          </select>
        </div>
        {f.repeat !== 'none' && (
          <div>
            <label className="field-label" htmlFor="nf-end">Last date (blank = keeps going)</label>
            <input id="nf-end" type="date" className="field-input" value={f.end_date} onChange={(e) => set('end_date', e.target.value)} />
          </div>
        )}
        <div>
          <label className="field-label" htmlFor="nf-spots">Spots</label>
          <input id="nf-spots" type="number" min={1} max={50} className="field-input" value={f.spots}
            onChange={(e) => set('spots', Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
        </div>
        <div>
          <label className="field-label" htmlFor="nf-loc">Where</label>
          <input id="nf-loc" className="field-input" value={f.location} onChange={(e) => set('location', e.target.value)} />
        </div>
        {f.repeat !== 'none' && (
          <div className="sm:col-span-2">
            <span className="field-label">Regular volunteer(s) — put on every date</span>
            <MultiSelectDropdown options={regularOpts.map((p) => ({ value: p.partner_id, label: p.name }))} selected={regs}
              onChange={setRegs} placeholder="No regular (people pick dates)" />
            <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              They're on every date and can say they can't make one. That spot then opens for someone else.
            </p>
          </div>
        )}
        </>}
        {split && (
          <div>
            <label className="field-label" htmlFor="nf-loc2">Where</label>
            <input id="nf-loc2" className="field-input" value={f.location} onChange={(e) => set('location', e.target.value)} />
          </div>
        )}
        <fieldset className="sm:col-span-2">
          <legend className="field-label">Open spots</legend>
          {([['approve', 'I approve each person (they ask, you OK it)'], ['open', 'Anyone cleared for the role can take it']] as [NeedApproval, string][]).map(([v, l]) => (
            <label key={v} className="flex min-h-[32px] items-center gap-2">
              <input type="radio" name="nf-appr" checked={f.approval === v} onChange={() => set('approval', v)} /> {l}
            </label>
          ))}
        </fieldset>
        <div className="sm:col-span-2">
          <label className="field-label" htmlFor="nf-notes">Notes for volunteers</label>
          <textarea id="nf-notes" className="field-input" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
      </div>
      {err && <p className="text-priority-p1">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={submit}>{need ? 'Save changes' : 'Post need'}</button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
