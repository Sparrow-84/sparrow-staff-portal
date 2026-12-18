// Volunteer System (migration 0257).
// Partnerships is the front door + paperwork for every volunteer; each program
// (LCP, Twin Oaks, Sparrow General, Partnerships' Prayer team) meets its
// volunteers, picks roles, runs its own steps and says when someone is done.
// Partnerships reads the tables directly; programs only go through the
// volunteer_program_* RPCs (never see check details or the Directory).
import { supabase } from './supabase';
import { localDate } from './date';

export type ProgramKey = 'partnerships' | 'lcp' | 'general' | 'toc' | (string & {});
export type ProgramRoom = 'partnerships' | 'lcp' | 'twin-oaks';
export type RolePath = 'full' | 'light' | 'one_time';
export type RequirementKind = 'form' | 'check' | 'upload' | 'step';
export type RequirementApplies = 'everyone' | 'bg_check' | 'driving' | 'role';
export type VolunteerStatus = 'inquiry' | 'paperwork' | 'placed' | 'stepped_back';
export type AssignmentStatus = 'meeting' | 'screening' | 'active' | 'ended' | 'declined';

export interface VolunteerProgram {
  key: ProgramKey;
  label: string;
  room: ProgramRoom;
  lead_ids: string[];
  sort: number;
  /** Shown to volunteers in the app (0260). Undefined until 0260 runs. */
  contact_phone?: string | null;
  contact_email?: string | null;
  /** Fill-in lead(s) while the lead is away, until cover_until (0264). */
  cover_ids?: string[];
  cover_until?: string | null;
}

export interface VolunteerRequirement {
  key: string;
  label: string;
  kind: RequirementKind;
  handled_by: 'partnerships' | 'program';
  applies: RequirementApplies;
  renew_months: number | null;
  asks_expiration: boolean;
  link_url: string | null;
  note: string | null;
  sort: number;
  active: boolean;
  /** SignWell template this form is made from, so signing checks it off (0263). */
  signwell_template_id?: string | null;
}

export interface VolunteerRole {
  id: string;
  program_key: ProgramKey;
  name: string;
  description: string | null;
  path: RolePath;
  needs_bg_check: boolean;
  requirement_keys: string[];
  active: boolean;
  sort: number;
  /** Link to the full role description (Google Doc), the same text used for advertising (0265). */
  full_description_url?: string | null;
  /** "Looking for more people": shows under Open volunteer positions and in the volunteer app (0265). */
  looking_for_more?: boolean;
  looking_changed_at?: string | null;
}

/** A volunteer tapped "I'm interested" on an open role in the app (0265). */
export interface VolunteerInterest {
  partner_id: string;
  role_id: string;
  created_at: string;
  handled_at: string | null;
}

export interface VolunteerPerson {
  partner_id: string;
  status: VolunteerStatus;
  source: string | null;
  interests: string | null;
  availability: string | null;
  about: string | null;
  references_text: string | null;
  how_heard: string | null;
  church: string | null;
  best_contact: string | null;
  is_adult: boolean | null;
  status_changed_at: string;
  closed_note: string | null;
  created_at: string;
  /** Linked when they create their volunteer-app password (0260). */
  auth_id?: string | null;
  partner: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    type: string;
    secondary_types: string[];
    active: boolean;
  } | null;
}

export interface VolunteerAssignment {
  id: string;
  partner_id: string;
  program_key: ProgramKey;
  role_id: string | null;
  status: AssignmentStatus;
  drives: boolean;
  sent_at: string | null;
  decided_at: string | null;
  decision_note: string | null;
  active_at: string | null;
  end_requested_at: string | null;
  end_note: string | null;
  ended_at: string | null;
  closed_out_at: string | null;
  created_at: string;
  /** When the "You're all set" email went out (0264). Undefined before it runs. */
  cleared_emailed_at?: string | null;
}

export interface VolunteerItem {
  partner_id: string;
  requirement_key: string;
  sent_on: string | null;
  done_on: string | null;
  result: 'cleared' | 'not_cleared' | null;
  expires_on: string | null;
  note: string | null;
  reminder_sent_at: string | null;
  reminder_sent_by: string | null;
  updated_at: string;
  /** Card/document a volunteer uploaded in the app (0260), in the private volunteer-docs bucket. */
  file_path?: string | null;
}

export interface VolunteerStepCheck {
  assignment_id: string;
  requirement_key: string;
  done_on: string;
}

