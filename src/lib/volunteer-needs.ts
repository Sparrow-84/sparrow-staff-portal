// Volunteer needs & schedule (migration 0258). A need is posted once and may
// repeat; its dates are worked out here (mirrors volunteer_need_dates in SQL).
// Only exceptions are stored: sign-ups, requests, can't-make-its, skipped dates.
import { supabase } from './supabase';
import { localDate } from './date';

export type NeedRepeat = 'none' | 'weekly' | 'biweekly' | 'monthly';
export type NeedApproval = 'approve' | 'open';
export type SignupStatus = 'confirmed' | 'requested' | 'declined' | 'cant_make_it';

export interface VolunteerNeed {
  id: string;
  program_key: string;
  title: string;
  role_ids: string[];
  location: string | null;
  notes: string | null;
  start_date: string;
  start_time: string | null;
  end_time: string | null;
  repeat: NeedRepeat;
  end_date: string | null;
  spots: number;
  approval: NeedApproval;
  active: boolean;
  created_at: string;
  /** Jobs (0265): a big need split into jobs. The group row holds the shared details and is
   *  never scheduled; each job is its own one-time need underneath it. */
  parent_id?: string | null;
  is_group?: boolean;
  job_name?: string | null;
  job_sort?: number;
}

export interface NeedRegular {
  need_id: string;
  partner_id: string;
  since: string;
  until: string | null;
}

export interface NeedSignup {
  need_id: string;
  occurs_on: string;
  partner_id: string;
  status: SignupStatus;
  note: string | null;
  created_at: string;
  /** Asked (in the volunteer app) to be the regular from this date on (0260). */
  wants_regular?: boolean;
}

export interface NeedSkip {
  need_id: string;
  occurs_on: string;
}

export interface NeedsData {
  available: boolean;
  needs: VolunteerNeed[];
  regulars: NeedRegular[];
  signups: NeedSignup[];
  skips: NeedSkip[];
}

export const REPEAT_LABEL: Record<NeedRepeat, string> = {
  none: "Doesn't repeat",
  weekly: 'Every week',
  biweekly: 'Every other week',
  monthly: 'Every month (same date)',
};

function missing(msg: string | undefined): boolean {
  return !!msg && /does not exist|schema cache|Could not find/i.test(msg);
}

export async function fetchNeeds(program: string): Promise<NeedsData> {
  const { data: needs, error } = await supabase
    .from('volunteer_needs')
    .select('*')
    .eq('program_key', program)
    .eq('active', true)
    .order('start_date');
  if (error) {
    if (missing(error.message)) return { available: false, needs: [], regulars: [], signups: [], skips: [] };
    throw new Error(error.message);
  }
  const ids = (needs ?? []).map((n) => n.id as string);
  if (ids.length === 0) return { available: true, needs: [], regulars: [], signups: [], skips: [] };
  const [re, si, sk] = await Promise.all([
    supabase.from('volunteer_need_regulars').select('*').in('need_id', ids),
    supabase.from('volunteer_need_signups').select('*').in('need_id', ids).gte('occurs_on', addDays(localDate(), -14)),
    supabase.from('volunteer_need_skips').select('*').in('need_id', ids),
  ]);
  const err = re.error ?? si.error ?? sk.error;
  if (err) throw new Error(err.message);
  return {
    available: true,
    needs: (needs ?? []) as VolunteerNeed[],
    regulars: (re.data ?? []) as NeedRegular[],
    signups: (si.data ?? []) as NeedSignup[],
    skips: (sk.data ?? []) as NeedSkip[],
  };
}

// ─── Dates ───────────────────────────────────────────────────────────

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1 + n, d, 12);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** Every date of a need from `from` to `to` (inclusive), minus skipped dates. */
export function needDates(n: VolunteerNeed, from: string, to: string, skips: NeedSkip[]): string[] {
  const last = n.end_date && n.end_date < to ? n.end_date : to;
  if (n.is_group) return [];
  const skipped = new Set(skips.filter((s) => s.need_id === n.id).map((s) => s.occurs_on));
  if (n.repeat === 'none') return n.start_date >= from && n.start_date <= last && !skipped.has(n.start_date) ? [n.start_date] : [];
  const out: string[] = [];
  for (let i = 0; i < 600; i++) {
    const d = n.repeat === 'weekly' ? addDays(n.start_date, i * 7) : n.repeat === 'biweekly' ? addDays(n.start_date, i * 14) : addMonths(n.start_date, i);
    if (d > last) break;
    if (d >= from && !skipped.has(d)) out.push(d);
  }
  return out;
}

export interface Occurrence {
  need: VolunteerNeed;
  date: string;
  /** Regulars on this date (not off). */
  regulars: string[];
  /** Regulars who said they can't make it. */
  off: { partnerId: string; note: string | null }[];
  confirmed: string[];
  requested: string[];
  /** Of `requested`, the ones asking to be the regular. */
  wantsRegular: string[];
  filled: number;
  open: number;
}

