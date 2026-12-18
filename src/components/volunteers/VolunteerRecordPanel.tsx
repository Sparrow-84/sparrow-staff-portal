// One volunteer's record, for Partnerships: what everyone signs, each role's
// checklist (Partnerships' items + the program's own steps), renewals, history,
// and the actions that move them along (start paperwork, send to a program,
// add a role, close out).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Drawer } from '@/components/lcp/Drawer';
import { AppInviteButton, ReminderButton } from './VolunteerEmailButtons';
import { VolunteerHoursSection } from './VolunteerHoursSection';
import { VolunteerEmailComposer } from './VolunteerEmailComposer';
import type { VolunteerEmailKind } from '@/lib/volunteer-emails';
import { openChat, volunteerChatOptions, volunteerThreadKey } from '@/lib/external-chat';
import { localDate } from '@/lib/date';
import type { Profile } from '@/lib/types';
import {
  addRoleDirect,
  clearedNotHandled,
  markClearedHandled,
  addVolunteerToDirectoryAs,
  clearItem,
  closeOut,
  daysUntil,
  fetchVolunteerEvents,
  isItemDone,
  isOpenAssignment,
  programLabel,
  programStepsForRole,
  requirementsForAssignment,
  saveItem,
  sendToProgram,
  setVolunteerStatus,
  updateVolunteerContact,
  updateVolunteerInfo,
  volunteerDocUrl,
  VOLUNTEER_APP_URL,
  type VolunteerAssignment,
  type VolunteerData,
  type VolunteerEvent,
  type VolunteerItem,
  type VolunteerRequirement,
} from '@/lib/volunteers';

function fmt(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '';
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}),
  });
}

const STATUS_CHIP: Record<string, string> = {
  meeting: 'Meeting the program',
  screening: 'Screening',
  active: 'Active',
  ended: 'Ended',
  declined: 'Not cleared',
};