export interface VolunteerEvent {
  id: string;
  partner_id: string;
  at: string;
  actor_id: string | null;
  text: string;
}

export interface VolunteerData {
  available: boolean;
  programs: VolunteerProgram[];
  requirements: VolunteerRequirement[];
  roles: VolunteerRole[];
  people: VolunteerPerson[];
  assignments: VolunteerAssignment[];
  items: VolunteerItem[];
  steps: VolunteerStepCheck[];
  /** Hours logged this calendar year, by person (0260; empty before it runs). */
  hoursThisYear: Map<string, number>;
  /** "I'm interested" taps from the volunteer app (0265; empty before it runs). */
  interest: VolunteerInterest[];
}

const EMPTY: VolunteerData = {
  available: false, programs: [], requirements: [], roles: [], people: [], assignments: [], items: [], steps: [], hoursThisYear: new Map(), interest: [],
};

/** True when the error means migration 0257 hasn't run yet. */
function missingTable(msg: string | undefined): boolean {
  return !!msg && /does not exist|schema cache|Could not find/i.test(msg);
}

export async function fetchCatalog(): Promise<Pick<VolunteerData, 'available' | 'programs' | 'requirements' | 'roles'>> {
  const [pr, rq, ro] = await Promise.all([
    supabase.from('volunteer_programs').select('*').order('sort'),
    supabase.from('volunteer_requirements').select('*').order('sort'),
    supabase.from('volunteer_roles').select('*').order('sort').order('name'),
  ]);
  const err = pr.error ?? rq.error ?? ro.error;
  if (err) {
    if (missingTable(err.message)) return { available: false, programs: [], requirements: [], roles: [] };
    throw new Error(err.message);
  }
  return {
    available: true,
    programs: (pr.data ?? []) as VolunteerProgram[],
    requirements: (rq.data ?? []) as VolunteerRequirement[],
    roles: (ro.data ?? []) as VolunteerRole[],
  };
}

/** Everything the Partnerships side needs. Returns available=false before 0257 runs. */
export async function fetchVolunteerData(): Promise<VolunteerData> {
  const catalog = await fetchCatalog();
  if (!catalog.available) return EMPTY;
  const [pe, as, it, st] = await Promise.all([
    supabase.from('volunteers').select('*, partner:partners(id, name, email, phone, type, secondary_types, active)'),
    supabase.from('volunteer_assignments').select('*').order('created_at'),
    supabase.from('volunteer_items').select('*'),
    supabase.from('volunteer_step_checks').select('*'),
  ]);
  const err = pe.error ?? as.error ?? it.error ?? st.error;
  if (err) throw new Error(err.message);
  const hoursThisYear = new Map<string, number>();
  const { data: hrs } = await supabase
    .from('volunteer_hours')
    .select('partner_id, hours')
    .gte('occurs_on', `${new Date().getFullYear()}-01-01`);
  for (const h of (hrs ?? []) as { partner_id: string; hours: number }[]) {
    hoursThisYear.set(h.partner_id, (hoursThisYear.get(h.partner_id) ?? 0) + Number(h.hours));
  }
  const { data: intr } = await supabase.from('volunteer_role_interest').select('*').is('handled_at', null);
  return {
    ...catalog,
    hoursThisYear,
    interest: (intr ?? []) as VolunteerInterest[],
    people: ((pe.data ?? []) as VolunteerPerson[]).sort((a, b) => (a.partner?.name ?? '').localeCompare(b.partner?.name ?? '')),
    assignments: (as.data ?? []) as VolunteerAssignment[],
    items: (it.data ?? []) as VolunteerItem[],
    steps: (st.data ?? []) as VolunteerStepCheck[],
  };
}

export async function fetchVolunteerEvents(partnerId: string): Promise<VolunteerEvent[]> {
  const { data, error } = await supabase
    .from('volunteer_events')
    .select('*')
    .eq('partner_id', partnerId)
    .order('at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as VolunteerEvent[];
}

/** Directory people marked Volunteer who haven't been set up in the Volunteer system yet. */
export async function fetchDirectoryVolunteersNotSetUp(setUpIds: Set<string>): Promise<{ id: string; name: string; email: string | null }[]> {
  const { data, error } = await supabase
    .from('partners')
    .select('id, name, email, type, secondary_types')
    .eq('active', true)
    .or('type.eq.volunteer,secondary_types.cs.{volunteer}')
    .order('name');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; name: string; email: string | null }[]).filter((p) => !setUpIds.has(p.id));
}