export function occurrencesBetween(data: NeedsData, from: string, to: string): Occurrence[] {
  const out: Occurrence[] = [];
  for (const n of data.needs) {
    for (const date of needDates(n, from, to, data.skips)) {
      const sign = data.signups.filter((s) => s.need_id === n.id && s.occurs_on === date);
      const offIds = new Set(sign.filter((s) => s.status === 'cant_make_it').map((s) => s.partner_id));
      const regs = data.regulars.filter((r) => r.need_id === n.id && r.since <= date && (!r.until || r.until >= date));
      const regulars = regs.filter((r) => !offIds.has(r.partner_id)).map((r) => r.partner_id);
      const off = regs.filter((r) => offIds.has(r.partner_id)).map((r) => ({
        partnerId: r.partner_id, note: sign.find((s) => s.partner_id === r.partner_id)?.note ?? null,
      }));
      const confirmed = sign.filter((s) => s.status === 'confirmed').map((s) => s.partner_id);
      const requested = sign.filter((s) => s.status === 'requested').map((s) => s.partner_id);
      const wantsRegular = sign.filter((s) => s.status === 'requested' && s.wants_regular).map((s) => s.partner_id);
      const filled = regulars.length + confirmed.length;
      out.push({ need: n, date, regulars, off, confirmed, requested, wantsRegular, filled, open: Math.max(0, n.spots - filled) });
    }
  }
  return out.sort((a, b) => (a.date === b.date ? (a.need.start_time ?? '').localeCompare(b.need.start_time ?? '') : a.date < b.date ? -1 : 1));
}

export function timeRange(n: Pick<VolunteerNeed, 'start_time' | 'end_time'>): string {
  const f = (t: string | null) => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
  };
  if (!n.start_time) return '';
  return n.end_time ? `${f(n.start_time)}–${f(n.end_time)}` : f(n.start_time);
}