export function VolunteerRecordPanel({
  open,
  partnerId,
  data,
  profiles,
  currentUserId,
  onClose,
  onChanged,
  onOpenDirectory,
}: {
  open: boolean;
  partnerId: string | null;
  data: VolunteerData;
  profiles: Profile[];
  currentUserId: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenDirectory?: (partnerId: string) => void;
}) {
  const person = data.people.find((p) => p.partner_id === partnerId) ?? null;
  const [events, setEvents] = useState<VolunteerEvent[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendProgram, setSendProgram] = useState('');
  const [addRole, setAddRole] = useState('');
  const [editInfo, setEditInfo] = useState(false);
  const [editContact, setEditContact] = useState<{ name: string; email: string; phone: string } | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [composer, setComposer] = useState<{ kind: VolunteerEmailKind; assignment?: VolunteerAssignment } | null>(null);
  const [chatOptions, setChatOptions] = useState<{ program_key: string; label: string }[]>([]);

  useEffect(() => {
    if (!partnerId) return;
    void volunteerChatOptions(partnerId).then(setChatOptions);
  }, [partnerId, data.assignments]);

  const loadEvents = useCallback(async () => {
    if (!partnerId) return;
    try {
      setEvents(await fetchVolunteerEvents(partnerId));
    } catch {
      setEvents([]);
    }
  }, [partnerId]);

  useEffect(() => {
    void loadEvents();
    setSendProgram('');
    setAddRole('');
    setEditContact(null);
    setEditInfo(false);
    setErr(null);
  }, [loadEvents]);

  const assignments = useMemo(
    () => data.assignments.filter((a) => a.partner_id === partnerId),
    [data.assignments, partnerId],
  );
  const openAssignments = assignments.filter(isOpenAssignment);
  const closedAssignments = assignments.filter((a) => !isOpenAssignment(a));
  const itemOf = (key: string) => data.items.find((i) => i.partner_id === partnerId && i.requirement_key === key);
  const everyone = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'everyone');

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await onChanged();
      await loadEvents();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!person) {
    return <Drawer open={open} onClose={onClose} title="Volunteer"><p className="text-sm">Not found.</p></Drawer>;
  }
  const name = person.partner?.name ?? 'Volunteer';
  const firstName = name.split(' ')[0];
  const nameOfProfile = (id: string | null) => profiles.find((p) => p.id === id)?.full_name.split(' ')[0] ?? '';

  // Which roles can still be added directly (no meeting step needed).
  const directRoles = data.roles.filter((r) => r.active);
  // Only a volunteer (not a donor or community partner): they're not in the Directory list.
  const volunteerOnly = (person.partner?.type ?? 'volunteer') === 'volunteer' && !(person.partner?.secondary_types ?? []).some((t) => t !== 'volunteer');
  const otherCategories = [person.partner?.type, ...(person.partner?.secondary_types ?? [])]
    .filter((t): t is string => !!t && t !== 'volunteer')
    .map((t) => (t === 'donor' ? 'Donor' : t === 'community' ? 'Community partner' : t));
  const stageText =
    person.status === 'inquiry' ? 'New inquiry'
    : person.status === 'paperwork' ? 'General paperwork'
    : person.status === 'stepped_back' ? 'Stepped back'
    : openAssignments.some((a) => a.status === 'active') ? 'Active'
    : openAssignments.some((a) => a.status === 'screening') ? 'Screening'
    : openAssignments.some((a) => a.status === 'meeting') ? 'Meeting the program'
    : 'Placed';

  return (
    <Drawer open={open} onClose={onClose} title={name} subtitle={`Volunteer · ${stageText}`} wide>
      <div className="space-y-5 text-sm" key={partnerId ?? ''}>
        {err && <p className="rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-priority-p1">{err}</p>}

        {/* Contact + application */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sparrow-gray dark:text-sparrow-dark-gray">
            <span>{[person.partner?.email, person.partner?.phone].filter(Boolean).join(' · ') || 'No contact info'}</span>
            {chatOptions.map((o) => (
              <button key={o.program_key} type="button" className="btn-secondary !py-1 text-xs"
                onClick={() => openChat(volunteerThreadKey(person.partner_id, o.program_key), { title: person.partner?.name ?? 'Volunteer', tag: `Volunteer · ${o.label}` })}>
                Message{chatOptions.length > 1 ? ` (${o.label})` : ''}
              </button>
            ))}
            {!editContact && (
              <button type="button" className="text-sparrow-green dark:text-sparrow-dark-green hover:underline"
                onClick={() => setEditContact({ name: person.partner?.name ?? '', email: person.partner?.email ?? '', phone: person.partner?.phone ?? '' })}>
                Edit contact info
              </button>
            )}
          </div>
          {editContact && (
            <div className="space-y-2 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div><label className="field-label field-label-required" htmlFor="vc-name">Name</label><input id="vc-name" className="field-input" value={editContact.name} onChange={(e) => setEditContact({ ...editContact, name: e.target.value })} /></div>
                <div><label className="field-label" htmlFor="vc-email">Email</label><input id="vc-email" type="email" className="field-input" value={editContact.email} onChange={(e) => setEditContact({ ...editContact, email: e.target.value })} /></div>
                <div><label className="field-label" htmlFor="vc-phone">Phone</label><input id="vc-phone" type="tel" className="field-input" value={editContact.phone} onChange={(e) => setEditContact({ ...editContact, phone: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn-primary" disabled={busy}
                  onClick={() => void run(async () => { await updateVolunteerContact(person.partner_id, editContact); setEditContact(null); })}>Save</button>
                <button type="button" className="btn-ghost" onClick={() => setEditContact(null)}>Cancel</button>
              </div>
            </div>
          )}
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            {volunteerOnly ? (
              <>Not a donor or partner.{' '}
                <button type="button" className="text-sparrow-green hover:underline dark:text-sparrow-dark-green" disabled={busy}
                  onClick={() => void run(() => addVolunteerToDirectoryAs(person.partner_id, 'donor'))}>+ Also add as donor</button>{' · '}
                <button type="button" className="text-sparrow-green hover:underline dark:text-sparrow-dark-green" disabled={busy}
                  onClick={() => void run(() => addVolunteerToDirectoryAs(person.partner_id, 'community'))}>+ community partner</button>
              </>
            ) : (
              <>Also in the Directory as {otherCategories.join(' and ')}.{' '}
                {onOpenDirectory && (
                  <button type="button" className="text-sparrow-green hover:underline dark:text-sparrow-dark-green" onClick={() => onOpenDirectory(person.partner_id)}>Open Directory record</button>
                )}
              </>
            )}
          </p>
          {'auth_id' in person && (
            <p className="text-xs">
              {person.auth_id
                ? <span className="text-sparrow-green dark:text-sparrow-dark-green">✓ Has set up the volunteer app</span>
                : <span className="inline-flex flex-wrap items-center gap-2 text-sparrow-gray dark:text-sparrow-dark-gray">Hasn't set up the volunteer app yet.{VOLUNTEER_APP_URL ? '' : ' The invite button appears once the app is published.'} <AppInviteButton partnerId={person.partner_id} email={person.partner?.email ?? null} onSent={() => void loadEvents()} /></span>}
            </p>
          )}
          {data.hoursThisYear.get(person.partner_id) ? (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{data.hoursThisYear.get(person.partner_id)} volunteer hours this year</p>
          ) : null}
          {editInfo ? (
            <InfoEditor
              person={person}
              onCancel={() => setEditInfo(false)}
              onSave={(patch) => run(async () => { await updateVolunteerInfo(person.partner_id, patch); setEditInfo(false); })}
            />
          ) : (
            <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="field-label">From their application</span>
                <button type="button" className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline" onClick={() => setEditInfo(true)}>Edit</button>
              </div>
              <InfoLine label="Interested in" value={person.interests} />
              <InfoLine label="Free" value={person.availability} />
              <InfoLine label="About them" value={person.about} />
              <InfoLine label="References" value={person.references_text} />
              <InfoLine label="Heard about us" value={person.how_heard} />
              <InfoLine label="Church" value={person.church} />
              <InfoLine label="Best way to reach" value={person.best_contact} />
              <InfoLine label="Came in through" value={person.source} />
              {person.is_adult === false && <p className="font-medium text-priority-p1">Under 18</p>}
            </div>
          )}
        </section>

        {/* Next step */}
        <section className="rounded-xl bg-sparrow-sage/60 dark:bg-sparrow-dark-surface2 p-3 space-y-3">
          <div className="field-label">Next step</div>
          {person.status === 'inquiry' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1">Reach out, then send the general paperwork below.</span>
              <button type="button" className="btn-primary" onClick={() => setComposer({ kind: 'welcome' })}>✉ Email welcome + forms</button>
              <button type="button" className="btn-primary" disabled={busy}
                onClick={() => void run(() => setVolunteerStatus(person.partner_id, 'paperwork', 'Started the general paperwork', currentUserId))}>
                Start general paperwork
              </button>
            </div>
          )}
          {person.status === 'stepped_back' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1">Stepped back{person.closed_note ? `: ${person.closed_note}` : ''}. Their paperwork stays on file.</span>
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => void run(() => setVolunteerStatus(person.partner_id, 'paperwork', 'Came back to volunteer again', currentUserId))}>
                They're coming back
              </button>
            </div>
          )}
          {person.status !== 'inquiry' && person.status !== 'stepped_back' && (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-[1_1_220px]">
                  <label className="field-label" htmlFor="v-send">Send to a program to meet</label>
                  <select id="v-send" className="field-input" value={sendProgram} onChange={(e) => setSendProgram(e.target.value)}>
                    <option value="">Choose a program…</option>
                    {data.programs.map((p) => (
                      <option key={p.key} value={p.key}>{p.label}</option>
                    ))}
                  </select>
                </div>
                <button type="button" className="btn-primary" disabled={busy || !sendProgram}
                  onClick={() => void run(async () => { await sendToProgram(person.partner_id, sendProgram); setSendProgram(''); })}>
                  Send
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-[1_1_220px]">
                  <label className="field-label" htmlFor="v-add">Or add a role directly (no meeting step)</label>
                  <select id="v-add" className="field-input" value={addRole} onChange={(e) => setAddRole(e.target.value)}>
                    <option value="">Choose a role…</option>
                    {directRoles.map((r) => (
                      <option key={r.id} value={r.id}>{r.name} · {programLabel(data.programs, r.program_key)}</option>
                    ))}
                  </select>
                </div>
                <button type="button" className="btn-secondary" disabled={busy || !addRole}
                  onClick={() => void run(async () => { await addRoleDirect(person.partner_id, addRole, false); setAddRole(''); })}>
                  Add role
                </button>
              </div>
              <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                Most roles come from the program meeting them and saying yes. Add one here directly when there's no meeting step (Prayer, house flips, a one-time crew).
              </p>
            </>
          )}
        </section>

        {/* Everyone signs */}
        <section className="space-y-2">
          <h3 className="font-serif text-base font-semibold">Everyone signs</h3>
          <div className="divide-y divide-sparrow-rule dark:divide-sparrow-dark-border rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border">
            {everyone.map((r) => (
              <ItemRow key={r.key} req={r} item={itemOf(r.key)} partnerId={person.partner_id} email={person.partner?.email ?? null}
                firstName={firstName} busy={busy} run={run} senderName={nameOfProfile(itemOf(r.key)?.reminder_sent_by ?? null)} />
            ))}
          </div>
        </section>

        {/* Roles */}
        {openAssignments.map((a) => (
          <RoleCard key={a.id} a={a} data={data} partnerId={person.partner_id} email={person.partner?.email ?? null}
            firstName={firstName} busy={busy} run={run} itemOf={itemOf} nameOfProfile={nameOfProfile}
            onEmail={(kind) => setComposer({ kind, assignment: a })} />
        ))}

        {closedAssignments.length > 0 && (
          <section>
            <button type="button" className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline" onClick={() => setShowClosed((s) => !s)}>
              {showClosed ? 'Hide' : 'Show'} past roles ({closedAssignments.length})
            </button>
            {showClosed && (
              <ul className="mt-2 space-y-1 text-sparrow-gray dark:text-sparrow-dark-gray">
                {closedAssignments.map((a) => (
                  <li key={a.id}>
                    {data.roles.find((r) => r.id === a.role_id)?.name ?? programLabel(data.programs, a.program_key)} · {STATUS_CHIP[a.status]}
                    {a.ended_at ? ` ${fmt(a.ended_at, true)}` : a.decided_at ? ` ${fmt(a.decided_at, true)}` : ''}
                    {a.end_note ? ` · "${a.end_note}"` : a.decision_note ? ` · "${a.decision_note}"` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Hours */}
        <section className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
          <VolunteerHoursSection partnerId={person.partner_id} onChanged={() => { void onChanged(); void loadEvents(); }} />
        </section>

        {/* History */}
        <section className="space-y-2">
          <h3 className="font-serif text-base font-semibold">History</h3>
          {events.length === 0 ? (
            <p className="text-sparrow-gray dark:text-sparrow-dark-gray">Nothing yet.</p>
          ) : (
            <ul className="space-y-1">
              {events.map((e) => (
                <li key={e.id}>
                  <b>{fmt(e.at, true)}</b> · {e.text}
                  {e.actor_id && <span className="text-sparrow-gray dark:text-sparrow-dark-gray"> ({nameOfProfile(e.actor_id)})</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {composer && (
        <VolunteerEmailComposer
          kind={composer.kind}
          partnerId={person.partner_id}
          assignment={composer.assignment ?? null}
          data={data}
          currentUserId={currentUserId}
          onClose={() => setComposer(null)}
          onSent={async () => { await onChanged(); await loadEvents(); }}
        />
      )}
    </Drawer>
  );
}

function InfoLine({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return <p><b>{label}:</b> {value}</p>;
}

function InfoEditor({
  person,
  onSave,
  onCancel,
}: {
  person: VolunteerData['people'][number];
  onSave: (patch: Record<string, string | null>) => void;
  onCancel: () => void;
}) {
  const fields = [
    ['interests', 'Interested in'],
    ['availability', 'When they\'re free'],
    ['about', 'About them'],
    ['references_text', 'References'],
    ['how_heard', 'How they heard about us'],
    ['church', 'Church home'],
    ['best_contact', 'Best way to reach'],
    ['source', 'Came in through'],
  ] as const;
  const [vals, setVals] = useState<Record<string, string>>(
    Object.fromEntries(fields.map(([k]) => [k, (person[k] as string | null) ?? ''])),
  );
  return (
    <div className="space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
      {fields.map(([k, label]) => (
        <div key={k}>
          <label className="field-label" htmlFor={`vi-${k}`}>{label}</label>
          <input id={`vi-${k}`} className="field-input" value={vals[k]} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} />
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" className="btn-primary"
          onClick={() => onSave(Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v.trim() || null])))}>
          Save
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function RoleCard({
  a, data, partnerId, email, firstName, busy, run, itemOf, nameOfProfile, onEmail,
}: {
  a: VolunteerAssignment;
  data: VolunteerData;
  partnerId: string;
  email: string | null;
  firstName: string;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  itemOf: (key: string) => VolunteerItem | undefined;
  nameOfProfile: (id: string | null) => string;
  onEmail: (kind: VolunteerEmailKind) => void;
}) {
  const role = data.roles.find((r) => r.id === a.role_id);
  const prog = programLabel(data.programs, a.program_key);
  const reqs = requirementsForAssignment(a, role, data.requirements).filter((r) => r.applies !== 'everyone');
  const allReqs = requirementsForAssignment(a, role, data.requirements);
  const doneCount = allReqs.filter((r) => isItemDone(itemOf(r.key))).length;
  const steps = programStepsForRole(role, data.requirements);
  const stepDone = (key: string) => data.steps.find((s) => s.assignment_id === a.id && s.requirement_key === key);
  const [closeNote, setCloseNote] = useState('');
  const [closing, setClosing] = useState(false);

  return (
    <section className="space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-serif text-base font-semibold">{role?.name ?? `Meeting ${prog}`}</h3>
        <span className="rounded-full bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-2.5 py-0.5 text-xs font-medium text-[#8A5E00] dark:text-sparrow-gold">{prog}</span>
        <span className="rounded-full bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-2.5 py-0.5 text-xs font-medium">
          {a.end_requested_at ? 'Stepping back' : STATUS_CHIP[a.status]}
        </span>
        {a.role_id && <span className="ml-auto text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{doneCount} of {allReqs.length} paperwork done</span>}
      </div>
      {a.status === 'meeting' && (
        <p className="text-sparrow-gray dark:text-sparrow-dark-gray">Sent to {prog} {fmt(a.sent_at)}. Waiting for them to meet and decide.</p>
      )}
      {a.decision_note && <p className="text-sparrow-gray dark:text-sparrow-dark-gray">{prog}'s note: "{a.decision_note}"</p>}
      {clearedNotHandled(a) && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary text-xs" onClick={() => onEmail('cleared')}>✉ Email "You're all set"</button>
          <button type="button" className="btn-ghost text-xs" disabled={busy} title="Clears this for everyone, without sending an email"
            onClick={() => void run(() => markClearedHandled(a.id))}>Done</button>
        </div>
      )}
      {a.end_requested_at && (
        <p className="font-medium">{prog} marked them done {fmt(a.end_requested_at)}{a.end_note ? `: "${a.end_note}"` : ''}.</p>
      )}

      {a.role_id && (
        <>
          {reqs.length > 0 && (
            <>
              <div className="field-label">Partnerships handles</div>
              <div className="divide-y divide-sparrow-rule dark:divide-sparrow-dark-border rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border">
                {reqs.map((r) => (
                  <ItemRow key={r.key} req={r} item={itemOf(r.key)} partnerId={partnerId} email={email} firstName={firstName}
                    busy={busy} run={run} senderName={nameOfProfile(itemOf(r.key)?.reminder_sent_by ?? null)} />
                ))}
              </div>
            </>
          )}
          {steps.length > 0 && (
            <>
              <div className="field-label text-[#8A5E00] dark:text-sparrow-gold">{prog} handles (they check these off)</div>
              <ul className="space-y-1">
                {steps.map((s) => {
                  const d = stepDone(s.key);
                  return (
                    <li key={s.key} className="flex items-center gap-2">
                      <span className={`grid h-5 w-5 place-items-center rounded-full text-xs ${d ? 'bg-sparrow-cream text-[#8A5E00]' : 'border-2 border-dashed border-sparrow-rule'}`}>{d ? '✓' : ''}</span>
                      {s.label}
                      {d && <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{fmt(d.done_on)}</span>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      {closing ? (
        <div className="flex flex-wrap items-end gap-2 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3">
          <div className="min-w-0 flex-[1_1_220px]">
            <label className="field-label" htmlFor={`co-${a.id}`}>Note (optional)</label>
            <input id={`co-${a.id}`} className="field-input" value={closeNote} onChange={(e) => setCloseNote(e.target.value)} placeholder="e.g. Moved away; sent a thank-you card" />
          </div>
          <button type="button" className="btn-primary" disabled={busy}
            onClick={() => void run(async () => { await closeOut(a.id, closeNote.trim() || null); setClosing(false); })}>
            Close out this role
          </button>
          <button type="button" className="btn-ghost" onClick={() => setClosing(false)}>Never mind</button>
        </div>
      ) : (
        <span className="flex flex-wrap gap-2">
          <button type="button" className={a.end_requested_at ? 'btn-primary' : 'btn-secondary text-xs'} onClick={() => onEmail('thanks')}>✉ Email thank-you and close out</button>
          <button type="button" className="btn-ghost text-xs" onClick={() => setClosing(true)}>Close out without email</button>
        </span>
      )}
    </section>
  );
}

function ItemRow({
  req, item, partnerId, email, firstName, busy, run, senderName,
}: {
  req: VolunteerRequirement;
  item: VolunteerItem | undefined;
  partnerId: string;
  email: string | null;
  firstName: string;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  senderName: string;
}) {
  const today = localDate();
  const [mode, setMode] = useState<'none' | 'done'>('none');
  const [doneOn, setDoneOn] = useState(today);
  const [result, setResult] = useState<'cleared' | 'not_cleared' | null>(null);
  const [expires, setExpires] = useState('');
  const [note, setNote] = useState(item?.note ?? '');
  const [formErr, setFormErr] = useState<string | null>(null);
  const done = isItemDone(item, today);
  const days = item?.expires_on ? daysUntil(item.expires_on, today) : null;
  const expiringSoon = days !== null && days <= 60;

  let status: string;
  if (item?.done_on && item.result === 'not_cleared') status = `Not cleared · ${fmt(item.done_on, true)}`;
  else if (item?.done_on && days !== null && days < 0) status = `Expired ${fmt(item.expires_on, true)}`;
  else if (item?.done_on) status = `Done ${fmt(item.done_on, true)}${item.expires_on ? ` · good until ${fmt(item.expires_on, true)}` : ''}`;
  else if (item?.sent_on) status = `Sent ${fmt(item.sent_on)}`;
  else status = 'Not started';

  function startDone() {
    setDoneOn(today);
    setResult(null);
    setExpires('');
    setNote(item?.note ?? '');
    setFormErr(null);
    setMode('done');
  }

  function submitDone() {
    if (!doneOn) return setFormErr('Pick the date.');
    if (req.kind === 'check' && !result) return setFormErr('Choose Cleared or Not cleared.');
    if (req.asks_expiration && !expires) return setFormErr('Enter the expiration date.');
    void run(async () => {
      await saveItem({
        partnerId, key: req.key, sentOn: item?.sent_on ?? null, doneOn,
        result: req.kind === 'check' ? result : null,
        expiresOn: req.asks_expiration ? expires : null,
        note: note.trim() || null,
      });
      setMode('none');
    });
  }

  return (
    <div className="space-y-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs ${done ? 'bg-sparrow-sage text-sparrow-green' : item?.result === 'not_cleared' || (days !== null && days < 0) ? 'bg-red-100 text-priority-p1' : 'border-2 border-dashed border-sparrow-rule'}`}>
          {done ? '✓' : item?.result === 'not_cleared' || (days !== null && days < 0) ? '!' : ''}
        </span>
        <span className="min-w-0 flex-[1_1_180px]">
          <span className="font-medium">{req.label}</span>
          {req.note && <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{req.note}</span>}
        </span>
        <span className={`text-xs ${expiringSoon ? 'font-medium text-[#8A5E00] dark:text-sparrow-gold' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>{status}</span>
        <div className="flex flex-wrap gap-1.5">
          {item?.file_path && (
            <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs"
              onClick={() => void volunteerDocUrl(item.file_path!).then((u) => window.open(u, '_blank', 'noopener')).catch(() => window.alert('Could not open that file.'))}>
              View upload
            </button>
          )}
          {req.link_url && (
            <a className="btn-secondary !px-2.5 !py-1 text-xs" href={req.link_url} target="_blank" rel="noreferrer">Signing link</a>
          )}
          {!item?.done_on && !item?.sent_on && (
            <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" disabled={busy}
              onClick={() => void run(() => saveItem({ partnerId, key: req.key, sentOn: today, note: item?.note ?? null }))}>
              {req.kind === 'check' ? 'Mark sent for check' : req.kind === 'upload' ? 'Mark asked for' : 'Mark sent'}
            </button>
          )}
          {expiringSoon && item?.expires_on && (
            <ReminderButton partnerId={partnerId} requirementKey={req.key} email={email} firstName={firstName} label={req.label}
              expiresOn={item.expires_on} onSent={() => void run(async () => {})} className="btn-secondary !px-2.5 !py-1 text-xs" />
          )}
          <button type="button" className={`${done ? 'btn-ghost' : 'btn-primary'} !px-2.5 !py-1 text-xs`} disabled={busy} onClick={startDone}>
            {done ? 'Record a new one' : 'Mark done'}
          </button>
          {item && (
            <button type="button" className="btn-ghost !px-2 !py-1 text-xs" disabled={busy}
              onClick={() => { if (window.confirm(`Clear "${req.label}" from ${firstName}'s record?`)) void run(() => clearItem(partnerId, req.key)); }}>
              Clear
            </button>
          )}
        </div>
      </div>
      {item?.reminder_sent_at && expiringSoon && (
        <p className="pl-7 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Reminder sent {fmt(item.reminder_sent_at)}{senderName ? ` by ${senderName}` : ''}.
        </p>
      )}
      {mode === 'done' && (
        <div className="ml-7 flex flex-wrap items-end gap-2 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3">
          <div>
            <label className="field-label field-label-required" htmlFor={`d-${req.key}`}>{req.kind === 'check' ? 'Result date' : req.kind === 'upload' ? 'Received' : 'Signed on'}</label>
            <input id={`d-${req.key}`} type="date" className="field-input" value={doneOn} onChange={(e) => setDoneOn(e.target.value)} />
          </div>
          {req.kind === 'check' && (
            <fieldset>
              <legend className="field-label field-label-required">Result</legend>
              <div className="mt-1 flex gap-2">
                <button type="button" aria-pressed={result === 'cleared'} className={result === 'cleared' ? 'btn-primary' : 'btn-secondary bg-white dark:bg-sparrow-dark-surface'} onClick={() => setResult('cleared')}>Cleared</button>
                <button type="button" aria-pressed={result === 'not_cleared'} className={result === 'not_cleared' ? 'btn-primary' : 'btn-secondary bg-white dark:bg-sparrow-dark-surface'} onClick={() => setResult('not_cleared')}>Not cleared</button>
              </div>
            </fieldset>
          )}
          {req.asks_expiration && (
            <div>
              <label className="field-label field-label-required" htmlFor={`x-${req.key}`}>Expires on</label>
              <input id={`x-${req.key}`} type="date" className="field-input" value={expires} onChange={(e) => setExpires(e.target.value)} />
            </div>
          )}
          <div className="min-w-0 flex-[1_1_180px]">
            <label className="field-label" htmlFor={`n-${req.key}`}>Note</label>
            <input id={`n-${req.key}`} className="field-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <button type="button" className="btn-primary" disabled={busy} onClick={submitDone}>Save</button>
          <button type="button" className="btn-ghost" onClick={() => setMode('none')}>Cancel</button>
          {req.renew_months && <p className="w-full text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Good for {req.renew_months} months from this date.</p>}
          {req.kind === 'check' && <p className="w-full text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Only the result is kept here. The report itself stays in ShareFile.</p>}
          {formErr && <p className="w-full text-sm text-priority-p1">{formErr}</p>}
        </div>
      )}
    </div>
  );
}
