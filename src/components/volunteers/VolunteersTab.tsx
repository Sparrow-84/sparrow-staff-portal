// Partnerships › Volunteers. The front door + paperwork for every volunteer:
//   Overview     — Open volunteer positions, Needs you, Coming in (steps 1–4), the volunteer directory
//   Setup        — Volunteer Roles, Volunteer Forms, Staff in Charge (Partnerships only)
//   Prayer team  — the roster and meeting log (was its own Prayer Team tab)
//   General      — Sparrow General volunteers, run by Partnerships
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { fetchProfiles } from '@/lib/data';
import { findPossibleDuplicatePartner } from '@/lib/partnerships';
import type { Profile } from '@/lib/types';
import {
  addRoleDirect,
  closeOut,
  createVolunteer,
  deptOfProgram,
  fetchDirectoryVolunteersNotSetUp,
  fetchVolunteerData,
  isItemDone,
  isOpenAssignment,
  markInterestHandled,
  nudgeProgram,
  partnershipsNeeds,
  personRequirements,
  programLabel,
  runVolunteerReminders,
  stageLabel,
  VOLUNTEER_DEPTS,
  type PartnershipsNeed,
  type VolunteerData,
} from '@/lib/volunteers';
import { PrayerMeetingTab } from '@/components/partnerships/PrayerMeetingTab';
import { ProgramVolunteers } from './ProgramVolunteers';
import { ReminderButton } from './VolunteerEmailButtons';
import { VolunteerEmailComposer } from './VolunteerEmailComposer';
import type { VolunteerEmailKind } from '@/lib/volunteer-emails';
import { supabase } from '@/lib/supabase';
import { VolunteerRecordPanel } from './VolunteerRecordPanel';
import { VolunteerSetupTab } from './VolunteerSetupTab';

export type VolunteersSub = 'overview' | 'setup' | 'prayer' | 'general';

const TONE: Record<PartnershipsNeed['tone'], string> = {
  green: 'bg-sparrow-sage text-sparrow-green dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-green',
  gold: 'bg-sparrow-cream text-[#8A5E00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold',
  red: 'bg-red-100 text-priority-p1 dark:bg-red-950/40',
  gray: 'bg-sparrow-mist text-sparrow-gray dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-gray',
};