// ─── What a person needs ─────────────────────────────────────────────

export function isOpenAssignment(a: VolunteerAssignment): boolean {
  return a.status === 'meeting' || a.status === 'screening' || a.status === 'active';
}

/** Partnerships-handled requirements for one assignment (mirrors volunteer_assignment_missing). */
export function requirementsForAssignment(
  a: VolunteerAssignment,
  role: VolunteerRole | undefined,
  requirements: VolunteerRequirement[],
): VolunteerRequirement[] {
  return requirements.filter(
    (r) =>
      r.active &&
      r.handled_by === 'partnerships' &&
      (r.applies === 'everyone' ||
        (r.applies === 'bg_check' && !!role?.needs_bg_check) ||
        (r.applies === 'driving' && a.drives) ||
        (r.applies === 'role' && !!role?.requirement_keys.includes(r.key))),
  );
}

/** The program's own steps for an assignment's role. */
export function programStepsForRole(role: VolunteerRole | undefined, requirements: VolunteerRequirement[]): VolunteerRequirement[] {
  if (!role) return [];
  return requirements.filter((r) => r.active && r.handled_by === 'program' && role.requirement_keys.includes(r.key));
}

export function isItemDone(item: VolunteerItem | undefined, today = localDate()): boolean {
  if (!item?.done_on) return false;
  if (item.result === 'not_cleared') return false;
  if (item.expires_on && item.expires_on < today) return false;
  return true;
}

