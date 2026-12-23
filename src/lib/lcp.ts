import { supabase } from './supabase';
import { localDate, localDateOf } from './date';
import { withTzOffset, toLocalDate } from './calendar';
import type { StoryLayer2Consent } from './stories';
import type {
  Attendance,
  AttendanceHistoryEntry,
  AttendanceStatus,
  CheckinMilestone,
  ComplianceLabelRow,
  ComplianceNote,
  CurriculumPhase,
  CurriculumSession,
  CurriculumSessionDetail,
  CurriculumUnit,
  EventKind,
  Family,
  FinanceMilestone,
  FamilyMilestoneProgress,
  Goal,
  GoalArea,
  GoalResponse,
  GoalStatus,
  Homework,
  HomeworkArea,
  HomeworkStatus,
  ChildInput,
  HouseholdAdult,
  HouseholdChild,
  HousingSavingsMonth,
  LcpEvent,
  LcpMoveInRequest,
  LcpMoveInRequestDetail,
  LcpMoveOutRequest,
  LcpTocResidency,
  LcpPerfectWeek,
  LcpPhaseWithUnits,
  LcpUnitSlim,
  Message,
  MessageReaction,
  MondayBucket,
  OutcomeCheckin,
  ProgramFeeMethod,
  ProgramFeePayment,
  ProgramPosition,
  Redemption,
  Resource,
  ResourceAudience,
  ResourceKind,
  SessionAttendance,
  SessionLog,
  SessionLogType,
  StaffNote,
  StaffNoteWithSession,
  TocSpaceSlim,
  Voucher,
} from './lcp-types';

// All reads/writes below are gated by RLS. Staff functions require the LCP "full"
// tier (LCP Director, Resident Services Coordinator, Executive Director); the participant app uses its own narrower client.

// ── Families ─────────────────────────────────────────────────────────
/** `active` toggles between the day-to-day roster and families who've left/
 *  graduated -- kept separate views so the two never blend together. */
export async function fetchFamilies(active = true): Promise<Family[]> {
  const { data, error } = await supabase
    .from('families')
    .select(
      'id, display_name, login_email, status, current_session_number, joined_unit_id, housing_savings_cents, housing_savings_legacy_cents, housing_savings_announced_cents, active, created_at, onboarding_start_date, toc_space_id, toc_tenant_id, move_in_date, program_end_date, emergency_contact_notes, toc_synced_at, household_adults:lcp_household_adults(full_name)',
    )
    .eq('active', active)
    .order('display_name');
  if (error) {
    // joined_unit_id column missing (migration 0034 not yet applied) — fall back
    const { data: d2, error: e2 } = await supabase
      .from('families')
      .select('id, display_name, login_email, status, current_session_number, housing_savings_cents, active, created_at, household_adults:lcp_household_adults(full_name)')
      .eq('active', active)
      .order('display_name');
    if (e2) throw new Error(e2.message);
    return ((d2 ?? []) as (Omit<
      Family,
      | 'joined_unit_id'
      | 'onboarding_start_date'
      | 'toc_space_id'
      | 'toc_tenant_id'
      | 'move_in_date'
      | 'program_end_date'
      | 'emergency_contact_notes'
      | 'toc_synced_at'
      | 'housing_savings_legacy_cents'
      | 'housing_savings_announced_cents'
      | 'adult_full_name'
    > & { household_adults: { full_name: string }[] })[]).map((f) => ({
      ...f,
      adult_full_name: f.household_adults[0]?.full_name ?? null,
      joined_unit_id: null,
      onboarding_start_date: null,
      toc_space_id: null,
      toc_tenant_id: null,
      move_in_date: null,
      program_end_date: null,
      emergency_contact_notes: null,
      toc_synced_at: null,
      housing_savings_legacy_cents: f.housing_savings_cents,
      housing_savings_announced_cents: f.housing_savings_cents,
    }));
  }
  return ((data ?? []) as unknown as (Omit<Family, 'adult_full_name'> & { household_adults: { full_name: string }[] })[]).map(
    (f) => ({ ...f, adult_full_name: f.household_adults[0]?.full_name ?? null }),
  );
}

// ── "Not counted in impact numbers" (migration 0246) ─────────────────
// Read with its own small queries, not in fetchFamilies(): a missing column
// there would knock fetchFamilies onto its bare-bones fallback select.

/** Families left out of the Impact Report. Empty if 0246 hasn't run yet. */
export async function fetchImpactExcludedFamilyIds(): Promise<Set<string>> {
  const { data, error } = await supabase.from('families').select('id').eq('excluded_from_impact', true);
  if (error) return new Set();
  return new Set((data ?? []).map((r: { id: string }) => r.id));
}

/** This family's checkbox value, or null if 0246 hasn't run yet (hide the checkbox). */
export async function fetchFamilyExcludedFromImpact(familyId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from('families').select('excluded_from_impact').eq('id', familyId).maybeSingle();
  if (error || !data) return null;
  return !!(data as { excluded_from_impact: boolean }).excluded_from_impact;
}

export async function setFamilyExcludedFromImpact(familyId: string, excluded: boolean): Promise<void> {
  const { error } = await supabase.from('families').update({ excluded_from_impact: excluded }).eq('id', familyId);
  if (error) throw new Error(error.message);
}

/** What LCP staff should see instead of the raw household last name — the
 *  mother's full name when we have one on file, falling back to the
 *  last-name-only display_name for households whose adult record is still
 *  blank. Never use this for anything that syncs to Twin Oaks (tenant.name
 *  must stay the household label) -- read family.display_name for that. */
export function familyDisplayName(f: Pick<Family, 'display_name' | 'adult_full_name'>): string {
  return f.adult_full_name?.trim() || f.display_name;
}

