// LifeChange Program (System 1) — staff-side types.
// Mirrors the schema in supabase/migrations/0005_lcp.sql. The participant app
// (sparrow-lcp-portal) has a parallel, slightly narrower copy of these types.

export const TOTAL_SESSIONS = 48;

export type FamilyStatus = 'onboarding' | 'on_track' | 'needs_attention' | 'graduated';
export type EventKind = 'curriculum' | 'dinner' | 'one_on_one' | 'volunteer' | 'other';
export type AttendanceStatus = 'on_time' | 'late' | 'no_show';
export type HomeworkArea = 'relational' | 'physical_financial' | 'spiritual' | 'emotional' | 'general';
export type HomeworkStatus = 'assigned' | 'submitted' | 'complete';
export type MessageSender = 'staff' | 'family';
export type RedemptionStatus = 'requested' | 'fulfilled' | 'cancelled';
export type SessionLogType = 'monday_mentoring' | 'thursday_group' | 'ad_hoc';
export type MondayBucket = 'finance' | 'life_skills' | 'mentoring';

export interface Family {
  id: string;
  // Household last name/label -- kept in sync with the Twin Oaks tenant record,
  // so this must stay last-name-only. Use familyDisplayName() for anything
  // shown to LCP staff -- it prefers the mother's full name when we have one.
  display_name: string;
  // The household adult's full name, joined in by fetchFamilies(). Display-only;
  // never write this back to display_name.
  adult_full_name: string | null;
  login_email: string;
  status: FamilyStatus;
  current_session_number: number;
  joined_unit_id: number | null;
  housing_savings_cents: number;
  // Frozen total under the old month-based system + what's already been shown
  // to staff via the "just earned $100" FYI card -- see HousingSavingsCard/
  // migration 0150. Neither is the real balance; housing_savings_cents is.
  housing_savings_legacy_cents: number;
  housing_savings_announced_cents: number;
  active: boolean;
  created_at: string;
  // Staff override for "Onboarding start" -- null means keep showing created_at
  // (the default for anyone actually onboarded after this system existed).
  // See migration 0182 + [[lcp-onboarding-dates-editable-2026-10]].
  onboarding_start_date: string | null;
  toc_space_id: string | null;
  toc_tenant_id: string | null;
  move_in_date: string | null;
  program_end_date: string | null;
  emergency_contact_notes: string | null;
  toc_synced_at: string | null;
}

export interface HouseholdAdult {
  id: string;
  family_id: string;
  full_name: string;
  phone: string | null;
  date_of_birth: string | null;
  created_at: string;
}

// One row per outcome assessment for a family that's left the program --
// deliberately a history, not a single flag, so a later check-in (e.g. "6
// months later she's no longer stably housed") doesn't erase what was true
// at exit. See lcp-outcome-checkins design in wasp-nest/tiger-den.
export interface OutcomeCheckin {
  id: string;
  family_id: string;
  checkin_date: string | null;
  label: string;
  stably_housed: boolean;
  notes: string | null;
  logged_by: string | null;
  created_at: string;
}

export interface CheckinMilestone {
  id: string;
  label: string;
  months_after_exit: number;
  sort_order: number;
}

export interface HouseholdChild {
  id: string;
  family_id: string;
  full_name: string;
  date_of_birth: string | null;
  allergies_general: string | null;
  allergies_food: string | null;
  physical_limitations: string | null;
  mental_behavioral: string | null;
  special_instructions: string | null;
  created_at: string;
}

export interface ChildInput {
  full_name: string;
  date_of_birth?: string | null;
  allergies_general?: string | null;
  allergies_food?: string | null;
  physical_limitations?: string | null;
  mental_behavioral?: string | null;
  special_instructions?: string | null;
}

export interface TocSpaceSlim {
  id: string;
  label: string;
  street_number: string | null;
  street_name: string | null;
  designation_label: string | null;
}

export type LcpTocRequestStatus = 'pending' | 'needs_info' | 'approved';