export function daysUntil(isoDate: string, today = localDate()): number {
  const a = new Date(`${today}T12:00:00`).getTime();
  const b = new Date(`${isoDate}T12:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** Every Partnerships-handled requirement a person currently needs (deduped across roles). */
export function personRequirements(
  partnerId: string,
  data: Pick<VolunteerData, 'assignments' | 'roles' | 'requirements'>,
): VolunteerRequirement[] {
  const keys = new Map<string, VolunteerRequirement>();
  const everyone = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'everyone');
  for (const r of everyone) keys.set(r.key, r);
  for (const a of data.assignments) {
    if (a.partner_id !== partnerId || !isOpenAssignment(a)) continue;
    const role = data.roles.find((x) => x.id === a.role_id);
    for (const r of requirementsForAssignment(a, role, data.requirements)) keys.set(r.key, r);
  }
  return [...keys.values()].sort((x, y) => x.sort - y.sort);
}

// ─── "Needs you" for Partnerships ────────────────────────────────────

export type NeedKind = 'inquiry' | 'ready_to_send' | 'waiting' | 'screening' | 'cleared' | 'expiring' | 'declined' | 'stepping_back' | 'interested';

export interface PartnershipsNeed {
  key: string;
  kind: NeedKind;
  partnerId: string;
  name: string;
  text: string;
  chip: string;
  tone: 'green' | 'gold' | 'red' | 'gray';
  assignmentId?: string;
  requirementKey?: string;
  roleId?: string;
  reminderSentAt?: string | null;
  sortKey: number;
}

export function programLabel(programs: VolunteerProgram[], key: string): string {
  return programs.find((p) => p.key === key)?.label ?? key;
}

function fmtShort(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** decision_note mig 0265 put on volunteers moved in from the Directory. */
const MOVED_IN_NOTE = 'Moved in from the Directory';

/** Already serving before the volunteer system (mig 0265 move-in): never "newly cleared". */
export function isMovedIn(a: VolunteerAssignment): boolean {
  return (a.decision_note ?? '').startsWith(MOVED_IN_NOTE);
}

/** Active, not moved in, and nobody has sent "You're all set" or clicked Done yet. */
export function clearedNotHandled(a: VolunteerAssignment): boolean {
  return a.status === 'active' && !isMovedIn(a) && 'cleared_emailed_at' in a && !a.cleared_emailed_at;
}

export function partnershipsNeeds(data: VolunteerData, today = localDate()): PartnershipsNeed[] {
  const out: PartnershipsNeed[] = [];
  const nameOf = (id: string) => data.people.find((p) => p.partner_id === id)?.partner?.name ?? 'Someone';
  const itemOf = (pid: string, key: string) => data.items.find((i) => i.partner_id === pid && i.requirement_key === key);
  const everyone = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'everyone');

  for (const p of data.people) {
    const name = p.partner?.name ?? 'Someone';
    const hasOpen = data.assignments.some((a) => a.partner_id === p.partner_id && isOpenAssignment(a));
    if (p.status === 'inquiry') {
      out.push({ key: `inq:${p.partner_id}`, kind: 'inquiry', partnerId: p.partner_id, name, tone: 'green', chip: 'New inquiry',
        text: `${name} wants to volunteer. Reach out and start the general paperwork.`, sortKey: 3 });
    } else if (p.status === 'paperwork' && !hasOpen) {
      const missing = everyone.filter((r) => !isItemDone(itemOf(p.partner_id, r.key), today));
      if (missing.length === 0) {
        out.push({ key: `ready:${p.partner_id}`, kind: 'ready_to_send', partnerId: p.partner_id, name, tone: 'green', chip: 'Paperwork done',
          text: `${name} finished the general paperwork. Send them to a program to meet.`, sortKey: 2 });
      }
    }
  }

  for (const a of data.assignments) {
    const name = nameOf(a.partner_id);
    const prog = programLabel(data.programs, a.program_key);
    const role = data.roles.find((r) => r.id === a.role_id);
    if (a.status === 'meeting' && a.sent_at) {
      const days = -daysUntil(a.sent_at.slice(0, 10), today);
      if (days >= 7) {
        out.push({ key: `wait:${a.id}`, kind: 'waiting', partnerId: a.partner_id, name, assignmentId: a.id, tone: 'gold',
          chip: `Waiting on ${prog} · ${days} days`, text: `${name} finished their general paperwork. ${prog} hasn't met them yet.`, sortKey: 4 });
      }
    }
    if (a.status === 'screening') {
      const missing = requirementsForAssignment(a, role, data.requirements).filter((r) => !isItemDone(itemOf(a.partner_id, r.key), today));
      if (missing.length > 0) {
        out.push({ key: `scr:${a.id}`, kind: 'screening', partnerId: a.partner_id, name, assignmentId: a.id, tone: 'green',
          chip: `${prog} said yes`, text: `${name} as ${role?.name ?? 'a volunteer'}. Still needed: ${missing.map((m) => m.label).join(', ')}.`, sortKey: 1 });
      }
    }
    if (clearedNotHandled(a) && a.active_at && -daysUntil(a.active_at.slice(0, 10), today) <= 30) {
      out.push({ key: `clr:${a.id}`, kind: 'cleared', partnerId: a.partner_id, name, assignmentId: a.id, tone: 'green',
        chip: 'Cleared', text: `${name} is all set as ${role?.name ?? 'a volunteer'} (${prog}). Send the "You're all set" email, or click Done if they already know.`, sortKey: 2 });
    }
    if (a.status === 'declined' && !a.closed_out_at) {
      out.push({ key: `dec:${a.id}`, kind: 'declined', partnerId: a.partner_id, name, assignmentId: a.id, tone: 'gray',
        chip: `Not cleared by ${prog}`, text: `${name}. Send a kind close-out${a.decision_note ? ` (${prog}: "${a.decision_note}")` : ''}.`, sortKey: 5 });
    }
    if (isOpenAssignment(a) && a.end_requested_at && !a.closed_out_at) {
      out.push({ key: `end:${a.id}`, kind: 'stepping_back', partnerId: a.partner_id, name, assignmentId: a.id, tone: 'gray',
        chip: `${prog} marked done`, text: `${name} is stepping back from ${role?.name ?? prog}. Close out the record and say thank you.`, sortKey: 5 });
    }
  }

  // "I'm interested" from the volunteer app, until they have that role or someone marks it handled.
  for (const i of data.interest ?? []) {
    if (i.handled_at) continue;
    if (data.assignments.some((a) => a.partner_id === i.partner_id && a.role_id === i.role_id && isOpenAssignment(a))) continue;
    const role = data.roles.find((r) => r.id === i.role_id);
    const name = nameOf(i.partner_id);
    out.push({ key: `int:${i.partner_id}:${i.role_id}`, kind: 'interested', partnerId: i.partner_id, name, roleId: i.role_id, tone: 'green',
      chip: 'Interested', text: `${name} is interested in ${programLabel(data.programs, role?.program_key ?? '')} · ${role?.name ?? 'a role'} (volunteer app).`, sortKey: 3 });
  }

  // Expiring paperwork (60 / 30 / 14 days), for people still serving or being screened.
  for (const i of data.items) {
    if (!i.expires_on || !i.done_on) continue;
    const serving = data.assignments.some((a) => a.partner_id === i.partner_id && (a.status === 'screening' || a.status === 'active'));
    if (!serving) continue;
    const days = daysUntil(i.expires_on, today);
    if (days > 60) continue;
    const req = data.requirements.find((r) => r.key === i.requirement_key);
    const name = nameOf(i.partner_id);
    out.push({
      key: `exp:${i.partner_id}:${i.requirement_key}`, kind: 'expiring', partnerId: i.partner_id, name,
      requirementKey: i.requirement_key, reminderSentAt: i.reminder_sent_at,
      tone: days <= 14 ? 'red' : 'gold',
      chip: days < 0 ? `Expired ${fmtShort(i.expires_on)}` : `Expires ${fmtShort(i.expires_on)}`,
      text: `${name} · ${req?.label ?? i.requirement_key}${days >= 0 ? ` (in ${days} day${days === 1 ? '' : 's'})` : ''}.`,
      sortKey: days <= 14 ? 0 : 6,
    });
  }

  return out.sort((a, b) => a.sortKey - b.sortKey || a.name.localeCompare(b.name));
}