export async function updateFamily(
  id: string,
  patch: Partial<
    Pick<
      Family,
      | 'status'
      | 'current_session_number'
      | 'joined_unit_id'
      | 'housing_savings_cents'
      | 'toc_space_id'
      | 'emergency_contact_notes'
      | 'move_in_date'
      | 'onboarding_start_date'
      | 'program_end_date'
    >
  >,
): Promise<void> {
  const { error } = await supabase.from('families').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function fetchHousingSavingsMonths(familyId: string): Promise<HousingSavingsMonth[]> {
  const { data, error } = await supabase
    .from('lcp_housing_savings_months')
    .select('id, family_id, month, awarded, answered_by, answered_at')
    .eq('family_id', familyId)
    .order('month', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as HousingSavingsMonth[];
}

/** Answers (or corrects) one month, then recomputes and caches the family's
 *  running total on `families.housing_savings_cents` so anything reading the
 *  family record directly still sees a correct number without a join. */
export async function answerHousingSavingsMonth(
  familyId: string,
  month: string,
  awarded: boolean,
  staffUserId: string,
): Promise<number> {
  const { error } = await supabase.from('lcp_housing_savings_months').upsert(
    { family_id: familyId, month, awarded, answered_by: staffUserId, answered_at: new Date().toISOString() },
    { onConflict: 'family_id,month' },
  );
  if (error) throw new Error(error.message);

  const { data, error: sumErr } = await supabase
    .from('lcp_housing_savings_months')
    .select('awarded')
    .eq('family_id', familyId);
  if (sumErr) throw new Error(sumErr.message);
  const totalCents = (data ?? []).filter((m) => (m as { awarded: boolean }).awarded).length * 10_000;
  await updateFamily(familyId, { housing_savings_cents: totalCents });
  return totalCents;
}

// ── Perfect weeks (housing savings, migration 0150) ──────────────────
export async function fetchPerfectWeeksForFamily(familyId: string): Promise<LcpPerfectWeek[]> {
  const { data, error } = await supabase
    .from('lcp_perfect_weeks')
    .select('id, family_id, week_start, complete, evaluated_at')
    .eq('family_id', familyId)
    .order('week_start', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as LcpPerfectWeek[];
}

/** Fire-and-forget, same idiom as syncLcpFamilyBirthdayEvents/syncStatHolidayEvents
 *  in calendar.ts -- evaluates any newly-elapsed weeks and refreshes every active
 *  family's cached housing_savings_cents before LcpHome reads it. */
export async function recomputeLcpPerfectWeeks(): Promise<void> {
  const { error } = await supabase.rpc('recompute_lcp_perfect_weeks');
  if (error) throw new Error(error.message);
}

/** Marks the "just earned $100" FYI as seen for one family -- moves
 *  housing_savings_announced_cents up to the real current total. Purely a
 *  seen/unseen marker; never touches the actual balance. */
export async function acknowledgeHousingSavingsAnnouncement(familyId: string, currentCents: number): Promise<void> {
  const { error } = await supabase
    .from('families')
    .update({ housing_savings_announced_cents: currentCents })
    .eq('id', familyId);
  if (error) throw new Error(error.message);
}

export interface FamilyInput {
  display_name: string;
  login_email: string;
  current_session_number: number;
  emergency_contact_notes: string;
  /** "YYYY-MM-DD", required: the day of her first LCP meeting (START_DATE_RULE in lcp-format). */
  onboarding_start_date: string;
  adult: { full_name: string; phone: string };
  children: string[];
}

/**
 * Add a LifeChange family. `login_email` is both the participant's sign-in identity
 * AND their allowlist entry — handle_new_user() links a new sign-up only if it matches
 * a families.login_email, so creating the row is all that's needed for the mother to
 * register in the participant portal. Full LCP staff only (RLS: families_write).
 * `display_name` is the household's last name/label (not an individual's name) —
 * the mother's own name lives on the household adult record created here too.
 * Onboarding start date is REQUIRED here (decided 2026-12-23): the day of her first
 * LCP meeting, not her move-in date. See START_DATE_RULE in lcp-format.
 */
export async function createFamily(input: FamilyInput): Promise<void> {
  const { data, error } = await supabase
    .from('families')
    .insert({
      display_name: input.display_name.trim(),
      login_email: input.login_email.trim().toLowerCase(),
      current_session_number: input.current_session_number,
      emergency_contact_notes: input.emergency_contact_notes.trim(),
      onboarding_start_date: input.onboarding_start_date,
    })
    .select('id')
    .single();
  if (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new Error('That email is already registered to another family.');
    }
    throw new Error(error.message);
  }
  await saveHouseholdAdult(data.id, input.adult);
  for (const name of input.children) {
    if (name.trim()) await addHouseholdChild(data.id, { full_name: name });
  }
}

/** Soft cancel: drop a family from the active roster but keep all their records. */
export async function setFamilyActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.from('families').update({ active }).eq('id', id);
  if (error) throw new Error(error.message);
}

/** The intentional, positive way a family leaves the program -- as opposed to
 *  setFamilyActive(id, false) alone, which is "left early." A DB trigger
 *  stamps program_end_date automatically the moment status becomes
 *  'graduated', so this just needs to set the two fields. */
export async function graduateFamily(id: string): Promise<void> {
  const { error } = await supabase.from('families').update({ status: 'graduated', active: false }).eq('id', id);
  if (error) throw new Error(error.message);
}

/**
 * Hard delete: removes the family and cascades to all their LCP data (homework,
 * attendance, messages, notes, vouchers). Irreversible. Their auth login, if they
 * already registered, is NOT removed — an admin must delete it in Supabase separately.
 */
export async function deleteFamily(id: string): Promise<void> {
  const { error } = await supabase.from('families').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Curriculum (for the progress map + session picker) ───────────────
export async function fetchSessions(): Promise<CurriculumSession[]> {
  const { data, error } = await supabase
    .from('lcp_sessions')
    .select('id, session_number, title, unit:lcp_units(name, phase:lcp_phases(number, name))')
    .order('session_number');
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as CurriculumSession[];
}

export async function fetchPhasesWithUnits(): Promise<LcpPhaseWithUnits[]> {
  const { data, error } = await supabase
    .from('lcp_phases')
    .select('id, number, name, sort_order, units:lcp_units(id, name, sort_order, sessions:lcp_sessions(id, session_number, title, sort_order))')
    .order('sort_order');
  if (error) throw new Error(error.message);
  return ((data ?? []) as LcpPhaseWithUnits[]).map((p) => ({
    ...p,
    units: [...p.units]
      .sort((a: LcpUnitSlim, b: LcpUnitSlim) => a.sort_order - b.sort_order)
      .map((u) => ({
        ...u,
        sessions: [...u.sessions]
          .map((s) => ({ ...s, unit_id: u.id }))
          .sort((a, b) => a.session_number - b.session_number),
      })),
  }));
}

export async function fetchProgramPosition(): Promise<ProgramPosition | null> {
  const { data, error } = await supabase
    .from('lcp_program_position')
    .select('unit_id, session_id, unit:lcp_units(id, name, sort_order, phase:lcp_phases(id, number, name)), session:lcp_sessions(id, session_number, title)')
    .eq('id', 1)
    .maybeSingle();
  // Table doesn't exist yet (migration 0034 not applied) — degrade gracefully
  if (error) return null;
  if (!data) return null;
  const unit = data.unit as unknown as { id: number; name: string; sort_order: number; phase: { id: number; number: number; name: string } };
  const session = data.session as unknown as { id: number; session_number: number; title: string } | null;
  if (!unit) return null;
  return {
    unit_id: data.unit_id,
    unit_sort_order: unit.sort_order,
    unit_name: unit.name,
    phase_id: unit.phase.id,
    phase_number: unit.phase.number,
    phase_name: unit.phase.name,
    session_id: session?.id ?? null,
    session_number: session?.session_number ?? null,
    session_title: session?.title ?? null,
  };
}

// Manual unit-level override (LcpProgress "set position manually"/"complete unit").
// Clears session_id since a manual jump doesn't specify which session — the next
// Thursday filing will set it correctly via advanceProgramPosition below.
export async function updateProgramPosition(unitId: number, updatedBy?: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_program_position')
    .upsert({ id: 1, unit_id: unitId, session_id: null, updated_at: new Date().toISOString(), updated_by: updatedBy ?? null });
  if (error) throw new Error(error.message);
}

// Session-level advance, called when filing a Thursday Group session — records
// exactly which session the group just covered (what Monday Mentoring reads).
export async function advanceProgramPosition(sessionId: number, unitId: number, updatedBy?: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_program_position')
    .upsert({ id: 1, unit_id: unitId, session_id: sessionId, updated_at: new Date().toISOString(), updated_by: updatedBy ?? null });
  if (error) throw new Error(error.message);
}

export async function deleteProgramPosition(): Promise<void> {
  const { error } = await supabase.from('lcp_program_position').delete().eq('id', 1);
  if (error) throw new Error(error.message);
}

// The curriculum is group-paced: every active family advances together when
// Thursday's session is filed, regardless of who actually attended that
// night. The LCP Director can still move an individual family back manually via the
// "Curriculum entry" unit picker on their detail panel — expected to be rare.
export async function advanceAllFamiliesToSession(sessionNumber: number): Promise<void> {
  const { error } = await supabase
    .from('families')
    .update({ current_session_number: sessionNumber })
    .eq('active', true);
  if (error) throw new Error(error.message);
}

// ── Homework ─────────────────────────────────────────────────────────
export async function fetchAllHomework(): Promise<Homework[]> {
  const { data, error } = await supabase
    .from('lcp_homework')
    .select('*')
    .order('due_date', { ascending: true, nullsFirst: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Homework[];
}

export async function fetchHomeworkForFamily(familyId: string): Promise<Homework[]> {
  const { data, error } = await supabase
    .from('lcp_homework')
    .select('*')
    .eq('family_id', familyId)
    .order('due_date', { ascending: true, nullsFirst: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Homework[];
}

export interface HomeworkInput {
  family_id: string;
  session_id: number | null;
  session_type: SessionLogType | null;
  area: HomeworkArea;
  title: string;
  description: string | null;
  due_date: string | null;
}

export async function assignHomework(input: HomeworkInput, assignedBy: string): Promise<void> {
  const { error } = await supabase.from('lcp_homework').insert({ ...input, assigned_by: assignedBy });
  if (error) throw new Error(error.message);
}

export async function setHomeworkStatus(id: string, status: HomeworkStatus): Promise<void> {
  const patch: { status: HomeworkStatus; completed_at?: string | null } = { status };
  if (status === 'complete') patch.completed_at = new Date().toISOString();
  else if (status === 'assigned') patch.completed_at = null;
  const { error } = await supabase.from('lcp_homework').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

/** Editing an existing assignment -- most often a due date pushed out after
 *  a real conversation with the family, not a new item being created. */
export async function updateHomework(
  id: string,
  patch: Partial<Pick<Homework, 'title' | 'area' | 'due_date'>>,
): Promise<void> {
  const { error } = await supabase.from('lcp_homework').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteHomework(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_homework').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Events / calendar ────────────────────────────────────────────────
export async function fetchEvents(): Promise<LcpEvent[]> {
  const { data, error } = await supabase
    .from('lcp_events')
    // NOTE: add show_on_org_calendar here after the Workspace Admin runs migration 0039
    .select('id, kind, session_id, title, starts_at, ends_at, location, mandatory, rsvp_enabled, recurrence_id, lcp_family_visible')
    .order('starts_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as LcpEvent[];
}

export async function fetchOrgCalLcpEvents(): Promise<LcpEvent[]> {
  const { data, error } = await supabase
    .from('lcp_events')
    .select('id, kind, session_id, title, starts_at, ends_at, location, mandatory, rsvp_enabled, recurrence_id, show_on_org_calendar')
    .eq('show_on_org_calendar', true)
    .order('starts_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as LcpEvent[];
}

export async function updateEvent(
  id: string,
  patch: Partial<Pick<LcpEvent, 'show_on_org_calendar' | 'mandatory' | 'location' | 'title' | 'starts_at' | 'ends_at'>>,
): Promise<void> {
  const { error } = await supabase.from('lcp_events').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function updateEventAndFuture(
  recurrenceId: string,
  fromStartsAt: string,
  fields: Partial<Pick<LcpEvent, 'kind' | 'title' | 'mandatory' | 'location'>>,
  startTime?: string,
  endTime?: string | null,
): Promise<void> {
  if (Object.keys(fields).length > 0) {
    const { error } = await supabase
      .from('lcp_events')
      .update(fields)
      .eq('recurrence_id', recurrenceId)
      .gte('starts_at', fromStartsAt);
    if (error) throw new Error(error.message);
  }

  if (startTime !== undefined) {
    const { data, error } = await supabase
      .from('lcp_events')
      .select('id, starts_at')
      .eq('recurrence_id', recurrenceId)
      .gte('starts_at', fromStartsAt);
    if (error) throw new Error(error.message);

    const updates = (data ?? []).map(row => ({
      id: row.id,
      starts_at: withTzOffset(toLocalDate(row.starts_at), startTime),
      ends_at: endTime ? withTzOffset(toLocalDate(row.starts_at), endTime) : null,
    }));

    await Promise.all(updates.map(u =>
      supabase.from('lcp_events')
        .update({ starts_at: u.starts_at, ends_at: u.ends_at })
        .eq('id', u.id)
        .then(({ error }) => { if (error) throw new Error(error.message); })
    ));
  }
}

export async function createEvents(
  inputs: Array<{
    title: string;
    kind: EventKind;
    starts_at: string;
    ends_at: string | null;
    location: string | null;
    mandatory: boolean;
    recurrence_id: string | null;
    // NOTE: add show_on_org_calendar here after the Workspace Admin runs migration 0039
    lcp_family_visible: boolean;
    created_by: string;
  }>,
): Promise<string[]> {
  const { data, error } = await supabase.from('lcp_events').insert(inputs).select('id');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.id as string);
}

/**
 * Resolves the real calendar_events rows a set of Session Cal entries were
 * synced into (migration 0114's trigger creates these synchronously on
 * insert), so attendees can be attached to them right at creation time —
 * same as picking attendees for any other Team Cal event.
 */
export async function fetchLcpSessionCalendarEventIds(lcpEventIds: string[]): Promise<string[]> {
  if (lcpEventIds.length === 0) return [];
  const { data, error } = await supabase
    .from('calendar_events')
    .select('id')
    .eq('source_system', 'lcp_session')
    .in('source_ref', lcpEventIds);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.id as string);
}

export async function deleteEvent(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_events').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteEventAndFuture(recurrenceId: string, fromStartsAt: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_events')
    .delete()
    .eq('recurrence_id', recurrenceId)
    .gte('starts_at', fromStartsAt);
  if (error) throw new Error(error.message);
}

// ── Attendance ───────────────────────────────────────────────────────
export async function fetchAttendanceForEvent(eventId: string): Promise<Attendance[]> {
  const { data, error } = await supabase
    .from('lcp_attendance')
    .select('id, event_id, family_id, status')
    .eq('event_id', eventId);
  if (error) throw new Error(error.message);
  return (data ?? []) as Attendance[];
}

/** Upsert a family's attendance for an event (unique on event_id + family_id). */
export async function markAttendance(
  eventId: string,
  familyId: string,
  status: AttendanceStatus,
  markedBy: string,
): Promise<void> {
  const { error } = await supabase
    .from('lcp_attendance')
    .upsert(
      { event_id: eventId, family_id: familyId, status, marked_by: markedBy },
      { onConflict: 'event_id,family_id' },
    );
  if (error) throw new Error(error.message);
}

// ── Messages ─────────────────────────────────────────────────────────
export async function fetchMessages(familyId: string): Promise<Message[]> {
  const { data, error } = await supabase
    .from('lcp_messages')
    .select('*')
    .eq('family_id', familyId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Message[];
}

import { pushForMessage } from './external-chat';

export async function sendStaffMessage(
  familyId: string,
  body: string,
  senderId: string,
  voice?: { url: string; duration: number },
  imageUrl?: string,
  replyToId?: string,
): Promise<void> {
  const { data, error } = await supabase
    .from('lcp_messages')
    .insert({
      family_id: familyId,
      sender_kind: 'staff',
      sender_id: senderId,
      body,
      ...(voice ? { voice_url: voice.url, voice_duration: voice.duration } : {}),
      ...(imageUrl ? { image_url: imageUrl } : {}),
      ...(replyToId ? { reply_to_id: replyToId } : {}),
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  // Phone notification to the family (message-push, migration 0264). Never blocks.
  if (data?.id) pushForMessage('lcp_family', data.id as string);
}

export async function editStaffMessage(messageId: string, newBody: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_messages')
    .update({ body: newBody, edited_at: new Date().toISOString() })
    .eq('id', messageId);
  if (error) throw new Error(error.message);
}

export async function deleteStaffMessage(messageId: string): Promise<void> {
  const { error } = await supabase.from('lcp_messages').delete().eq('id', messageId);
  if (error) throw new Error(error.message);
}

export async function uploadStaffLcpImage(file: File, familyId: string): Promise<{ url: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
  const path = `${familyId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from('lcp-images')
    .upload(path, file, { contentType: file.type || 'image/jpeg' });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('lcp-images').getPublicUrl(path);
  return { url: data.publicUrl };
}

export async function uploadStaffLcpVoice(blob: Blob, familyId: string): Promise<{ url: string }> {
  const ext = blob.type.includes('mpeg')
    ? 'mp3'
    : blob.type.includes('mp4') || blob.type.includes('aac')
      ? 'm4a'
      : 'webm';
  const path = `${familyId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from('lcp-voice-messages')
    .upload(path, blob, { contentType: blob.type || 'audio/webm' });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('lcp-voice-messages').getPublicUrl(path);
  return { url: data.publicUrl };
}

export async function fetchLcpReactions(familyId: string): Promise<MessageReaction[]> {
  const { data, error } = await supabase
    .from('lcp_message_reactions')
    .select('id, message_id, user_id, emoji')
    .eq('family_id', familyId);
  if (error) throw new Error(error.message);
  return (data ?? []) as MessageReaction[];
}

export async function addLcpReaction(familyId: string, messageId: string, emoji: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_message_reactions')
    .upsert({ family_id: familyId, message_id: messageId, emoji, user_id: userId }, { onConflict: 'message_id,user_id,emoji' });
  if (error) throw new Error(error.message);
}

export async function removeLcpReaction(messageId: string, emoji: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_message_reactions')
    .delete()
    .eq('message_id', messageId)
    .eq('user_id', userId)
    .eq('emoji', emoji);
  if (error) throw new Error(error.message);
}

// ── Staff notes (full LCP staff only) ────────────────────────────────
export async function fetchStaffNotes(familyId: string): Promise<StaffNote[]> {
  const { data, error } = await supabase
    .from('lcp_staff_notes')
    .select('id, family_id, author_id, session_id, session_log_id, bucket, body, created_at, updated_at, author:profiles(full_name)')
    .eq('family_id', familyId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      ...row,
      author_name: (row.author as { full_name: string } | null)?.full_name ?? null,
    } as StaffNote;
  });
}

// Same as fetchStaffNotes, but joined with the parent session log's type/date —
// used by History-in-panel and the By Participant / By Monday Type home views,
// which all need to show what kind of session a note came from.
export async function fetchStaffNotesWithSession(
  familyId: string,
  limit?: number,
  bucket?: MondayBucket,
): Promise<StaffNoteWithSession[]> {
  let query = supabase
    .from('lcp_staff_notes')
    .select(
      'id, family_id, author_id, session_id, session_log_id, bucket, body, created_at, updated_at, ' +
        'author:profiles(full_name), session_log:lcp_session_logs(session_type, session_date)',
    )
    .eq('family_id', familyId)
    .order('created_at', { ascending: false });
  if (bucket) query = query.eq('bucket', bucket);
  if (limit) query = query.limit(limit);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as Record<string, unknown>;
    const sessionLog = row.session_log as { session_type: SessionLogType; session_date: string } | null;
    return {
      ...row,
      author_name: (row.author as { full_name: string } | null)?.full_name ?? null,
      session_log_type: sessionLog?.session_type ?? null,
      session_log_date: sessionLog?.session_date ?? null,
    } as StaffNoteWithSession;
  });
}

// Every note logged in a given Monday bucket, across every family — the "By Monday
// Type" home view. Capped at 200 rows; at Sparrow's scale (a handful of families,
// weekly cadence) that's well over a year of history.
export async function fetchNotesByBucket(bucket: MondayBucket): Promise<StaffNoteWithSession[]> {
  const { data, error } = await supabase
    .from('lcp_staff_notes')
    .select(
      'id, family_id, author_id, session_id, session_log_id, bucket, body, created_at, updated_at, ' +
        'author:profiles(full_name), session_log:lcp_session_logs(session_type, session_date)',
    )
    .eq('bucket', bucket)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as Record<string, unknown>;
    const sessionLog = row.session_log as { session_type: SessionLogType; session_date: string } | null;
    return {
      ...row,
      author_name: (row.author as { full_name: string } | null)?.full_name ?? null,
      session_log_type: sessionLog?.session_type ?? null,
      session_log_date: sessionLog?.session_date ?? null,
    } as StaffNoteWithSession;
  });
}

// First-authored note per session log — used for Ad-hoc's single-family preview
// in the Recent list. Monday shows no preview (3 separate bucket notes don't
// collapse into one line sensibly); Thursday uses group_note directly instead.
export async function fetchNotePreviewsForSessionLogs(sessionLogIds: string[]): Promise<Record<string, string>> {
  if (sessionLogIds.length === 0) return {};
  const { data, error } = await supabase
    .from('lcp_staff_notes')
    .select('session_log_id, body, created_at')
    .in('session_log_id', sessionLogIds)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  const map: Record<string, string> = {};
  for (const row of (data ?? []) as { session_log_id: string | null; body: string }[]) {
    if (row.session_log_id && !map[row.session_log_id]) map[row.session_log_id] = row.body;
  }
  return map;
}

export async function addStaffNote(
  familyId: string,
  body: string,
  authorId: string,
  sessionId: number | null = null,
  sessionLogId: string | null = null,
): Promise<void> {
  const { error } = await supabase
    .from('lcp_staff_notes')
    .insert({ family_id: familyId, body, author_id: authorId, session_id: sessionId, session_log_id: sessionLogId });
  if (error) throw new Error(error.message);
}

export async function updateStaffNote(id: string, body: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_staff_notes')
    .update({ body: body.trim(), updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

// Upsert a family's note for one Monday bucket — one row per (session log,
// family, bucket), whichever staff member is in that bucket tonight. A plain
// select-then-branch rather than a DB upsert, since the uniqueness constraint
// is a partial index (bucket IS NOT NULL) and PostgREST's upsert can't target
// partial indexes directly.
export async function upsertBucketNote(
  sessionLogId: string,
  familyId: string,
  bucket: MondayBucket,
  body: string,
  authorId: string,
): Promise<void> {
  const { data: existing, error: findErr } = await supabase
    .from('lcp_staff_notes')
    .select('id')
    .eq('session_log_id', sessionLogId)
    .eq('family_id', familyId)
    .eq('bucket', bucket)
    .maybeSingle();
  if (findErr) throw new Error(findErr.message);

  if (existing) {
    const { error } = await supabase
      .from('lcp_staff_notes')
      .update({ body, author_id: authorId, updated_at: new Date().toISOString() })
      .eq('id', (existing as { id: string }).id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('lcp_staff_notes')
      .insert({ session_log_id: sessionLogId, family_id: familyId, bucket, body, author_id: authorId });
    if (error) throw new Error(error.message);
  }
}

// Same idea as upsertBucketNote, for Thursday/ad-hoc's per-family note (no
// bucket) -- lets that field autosave on a debounce instead of only writing
// once at "File session," without ever inserting a duplicate row for the
// same family within one session log.
export async function upsertFamilySessionNote(
  sessionLogId: string,
  familyId: string,
  body: string,
  authorId: string,
): Promise<void> {
  const { data: existing, error: findErr } = await supabase
    .from('lcp_staff_notes')
    .select('id')
    .eq('session_log_id', sessionLogId)
    .eq('family_id', familyId)
    .is('bucket', null)
    .maybeSingle();
  if (findErr) throw new Error(findErr.message);

  if (existing) {
    const { error } = await supabase
      .from('lcp_staff_notes')
      .update({ body, author_id: authorId, updated_at: new Date().toISOString() })
      .eq('id', (existing as { id: string }).id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('lcp_staff_notes')
      .insert({ session_log_id: sessionLogId, family_id: familyId, bucket: null, body, author_id: authorId });
    if (error) throw new Error(error.message);
  }
}

// A visibility signal only -- "is Finance/Life Skills/Mentoring wrapped up
// for tonight" -- never a lock. The bucket stays fully editable either way.
export async function fetchBucketStatus(
  sessionLogId: string,
): Promise<Record<MondayBucket, { completedBy: string | null; completedAt: string | null }>> {
  const { data, error } = await supabase
    .from('lcp_monday_bucket_status')
    .select('bucket, completed_by, completed_at, profiles(full_name)')
    .eq('session_log_id', sessionLogId);
  if (error) throw new Error(error.message);
  const result: Record<MondayBucket, { completedBy: string | null; completedAt: string | null }> = {
    finance: { completedBy: null, completedAt: null },
    life_skills: { completedBy: null, completedAt: null },
    mentoring: { completedBy: null, completedAt: null },
  };
  for (const row of (data ?? []) as unknown as {
    bucket: MondayBucket;
    completed_at: string | null;
    profiles: { full_name: string } | { full_name: string }[] | null;
  }[]) {
    if (row.completed_at) {
      const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
      result[row.bucket] = { completedBy: profile?.full_name ?? null, completedAt: row.completed_at };
    }
  }
  return result;
}

export async function setBucketStatus(
  sessionLogId: string,
  bucket: MondayBucket,
  done: boolean,
  userId: string,
): Promise<void> {
  const { error } = await supabase.from('lcp_monday_bucket_status').upsert({
    session_log_id: sessionLogId,
    bucket,
    completed_by: done ? userId : null,
    completed_at: done ? new Date().toISOString() : null,
  });
  if (error) throw new Error(error.message);
}

// ── Session logs ──────────────────────────────────────────────────────
export async function fetchRecentSessionLogs(weeksBack = 8): Promise<SessionLog[]> {
  const since = new Date();
  since.setDate(since.getDate() - weeksBack * 7);
  const baseSelect = `
      id, session_date, session_type, event_id, group_note, prep_notes, filed_at, created_by, created_at,
      created_by_profile:profiles!lcp_session_logs_created_by_fkey(full_name),
      attendance:lcp_session_attendance(id, session_log_id, family_id, status, voucher_awarded, marked_by, marked_at)
    `;
  let data: unknown[] | null;
  let error: { code?: string; message: string } | null;
  ({ data, error } = await supabase
    .from('lcp_session_logs')
    .select(`${baseSelect}, session_id`)
    .gte('session_date', localDateOf(since))
    .order('session_date', { ascending: false })
    .order('created_at', { ascending: false }));
  if (error?.code === '42703') {
    // migration 0180 (session_id) not yet run -- degrade instead of taking the whole room down
    ({ data, error } = await supabase
      .from('lcp_session_logs')
      .select(baseSelect)
      .gte('session_date', localDateOf(since))
      .order('session_date', { ascending: false })
      .order('created_at', { ascending: false }));
  }
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      ...row,
      session_id: (row.session_id as number | null | undefined) ?? null,
      created_by_name: (row.created_by_profile as { full_name: string } | null)?.full_name ?? null,
    } as SessionLog;
  });
}

export async function fetchTodayEvents(): Promise<LcpEvent[]> {
  const today = localDate();
  const { data, error } = await supabase
    .from('lcp_events')
    .select('id, kind, session_id, title, starts_at, ends_at, location, mandatory, rsvp_enabled')
    .gte('starts_at', `${today}T00:00:00`)
    .lt('starts_at', `${today}T23:59:59`)
    .order('starts_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as LcpEvent[];
}

export async function createSessionLog(input: {
  session_date: string;
  session_type: SessionLogType;
  event_id: string | null;
  group_note: string | null;
  created_by: string;
  filed_at: string | null;
  session_id?: number | null;
}): Promise<string> {
  const { data, error } = await supabase
    .from('lcp_session_logs')
    .insert(input)
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

/** The curriculum room (unit) Thursday Group was on at a given date: the
 *  first Thursday log on or after that date that names a session. Used to
 *  suggest where a mom joined the curriculum, from her move-in date. */
export async function fetchGroupUnitOnDate(dateIso: string): Promise<number | null> {
  const { data: log, error } = await supabase
    .from('lcp_session_logs')
    .select('session_id')
    .eq('session_type', 'thursday_group')
    .gte('session_date', dateIso)
    .not('session_id', 'is', null)
    .order('session_date', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error || !log) return null;
  const { data: session } = await supabase
    .from('lcp_sessions')
    .select('unit_id')
    .eq('id', (log as { session_id: number }).session_id)
    .maybeSingle();
  return (session as { unit_id: number } | null)?.unit_id ?? null;
}

// Monday Mentoring is a shared record for the evening — whichever staff member
// opens it first creates the row; everyone after reuses the same one. This is
// what lets Finance/Life Skills/Mentoring be filled in independently by
// different staff without producing 3 separate, partially-overlapping logs for
// the same night. Monday has no separate "filing" step (always-saving), so
// filed_at is set the moment the row exists, same as it always effectively was.
export async function findOrCreateMondaySessionLog(
  sessionDate: string,
  eventId: string | null,
  createdBy: string,
): Promise<string> {
  const { data: existing, error: findErr } = await supabase
    .from('lcp_session_logs')
    .select('id')
    .eq('session_date', sessionDate)
    .eq('session_type', 'monday_mentoring')
    .maybeSingle();
  if (findErr) throw new Error(findErr.message);
  if (existing) return (existing as { id: string }).id;

  return createSessionLog({
    session_date: sessionDate,
    session_type: 'monday_mentoring',
    event_id: eventId,
    group_note: null,
    created_by: createdBy,
    filed_at: new Date().toISOString(),
  });
}

// Thursday Group now creates its log row as soon as staff open the entry
// screen -- not just at final filing -- so prep notes have somewhere to save
// before the session actually happens. filed_at stays null until fileSession()
// explicitly finalizes it; that's what tells a draft apart from a filed log
// now that existence alone no longer means "filed" for this type.
//
// defaultSessionId only applies to a brand-new row -- it's the caller's best
// guess ("whatever comes after the current program position") at the moment
// of creation, per computeNextSession. An EXISTING row's own session_id
// (possibly since corrected via updateSessionLogSessionId) always wins --
// that's the whole point of pinning it (see migration 0180): re-opening a
// draft must never silently recompute a fresh guess and overwrite what's
// already pinned.
export async function findOrCreateThursdaySessionLog(
  sessionDate: string,
  eventId: string | null,
  createdBy: string,
  defaultSessionId: number | null,
): Promise<{ id: string; session_id: number | null }> {
  const { data: existing, error: findErr } = await supabase
    .from('lcp_session_logs')
    .select('id, session_id')
    .eq('session_date', sessionDate)
    .eq('session_type', 'thursday_group')
    .maybeSingle();
  if (findErr) throw new Error(findErr.message);
  if (existing) return existing as { id: string; session_id: number | null };

  const id = await createSessionLog({
    session_date: sessionDate,
    session_type: 'thursday_group',
    event_id: eventId,
    group_note: null,
    created_by: createdBy,
    filed_at: null,
    session_id: defaultSessionId,
  });
  return { id, session_id: defaultSessionId };
}

/** The "Fix it" correction -- relabels which curriculum session tonight's
 *  Thursday log is actually about. Independent of lcp_program_position;
 *  only affects this one log row (and, if "Session complete" is later
 *  clicked, which session filing it advances to). */
// sessionId may be null -- "Fix it" also offers marking a Thursday night as a
// special event (guest speaker, holiday, etc.) with no curriculum covered at
// all, not just relabeling to a different real session. See migration 0180's
// original nullable column + the Oct 8 guest-speaker gap the Resident Services Coordinator found.
export async function updateSessionLogSessionId(sessionLogId: string, sessionId: number | null): Promise<void> {
  const { error } = await supabase.from('lcp_session_logs').update({ session_id: sessionId }).eq('id', sessionLogId);
  if (error) throw new Error(error.message);
}

export async function updatePrepNotes(sessionLogId: string, prepNotes: string | null): Promise<void> {
  const { error } = await supabase.from('lcp_session_logs').update({ prep_notes: prepNotes }).eq('id', sessionLogId);
  if (error) throw new Error(error.message);
}

/** Finalizes an early-created Thursday log at actual filing time -- sets the
 *  group note (may not have existed yet when the row was first created) and
 *  stamps filed_at, without inserting a second row for the same evening. */
export async function finalizeThursdaySessionLog(sessionLogId: string, groupNote: string | null): Promise<void> {
  const { error } = await supabase
    .from('lcp_session_logs')
    .update({ group_note: groupNote, filed_at: new Date().toISOString() })
    .eq('id', sessionLogId);
  if (error) throw new Error(error.message);
}

export async function fetchSessionLogPrepNotes(sessionLogId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('lcp_session_logs')
    .select('prep_notes')
    .eq('id', sessionLogId)
    .single();
  if (error) throw new Error(error.message);
  return (data as { prep_notes: string | null }).prep_notes;
}

export async function fetchSessionCurriculumNotes(
  sessionId: number,
): Promise<{ notes: string | null; reviewedAt: string | null }> {
  const { data, error } = await supabase
    .from('lcp_sessions')
    .select('curriculum_notes, curriculum_notes_reviewed_at')
    .eq('id', sessionId)
    .single();
  if (error) throw new Error(error.message);
  const row = data as { curriculum_notes: string | null; curriculum_notes_reviewed_at: string | null };
  return { notes: row.curriculum_notes, reviewedAt: row.curriculum_notes_reviewed_at };
}

// Room-wide, for LCP Home's unreviewed-curriculum-notes card.
export async function fetchUnreviewedCurriculumNotes(): Promise<
  { id: number; session_number: number; title: string; curriculum_notes: string }[]
> {
  const { data, error } = await supabase
    .from('lcp_sessions')
    .select('id, session_number, title, curriculum_notes')
    .not('curriculum_notes', 'is', null)
    .is('curriculum_notes_reviewed_at', null)
    .order('session_number');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: number; session_number: number; title: string; curriculum_notes: string | null }[])
    .filter((s) => s.curriculum_notes?.trim())
    .map((s) => ({ ...s, curriculum_notes: s.curriculum_notes as string }));
}

// Room-wide, for LCP Home's housing-savings-prompt card (which families have
// a completed month nobody's answered yet).
export async function fetchAllHousingSavingsMonths(): Promise<HousingSavingsMonth[]> {
  const { data, error } = await supabase
    .from('lcp_housing_savings_months')
    .select('id, family_id, month, awarded, answered_by, answered_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as HousingSavingsMonth[];
}

// ── Materials-prep checklist (LCP Home) ────────────────────────────────
export async function fetchMaterialsPreppedSessionIds(): Promise<Set<number>> {
  const { data, error } = await supabase.from('lcp_materials_prep_status').select('session_id');
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => (r as { session_id: number }).session_id));
}

export async function markMaterialsPrepped(sessionId: number, completedBy: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_materials_prep_status')
    .insert({ session_id: sessionId, completed_by: completedBy });
  if (error) throw new Error(error.message);
}

export async function unmarkMaterialsPrepped(sessionId: number): Promise<void> {
  const { error } = await supabase.from('lcp_materials_prep_status').delete().eq('session_id', sessionId);
  if (error) throw new Error(error.message);
}

export async function upsertSessionAttendance(
  sessionLogId: string,
  familyId: string,
  status: AttendanceStatus,
  voucherAwarded: boolean,
  markedBy: string,
  reason?: string | null,
): Promise<void> {
  const { error } = await supabase
    .from('lcp_session_attendance')
    .upsert(
      {
        session_log_id: sessionLogId,
        family_id: familyId,
        status,
        reason: status === 'on_time' ? null : reason?.trim() || null,
        voucher_awarded: voucherAwarded,
        marked_by: markedBy,
      },
      { onConflict: 'session_log_id,family_id' },
    );
  if (error) throw new Error(error.message);
}

export async function fetchAttendanceForSessionLog(sessionLogId: string): Promise<SessionAttendance[]> {
  const { data, error } = await supabase
    .from('lcp_session_attendance')
    .select('id, session_log_id, family_id, status, reason, voucher_awarded, marked_by, marked_at')
    .eq('session_log_id', sessionLogId);
  if (error) throw new Error(error.message);
  return (data ?? []) as SessionAttendance[];
}

/** Reverse-chronological attendance list for one family, across every
 * session type -- for the Progress tab's plain skim/copy list. */
export async function fetchAttendanceHistoryForFamily(familyId: string): Promise<AttendanceHistoryEntry[]> {
  const { data, error } = await supabase
    .from('lcp_session_attendance')
    .select('status, reason, session_log:lcp_session_logs!inner(id, session_date, session_type)')
    .eq('family_id', familyId)
    .order('session_date', { referencedTable: 'session_log', ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[])
    .map((r) => {
      const row = r as { status: AttendanceStatus; reason: string | null; session_log: { id: string; session_date: string; session_type: SessionLogType } };
      return {
        session_log_id: row.session_log.id,
        session_date: row.session_log.session_date,
        session_type: row.session_log.session_type,
        status: row.status,
        reason: row.reason,
      };
    })
    .sort((a, b) => (a.session_date < b.session_date ? 1 : a.session_date > b.session_date ? -1 : 0));
}

/** Room-wide, joined to the real session date (not marked_at) -- for
 *  automatic family-status computation's "no-shows in their last few
 *  sessions" check. */
export async function fetchAllAttendanceWithSessionDate(): Promise<
  { family_id: string; status: AttendanceStatus; session_date: string }[]
> {
  const { data, error } = await supabase
    .from('lcp_session_attendance')
    .select('family_id, status, session_log:lcp_session_logs(session_date)');
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[])
    .map((r) => {
      const row = r as { family_id: string; status: AttendanceStatus; session_log: { session_date: string } | null };
      return { family_id: row.family_id, status: row.status, session_date: row.session_log?.session_date ?? '' };
    })
    .filter((r) => r.session_date);
}

export async function fetchNotesForSessionLog(sessionLogId: string): Promise<StaffNote[]> {
  const { data, error } = await supabase
    .from('lcp_staff_notes')
    .select('id, family_id, author_id, session_id, session_log_id, bucket, body, created_at, updated_at, author:profiles(full_name)')
    .eq('session_log_id', sessionLogId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      ...row,
      author_name: (row.author as { full_name: string } | null)?.full_name ?? null,
    } as StaffNote;
  });
}

export async function updateSessionLog(id: string, groupNote: string | null): Promise<void> {
  const { error } = await supabase
    .from('lcp_session_logs')
    .update({ group_note: groupNote })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Compliance labels (reusable, shared library -- mirrors Calendar/Tasks) ──
export async function fetchComplianceLabels(): Promise<ComplianceLabelRow[]> {
  const { data, error } = await supabase
    .from('lcp_compliance_labels')
    .select('id, name, color, created_by, created_at')
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as ComplianceLabelRow[];
}

export async function createComplianceLabel(name: string, color: string, createdBy: string): Promise<ComplianceLabelRow> {
  const { data, error } = await supabase
    .from('lcp_compliance_labels')
    .insert({ name, color, created_by: createdBy })
    .select('id, name, color, created_by, created_at')
    .single();
  if (error) throw new Error(error.message);
  return data as ComplianceLabelRow;
}

// ── Compliance notes ──────────────────────────────────────────────────
const COMPLIANCE_NOTE_COLUMNS =
  'id, family_id, label_id, what_happened, how_handled, follow_up_needed, follow_up_note, follow_up_resolved_at, follow_up_resolved_by, created_by, created_at, ' +
  'label:lcp_compliance_labels(name, color), author:profiles!lcp_compliance_notes_created_by_fkey(full_name), resolver:profiles!lcp_compliance_notes_follow_up_resolved_by_fkey(full_name)';

function mapComplianceNote(r: unknown): ComplianceNote {
  const row = r as Record<string, unknown>;
  const label = row.label as { name: string; color: string } | null;
  return {
    ...row,
    label_name: label?.name ?? null,
    label_color: label?.color ?? null,
    author_name: (row.author as { full_name: string } | null)?.full_name ?? null,
    follow_up_resolved_by_name: (row.resolver as { full_name: string } | null)?.full_name ?? null,
  } as ComplianceNote;
}

export async function fetchComplianceNotes(familyId: string): Promise<ComplianceNote[]> {
  const { data, error } = await supabase
    .from('lcp_compliance_notes')
    .select(COMPLIANCE_NOTE_COLUMNS)
    .eq('family_id', familyId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map(mapComplianceNote);
}

/** Room-wide, family_id only -- just enough to flag "this family has an open
 *  follow-up" on the Families list without fetching every note's full text. */
export async function fetchComplianceFollowUpFamilyIds(): Promise<string[]> {
  const { data, error } = await supabase
    .from('lcp_compliance_notes')
    .select('family_id')
    .eq('follow_up_needed', true);
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).map((r) => (r as { family_id: string }).family_id))];
}

// Room-wide, full detail (not just family ids) -- for LCP Home's card.
export async function fetchAllComplianceFollowUps(): Promise<ComplianceNote[]> {
  const { data, error } = await supabase
    .from('lcp_compliance_notes')
    .select(COMPLIANCE_NOTE_COLUMNS)
    .eq('follow_up_needed', true)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map(mapComplianceNote);
}

export interface ComplianceNoteInput {
  family_id: string;
  label_id: string;
  what_happened: string;
  how_handled: string;
  follow_up_needed: boolean;
  follow_up_note: string | null;
}

export async function addComplianceNote(input: ComplianceNoteInput, createdBy: string): Promise<void> {
  const { error } = await supabase.from('lcp_compliance_notes').insert({ ...input, created_by: createdBy });
  if (error) throw new Error(error.message);
}

/** Clears the follow-up flag but keeps the note (and its follow-up text)
 *  fully visible -- now with who resolved it and when, so nothing about
 *  what took place gets lost once it's closed out. */
export async function resolveComplianceFollowUp(noteId: string, resolvedBy: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_compliance_notes')
    .update({ follow_up_needed: false, follow_up_resolved_at: new Date().toISOString(), follow_up_resolved_by: resolvedBy })
    .eq('id', noteId);
  if (error) throw new Error(error.message);
}

// ── Vouchers + redemptions ───────────────────────────────────────────
export async function fetchVouchers(familyId: string): Promise<Voucher[]> {
  const { data, error } = await supabase
    .from('lcp_vouchers')
    .select('id, family_id, earned_for, earned_at, redemption_id')
    .eq('family_id', familyId)
    .order('earned_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Voucher[];
}

export async function awardVoucher(familyId: string, earnedFor: string, awardedBy: string): Promise<string> {
  const { data, error } = await supabase
    .from('lcp_vouchers')
    .insert({ family_id: familyId, kind: 'gift_card', earned_for: earnedFor, awarded_by: awardedBy })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

// Undo a voucher awarded by mistake -- guarded to refuse if it's already
// been spent, so a real reward already converted to a gift card can never
// be silently erased by an unrelated UI toggle.
export async function revokeVoucher(voucherId: string): Promise<void> {
  const { error, count } = await supabase
    .from('lcp_vouchers')
    .delete({ count: 'exact' })
    .eq('id', voucherId)
    .is('redemption_id', null);
  if (error) throw new Error(error.message);
  if (!count) throw new Error('This voucher has already been redeemed and can\'t be undone here.');
}

export async function fetchRedemptions(): Promise<Redemption[]> {
  const { data, error } = await supabase
    .from('lcp_redemptions')
    .select('id, family_id, vouchers_spent, gift_card_value_cents, status, requested_at, fulfilled_at')
    .order('requested_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Redemption[];
}

/** Fulfill a redemption: spend the family's oldest unspent vouchers + close it out. */
export async function fulfillRedemption(
  redemptionId: string,
  familyId: string,
  vouchersToSpend: number,
  fulfilledBy: string,
): Promise<void> {
  const { data: unspent, error: vErr } = await supabase
    .from('lcp_vouchers')
    .select('id')
    .eq('family_id', familyId)
    .is('redemption_id', null)
    .order('earned_at', { ascending: true })
    .limit(vouchersToSpend);
  if (vErr) throw new Error(vErr.message);

  const ids = (unspent ?? []).map((v) => (v as { id: string }).id);
  if (ids.length > 0) {
    const { error: linkErr } = await supabase
      .from('lcp_vouchers')
      .update({ redemption_id: redemptionId })
      .in('id', ids);
    if (linkErr) throw new Error(linkErr.message);
  }

  const { error } = await supabase
    .from('lcp_redemptions')
    .update({ status: 'fulfilled', fulfilled_by: fulfilledBy, fulfilled_at: new Date().toISOString() })
    .eq('id', redemptionId);
  if (error) throw new Error(error.message);
}

/** Staff-initiated redemption -- same 3-for-1 gift card exchange as the family's
 *  own portal button, just started here and fulfilled in the same action instead
 *  of waiting on a separate "mark gift card given" step. */
export async function redeemVouchersInPerson(familyId: string, staffUserId: string): Promise<void> {
  const { data, error } = await supabase
    .from('lcp_redemptions')
    .insert({ family_id: familyId, vouchers_spent: 3, gift_card_value_cents: 2500, status: 'requested' })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  await fulfillRedemption((data as { id: string }).id, familyId, 3, staffUserId);
}

// ── Curriculum admin (the LCP Director's editing workflow) ──────────────────────────────

/** Full phase → unit → session tree with all editable fields. */
export async function fetchCurriculum(): Promise<CurriculumPhase[]> {
  const { data, error } = await supabase
    .from('lcp_phases')
    .select(`
      id, number, name,
      units:lcp_units(
        id, name, month_label, artifact, supplement, encouragement_text,
        sessions:lcp_sessions(id, session_number, title, focus, scripture, mentor_brief, mentor_handout_echo, mentor_going_deeper, curriculum_notes, curriculum_notes_reviewed_at)
      )
    `)
    .order('number')
    .order('sort_order', { referencedTable: 'units' });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as CurriculumPhase[]).map((phase) => ({
    ...phase,
    units: (phase.units ?? []).map((unit) => ({
      ...unit,
      sessions: [...(unit.sessions ?? [])].sort((a, b) => a.session_number - b.session_number),
    })),
  }));
}

export async function updateCurriculumSession(
  id: number,
  patch: Partial<Pick<CurriculumSessionDetail, 'title' | 'focus' | 'scripture' | 'mentor_brief' | 'mentor_handout_echo' | 'mentor_going_deeper'>>,
): Promise<void> {
  const { error } = await supabase.from('lcp_sessions').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

/** Writing new curriculum notes clears the reviewed flag -- if the note
 *  changes after a prior round was already marked reviewed, the "unreviewed"
 *  badge should come back rather than silently staying dismissed. */
export async function updateCurriculumNotes(sessionId: number, notes: string | null): Promise<void> {
  const { error } = await supabase
    .from('lcp_sessions')
    .update({ curriculum_notes: notes, curriculum_notes_reviewed_at: null })
    .eq('id', sessionId);
  if (error) throw new Error(error.message);
}

export async function markCurriculumNotesReviewed(sessionId: number): Promise<void> {
  const { error } = await supabase
    .from('lcp_sessions')
    .update({ curriculum_notes_reviewed_at: new Date().toISOString() })
    .eq('id', sessionId);
  if (error) throw new Error(error.message);
}

// Every resource across every session, for the Curriculum Admin completion
// badges — cheap enough in one query (a few hundred rows at most across 48
// sessions) that per-session round trips aren't worth it.
export async function fetchAllResources(): Promise<Resource[]> {
  const { data, error } = await supabase
    .from('lcp_resources')
    .select('id, session_id, kind, audience, title, drive_url, content, response_prompt, due_date, locked, sort_order, created_at')
    .not('session_id', 'is', null);
  if (error) throw new Error(error.message);
  return (data ?? []) as Resource[];
}

// The one session Monday Mentoring needs — whatever the group most recently
// covered in Thursday Group (lcp_program_position.session_id). Includes the
// unit/phase so the mentor can see which room they're in, not just a bare
// session number — easy to lose track of otherwise, since Monday Mentoring
// is opened independently of the Thursday session that set the position.
export async function fetchSessionMentorContent(
  sessionId: number,
): Promise<(CurriculumSessionDetail & { unit_name: string; phase_name: string }) | null> {
  const { data, error } = await supabase
    .from('lcp_sessions')
    .select(
      'id, session_number, title, focus, scripture, mentor_brief, mentor_handout_echo, mentor_going_deeper, unit:lcp_units(name, phase:lcp_phases(name))',
    )
    .eq('id', sessionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const unit = data.unit as unknown as { name: string; phase: { name: string } } | null;
  return {
    ...(data as unknown as CurriculumSessionDetail),
    unit_name: unit?.name ?? '',
    phase_name: unit?.phase?.name ?? '',
  };
}

export async function updateCurriculumUnit(
  id: number,
  patch: Partial<Pick<CurriculumUnit, 'artifact' | 'supplement' | 'month_label' | 'encouragement_text'>>,
): Promise<void> {
  const { error } = await supabase.from('lcp_units').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function fetchSessionResources(sessionId: number): Promise<Resource[]> {
  // Include 0040 columns; fall back to pre-0040 select if migration not yet applied.
  const { data, error } = await supabase
    .from('lcp_resources')
    .select('id, session_id, kind, audience, title, drive_url, content, response_prompt, due_date, locked, sort_order, created_at')
    .eq('session_id', sessionId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) {
    const { data: d2, error: e2 } = await supabase
      .from('lcp_resources')
      .select('id, session_id, kind, audience, title, drive_url, created_at')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });
    if (e2) throw new Error(e2.message);
    return ((d2 ?? []) as Omit<Resource, 'content' | 'response_prompt' | 'due_date' | 'locked' | 'sort_order'>[]).map(
      (r) => ({ ...r, content: null, response_prompt: null, due_date: null, locked: false, sort_order: 0 }),
    );
  }
  return (data ?? []) as Resource[];
}

export interface ResourceInput {
  session_id: number | null;
  kind: ResourceKind;
  audience: ResourceAudience;
  title: string;
  drive_url: string | null;
  content?: string | null;
  response_prompt?: string | null;
  due_date?: string | null;
  locked?: boolean;
  sort_order?: number;
  created_by: string;
}

export async function addResource(input: ResourceInput): Promise<void> {
  const { error } = await supabase.from('lcp_resources').insert(input);
  if (error) throw new Error(error.message);
}

export async function updateResource(
  id: string,
  patch: Partial<Pick<Resource, 'content' | 'response_prompt' | 'due_date' | 'locked' | 'sort_order' | 'title' | 'kind' | 'audience' | 'drive_url'>>,
): Promise<void> {
  const { error } = await supabase.from('lcp_resources').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteResource(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_resources').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Goals ─────────────────────────────────────────────────────────────────────

export async function fetchGoalsForFamily(familyId: string): Promise<Goal[]> {
  const { data, error } = await supabase
    .from('lcp_goals')
    .select('id, family_id, area, title, due_date, status, created_by, created_at, updated_at, met_at')
    .eq('family_id', familyId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Goal[];
}

// Room-wide, for LCP Home's overdue-goals card -- mirrors fetchAllHomework.
export async function fetchAllGoals(): Promise<Goal[]> {
  const { data, error } = await supabase
    .from('lcp_goals')
    .select('id, family_id, area, title, due_date, status, created_by, created_at, updated_at, met_at')
    .order('due_date', { ascending: true, nullsFirst: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Goal[];
}

export async function fetchGoalResponsesForFamily(familyId: string): Promise<GoalResponse[]> {
  const { data, error } = await supabase
    .from('lcp_goal_responses')
    .select('id, goal_id, family_id, response, note, created_at')
    .eq('family_id', familyId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as GoalResponse[];
}

export interface GoalInput {
  family_id: string;
  area: GoalArea;
  title: string;
  due_date: string | null;
}

export async function createGoal(input: GoalInput, createdBy: string): Promise<void> {
  const { error } = await supabase.from('lcp_goals').insert({ ...input, created_by: createdBy });
  if (error) throw new Error(error.message);
}

export async function updateGoal(
  id: string,
  patch: Partial<Pick<Goal, 'title' | 'area' | 'due_date' | 'status' | 'met_at'>>,
): Promise<void> {
  const { error } = await supabase.from('lcp_goals').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function markGoalMet(id: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_goals')
    .update({ status: 'met' as GoalStatus, met_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

export async function reopenGoal(id: string, newDueDate?: string): Promise<void> {
  const patch: Partial<Goal> = { status: 'active', met_at: null };
  if (newDueDate) patch.due_date = newDueDate;
  const { error } = await supabase.from('lcp_goals').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteGoal(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_goals').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Finance milestones ────────────────────────────────────────────────────────

export async function fetchFinanceMilestones(): Promise<FinanceMilestone[]> {
  const { data, error } = await supabase
    .from('lcp_finance_milestones')
    .select('id, sort_order, title, description')
    .order('sort_order');
  if (error) throw new Error(error.message);
  return (data ?? []) as FinanceMilestone[];
}

export async function fetchMilestoneProgressForFamily(familyId: string): Promise<FamilyMilestoneProgress[]> {
  const { data, error } = await supabase
    .from('lcp_family_milestone_progress')
    .select('id, family_id, milestone_id, completed_at, completed_by')
    .eq('family_id', familyId);
  if (error) throw new Error(error.message);
  return (data ?? []) as FamilyMilestoneProgress[];
}

export async function completeMilestone(
  familyId: string,
  milestoneId: number,
  completedBy: string,
): Promise<void> {
  const { error } = await supabase
    .from('lcp_family_milestone_progress')
    .insert({ family_id: familyId, milestone_id: milestoneId, completed_by: completedBy });
  if (error) throw new Error(error.message);
}

export async function uncompleteMilestone(familyId: string, milestoneId: number): Promise<void> {
  const { error } = await supabase
    .from('lcp_family_milestone_progress')
    .delete()
    .eq('family_id', familyId)
    .eq('milestone_id', milestoneId);
  if (error) throw new Error(error.message);
}

// ── Household — one adult (the LCP Director's intake), and children, per family ──────────

export async function fetchHouseholdAdult(familyId: string): Promise<HouseholdAdult | null> {
  const { data, error } = await supabase
    .from('lcp_household_adults')
    .select('id, family_id, full_name, phone, date_of_birth, created_at')
    .eq('family_id', familyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as HouseholdAdult | null;
}

/**
 * Upserts the family's one adult record — there's only ever one per family.
 * No email here: the adult is always the one who signs in, so her email is
 * families.login_email, not a separate value to keep in sync.
 */
export async function saveHouseholdAdult(
  familyId: string,
  adult: { full_name: string; phone: string; date_of_birth?: string | null },
): Promise<void> {
  const existing = await fetchHouseholdAdult(familyId);
  const row = {
    full_name: adult.full_name.trim(),
    phone: adult.phone.trim() || null,
    date_of_birth: adult.date_of_birth || null,
  };
  if (existing) {
    const { error } = await supabase.from('lcp_household_adults').update(row).eq('id', existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase.from('lcp_household_adults').insert({ family_id: familyId, ...row });
    if (error) throw new Error(error.message);
  }
}

export async function fetchHouseholdChildren(familyId: string): Promise<HouseholdChild[]> {
  const { data, error } = await supabase
    .from('lcp_household_children')
    .select(
      'id, family_id, full_name, date_of_birth, allergies_general, allergies_food, physical_limitations, mental_behavioral, special_instructions, created_at',
    )
    .eq('family_id', familyId)
    .order('created_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as HouseholdChild[];
}

function childRow(child: ChildInput) {
  return {
    full_name: child.full_name.trim(),
    date_of_birth: child.date_of_birth || null,
    allergies_general: child.allergies_general?.trim() || null,
    allergies_food: child.allergies_food?.trim() || null,
    physical_limitations: child.physical_limitations?.trim() || null,
    mental_behavioral: child.mental_behavioral?.trim() || null,
    special_instructions: child.special_instructions?.trim() || null,
  };
}

export async function addHouseholdChild(familyId: string, child: ChildInput): Promise<void> {
  const { error } = await supabase
    .from('lcp_household_children')
    .insert({ family_id: familyId, ...childRow(child) });
  if (error) throw new Error(error.message);
}

export async function updateHouseholdChild(id: string, child: ChildInput): Promise<void> {
  const { error } = await supabase.from('lcp_household_children').update(childRow(child)).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteHouseholdChild(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_household_children').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Consent summary (Stories & Media's photo/story consent, read into LCP) ──
// SECURITY DEFINER-gated (lcp_is_full(), not stories_access) -- see migration
// 0184. Returns the raw story_layer2_consents shape so the existing
// currentConsentFor()/isClearedToPublish() helpers from lib/stories.ts work
// unchanged here, newest first.
export async function fetchFamilyConsentSummary(familyId: string): Promise<StoryLayer2Consent[]> {
  const { data, error } = await supabase.rpc('fetch_family_consent_summary', { p_family_id: familyId });
  if (error) throw new Error(error.message);
  return (data ?? []) as StoryLayer2Consent[];
}

// ── Outcome check-ins (post-program stably-housed tracking) ──────────
// One row per assessment, not per family -- see migration 0176. families.
// stably_housed is a DB-trigger-maintained cache of the latest row here
// (for the future metrics hub); the app itself always derives "current
// status" from this list directly rather than reading that column, so it
// never depends on the app and DB agreeing on migration timing.
export async function fetchOutcomeCheckins(familyId: string): Promise<OutcomeCheckin[]> {
  const { data, error } = await supabase
    .from('lcp_outcome_checkins')
    .select('id, family_id, checkin_date, label, stably_housed, notes, logged_by, created_at')
    .eq('family_id', familyId)
    .order('checkin_date', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as OutcomeCheckin[];
}

/** Room-wide, for LcpHome's overdue-checkin reminder -- mirrors the pattern
 *  of fetchAllComplianceFollowUps/fetchAllGoals (one query, filtered client-side). */
export async function fetchAllOutcomeCheckins(): Promise<OutcomeCheckin[]> {
  const { data, error } = await supabase
    .from('lcp_outcome_checkins')
    .select('id, family_id, checkin_date, label, stably_housed, notes, logged_by, created_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as OutcomeCheckin[];
}

export async function addOutcomeCheckin(
  familyId: string,
  checkin: { checkin_date: string | null; label: string; stably_housed: boolean; notes: string | null },
  staffUserId: string,
): Promise<void> {
  const { error } = await supabase.from('lcp_outcome_checkins').insert({
    family_id: familyId,
    checkin_date: checkin.checkin_date,
    label: checkin.label.trim() || 'Check-in',
    stably_housed: checkin.stably_housed,
    notes: checkin.notes?.trim() || null,
    logged_by: staffUserId,
  });
  if (error) throw new Error(error.message);
}

export async function fetchCheckinMilestones(): Promise<CheckinMilestone[]> {
  const { data, error } = await supabase
    .from('lcp_checkin_milestones')
    .select('id, label, months_after_exit, sort_order')
    .order('sort_order');
  if (error) throw new Error(error.message);
  return (data ?? []) as CheckinMilestone[];
}

// ── TOC space lookup (for linking a family's home) ──────────────────────────────

export async function fetchLcpDesignatedSpaces(): Promise<TocSpaceSlim[]> {
  const { data, error } = await supabase
    .from('spaces')
    .select('id, label, street_number, street_name, designation_label')
    .eq('designation_type', 'lcp')
    .order('label');
  if (error) throw new Error(error.message);
  return (data ?? []) as TocSpaceSlim[];
}

export type LcpTocSyncResult = 'synced' | 'request_created' | 'request_updated' | 'already_requested' | 'incomplete' | 'not_found' | 'moved_out';

/**
 * Called after saving a move-in date, home unit, or household member edit.
 * If the family isn't linked to a Twin Oaks resident yet, this creates (or
 * leaves alone, if one's already open) a pending review request for TOC staff
 * — it never writes into tenants/household_members directly. If TOC staff have
 * already approved a link for this family, it instead pushes the LCP-owned
 * fields (contact info, move-in date, emergency contact, kids' names) into the
 * existing tenant + household_members records — no re-approval needed for
 * routine updates. Safe to call speculatively; no-ops with a status instead of
 * erroring.
 */
export async function requestOrSyncLcpToc(familyId: string): Promise<LcpTocSyncResult> {
  const { data, error } = await supabase.rpc('request_or_sync_lcp_toc', { p_family_id: familyId });
  if (error) throw new Error(error.message);
  return data as LcpTocSyncResult;
}

const MOVE_IN_REQUEST_COLUMNS =
  'id, family_id, toc_space_id, family_display_name, space_label, status, notes, requested_at, reviewed_by, reviewed_at';

/** The open (or most recent) move-in request for a family, for the LCP side to show its status. */
export async function fetchMoveInRequestForFamily(familyId: string): Promise<LcpMoveInRequest | null> {
  const { data, error } = await supabase
    .from('lcp_toc_move_in_requests')
    .select(MOVE_IN_REQUEST_COLUMNS)
    .eq('family_id', familyId)
    .order('requested_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as LcpMoveInRequest | null;
}

/** All open requests, for the Twin Oaks side to triage. */
export async function fetchOpenLcpMoveInRequests(): Promise<LcpMoveInRequest[]> {
  const { data, error } = await supabase
    .from('lcp_toc_move_in_requests')
    .select(MOVE_IN_REQUEST_COLUMNS)
    .neq('status', 'approved')
    .order('requested_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as LcpMoveInRequest[];
}

/** Live resident-info preview for the review drawer — household adults, emergency contact, move-in date. */
export async function fetchMoveInRequestDetail(requestId: string): Promise<LcpMoveInRequestDetail | null> {
  const { data, error } = await supabase.rpc('fetch_lcp_move_in_request_detail', { p_request_id: requestId });
  if (error) throw new Error(error.message);
  return data as LcpMoveInRequestDetail | null;
}

/** TOC staff mark a request as needing more info from LCP, or leave a note. */
export async function updateMoveInRequestNotes(
  id: string,
  patch: { status?: 'pending' | 'needs_info'; notes?: string | null },
): Promise<void> {
  const { error } = await supabase.from('lcp_toc_move_in_requests').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export type ApproveMoveInResult = 'approved' | 'already_approved' | 'skipped_existing_tenant' | 'not_found';

/** TOC staff only — creates the real tenant + household_members records and links the family. */
export async function approveLcpMoveInRequest(requestId: string): Promise<ApproveMoveInResult> {
  const { data, error } = await supabase.rpc('approve_lcp_toc_move_in', { p_request_id: requestId });
  if (error) throw new Error(error.message);
  return data as ApproveMoveInResult;
}

// ── LCP → Twin Oaks move-out requests (migration 0241) ─────────────────────────

/** Is this family's Twin Oaks resident record still current? null = not linked. */
export async function fetchTocResidency(familyId: string): Promise<LcpTocResidency | null> {
  const { data, error } = await supabase.rpc('lcp_family_toc_residency', { p_family_id: familyId });
  if (error) throw new Error(error.message);
  return (data as LcpTocResidency | null) ?? null;
}

const MOVE_OUT_REQUEST_COLUMNS =
  'id, family_id, tenant_id, toc_space_id, family_display_name, space_label, move_out_date, status, requested_at, reviewed_at';

/** The family's pending move-out request, if any. */
export async function fetchPendingMoveOutRequestForFamily(familyId: string): Promise<LcpMoveOutRequest | null> {
  const { data, error } = await supabase
    .from('lcp_toc_move_out_requests')
    .select(MOVE_OUT_REQUEST_COLUMNS)
    .eq('family_id', familyId)
    .eq('status', 'pending')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as LcpMoveOutRequest | null;
}

export type MoveOutRequestResult = 'requested' | 'updated' | 'not_linked' | 'already_moved_out';

/** LCP staff: tell Twin Oaks a family has moved out. Re-sending just updates the date. */
export async function requestLcpTocMoveOut(familyId: string, moveOutDate: string): Promise<MoveOutRequestResult> {
  const { data, error } = await supabase.rpc('request_lcp_toc_move_out', {
    p_family_id: familyId,
    p_move_out_date: moveOutDate,
  });
  if (error) throw new Error(error.message);
  return data as MoveOutRequestResult;
}

/** LCP staff: take back a move-out request Twin Oaks hasn't approved yet. */
export async function cancelMoveOutRequest(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_toc_move_out_requests').delete().eq('id', id).eq('status', 'pending');
  if (error) throw new Error(error.message);
}

/** All pending move-out requests, for the Twin Oaks banner. */
export async function fetchOpenLcpMoveOutRequests(): Promise<LcpMoveOutRequest[]> {
  const { data, error } = await supabase
    .from('lcp_toc_move_out_requests')
    .select(MOVE_OUT_REQUEST_COLUMNS)
    .eq('status', 'pending')
    .order('requested_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as LcpMoveOutRequest[];
}

export type ApproveMoveOutResult = 'approved' | 'already_moved_out' | 'already_approved' | 'not_found';

/** Twin Oaks staff: same as the lot panel's "Moved out" button — archive resident + household, lot → vacant. */
export async function approveLcpMoveOutRequest(id: string, moveOutDate: string): Promise<ApproveMoveOutResult> {
  const { data, error } = await supabase.rpc('approve_lcp_toc_move_out', {
    p_request_id: id,
    p_move_out_date: moveOutDate,
  });
  if (error) throw new Error(error.message);
  return data as ApproveMoveOutResult;
}

// ── Program fee payments (the Resident Services Coordinator's log) ─────────────────────────────────────────

export async function fetchAllProgramFeePayments(): Promise<Pick<ProgramFeePayment, 'family_id' | 'paid_date'>[]> {
  const { data, error } = await supabase.from('lcp_program_fee_payments').select('family_id, paid_date');
  if (error) throw new Error(error.message);
  return (data ?? []) as Pick<ProgramFeePayment, 'family_id' | 'paid_date'>[];
}

export async function fetchProgramFeePayments(familyId: string): Promise<ProgramFeePayment[]> {
  const { data, error } = await supabase
    .from('lcp_program_fee_payments')
    .select('id, family_id, paid_date, amount_cents, method, comment, created_by, created_at, author:profiles(full_name)')
    .eq('family_id', familyId)
    .order('paid_date', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      ...row,
      author_name: (row.author as { full_name: string } | null)?.full_name ?? null,
    } as ProgramFeePayment;
  });
}

export async function addProgramFeePayment(
  payment: { family_id: string; paid_date: string; amount_cents: number; method: ProgramFeeMethod; comment: string | null },
  createdBy: string,
): Promise<void> {
  const { error } = await supabase.from('lcp_program_fee_payments').insert({ ...payment, created_by: createdBy });
  if (error) throw new Error(error.message);
}

export async function deleteProgramFeePayment(id: string): Promise<void> {
  const { error } = await supabase.from('lcp_program_fee_payments').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Impact Report (Charity Navigator Reach/Succeed) ─────────────────────────────

/** PostgREST caps a response at 1000 rows -- page through so a multi-year
 *  attendance history never gets silently truncated. */
async function fetchAllPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < size) return out;
  }
}

/** Every child across every household (active and past), slim -- the report
 *  only needs who belongs to which family and when they were born. */
export async function fetchAllHouseholdChildrenSlim(): Promise<Pick<HouseholdChild, 'id' | 'family_id' | 'full_name' | 'date_of_birth'>[]> {
  return fetchAllPages((from, to) =>
    supabase.from('lcp_household_children').select('id, family_id, full_name, date_of_birth').order('id').range(from, to),
  );
}

/** Monday/Thursday session logs on or after `sinceIso`, plus every attendance
 *  row marked on them. Ad-hoc sessions are left out: the Reach definition is
 *  "80% of Monday and Thursday sessions offered". */
export async function fetchImpactAttendance(sinceIso: string): Promise<{
  logs: { id: string; session_date: string; session_type: SessionLogType }[];
  attendance: { session_log_id: string; family_id: string; status: AttendanceStatus }[];
}> {
  const logs = await fetchAllPages<{ id: string; session_date: string; session_type: SessionLogType }>((from, to) =>
    supabase
      .from('lcp_session_logs')
      .select('id, session_date, session_type')
      .in('session_type', ['monday_mentoring', 'thursday_group'])
      .gte('session_date', sinceIso)
      .order('id')
      .range(from, to),
  );
  // Filtered to those logs client-side rather than via a referenced-table
  // filter, which has silently misbehaved in this codebase before.
  const logIds = new Set(logs.map((l) => l.id));
  const attendance = await fetchAllPages<{ session_log_id: string; family_id: string; status: AttendanceStatus }>((from, to) =>
    supabase.from('lcp_session_attendance').select('session_log_id, family_id, status').order('id').range(from, to),
  );
  return { logs, attendance: attendance.filter((a) => logIds.has(a.session_log_id)) };
}