export interface LcpMoveInRequest {
  id: string;
  family_id: string;
  toc_space_id: string;
  family_display_name: string;
  space_label: string;
  status: LcpTocRequestStatus;
  notes: string | null;
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

/** LCP → Twin Oaks "Family moved out" request (migration 0241). */
export interface LcpMoveOutRequest {
  id: string;
  family_id: string;
  tenant_id: string;
  toc_space_id: string;
  family_display_name: string;
  space_label: string;
  move_out_date: string;
  status: 'pending' | 'approved';
  requested_at: string;
  reviewed_at: string | null;
}

/** Where a linked LCP family stands on the Twin Oaks side (lcp_family_toc_residency). */
export interface LcpTocResidency {
  tenant_status: 'active' | 'applicant' | 'moved_out' | 'evicted';
  move_out_date: string | null;
  space_label: string | null;
}

export interface LcpMoveInRequestDetail {
  family_display_name: string;
  move_in_date: string | null;
  emergency_contact_notes: string | null;
  space_label: string;
  adult: { full_name: string; phone: string; email: string } | null;
  children: string[];
}

export type ProgramFeeMethod = 'cash' | 'check' | 'other';

export const PROGRAM_FEE_METHOD_LABEL: Record<ProgramFeeMethod, string> = {
  cash: 'Cash',
  check: 'Check',
  other: 'Other',
};

export interface ProgramFeePayment {
  id: string;
  family_id: string;
  paid_date: string;
  amount_cents: number;
  method: ProgramFeeMethod;
  comment: string | null;
  created_by: string | null;
  created_at: string;
  author_name: string | null;
}

export interface LcpPhaseWithUnits {
  id: number;
  number: number;
  name: string;
  sort_order: number;
  units: LcpUnitSlim[];
}

export interface LcpUnitSlim {
  id: number;
  name: string;
  sort_order: number;
  sessions: LcpSessionSlim[];
}

export interface LcpSessionSlim {
  id: number;
  unit_id: number;
  session_number: number;
  title: string;
  sort_order: number;
}

export interface ProgramPosition {
  unit_id: number;
  unit_sort_order: number;
  unit_name: string;
  phase_id: number;
  phase_number: number;
  phase_name: string;
  session_id: number | null;
  session_number: number | null;
  session_title: string | null;
}

export interface Homework {
  id: string;
  family_id: string;
  session_id: number | null;
  session_type: SessionLogType | null;
  area: HomeworkArea;
  title: string;
  description: string | null;
  due_date: string | null;
  status: HomeworkStatus;
  submission_text: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  assigned_by: string | null;
  created_at: string;
}

export interface LcpEvent {
  id: string;
  kind: EventKind;
  session_id: number | null;
  title: string;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  mandatory: boolean;
  rsvp_enabled: boolean;
  recurrence_id: string | null;
  show_on_org_calendar: boolean; // added by migration 0039
  lcp_family_visible: boolean; // added by migration 0132
}

export interface Attendance {
  id: string;
  event_id: string;
  family_id: string;
  status: AttendanceStatus;
}

export interface Message {
  id: string;
  family_id: string;
  sender_kind: MessageSender;
  sender_id: string | null;
  body: string;
  created_at: string;
  read_at: string | null;
  image_url: string | null;
  voice_url: string | null;
  voice_duration: number | null;
  reply_to_id: string | null;
  edited_at: string | null;
}

export interface MessageReaction {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
}

export interface StaffNote {
  id: string;
  family_id: string;
  author_id: string | null;
  author_name: string | null;
  session_id: number | null;
  session_log_id: string | null;
  bucket: MondayBucket | null;
  body: string;
  created_at: string;
  updated_at: string | null;
}

// StaffNote joined with its parent session log's type/date — used anywhere a note
// needs to show what kind of session it came from (History preview, By Participant,
// By Monday Type) without a second round trip per note.
export interface StaffNoteWithSession extends StaffNote {
  session_log_type: SessionLogType | null;
  session_log_date: string | null;
}

export interface SessionLog {
  id: string;
  session_date: string;
  session_type: SessionLogType;
  event_id: string | null;
  group_note: string | null;
  prep_notes: string | null;
  // Which curriculum session this Thursday Group log is actually about --
  // pinned at creation, editable afterward, independent of wherever
  // lcp_program_position currently points. Null for Monday/ad-hoc logs and
  // for historical Thursday logs from before this was tracked.
  session_id: number | null;
  filed_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  attendance: SessionAttendance[];
}

export interface SessionAttendance {
  id: string;
  session_log_id: string;
  family_id: string;
  status: AttendanceStatus;
  reason: string | null;
  voucher_awarded: boolean;
  marked_by: string | null;
  marked_at: string;
}

export interface AttendanceHistoryEntry {
  session_log_id: string;
  session_date: string;
  session_type: SessionLogType;
  status: AttendanceStatus;
  reason: string | null;
}

export interface Voucher {
  id: string;
  family_id: string;
  earned_for: string | null;
  earned_at: string;
  redemption_id: string | null;
}

export interface Redemption {
  id: string;
  family_id: string;
  vouchers_spent: number;
  gift_card_value_cents: number;
  status: RedemptionStatus;
  requested_at: string;
  fulfilled_at: string | null;
}

/** One answered (or answerable) calendar month toward housing savings.
 *  `month` is always the 1st of the month ('YYYY-MM-01'). */
export interface HousingSavingsMonth {
  id: string;
  family_id: string;
  month: string;
  awarded: boolean;
  answered_by: string | null;
  answered_at: string;
}

/** One system-evaluated week toward housing savings (migration 0150, replaces
 *  the manually-answered monthly system above going forward). `week_start` is
 *  always a Monday. Only weeks where both a Monday Mentoring and a Thursday
 *  Group session actually happened get evaluated at all -- a week with
 *  neither logged just never gets a row, rather than counting as a miss. */
export interface LcpPerfectWeek {
  id: string;
  family_id: string;
  week_start: string;
  complete: boolean;
  evaluated_at: string;
}

// Reusable, shared label library (mirrors the Calendar/Tasks label picker
// pattern) — starts seeded with Men/Substances/Childcare, grows as staff
// create custom ones, never a one-off typed string on the note itself.
export interface ComplianceLabelRow {
  id: string;
  name: string;
  color: string; // matches a LABEL_COLORS id
  created_by: string | null;
  created_at: string;
}

export interface ComplianceNote {
  id: string;
  family_id: string;
  label_id: string | null;
  label_name: string | null;
  label_color: string | null;
  what_happened: string;
  how_handled: string;
  follow_up_needed: boolean;
  follow_up_note: string | null;
  follow_up_resolved_at: string | null;
  follow_up_resolved_by: string | null;
  follow_up_resolved_by_name: string | null;
  created_by: string | null;
  author_name: string | null;
  created_at: string;
}

export interface CurriculumSession {
  id: number;
  session_number: number;
  title: string;
  unit: { name: string; phase: { number: number; name: string } | null } | null;
}

export const FAMILY_STATUS: Record<FamilyStatus, { label: string; chip: string }> = {
  onboarding:      { label: 'Onboarding',      chip: 'bg-priority-p3/15 text-priority-p3' },
  on_track:        { label: 'On track',        chip: 'bg-sparrow-green/10 text-sparrow-green' },
  needs_attention: { label: 'Needs attention', chip: 'bg-priority-p1/15 text-priority-p1' },
  graduated:       { label: 'Graduated',       chip: 'bg-sparrow-gold/20 text-sparrow-ink' },
};

export const AREA_LABEL: Record<HomeworkArea, string> = {
  relational: 'Relational',
  physical_financial: 'Physical',
  spiritual: 'Spiritual',
  emotional: 'Emotional',
  general: 'General',
};

// Shared by goals and homework (same 5 life-area values) — a deliberately
// different palette from the Monday bucket colors (Finance/Life Skills/
// Mentoring) so the two categorizations never look like the same taxonomy.
export const AREA_COLOR_CLASS: Record<HomeworkArea, string> = {
  relational: 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300',
  physical_financial: 'bg-teal-100 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300',
  spiritual: 'bg-indigo-100 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  emotional: 'bg-orange-100 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300',
  general: 'bg-slate-100 dark:bg-slate-500/15 text-slate-700 dark:text-slate-300',
};

export const ATTENDANCE_LABEL: Record<AttendanceStatus, string> = {
  on_time: 'On time',
  late: 'Late',
  no_show: 'No show',
};

export const EVENT_LABEL: Record<EventKind, string> = {
  curriculum: 'Group session',
  dinner: 'Dinner',
  one_on_one: 'One-on-one',
  volunteer: 'Volunteer',
  other: 'Event',
};

export const HOMEWORK_AREAS: HomeworkArea[] = [
  'relational',
  'physical_financial',
  'spiritual',
  'emotional',
  'general',
];

export const SESSION_LOG_LABEL: Record<SessionLogType, string> = {
  monday_mentoring: 'Monday Mentoring',
  thursday_group:   'Thursday Group',
  ad_hoc:           'Ad-hoc Session',
};

export const MONDAY_BUCKETS: MondayBucket[] = ['finance', 'life_skills', 'mentoring'];

export const MONDAY_BUCKET_LABEL: Record<MondayBucket, string> = {
  finance:     'Finance',
  life_skills: 'Life Skills',
  mentoring:   'Mentoring',
};

export const MONDAY_BUCKET_DESCRIPTION: Record<MondayBucket, string> = {
  finance:     "Executive Director's budget & savings check-in",
  life_skills: 'Goal-setting across life areas',
  mentoring:   'Heart-level conversation',
};

// ── Goals ─────────────────────────────────────────────────────────────────────

export type GoalArea = 'spiritual' | 'physical_financial' | 'emotional' | 'relational' | 'general';
export type GoalStatus = 'active' | 'met';
export type GoalResponseKind = 'met' | 'needs_time';

export interface Goal {
  id: string;
  family_id: string;
  area: GoalArea;
  title: string;
  due_date: string | null;
  status: GoalStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  met_at: string | null;
}

export interface GoalResponse {
  id: string;
  goal_id: string;
  family_id: string;
  response: GoalResponseKind;
  note: string | null;
  created_at: string;
}

export const GOAL_AREAS: GoalArea[] = ['spiritual', 'physical_financial', 'emotional', 'relational', 'general'];

export const GOAL_AREA_LABEL: Record<GoalArea, string> = {
  spiritual:         'Spiritual',
  physical_financial:'Physical',
  emotional:         'Emotional',
  relational:        'Relational',
  general:           'General',
};

// ── Finance milestones ────────────────────────────────────────────────────────

export interface FinanceMilestone {
  id: number;
  sort_order: number;
  title: string;
  description: string;
}

export interface FamilyMilestoneProgress {
  id: string;
  family_id: string;
  milestone_id: number;
  completed_at: string;
  completed_by: string | null;
}

// ── Curriculum admin ──────────────────────────────────────────────────────────

export type ResourceKind = 'handout' | 'teacher_guide' | 'devotional' | 'ppt' | 'art' | 'other';
export type ResourceAudience = 'participant' | 'staff';

export interface Resource {
  id: string;
  session_id: number | null;
  kind: ResourceKind;
  audience: ResourceAudience;
  title: string;
  drive_url: string | null;
  content: string | null;
  response_prompt: string | null;
  due_date: string | null;
  locked: boolean;
  sort_order: number;
  created_at: string;
}

export interface CurriculumPhase {
  id: number;
  number: number;
  name: string;
  units: CurriculumUnit[];
}

export interface CurriculumUnit {
  id: number;
  name: string;
  month_label: string | null;
  artifact: string | null;
  supplement: string | null;
  encouragement_text: string | null;
  sessions: CurriculumSessionDetail[];
}

export interface CurriculumSessionDetail {
  id: number;
  session_number: number;
  title: string;
  focus: string | null;
  scripture: string | null;
  mentor_brief: string | null;
  mentor_handout_echo: string | null;
  mentor_going_deeper: string | null;
  curriculum_notes: string | null;
  curriculum_notes_reviewed_at: string | null;
}

// The LCP Director's fixed instructions — identical for every Monday Mentoring session,
// shown once above that week's specific mentor content.
export const MONDAY_GUIDE_INSTRUCTIONS = `This guide is for individual Monday mentoring conversations. Each session entry corresponds to one group session the participant has recently attended. It includes a brief context for you as mentor, the questions from her handout so you can follow up naturally, a space for your notes, and a Going Deeper section for when she is ready to go further than the group context allowed.

You do not need to cover every question. Let her lead. Ask which question from her handout stayed with her most. Then follow that thread. The handout questions are a starting point, not a script.`;

export const RESOURCE_KIND_LABEL: Record<ResourceKind, string> = {
  handout:       'Handout',
  teacher_guide: 'Teacher guide',
  devotional:    'Devotional',
  ppt:           'Presentation',
  art:           'Art / activity',
  other:         'Other',
};

export const RESOURCE_AUDIENCE_LABEL: Record<ResourceAudience, string> = {
  participant: 'Participants',
  staff:       'Staff only',
};

export const RESOURCE_KINDS: ResourceKind[] = [
  'handout', 'teacher_guide', 'devotional', 'ppt', 'art', 'other',
];