// ─── Partnerships writes ─────────────────────────────────────────────

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

export async function createVolunteer(input: {
  partnerId: string | null;
  first: string;
  last: string;
  email: string;
  phone: string;
  source: string;
  interests: string;
  availability: string;
  about: string;
  status?: VolunteerStatus;
}): Promise<string> {
  return (await rpc('volunteer_create', {
    p_partner: input.partnerId,
    p_first: input.first,
    p_last: input.last,
    p_email: input.email,
    p_phone: input.phone,
    p_source: input.source,
    p_interests: input.interests,
    p_availability: input.availability,
    p_about: input.about,
    p_status: input.status ?? 'inquiry',
  })) as string;
}

export async function updateVolunteerInfo(
  partnerId: string,
  patch: Partial<Pick<VolunteerPerson, 'interests' | 'availability' | 'about' | 'source' | 'references_text' | 'how_heard' | 'church' | 'best_contact'>>,
): Promise<void> {
  const { error } = await supabase.from('volunteers').update(patch).eq('partner_id', partnerId);
  if (error) throw new Error(error.message);
}

export async function setVolunteerStatus(partnerId: string, status: VolunteerStatus, logText: string, actorId: string): Promise<void> {
  const { error } = await supabase
    .from('volunteers')
    .update({ status, status_changed_at: new Date().toISOString() })
    .eq('partner_id', partnerId);
  if (error) throw new Error(error.message);
  await supabase.from('volunteer_events').insert({ partner_id: partnerId, text: logText, actor_id: actorId });
}

export async function saveItem(input: {
  partnerId: string;
  key: string;
  sentOn?: string | null;
  doneOn?: string | null;
  result?: 'cleared' | 'not_cleared' | null;
  expiresOn?: string | null;
  note?: string | null;
}): Promise<void> {
  await rpc('volunteer_save_item', {
    p_partner: input.partnerId,
    p_key: input.key,
    p_sent_on: input.sentOn ?? null,
    p_done_on: input.doneOn ?? null,
    p_result: input.result ?? null,
    p_expires_on: input.expiresOn ?? null,
    p_note: input.note ?? null,
    p_clear: false,
  });
}

export async function clearItem(partnerId: string, key: string): Promise<void> {
  await rpc('volunteer_save_item', {
    p_partner: partnerId, p_key: key, p_sent_on: null, p_done_on: null, p_result: null,
    p_expires_on: null, p_note: null, p_clear: true,
  });
}

export async function markReminderSent(partnerId: string, key: string): Promise<void> {
  await rpc('volunteer_mark_reminder_sent', { p_partner: partnerId, p_key: key });
}

export async function sendToProgram(partnerId: string, program: string): Promise<void> {
  await rpc('volunteer_send_to_program', { p_partner: partnerId, p_program: program });
}

export async function addRoleDirect(partnerId: string, roleId: string, drives: boolean): Promise<void> {
  await rpc('volunteer_add_role_direct', { p_partner: partnerId, p_role: roleId, p_drives: drives });
}

export async function nudgeProgram(assignmentId: string): Promise<void> {
  await rpc('volunteer_nudge_program', { p_assignment: assignmentId });
}

