// A program's own Volunteers view (LCP Room, Twin Oaks Room, and the General /
// Prayer sub-tabs in Partnerships). The program meets new volunteers, says Yes
// (with the role) or Not cleared, checks off its own steps, and marks people
// done. Everything goes through the volunteer_program_* RPCs, so a program only
// ever sees its own volunteers and "Cleared" / "Being screened" — never check details.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { localDate } from '@/lib/date';
import {
  daysUntil,
  decideVolunteer,
  fetchCatalog,
  fetchProgramVolunteers,
  markVolunteerDone,
  setProgramStep,
  setRoleLooking,
  type ProgramVolunteer,
  type VolunteerProgram,
  type VolunteerRole,
} from '@/lib/volunteers';
import { NeedsSchedule } from './NeedsSchedule';
import { VolunteerHoursSection } from './VolunteerHoursSection';
import { openChat, volunteerThreadKey } from '@/lib/external-chat';

function fmt(iso: string | null): string {
  if (!iso) return '';
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const CHIP = {
  green: 'bg-sparrow-sage text-sparrow-green dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-green',
  gold: 'bg-sparrow-cream text-[#8A5E00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold',
  gray: 'bg-sparrow-mist text-sparrow-gray dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-gray',
};

type Section = 'people' | 'needs' | 'roles';

export function ProgramVolunteers({
  program, onChanged, initialSection = 'people', toMeetOnly = false,
}: {
  program: string;
  onChanged?: () => void;
  initialSection?: Section;
  /** Only the "To meet" box, and only when someone is waiting (Prayer team in Partnerships). */
  toMeetOnly?: boolean;
}) {
  const [rows, setRows] = useState<ProgramVolunteer[] | null>(null);
  const [roles, setRoles] = useState<VolunteerRole[]>([]);
  const [prog, setProg] = useState<VolunteerProgram | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [list, cat] = await Promise.all([fetchProgramVolunteers(program), fetchCatalog()]);
      setRows(list);
      setRoles(cat.roles.filter((r) => r.program_key === program && r.active));
      setProg(cat.programs.find((p) => p.key === program) ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load volunteers.');
    } finally {
      setLoading(false);
    }
  }, [program]);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = useCallback(async () => {
    await load();
    onChanged?.();
  }, [load, onChanged]);

  const toMeet = useMemo(() => (rows ?? []).filter((r) => r.status === 'meeting'), [rows]);
  const roster = useMemo(() => (rows ?? []).filter((r) => r.status !== 'meeting'), [rows]);
  const label = prog?.label ?? 'This program';
  const [section, setSection] = useState<Section>(initialSection);
  // The prayer team has no sign-up needs (everyone comes to the monthly meeting) and its
  // one role is set up by Partnerships, so it only has People.
  const sections: [Section, string][] = program === 'partnerships'
    ? [['people', 'People']]
    : [['people', 'People'], ['needs', 'Needs & schedule'], ['roles', 'Roles']];

  if (toMeetOnly) {
    if (loading || !rows || toMeet.length === 0) return null;
    return (
      <section className="rounded-2xl border border-sparrow-gold/60 bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
        <h2 className="font-serif text-lg font-semibold">To meet <span className={`ml-1 rounded-full px-2.5 py-0.5 align-middle text-xs font-medium ${CHIP.gold}`}>{toMeet.length} waiting</span></h2>
        <div className="mt-3 space-y-4">
          {toMeet.map((v) => <MeetCard key={v.assignment_id} v={v} roles={roles} programLabel={label} onDone={changed} />)}
        </div>
      </section>
    );
  }
  if (loading) return <p className="py-6 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading volunteers…</p>;
  if (rows === null) {
    return (
      <p className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-6 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        The volunteer system is almost ready. It switches on once the database update (0257) is run.
      </p>
    );
  }

  const tabs = (
    <div className="inline-flex rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-1 text-sm">
      {sections.map(([k, l]) => (
        <button key={k} type="button" onClick={() => setSection(k)}
          className={`rounded-md px-3 py-1 font-medium ${section === k ? 'bg-white dark:bg-sparrow-dark-surface shadow-sm' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
          {l}{k === 'people' && toMeet.length > 0 ? ` (${toMeet.length} to meet)` : ''}
        </button>
      ))}
    </div>
  );

  if (section === 'roles') {
    return (
      <div className="space-y-5">
        {tabs}
        <RolesList roles={roles} rows={rows} programLabel={label} onChanged={load} />
      </div>
    );
  }

  if (section === 'needs') {
    return (
      <div className="space-y-5">
        {tabs}
        <NeedsSchedule program={program} people={rows} roles={roles} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {tabs}
      {error && <p className="text-sm text-priority-p1">{error}</p>}

      <section className="rounded-2xl border border-sparrow-gold/60 bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-serif text-lg font-semibold">To meet</h2>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${toMeet.length ? CHIP.gold : CHIP.gray}`}>
            {toMeet.length === 0 ? 'Nobody waiting' : `${toMeet.length} waiting`}
          </span>
        </div>
        <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          Partnerships sends people here once their general paperwork is signed. Meet them however {label} usually does, then decide.
        </p>
        <div className="mt-4 space-y-4">
          {toMeet.length === 0 && (
            <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No one is waiting to meet {label} right now.</p>
          )}
          {toMeet.map((v) => (
            <MeetCard key={v.assignment_id} v={v} roles={roles} programLabel={label} onDone={changed} />
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
        <h2 className="font-serif text-lg font-semibold">{label} volunteers</h2>
        {roster.length === 0 ? (
          <p className="mt-3 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No volunteers yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
            {roster.map((v) => (
              <RosterRow key={v.assignment_id} v={v} program={program} onChanged={changed} />
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          "Cleared to serve" means Partnerships finished the paperwork for that role. "Mark as done" hands someone back to Partnerships to close out.
        </p>
      </section>
    </div>
  );
}

function MeetCard({ v, roles, programLabel, onDone }: { v: ProgramVolunteer; roles: VolunteerRole[]; programLabel: string; onDone: () => Promise<void> }) {
  const [decision, setDecision] = useState<'yes' | 'no' | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const waited = v.sent_at ? -daysUntil(v.sent_at.slice(0, 10), localDate()) : 0;

  async function submit() {
    if (!decision) return setErr('Choose Yes or Not cleared.');
    if (decision === 'yes' && picked.length === 0) return setErr('Pick at least one role.');
    setBusy(true);
    setErr(null);
    try {
      await decideVolunteer(v.assignment_id, decision === 'yes', picked, false, note);
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap gap-5 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-4">
      <div className="min-w-0 flex-[1_1_260px] space-y-1.5 text-sm">
        <div className="text-base font-semibold">{v.name}</div>
        <div className="text-sparrow-gray dark:text-sparrow-dark-gray">
          {[v.email, v.phone].filter(Boolean).join(' · ') || 'No contact info yet'}
          {v.best_contact && <> · prefers {v.best_contact}</>}
        </div>
        {v.interests && <div><b>Interested in:</b> {v.interests}</div>}
        {v.availability && <div><b>Free:</b> {v.availability}</div>}
        {v.about && <div><b>About them:</b> {v.about}</div>}
        <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Sent over {fmt(v.sent_at)}{waited > 0 ? ` · ${waited} day${waited === 1 ? '' : 's'} ago` : ''}
        </div>
      </div>
      <div className="min-w-0 flex-[1_1_340px] space-y-3 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3">
        <fieldset>
          <legend className="field-label field-label-required">Decision</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {(['yes', 'no'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDecision(d)}
                aria-pressed={decision === d}
                className={decision === d ? 'btn-primary' : 'btn-secondary bg-white dark:bg-sparrow-dark-surface'}
              >
                {d === 'yes' ? 'Yes' : 'Not cleared'}
              </button>
            ))}
          </div>
        </fieldset>
        {decision === 'yes' && (
          <fieldset>
            <legend className="field-label field-label-required">Role(s)</legend>
            {roles.length === 0 ? (
              <p className="mt-1 text-sm text-priority-p1">{programLabel} has no roles yet. Email the Partnerships Manager to set one up.</p>
            ) : (
              <div className="mt-1 grid gap-x-3 sm:grid-cols-2">
                {roles.map((r) => (
                  <label key={r.id} className="flex min-h-[36px] items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={picked.includes(r.id)}
                      onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))}
                    />
                    {r.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )}
        <div>
          <label className="field-label" htmlFor={`note-${v.assignment_id}`}>Note for Partnerships</label>
          <textarea
            id={`note-${v.assignment_id}`}
            className="field-input"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Anything they should know"
          />
        </div>
        {err && <p className="text-sm text-priority-p1">{err}</p>}
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void submit()}>
          {busy ? 'Sending…' : 'Send to Partnerships'}
        </button>
      </div>
    </div>
  );
}

function RosterRow({ v, program, onChanged }: { v: ProgramVolunteer; program: string; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const expDays = v.next_expiry ? daysUntil(v.next_expiry) : null;

  let chip: { text: string; tone: keyof typeof CHIP };
  if (v.end_requested_at) chip = { text: 'Stepping back', tone: 'gray' };
  else if (v.status === 'screening') chip = { text: 'Being screened', tone: 'gold' };
  else if (expDays !== null && expDays <= 30) chip = { text: `Paperwork due ${fmt(v.next_expiry)}`, tone: 'gold' };
  else chip = { text: 'Cleared to serve', tone: 'green' };

  async function toggle(key: string, done: boolean) {
    setBusy(true);
    setErr(null);
    try {
      await setProgramStep(v.assignment_id, key, done);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusy(false);
    }
  }

  async function markDone() {
    setBusy(true);
    setErr(null);
    try {
      await markVolunteerDone(v.assignment_id, note);
      setDoneOpen(false);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusy(false);
    }
  }

  const stepsDone = v.steps.filter((s) => s.done_on).length;

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <button type="button" onClick={() => setOpen((o) => !o)} className="min-w-0 flex-[1_1_180px] text-left font-semibold hover:underline" aria-expanded={open}>
          {v.name}
        </button>
        <span className="flex-[1_1_160px] text-sparrow-ink dark:text-sparrow-dark-ink">
          {v.role_name ?? 'Role not set'}
        </span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${CHIP[chip.tone]}`}>{chip.text}</span>
        <span className="flex-[0_1_150px] text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          {v.steps.length === 0 ? '' : stepsDone === v.steps.length ? 'Our steps done' : `Our steps: ${stepsDone} of ${v.steps.length}`}
        </span>
        {!v.end_requested_at && (
          <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setDoneOpen((o) => !o)}>
            Mark as done
          </button>
        )}
      </div>
      {doneOpen && (
        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3">
          <div className="min-w-0 flex-[1_1_260px]">
            <label className="field-label" htmlFor={`done-${v.assignment_id}`}>Anything Partnerships should know? (optional)</label>
            <input id={`done-${v.assignment_id}`} className="field-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void markDone()}>
            Send to Partnerships to close out
          </button>
          <button type="button" className="btn-ghost" onClick={() => setDoneOpen(false)}>Never mind</button>
        </div>
      )}
      {open && (
        <div className="mt-2 grid gap-3 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3 text-sm sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="field-label">Contact</span>
              <button type="button" className="btn-primary !py-1 text-xs"
                onClick={() => openChat(volunteerThreadKey(v.partner_id, program), { title: v.name, tag: 'Volunteer' })}>
                Message
              </button>
            </div>
            <div>{v.email ?? 'No email'}</div>
            <div>{v.phone ?? 'No phone'}</div>
            {v.best_contact && <div className="text-sparrow-gray dark:text-sparrow-dark-gray">Prefers {v.best_contact}</div>}
            {v.availability && <div className="pt-1"><b>Free:</b> {v.availability}</div>}
            {v.decision_note && <div className="pt-1 text-sparrow-gray dark:text-sparrow-dark-gray">Your note: "{v.decision_note}"</div>}
          </div>
          <div className="space-y-1">
            <div className="field-label">Our steps</div>
            {v.steps.length === 0 && <div className="text-sparrow-gray dark:text-sparrow-dark-gray">None set for this role.</div>}
            {v.steps.map((s) => (
              <label key={s.key} className="flex min-h-[32px] items-center gap-2">
                <input type="checkbox" disabled={busy} checked={!!s.done_on} onChange={(e) => void toggle(s.key, e.target.checked)} />
                {s.label}
                {s.done_on && <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{fmt(s.done_on)}</span>}
              </label>
            ))}
          </div>
        </div>
      )}
      {open && (
        <div className="mt-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
          <VolunteerHoursSection partnerId={v.partner_id} />
        </div>
      )}
      {err && <p className="mt-1 text-sm text-priority-p1">{err}</p>}
    </li>
  );
}

/** A room's roles: read-only (Partnerships sets them up), plus the "Looking for more people" switch. */
function RolesList({ roles, rows, programLabel, onChanged }: { roles: VolunteerRole[]; rows: ProgramVolunteer[]; programLabel: string; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function flip(r: VolunteerRole) {
    setBusy(r.id);
    setErr(null);
    try {
      await setRoleLooking(r.id, !r.looking_for_more);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
      <h2 className="font-serif text-lg font-semibold">{programLabel} volunteer roles</h2>
      <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        Turning on "Looking for more people" adds the role to Open volunteer positions in Partnerships and to "Roles we're looking for" in the volunteer app.
      </p>
      {err && <p className="mt-2 text-sm text-priority-p1">{err}</p>}
      <ul className="mt-3 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
        {roles.length === 0 && <li className="py-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No roles yet.</li>}
        {roles.map((r) => {
          const active = rows.filter((v) => v.role_id === r.id && v.status === 'active').length;
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-0 flex-[1_1_260px]">
                <div className="font-semibold">{r.name}</div>
                <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  {r.description}{r.description && r.full_description_url ? ' ' : ''}
                  {r.full_description_url && <a href={r.full_description_url} target="_blank" rel="noreferrer" className="text-sparrow-green hover:underline dark:text-sparrow-dark-green">Full description</a>}
                </div>
              </div>
              <span className="w-24 text-sparrow-gray dark:text-sparrow-dark-gray">{active} active</span>
              <button type="button" role="switch" aria-checked={!!r.looking_for_more} disabled={busy === r.id} onClick={() => void flip(r)}
                className="flex w-60 items-center gap-2 text-left">
                <span className={`relative inline-block h-5 w-9 shrink-0 rounded-full transition ${r.looking_for_more ? 'bg-sparrow-green dark:bg-sparrow-dark-green' : 'bg-[#CFCFCF] dark:bg-sparrow-dark-border'}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${r.looking_for_more ? 'left-[18px]' : 'left-0.5'}`} />
                </span>
                {r.looking_for_more ? <b>Looking for more people</b> : <span className="text-sparrow-gray dark:text-sparrow-dark-gray">Not looking right now</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Need a new role? Email the Partnerships Manager. A new role needs its description and agreement written first.
      </p>
    </section>
  );
}

/** Count for tab badges / Home cards: people waiting to be met. */
export async function countToMeet(program: string): Promise<number> {
  try {
    const list = await fetchProgramVolunteers(program);
    return (list ?? []).filter((r) => r.status === 'meeting').length;
  } catch {
    return 0;
  }
}