export function dayLabel(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

// ─── Writes ──────────────────────────────────────────────────────────

export interface NeedInput {
  id?: string;
  program_key: string;
  title: string;
  role_ids: string[];
  location: string;
  notes: string;
  start_date: string;
  start_time: string;
  end_time: string;
  repeat: NeedRepeat;
  end_date: string;
  spots: number;
  approval: NeedApproval;
}

export async function saveNeed(input: NeedInput, regularIds: string[], currentUserId: string): Promise<string> {
  const row = {
    program_key: input.program_key,
    title: input.title.trim(),
    role_ids: input.role_ids,
    location: input.location.trim() || null,
    notes: input.notes.trim() || null,
    start_date: input.start_date,
    start_time: input.start_time || null,
    end_time: input.end_time || null,
    repeat: input.repeat,
    end_date: input.repeat === 'none' ? null : input.end_date || null,
    spots: input.spots,
    approval: input.approval,
  };
  let id = input.id;
  if (id) {
    const { error } = await supabase.from('volunteer_needs').update(row).eq('id', id);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await supabase.from('volunteer_needs').insert({ ...row, created_by: currentUserId }).select('id').single();
    if (error) throw new Error(error.message);
    id = data.id as string;
  }
  await setRegulars(id!, input.repeat === 'none' ? [] : regularIds);
  return id!;
}

/** Regulars: anyone added starts today; anyone removed is ended yesterday (their past dates stay). */
export async function setRegulars(needId: string, partnerIds: string[]): Promise<void> {
  const today = localDate();
  const { data, error } = await supabase.from('volunteer_need_regulars').select('*').eq('need_id', needId);
  if (error) throw new Error(error.message);
  const current = (data ?? []) as NeedRegular[];
  const activeNow = current.filter((r) => !r.until || r.until >= today);
  for (const r of activeNow) {
    if (!partnerIds.includes(r.partner_id)) {
      const { error: e } = await supabase.from('volunteer_need_regulars')
        .update({ until: addDays(today, -1) }).eq('need_id', needId).eq('partner_id', r.partner_id);
      if (e) throw new Error(e.message);
    }
  }
  for (const pid of partnerIds) {
    const existing = current.find((r) => r.partner_id === pid);
    if (!existing) {
      const { error: e } = await supabase.from('volunteer_need_regulars').insert({ need_id: needId, partner_id: pid, since: today });
      if (e) throw new Error(e.message);
    } else if (existing.until && existing.until < today) {
      const { error: e } = await supabase.from('volunteer_need_regulars')
        .update({ since: today, until: null }).eq('need_id', needId).eq('partner_id', pid);
      if (e) throw new Error(e.message);
    }
  }
}

export async function endNeed(needId: string): Promise<void> {
  const { error } = await supabase.from('volunteer_needs').update({ active: false }).eq('id', needId);
  if (error) throw new Error(error.message);
  // A need split into jobs ends its jobs too (no-op for any other need).
  await supabase.from('volunteer_needs').update({ active: false }).eq('parent_id', needId);
}

// ─── Jobs (0265) ─────────────────────────────────────────────────────

export interface JobInput {
  id?: string;
  name: string;
  date: string;
  start_time: string;
  end_time: string;
  spots: number;
}

/** The jobs under a group need, in order. */
export function jobsOf(data: NeedsData, groupId: string): VolunteerNeed[] {
  return data.needs
    .filter((n) => n.parent_id === groupId)
    .sort((a, b) => (a.job_sort ?? 0) - (b.job_sort ?? 0) || a.start_date.localeCompare(b.start_date));
}

/** Saves a need split into jobs: the group row, then one one-time need per job. Jobs taken
 *  off the list end (their history stays). Job titles read "<need> · <job>" so bells and
 *  calendar entries make sense on their own. */
export async function saveNeedWithJobs(input: NeedInput, jobs: JobInput[], currentUserId: string): Promise<string> {
  const title = input.title.trim();
  const dates = jobs.map((j) => j.date).sort();
  const group = {
    program_key: input.program_key,
    title,
    role_ids: input.role_ids,
    location: input.location.trim() || null,
    notes: input.notes.trim() || null,
    start_date: dates[0],
    start_time: null,
    end_time: null,
    repeat: 'none' as NeedRepeat,
    end_date: null,
    spots: 1,
    approval: input.approval,
    is_group: true,
  };
  let groupId = input.id;
  if (groupId) {
    const { error } = await supabase.from('volunteer_needs').update(group).eq('id', groupId);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await supabase.from('volunteer_needs').insert({ ...group, created_by: currentUserId }).select('id').single();
    if (error) throw new Error(error.message);
    groupId = data.id as string;
  }
  const { data: existing, error: ee } = await supabase.from('volunteer_needs').select('id').eq('parent_id', groupId).eq('active', true);
  if (ee) throw new Error(ee.message);
  const keep = new Set(jobs.map((j) => j.id).filter(Boolean));
  for (const old of (existing ?? []) as { id: string }[]) {
    if (!keep.has(old.id)) await endNeed(old.id);
  }
  for (const [i, j] of jobs.entries()) {
    const row = {
      program_key: input.program_key,
      parent_id: groupId,
      job_name: j.name.trim(),
      job_sort: i,
      title: `${title} · ${j.name.trim()}`,
      role_ids: input.role_ids,
      location: group.location,
      notes: group.notes,
      start_date: j.date,
      start_time: j.start_time || null,
      end_time: j.end_time || null,
      repeat: 'none' as NeedRepeat,
      end_date: null,
      spots: j.spots,
      approval: input.approval,
    };
    const { error } = j.id
      ? await supabase.from('volunteer_needs').update(row).eq('id', j.id)
      : await supabase.from('volunteer_needs').insert({ ...row, created_by: currentUserId });
    if (error) throw new Error(error.message);
  }
  return groupId!;
}

/** One door for the Post a need form: a plain need, or one split into jobs. */
export async function saveNeedOrJobs(input: NeedInput, regularIds: string[], jobs: JobInput[] | null, currentUserId: string): Promise<string> {
  return jobs ? saveNeedWithJobs(input, jobs, currentUserId) : saveNeed(input, regularIds, currentUserId);
}

export async function skipDate(needId: string, date: string, skip: boolean): Promise<void> {
  const q = skip
    ? supabase.from('volunteer_need_skips').insert({ need_id: needId, occurs_on: date })
    : supabase.from('volunteer_need_skips').delete().eq('need_id', needId).eq('occurs_on', date);
  const { error } = await q;
  if (error && !/duplicate/i.test(error.message)) throw new Error(error.message);
}

/** Staff puts someone on one date. */
export async function addToDate(needId: string, date: string, partnerId: string, currentUserId: string): Promise<void> {
  const { error } = await supabase.from('volunteer_need_signups').upsert({
    need_id: needId, occurs_on: date, partner_id: partnerId, status: 'confirmed', created_by: currentUserId,
  });
  if (error) throw new Error(error.message);
}

export async function removeFromDate(needId: string, date: string, partnerId: string): Promise<void> {
  const { error } = await supabase.from('volunteer_need_signups').delete()
    .eq('need_id', needId).eq('occurs_on', date).eq('partner_id', partnerId);
  if (error) throw new Error(error.message);
}

export async function markCantMakeIt(needId: string, date: string, partnerId: string, note: string): Promise<void> {
  const { error } = await supabase.rpc('volunteer_need_cant_make_it', {
    p_need: needId, p_date: date, p_partner: partnerId, p_note: note.trim() || null,
  });
  if (error) throw new Error(error.message);
}

export async function decideRequest(needId: string, date: string, partnerId: string, yes: boolean): Promise<void> {
  const { error } = await supabase.rpc('volunteer_need_decide', { p_need: needId, p_date: date, p_partner: partnerId, p_yes: yes });
  if (error) throw new Error(error.message);
}

export async function runNeedReminders(): Promise<void> {
  await supabase.rpc('emit_volunteer_need_reminders');
}