/** "Cleared" is handled (the "You're all set" email went, or Done was clicked):
 *  takes it off Needs you + the Partnerships Home card for everyone, and closes the
 *  matching Partnerships bell task. A program's own "ready to train" task
 *  (LCP, Twin Oaks) stays open: that's the program's next step, not Partnerships'. */
export async function markClearedHandled(assignmentId: string): Promise<void> {
  const { error } = await supabase.from('volunteer_assignments')
    .update({ cleared_emailed_at: new Date().toISOString() }).eq('id', assignmentId);
  if (error) throw new Error(error.message);
  await supabase.from('tasks').update({ status: 'done', updated_at: new Date().toISOString() })
    .eq('source_system', 'volunteer').eq('department', 'partnerships').neq('status', 'done')
    .like('source_ref', `vol:cleared:${assignmentId}:%`);
}

export async function closeOut(assignmentId: string, note: string | null): Promise<void> {
  await rpc('volunteer_close_out', { p_assignment: assignmentId, p_note: note });
}

export async function setAssignmentDrives(assignmentId: string, partnerId: string, drives: boolean): Promise<void> {
  const { error } = await supabase.from('volunteer_assignments').update({ drives }).eq('id', assignmentId);
  if (error) throw new Error(error.message);
  await rpc('volunteer_recompute', { p_partner: partnerId });
}

export async function runVolunteerReminders(): Promise<void> {
  await supabase.rpc('emit_volunteer_reminders');
}