export function VolunteersTab({
  onOpenPartner, directoryVersion = 0, initialSub = 'overview', openNeeds = false, initialOpenId = null,
}: {
  onOpenPartner?: (id: string) => void;
  directoryVersion?: number;
  initialSub?: VolunteersSub;
  openNeeds?: boolean;
  /** Open this person's record as soon as the tab loads (e.g. from the Directory). */
  initialOpenId?: string | null;
}) {
  const { profile } = useAuth();
  const [data, setData] = useState<VolunteerData | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [notSetUp, setNotSetUp] = useState<{ id: string; name: string; email: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sub, setSub] = useState<VolunteersSub>(initialSub);
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [addOpen, setAddOpen] = useState(false);
  const [crewOpen, setCrewOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ kind: VolunteerEmailKind; partnerId: string; assignmentId?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, profs] = await Promise.all([fetchVolunteerData(), fetchProfiles()]);
      setData(d);
      setProfiles(profs);
      if (d.available) {
        setNotSetUp(await fetchDirectoryVolunteersNotSetUp(new Set(d.people.map((p) => p.partner_id))).catch(() => []));
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load volunteers.');
    }
  }, []);

  // A Directory record was saved (e.g. their email fixed): refresh what this tab shows.
  useEffect(() => {
    if (directoryVersion) void load();
  }, [directoryVersion, load]);

  useEffect(() => {
    // Fire-and-forget: makes sure today's waiting / expiring tasks exist even if the daily job hasn't run.
    void runVolunteerReminders().catch(() => undefined).then(load);
  }, [load]);

  const needs = useMemo(() => (data?.available ? partnershipsNeeds(data) : []), [data]);

  if (error) return <p className="mt-6 text-sm text-priority-p1">{error}</p>;
  if (!data) return <p className="mt-6 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading volunteers…</p>;
  if (!data.available) {
    return (
      <p className="mt-6 rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-6 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        The volunteer system is built and switches on once the database update (0257) is run.
      </p>
    );
  }

  async function act(key: string, fn: () => Promise<void>) {
    setBusyKey(key);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusyKey(null);
    }
  }

  const nameOf = (id: string) => data.people.find((p) => p.partner_id === id)?.partner?.name ?? '';
  const people = data.people;
  const openOf = (pid: string) => data.assignments.filter((a) => a.partner_id === pid && isOpenAssignment(a));
  const col = {
    inquiry: people.filter((p) => p.status === 'inquiry'),
    paperwork: people.filter((p) => p.status === 'paperwork' && openOf(p.partner_id).length === 0),
    meeting: data.assignments.filter((a) => a.status === 'meeting'),
    screening: data.assignments.filter((a) => a.status === 'screening'),
  };
  const everyone = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'everyone');
  const activeIds = [...new Set(data.assignments.filter((a) => a.status === 'active').map((a) => a.partner_id))];
  const steppedBack = people.filter((p) => p.status === 'stepped_back');
  const openPositions = data.roles.filter((r) => r.active && r.looking_for_more);

  // The volunteer directory: everyone not stepped back, with roles under their department.
  const q = search.trim().toLowerCase();
  const directory = people
    .filter((p) => p.status !== 'stepped_back')
    .filter((p) => !q || (p.partner?.name ?? '').toLowerCase().includes(q) || (p.partner?.email ?? '').toLowerCase().includes(q))
    .map((p) => {
      const mine = openOf(p.partner_id);
      const missing = personRequirements(p.partner_id, data).filter(
        (r) => !isItemDone(data.items.find((i) => i.partner_id === p.partner_id && i.requirement_key === r.key)),
      );
      return { p, mine, missing, stage: stageLabel(p, data.assignments) };
    })
    .sort((a, b) => (a.p.partner?.name ?? '').localeCompare(b.p.partner?.name ?? ''));

  async function copyEmails() {
    const emails = directory.map((r) => r.p.partner?.email).filter((e): e is string => !!e);
    try {
      await navigator.clipboard.writeText(emails.join(', '));
      setCopied(`Copied ${emails.length} email${emails.length === 1 ? '' : 's'}.`);
    } catch {
      setCopied(emails.join(', '));
    }
  }

  const fmt = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-1 text-sm">
          {([['overview', 'Overview'], ['setup', 'Setup'], ['prayer', 'Prayer team'], ['general', 'General volunteers']] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setSub(k)}
              className={`rounded-md px-3 py-1 font-medium ${sub === k ? 'bg-white dark:bg-sparrow-dark-surface text-sparrow-ink dark:text-sparrow-dark-ink shadow-sm' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
              {label}
            </button>
          ))}
        </div>
        {sub === 'overview' && (
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setCrewOpen(true)}>Add a one-time work crew</button>
            <button type="button" className="btn-primary" onClick={() => setAddOpen(true)}>+ Add volunteer</button>
          </div>
        )}
      </div>

      {sub === 'general' && <ProgramVolunteers program="general" onChanged={load} initialSection={openNeeds ? 'needs' : 'people'} />}
      {sub === 'prayer' && (
        <div className="space-y-4">
          <ProgramVolunteers program="partnerships" onChanged={load} toMeetOnly />
          <PrayerMeetingTab onOpenRecord={(pid) => setOpenId(pid)} />
        </div>
      )}
      {sub === 'setup' && <VolunteerSetupTab data={data} profiles={profiles} onChanged={load} />}

      {sub === 'overview' && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Active" value={activeIds.length} />
            <Stat label="Coming in" value={col.inquiry.length + col.paperwork.length + new Set([...col.meeting, ...col.screening].map((a) => a.partner_id)).size} />
            <Stat label="Expiring in 60 days" value={needs.filter((n) => n.kind === 'expiring').length} gold />
            <Stat label="Hours this year" value={Math.round([...data.hoursThisYear.values()].reduce((a, b) => a + b, 0))} />
          </div>

          {/* Open volunteer positions */}
          <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
            <h2 className="font-serif text-lg font-semibold">Open volunteer positions</h2>
            {openPositions.length === 0 ? (
              <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">None right now. Each room turns "Looking for more people" on for its roles.</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {openPositions.map((r) => {
                  const dept = VOLUNTEER_DEPTS.find((d) => d.key === deptOfProgram(data.programs, r.program_key))!;
                  return (
                    <span key={r.id} className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${dept.chip}`}>
                      {programLabel(data.programs, r.program_key)} · {r.name}
                    </span>
                  );
                })}
              </div>
            )}
          </section>

          {/* Needs you */}
          <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
            <h2 className="font-serif text-lg font-semibold">Needs you</h2>
            {needs.length === 0 ? (
              <p className="mt-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">You're all caught up.</p>
            ) : (
              <ul className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
                {needs.map((n) => (
                  <li key={n.key} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[n.tone]}`}>{n.chip}</span>
                    <span className="min-w-0 flex-[1_1_320px]">{n.text}
                      {n.kind === 'expiring' && n.reminderSentAt && (
                        <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray"> Reminder sent {fmt(n.reminderSentAt)}.</span>
                      )}
                    </span>
                    {n.kind === 'inquiry' && (
                      <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setComposer({ kind: 'welcome', partnerId: n.partnerId })}>✉ Email welcome + forms</button>
                    )}
                    {n.kind === 'cleared' && n.assignmentId && (
                      <>
                        <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setComposer({ kind: 'cleared', partnerId: n.partnerId, assignmentId: n.assignmentId })}>✉ Email "You're all set"</button>
                        <button type="button" className="btn-ghost !py-1 text-xs" disabled={busyKey === n.key}
                          onClick={() => void act(n.key, async () => { await supabase.from('volunteer_assignments').update({ cleared_emailed_at: new Date().toISOString() }).eq('id', n.assignmentId!); })}>Skip</button>
                      </>
                    )}
                    {n.kind === 'declined' && n.assignmentId && (
                      <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setComposer({ kind: 'closeout', partnerId: n.partnerId, assignmentId: n.assignmentId })}>✉ Email kind close-out</button>
                    )}
                    {n.kind === 'stepping_back' && n.assignmentId && (
                      <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setComposer({ kind: 'thanks', partnerId: n.partnerId, assignmentId: n.assignmentId })}>✉ Email thank-you</button>
                    )}
                    {n.kind === 'waiting' && n.assignmentId && (
                      <button type="button" className="btn-secondary !py-1 text-xs" disabled={busyKey === n.key}
                        onClick={() => void act(n.key, () => nudgeProgram(n.assignmentId!))}>Nudge</button>
                    )}
                    {n.kind === 'interested' && n.roleId && (
                      <button type="button" className="btn-ghost !py-1 text-xs" disabled={busyKey === n.key}
                        onClick={() => void act(n.key, () => markInterestHandled(n.partnerId, n.roleId!))}>Done</button>
                    )}
                    {n.kind === 'expiring' && n.requirementKey && (() => {
                      const item = data.items.find((i) => i.partner_id === n.partnerId && i.requirement_key === n.requirementKey);
                      const person = data.people.find((p) => p.partner_id === n.partnerId);
                      if (!item?.expires_on) return null;
                      return (
                        <ReminderButton partnerId={n.partnerId} requirementKey={n.requirementKey} email={person?.partner?.email ?? null}
                          firstName={n.name.split(' ')[0]} label={data.requirements.find((r) => r.key === n.requirementKey)?.label ?? ''}
                          expiresOn={item.expires_on} onSent={() => void load()} />
                      );
                    })()}
                    {(n.kind === 'declined' || n.kind === 'stepping_back') && n.assignmentId && (
                      <button type="button" className="btn-ghost !py-1 text-xs" disabled={busyKey === n.key}
                        onClick={() => void act(n.key, () => closeOut(n.assignmentId!, null))}>Close out without email</button>
                    )}
                    <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setOpenId(n.partnerId)}>Open</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              These also show on Partnerships Home and in the staff in charge's Incoming tasks. Anyone with Partnerships access can handle them.
            </p>
          </section>

          {/* Coming in */}
          <section className="space-y-2">
            <h2 className="font-serif text-lg font-semibold">Coming in</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Column title="1 · New inquiry" count={col.inquiry.length}>
                {col.inquiry.map((p) => (
                  <Card key={p.partner_id} onClick={() => setOpenId(p.partner_id)} title={p.partner?.name ?? ''} sub={[p.source, p.interests].filter(Boolean).join(' · ') || 'No details yet'} />
                ))}
              </Column>
              <Column title="2 · General paperwork" count={col.paperwork.length}>
                {col.paperwork.map((p) => {
                  const done = everyone.filter((r) => isItemDone(data.items.find((i) => i.partner_id === p.partner_id && i.requirement_key === r.key))).length;
                  return <Card key={p.partner_id} onClick={() => setOpenId(p.partner_id)} title={p.partner?.name ?? ''} sub={`${done} of ${everyone.length} signed`} />;
                })}
              </Column>
              <Column title="3 · Meeting the program" count={col.meeting.length} gold>
                {col.meeting.map((a) => (
                  <Card key={a.id} onClick={() => setOpenId(a.partner_id)} title={nameOf(a.partner_id)} sub={`With ${programLabel(data.programs, a.program_key)}`} />
                ))}
              </Column>
              <Column title="4 · Screening" count={col.screening.length}>
                {col.screening.map((a) => (
                  <Card key={a.id} onClick={() => setOpenId(a.partner_id)} title={nameOf(a.partner_id)}
                    sub={`${data.roles.find((r) => r.id === a.role_id)?.name ?? ''} (${programLabel(data.programs, a.program_key)})`} />
                ))}
              </Column>
            </div>
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Green steps are Partnerships'. The gold step is the program's. A one-time work crew skips straight to their waiver.
            </p>
          </section>

          {/* The volunteer directory */}
          <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-2 font-serif text-lg font-semibold">All volunteers ({directory.length})</h2>
              <input className="field-input !mt-0 !w-56" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email…" aria-label="Search volunteers" />
              <button type="button" className="btn-secondary ml-auto" onClick={() => void copyEmails()}>Copy emails</button>
            </div>
            {copied && <p className="mt-2 break-all text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{copied}</p>}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-sparrow-rule dark:border-sparrow-dark-border text-left text-xs uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">
                    <th className="py-2 pr-3 font-medium">Name</th>
                    {VOLUNTEER_DEPTS.map((d) => <th key={d.key} className={`px-2 py-2 font-medium ${d.head}`}>{d.label}</th>)}
                    <th className="px-3 py-2 font-medium">Stage</th>
                    <th className="py-2 pr-3 font-medium">Paperwork</th>
                    <th className="py-2 text-right font-medium">Hrs (yr)</th>
                  </tr>
                </thead>
                <tbody>
                  {directory.length === 0 && (
                    <tr><td colSpan={4 + VOLUNTEER_DEPTS.length} className="py-3 text-sparrow-gray dark:text-sparrow-dark-gray">{q ? 'Nobody matches that search.' : 'No volunteers yet.'}</td></tr>
                  )}
                  {directory.map(({ p, mine, missing, stage }) => (
                    <tr key={p.partner_id} className="border-b border-sparrow-rule/60 dark:border-sparrow-dark-border last:border-0">
                      <td className="py-2.5 pr-3">
                        <button type="button" className="font-semibold hover:underline" onClick={() => setOpenId(p.partner_id)}>{p.partner?.name}</button>
                      </td>
                      {VOLUNTEER_DEPTS.map((d) => (
                        <td key={d.key} className="px-2 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {mine.filter((a) => deptOfProgram(data.programs, a.program_key) === d.key).map((a) => {
                              const role = data.roles.find((r) => r.id === a.role_id)?.name;
                              const prog = programLabel(data.programs, a.program_key);
                              // General sits under Partnerships, so name it; elsewhere the column says the program.
                              const label = `${a.program_key === 'general' ? 'General · ' : ''}${role ?? (a.status === 'meeting' ? `Meeting ${prog}` : 'Role not set')}`;
                              return (
                                <span key={a.id} className={`rounded-full px-2 py-0.5 text-xs font-medium ${d.chip} ${a.status === 'active' ? '' : 'opacity-70'}`}>
                                  {label}{a.status === 'screening' ? ' · screening' : ''}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      ))}
                      <td className="px-3 py-2.5">{stage}</td>
                      <td className="py-2.5 pr-3">
                        {missing.length === 0
                          ? <span className="text-sparrow-green dark:text-sparrow-dark-green">All set</span>
                          : <span className="rounded-full bg-[#FFF3E0] px-2 py-0.5 text-xs font-medium text-[#A85A00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold" title={missing.map((m) => m.label).join(', ')}>{missing.length} missing</span>}
                      </td>
                      <td className="py-2.5 text-right">{Math.round((data.hoursThisYear.get(p.partner_id) ?? 0) * 10) / 10}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Click a name for contact info, paperwork, notes and history. Volunteers live here now, not in the Directory list; someone who's also a donor or partner shows in both.
            </p>
          </section>

          {notSetUp.length > 0 && (
            <section className="rounded-2xl border border-dashed border-sparrow-rule dark:border-sparrow-dark-border p-4 sm:p-5">
              <h2 className="font-serif text-lg font-semibold">In the Directory, not set up here yet ({notSetUp.length})</h2>
              <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                Volunteers who were in the Directory before this system. Set each one up once, then mark the paperwork you already have.
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {notSetUp.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="btn-secondary !py-1 text-xs" disabled={busyKey === p.id}
                      onClick={() => void act(p.id, async () => {
                        await createVolunteer({ partnerId: p.id, first: '', last: '', email: '', phone: '', source: 'Already in the Directory', interests: '', availability: '', about: '', status: 'paperwork' });
                        setOpenId(p.id);
                      })}>
                      Set up {p.name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {steppedBack.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-sparrow-gray dark:text-sparrow-dark-gray">Stepped back ({steppedBack.length})</summary>
              <ul className="mt-2 flex flex-wrap gap-2">
                {steppedBack.map((p) => (
                  <li key={p.partner_id}><button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setOpenId(p.partner_id)}>{p.partner?.name}</button></li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <VolunteerRecordPanel
        open={!!openId}
        partnerId={openId}
        data={data}
        profiles={profiles}
        currentUserId={profile?.id ?? ''}
        onClose={() => setOpenId(null)}
        onChanged={load}
        onOpenDirectory={onOpenPartner}
      />
      {composer && (
        <VolunteerEmailComposer
          kind={composer.kind}
          partnerId={composer.partnerId}
          assignment={data.assignments.find((a) => a.id === composer.assignmentId) ?? null}
          data={data}
          currentUserId={profile?.id ?? ''}
          onClose={() => setComposer(null)}
          onSent={load}
        />
      )}
      {addOpen && <AddVolunteerModal onClose={() => setAddOpen(false)} onCreated={async (id) => { setAddOpen(false); await load(); setOpenId(id); }} />}
      {crewOpen && <WorkCrewModal data={data} onClose={() => setCrewOpen(false)} onDone={async () => { setCrewOpen(false); await load(); }} />}
    </div>
  );
}

function Stat({ label, value, gold }: { label: string; value: number; gold?: boolean }) {
  return (
    <div className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-4 py-3 shadow-card">
      <div className="text-xs uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">{label}</div>
      <div className={`font-serif text-2xl font-semibold ${gold ? 'text-[#8A5E00] dark:text-sparrow-gold' : 'text-sparrow-green dark:text-sparrow-dark-green'}`}>{value}</div>
    </div>
  );
}

function Column({ title, count, gold, children }: { title: string; count: number; gold?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-2.5">
      <div className={`text-sm font-semibold ${gold ? 'text-[#8A5E00] dark:text-sparrow-gold' : 'text-sparrow-green dark:text-sparrow-dark-green'}`}>
        {title} <span className="font-normal text-sparrow-gray dark:text-sparrow-dark-gray">{count}</span>
      </div>
      {children}
    </div>
  );
}

function Card({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="flex flex-col gap-0.5 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-3 py-2 text-left text-sm hover:border-sparrow-green">
      <span className="font-semibold">{title}</span>
      <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{sub}</span>
    </button>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sparrow-ink/40 px-4 py-12" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-sparrow-dark-surface shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-6 py-4">
          <h2 className="font-serif text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-xl leading-none text-sparrow-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2">×</button>
        </div>
        <div className="space-y-3 px-6 py-5 text-sm">{children}</div>
      </div>
    </div>
  );
}

function AddVolunteerModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => Promise<void> }) {
  const [f, setF] = useState({ first: '', last: '', email: '', phone: '', source: '', interests: '', availability: '', about: '' });
  const [dup, setDup] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((v) => ({ ...v, [k]: e.target.value }));

  async function save(useExisting: string | null) {
    if (!useExisting && !f.first.trim()) return setErr('First name is required.');
    setBusy(true);
    setErr(null);
    try {
      if (!useExisting && !dup) {
        const found = await findPossibleDuplicatePartner(`${f.first} ${f.last}`.trim(), f.email || null);
        if (found) { setDup(found); setBusy(false); return; }
      }
      const id = await createVolunteer({ partnerId: useExisting, ...f });
      await onCreated(id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
      setBusy(false);
    }
  }

  return (
    <Modal title="Add a volunteer" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="field-label field-label-required" htmlFor="av-first">First name</label><input id="av-first" className="field-input" value={f.first} onChange={set('first')} /></div>
        <div><label className="field-label" htmlFor="av-last">Last name</label><input id="av-last" className="field-input" value={f.last} onChange={set('last')} /></div>
        <div><label className="field-label" htmlFor="av-email">Email</label><input id="av-email" type="email" className="field-input" value={f.email} onChange={set('email')} /></div>
        <div><label className="field-label" htmlFor="av-phone">Phone</label><input id="av-phone" type="tel" className="field-input" value={f.phone} onChange={set('phone')} /></div>
      </div>
      <div><label className="field-label" htmlFor="av-source">How they came in</label><input id="av-source" className="field-input" value={f.source} onChange={set('source')} placeholder="e.g. Met at church table, website, a friend" /></div>
      <div><label className="field-label" htmlFor="av-int">Interested in</label><input id="av-int" className="field-input" value={f.interests} onChange={set('interests')} /></div>
      <div><label className="field-label" htmlFor="av-av">When they're free</label><input id="av-av" className="field-input" value={f.availability} onChange={set('availability')} /></div>
      <div><label className="field-label" htmlFor="av-about">About them</label><textarea id="av-about" className="field-input" rows={2} value={f.about} onChange={set('about')} /></div>
      {dup && (
        <div className="rounded-xl bg-sparrow-cream dark:bg-sparrow-dark-surface2 p-3">
          <p><b>{dup.name}</b> is already in the Directory. Is this the same person?</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void save(dup.id)}>Yes, use that record</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(null)}>No, add a new person</button>
          </div>
        </div>
      )}
      {err && <p className="text-priority-p1">{err}</p>}
      {!dup && <button type="button" className="btn-primary" disabled={busy} onClick={() => void save(null)}>{busy ? 'Adding…' : 'Add volunteer'}</button>}
    </Modal>
  );
}

function WorkCrewModal({ data, onClose, onDone }: { data: VolunteerData; onClose: () => void; onDone: () => Promise<void> }) {
  const oneTime = data.roles.filter((r) => r.active && r.path === 'one_time');
  const [roleId, setRoleId] = useState(oneTime[0]?.id ?? '');
  const [project, setProject] = useState('');
  const [names, setNames] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const lines = names.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!roleId) return setErr('Add a one-time role first (Setup › Volunteer Roles).');
    if (lines.length === 0) return setErr('Add at least one name.');
    setBusy(true);
    setErr(null);
    try {
      for (const line of lines) {
        const [namePart, email = ''] = line.split(',').map((s) => s.trim());
        const [first, ...rest] = namePart.split(/\s+/);
        const found = await findPossibleDuplicatePartner(namePart, email || null);
        const id = await createVolunteer({
          partnerId: found?.id ?? null, first, last: rest.join(' '), email, phone: '',
          source: project ? `Work crew: ${project}` : 'Work crew', interests: '', availability: '', about: '', status: 'paperwork',
        });
        await addRoleDirect(id, roleId, false);
      }
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
      setBusy(false);
    }
  }

  return (
    <Modal title="Add a one-time work crew" onClose={onClose}>
      <p className="text-sparrow-gray dark:text-sparrow-dark-gray">
        Each person only needs the Work Crew Release and Waiver. It covers any crew for 12 months, so if they come back they're already covered.
      </p>
      {oneTime.length > 1 && (
        <div>
          <label className="field-label" htmlFor="wc-role">Role</label>
          <select id="wc-role" className="field-input" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            {oneTime.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
      )}
      <div><label className="field-label" htmlFor="wc-proj">Project or day</label><input id="wc-proj" className="field-input" value={project} onChange={(e) => setProject(e.target.value)} placeholder="e.g. Shiloh cleanout, Sat Jan 9" /></div>
      <div>
        <label className="field-label field-label-required" htmlFor="wc-names">Names (one per line, add ", email" if you have it)</label>
        <textarea id="wc-names" className="field-input" rows={6} value={names} onChange={(e) => setNames(e.target.value)} placeholder={'Jane Smith, jane@example.com\nTom Lee'} />
      </div>
      {err && <p className="text-priority-p1">{err}</p>}
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Adding…' : 'Add crew'}</button>
    </Modal>
  );
}