/** Body for the Send reminder email (opened in the staff member's own mail app). */
export function reminderMailto(email: string | null, firstName: string, label: string, expiresOn: string): string {
  const when = new Date(`${expiresOn}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  const subject = `Your ${label.toLowerCase()} for volunteering with Sparrow`;
  const body =
    `Hi ${firstName},\n\nThank you for all you do with Sparrow! Our records show your ${label.toLowerCase()} ` +
    `${daysUntil(expiresOn) < 0 ? 'expired on' : 'expires on'} ${when}. When you get a chance, could you send us the new one? ` +
    `A photo is perfect.\n\nThank you so much,\n`;
  return `mailto:${encodeURIComponent(email ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

// ─── Catalog writes (Setup) ──────────────────────────────────────

export async function saveRole(role: Partial<VolunteerRole> & { program_key: string; name: string }): Promise<void> {
  const row = {
    program_key: role.program_key,
    name: role.name.trim(),
    description: role.description?.trim() || null,
    path: role.path ?? 'full',
    needs_bg_check: role.needs_bg_check ?? false,
    requirement_keys: role.requirement_keys ?? [],
    active: role.active ?? true,
    sort: role.sort ?? 100,
    // Only sent once 0265 has added the column (it's on the row, or was filled in).
    ...('full_description_url' in role ? { full_description_url: role.full_description_url?.trim() || null } : {}),
  };
  const q = role.id
    ? supabase.from('volunteer_roles').update(row).eq('id', role.id)
    : supabase.from('volunteer_roles').insert(row);
  const { error } = await q;
  if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'That program already has a role with this name.' : error.message);
}

export async function setProgramContact(programKey: string, phone: string, email: string): Promise<void> {
  const { error } = await supabase
    .from('volunteer_programs')
    .update({ contact_phone: phone.trim() || null, contact_email: email.trim() || null })
    .eq('key', programKey);
  if (error) throw new Error(error.message);
}

/** A short-lived link to view a card a volunteer uploaded. */
export async function volunteerDocUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from('volunteer-docs').createSignedUrl(path, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

/** The volunteer app's web address, once it's published (Cloudflare Pages). */
export const VOLUNTEER_APP_URL: string = 'https://sparrow-volunteer-portal.pages.dev';

export async function setProgramCover(programKey: string, coverIds: string[], until: string | null): Promise<void> {
  const { error } = await supabase
    .from('volunteer_programs')
    .update({ cover_ids: coverIds, cover_until: coverIds.length ? until : null })
    .eq('key', programKey);
  if (error) throw new Error(error.message);
}

export async function setProgramLeads(programKey: string, leadIds: string[]): Promise<void> {
  const { error } = await supabase.from('volunteer_programs').update({ lead_ids: leadIds }).eq('key', programKey);
  if (error) throw new Error(error.message);
}

function slugKey(label: string): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'item';
  return `${base}_${Math.random().toString(36).slice(2, 6)}`;
}

export async function saveRequirement(req: Partial<VolunteerRequirement> & { label: string; kind: RequirementKind }): Promise<void> {
  const row = {
    label: req.label.trim(),
    kind: req.kind,
    handled_by: req.kind === 'step' ? 'program' : 'partnerships',
    applies: req.kind === 'step' ? 'role' : (req.applies ?? 'role'),
    renew_months: req.renew_months ?? null,
    asks_expiration: req.asks_expiration ?? false,
    link_url: req.link_url?.trim() || null,
    note: req.note?.trim() || null,
    active: req.active ?? true,
    sort: req.sort ?? 150,
    // Only sent when filled in or already on the row, so saving still works before 0263 runs.
    ...(req.signwell_template_id !== undefined && (req.signwell_template_id || 'signwell_template_id' in req)
      ? { signwell_template_id: req.signwell_template_id?.trim() || null }
      : {}),
  };
  const q = req.key
    ? supabase.from('volunteer_requirements').update(row).eq('key', req.key)
    : supabase.from('volunteer_requirements').insert({ ...row, key: slugKey(req.label) });
  const { error } = await q;
  if (error) throw new Error(error.message);
}

// ─── Program side (LCP, Twin Oaks, General, Prayer) ──────────────────

export interface ProgramVolunteer {
  assignment_id: string;
  partner_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: 'meeting' | 'screening' | 'active';
  role_id: string | null;
  role_name: string | null;
  drives: boolean;
  sent_at: string | null;
  active_at: string | null;
  decision_note: string | null;
  end_requested_at: string | null;
  interests: string | null;
  availability: string | null;
  about: string | null;
  best_contact: string | null;
  missing_count: number;
  next_expiry: string | null;
  steps: { key: string; label: string; done_on: string | null }[];
}

/** null = migration 0257 not run yet (or no access). */
export async function fetchProgramVolunteers(program: string): Promise<ProgramVolunteer[] | null> {
  const { data, error } = await supabase.rpc('volunteer_program_list', { p_program: program });
  if (error) {
    if (missingTable(error.message) || /function .* does not exist/i.test(error.message)) return null;
    throw new Error(error.message);
  }
  return (data ?? []) as ProgramVolunteer[];
}

export async function decideVolunteer(assignmentId: string, yes: boolean, roleIds: string[], drives: boolean, note: string): Promise<void> {
  await rpc('volunteer_program_decide', {
    p_assignment: assignmentId,
    p_yes: yes,
    p_role_ids: roleIds,
    p_drives: drives,
    p_note: note.trim() || null,
  });
}

export async function setProgramStep(assignmentId: string, key: string, done: boolean): Promise<void> {
  await rpc('volunteer_program_set_step', { p_assignment: assignmentId, p_key: key, p_done: done });
}

export async function markVolunteerDone(assignmentId: string, note: string): Promise<void> {
  await rpc('volunteer_program_mark_done', { p_assignment: assignmentId, p_note: note.trim() || null });
}

/** Lets the bell / a Home card open a room straight onto its Volunteers tab. */
export const PENDING_VOLUNTEER_TAB = 'sparrow.pendingVolunteerTab';

// ─── Emails from staff (send-volunteer-email edge function) ──────────

/** Sends from the signed-in staff member's own Gmail. Throws with a readable reason. */
export async function emailVolunteer(partnerId: string, kind: 'app_invite' | 'reminder', requirementKey?: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke<{ sent?: boolean; error?: string }>('send-volunteer-email', {
    body: { partnerId, kind, requirementKey, appUrl: VOLUNTEER_APP_URL || undefined },
  });
  if (error) {
    let reason = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try { reason = ((await ctx.json()) as { error?: string }).error ?? reason; } catch { /* keep message */ }
    }
    throw new Error(reason);
  }
  if (!data?.sent) throw new Error(data?.error ?? 'The email didn\'t send.');
}

// ─── Hours entered by staff (0262) ───────────────────────────────────

export interface StaffHoursView {
  this_year: number;
  recent: { id: string; date: string; hours: number; what: string | null; entered_by: 'staff' | 'volunteer' }[];
}

/** null = 0262 not run yet. */
export async function fetchStaffHours(partnerId: string): Promise<StaffHoursView | null> {
  const { data, error } = await supabase.rpc('volunteer_staff_hours', { p_partner: partnerId });
  if (error) {
    if (/does not exist|schema cache|Could not find/i.test(error.message)) return null;
    throw new Error(error.message);
  }
  return data as StaffHoursView;
}

export async function staffLogHours(partnerId: string, date: string, hours: number, what: string): Promise<void> {
  await rpc('volunteer_staff_log_hours', { p_partner: partnerId, p_date: date, p_hours: hours, p_what: what.trim() || null, p_need: null });
}

export async function staffDeleteHours(id: string): Promise<void> {
  await rpc('volunteer_staff_delete_hours', { p_id: id });
}

// ─── Round 2 (0265): open positions, interest, contact, departments ───

/** A room (or Partnerships) switches "Looking for more people" on or off. */
export async function setRoleLooking(roleId: string, on: boolean): Promise<void> {
  await rpc('volunteer_set_looking', { p_role: roleId, p_on: on });
}

export async function markInterestHandled(partnerId: string, roleId: string): Promise<void> {
  const { error } = await supabase
    .from('volunteer_role_interest')
    .update({ handled_at: new Date().toISOString() })
    .eq('partner_id', partnerId)
    .eq('role_id', roleId);
  if (error) throw new Error(error.message);
}

/** Contact info lives on the person's one shared record (also used by the Directory). */
export async function updateVolunteerContact(partnerId: string, patch: { name: string; email: string; phone: string }): Promise<void> {
  const name = patch.name.trim();
  if (!name) throw new Error('A name is required.');
  const { error } = await supabase
    .from('partners')
    .update({ name, email: patch.email.trim() || null, phone: patch.phone.trim() || null })
    .eq('id', partnerId);
  if (error) throw new Error(error.message);
}

/** A volunteer who also becomes a donor or community partner: same record, now listed in the Directory too. */
export async function addVolunteerToDirectoryAs(partnerId: string, kind: 'donor' | 'community'): Promise<void> {
  const { data, error } = await supabase.from('partners').select('type, secondary_types, sub_category').eq('id', partnerId).single();
  if (error) throw new Error(error.message);
  const p = data as { type: string; secondary_types: string[] | null; sub_category: string | null };
  const all = new Set([p.type, ...(p.secondary_types ?? []), kind]);
  const ordered = ['donor', 'community', 'volunteer'].filter((t) => all.has(t));
  const [type, ...secondary_types] = ordered;
  const { error: ue } = await supabase
    .from('partners')
    .update({ type, secondary_types, sub_category: p.sub_category ?? 'individual' })
    .eq('id', partnerId);
  if (ue) throw new Error(ue.message);
}

/** The three department columns of the volunteer directory. General belongs to Partnerships. */
export type VolunteerDept = 'partnerships' | 'lcp' | 'toc';
export const VOLUNTEER_DEPTS: { key: VolunteerDept; label: string; chip: string; head: string }[] = [
  { key: 'partnerships', label: 'Partnerships', chip: 'bg-[#FFF1CC] text-[#7A5200] dark:bg-[#3a2e10] dark:text-[#F0C860]', head: 'bg-[#FFF8E5] text-[#7A5200] dark:bg-[#2c2410] dark:text-[#F0C860]' },
  { key: 'lcp', label: 'LCP', chip: 'bg-[#E3F0E7] text-sparrow-green dark:bg-[#18301f] dark:text-sparrow-dark-green', head: 'bg-[#EEF6F1] text-sparrow-green dark:bg-[#142619] dark:text-sparrow-dark-green' },
  { key: 'toc', label: 'Twin Oaks', chip: 'bg-[#E8EBFA] text-[#343A8C] dark:bg-[#1d2142] dark:text-[#A9B0F0]', head: 'bg-[#F1F3FC] text-[#343A8C] dark:bg-[#181b36] dark:text-[#A9B0F0]' },
];
export function deptOfProgram(programs: VolunteerProgram[], key: string): VolunteerDept {
  const room = programs.find((p) => p.key === key)?.room;
  return room === 'lcp' ? 'lcp' : room === 'twin-oaks' ? 'toc' : 'partnerships';
}

/** Where someone is overall, for the directory list. */
export function stageLabel(person: VolunteerPerson, assignments: VolunteerAssignment[]): string {
  const mine = assignments.filter((a) => a.partner_id === person.partner_id);
  if (person.status === 'stepped_back') return 'Stepped back';
  if (mine.some((a) => a.status === 'active')) return 'Active';
  if (mine.some((a) => a.status === 'screening')) return 'Screening';
  if (mine.some((a) => a.status === 'meeting')) return 'Meeting the program';
  if (person.status === 'inquiry') return 'New inquiry';
  return 'General paperwork';
}
