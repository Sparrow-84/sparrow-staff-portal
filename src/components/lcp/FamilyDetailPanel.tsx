import { useCallback, useEffect, useMemo, useState } from 'react';
import { localDate, localDateOf } from '@/lib/date';
import { toLocalDate } from '@/lib/calendar';
import {
  AREA_LABEL,
  ATTENDANCE_LABEL,
  FAMILY_STATUS,
  GOAL_AREA_LABEL,
  GOAL_AREAS,
  HOMEWORK_AREAS,
  SESSION_LOG_LABEL,
  type AttendanceHistoryEntry,
  type ChildInput,
  type ComplianceNote,
  type CurriculumSession,
  type Family,
  type Goal,
  type GoalArea,
  type GoalResponse,
  type Homework,
  type HomeworkArea,
  type HouseholdAdult,
  type HouseholdChild,
  type HousingSavingsMonth,
  type LcpMoveInRequest,
  type LcpMoveOutRequest,
  type LcpTocResidency,
  type LcpPerfectWeek,
  type LcpPhaseWithUnits,
  type Message,
  type OutcomeCheckin,
  type ProgramFeeMethod,
  type ProgramFeePayment,
  PROGRAM_FEE_METHOD_LABEL,
  type Redemption,
  type StaffNoteWithSession,
  type TocSpaceSlim,
  type Voucher,
} from '@/lib/lcp-types';
import { PhaseProgressBar } from './PhaseProgressBar';
import {
  addComplianceNote,
  addHouseholdChild,
  addOutcomeCheckin,
  addProgramFeePayment,
  addStaffNote,
  updateStaffNote,
  assignHomework,
  awardVoucher,
  createGoal,
  deleteFamily,
  deleteGoal,
  deleteHomework,
  deleteHouseholdChild,
  deleteProgramFeePayment,
  familyDisplayName,
  fetchAttendanceHistoryForFamily,
  fetchComplianceNotes,
  fetchGoalResponsesForFamily,
  fetchGoalsForFamily,
  fetchHomeworkForFamily,
  fetchFamilyConsentSummary,
  fetchHouseholdAdult,
  fetchHouseholdChildren,
  fetchHousingSavingsMonths,
  fetchPerfectWeeksForFamily,
  fetchMessages,
  fetchProgramFeePayments,
  fetchRedemptions,
  fetchStaffNotesWithSession,
  fetchVouchers,
  fulfillRedemption,
  graduateFamily,
  redeemVouchersInPerson,
  markGoalMet,
  reopenGoal,
  resolveComplianceFollowUp,
  saveHouseholdAdult,
  fetchMoveInRequestForFamily,
  fetchPendingMoveOutRequestForFamily,
  fetchTocResidency,
  requestLcpTocMoveOut,
  cancelMoveOutRequest,
  fetchOutcomeCheckins,
  requestOrSyncLcpToc,
  setFamilyActive,
  setHomeworkStatus,
  updateFamily,
  updateHomework,
  updateHouseholdChild,
  fetchFamilyExcludedFromImpact,
  setFamilyExcludedFromImpact,
  fetchGroupUnitOnDate,
} from '@/lib/lcp';
import { money, dayLabel, dobLabel, dueLabel, isFeeOverdue, isNoteEditable, isOverdue, ageFromDob } from '@/lib/lcp-format';
import { Drawer } from './Drawer';
import { StaffThread } from './StaffThread';
import { useRequiredFields } from '@/hooks/useRequiredFields';
import { ComplianceLabelPicker } from './ComplianceLabelPicker';
import { LabelPill } from '@/components/LabelPill';
import { RichTextField, RichOrPlainView } from './RichText';
import { currentConsentFor, isClearedToPublish, type StoryLayer2Consent } from '@/lib/stories';
import { IntakeFormsSection, SignedFormsFolderLink } from './IntakeFormsSection';

export type FamilyDetailTab = 'general' | 'children' | 'consent' | 'progress' | 'finance' | 'compliance' | 'goals' | 'homework' | 'messages' | 'notes';
type Tab = FamilyDetailTab;
const TABS: { key: Tab; label: string }[] = [
  { key: 'general', label: 'General Info' },
  { key: 'children', label: 'Children' },
  { key: 'consent', label: 'Forms & Consent' },
  { key: 'progress', label: 'Progress' },
  { key: 'finance', label: 'Finance' },
  { key: 'compliance', label: 'Compliance' },
  { key: 'goals', label: 'Goals' },
  { key: 'homework', label: 'Homework' },
  { key: 'messages', label: 'Messages' },
  { key: 'notes', label: 'Notes' },
];

export function FamilyDetailPanel({
  open,
  family,
  sessions,
  phases,
  programUnitId,
  tocSpaces,
  currentUserId,
  onClose,
  onChanged,
  initialTab,
  notesReadOnly,
}: {
  open: boolean;
  family: Family | null;
  sessions: CurriculumSession[];
  phases: LcpPhaseWithUnits[];
  programUnitId: number | null;
  tocSpaces: TocSpaceSlim[];
  currentUserId: string;
  onClose: () => void;
  onChanged: () => void;
  initialTab?: Tab;
  // True when opened via a session-log "click a name to see past notes" link
  // -- a glance-at-history view, not a place to add a new note. See LcpRoom's
  // openFamily().
  notesReadOnly?: boolean;
}) {
  const [tab, setTab] = useState<Tab>('general');
  const [homework, setHomework] = useState<Homework[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [notes, setNotes] = useState<StaffNoteWithSession[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goalResponses, setGoalResponses] = useState<GoalResponse[]>([]);
  const [feePayments, setFeePayments] = useState<ProgramFeePayment[]>([]);
  const [householdAdult, setHouseholdAdult] = useState<HouseholdAdult | null>(null);
  const [householdChildren, setHouseholdChildren] = useState<HouseholdChild[]>([]);
  const [housingSavingsMonths, setHousingSavingsMonths] = useState<HousingSavingsMonth[]>([]);
  const [perfectWeeks, setPerfectWeeks] = useState<LcpPerfectWeek[]>([]);
  const [complianceNotes, setComplianceNotes] = useState<ComplianceNote[]>([]);
  const [consents, setConsents] = useState<StoryLayer2Consent[]>([]);
  const [reloadError, setReloadError] = useState<string | null>(null);
  // General Info's view/edit default depends on whether a household adult
  // exists -- but that isn't known until the fetch below resolves. Without
  // this flag, GeneralInfoTab decides view-vs-edit at mount time, while
  // householdAdult is still its initial `null`, and wrongly lands on "edit"
  // with blank fields until a save closes the loop.
  const [initialLoadDone, setInitialLoadDone] = useState(false);

  const familyId = family?.id;

  // Each tab's data loads independently -- one failing fetch (e.g. a table/
  // column not live yet because a migration hasn't run) must never block the
  // other 11 from refreshing, or a save on one tab looks broken on every tab.
  const reloadDetail = useCallback(async () => {
    if (!familyId) return;
    const [hw, msg, nt, vo, red, gl, gr, fp, ha, hc, sm, cn, pw, cs] = await Promise.allSettled([
      fetchHomeworkForFamily(familyId),
      fetchMessages(familyId),
      fetchStaffNotesWithSession(familyId),
      fetchVouchers(familyId),
      fetchRedemptions(),
      fetchGoalsForFamily(familyId),
      fetchGoalResponsesForFamily(familyId),
      fetchProgramFeePayments(familyId),
      fetchHouseholdAdult(familyId),
      fetchHouseholdChildren(familyId),
      fetchHousingSavingsMonths(familyId),
      fetchComplianceNotes(familyId),
      fetchPerfectWeeksForFamily(familyId),
      fetchFamilyConsentSummary(familyId),
    ]);
    if (hw.status === 'fulfilled') setHomework(hw.value);
    if (msg.status === 'fulfilled') setMessages(msg.value);
    if (nt.status === 'fulfilled') setNotes(nt.value);
    if (vo.status === 'fulfilled') setVouchers(vo.value);
    if (red.status === 'fulfilled') setRedemptions(red.value.filter((r) => r.family_id === familyId));
    if (gl.status === 'fulfilled') setGoals(gl.value);
    if (gr.status === 'fulfilled') setGoalResponses(gr.value);
    if (fp.status === 'fulfilled') setFeePayments(fp.value);
    if (ha.status === 'fulfilled') setHouseholdAdult(ha.value);
    if (hc.status === 'fulfilled') setHouseholdChildren(hc.value);
    if (sm.status === 'fulfilled') setHousingSavingsMonths(sm.value);
    if (cn.status === 'fulfilled') setComplianceNotes(cn.value);
    if (pw.status === 'fulfilled') setPerfectWeeks(pw.value);
    if (cs.status === 'fulfilled') setConsents(cs.value);

    const failed = [hw, msg, nt, vo, red, gl, gr, fp, ha, hc, sm, cn, pw, cs].filter((r) => r.status === 'rejected');
    setReloadError(
      failed.length > 0
        ? `${failed.length} part${failed.length > 1 ? 's' : ''} of this family's record didn't load — probably a database update still pending. Other tabs are unaffected.`
        : null,
    );
    setInitialLoadDone(true);
  }, [familyId]);

  useEffect(() => {
    if (open && familyId) {
      setTab(initialTab ?? 'general');
      setInitialLoadDone(false);
      void reloadDetail();
    }
  }, [open, familyId, reloadDetail, initialTab]);

  if (!family) return null;

  return (
    <Drawer open={open} onClose={onClose} title={familyDisplayName(family)} wide>
      <div className="mb-4 inline-flex rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-1 text-xs">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
              tab === t.key ? 'bg-white dark:bg-sparrow-dark-surface text-sparrow-green dark:text-sparrow-dark-green shadow-sm' : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {reloadError && (
        <p className="mb-4 rounded-lg bg-sparrow-gold/10 px-3 py-2 text-xs text-sparrow-gold">{reloadError}</p>
      )}

      {tab === 'general' && (
        <GeneralInfoTab
          key={family.id}
          family={family}
          tocSpaces={tocSpaces}
          householdAdult={householdAdult}
          feePayments={feePayments}
          initialLoadDone={initialLoadDone}
          onChanged={() => {
            void reloadDetail();
            onChanged();
          }}
        />
      )}
      {tab === 'children' && (
        <ChildrenTab
          key={family.id}
          familyId={family.id}
          kids={householdChildren}
          onChanged={() => {
            void reloadDetail();
            onChanged();
          }}
        />
      )}
      {tab === 'consent' && (
        <>
          <IntakeFormsSection family={family} participantName={householdAdult?.full_name ?? family.display_name} />
          <SignedFormsFolderLink />
          <ConsentTab adult={householdAdult} consents={consents} />
        </>
      )}
      {tab === 'progress' && (
        <ProgressTab
          family={family}
          sessions={sessions}
          phases={phases}
          programUnitId={programUnitId}
          currentUserId={currentUserId}
          onChanged={onChanged}
          onRemoved={() => {
            onChanged();
            onClose();
          }}
        />
      )}
      {tab === 'finance' && (
        <FinanceTab
          family={family}
          payments={feePayments}
          vouchers={vouchers}
          redemptions={redemptions}
          housingSavingsMonths={housingSavingsMonths}
          perfectWeeks={perfectWeeks}
          currentUserId={currentUserId}
          onChanged={() => {
            void reloadDetail();
            onChanged();
          }}
        />
      )}
      {tab === 'compliance' && (
        <ComplianceTab
          family={family}
          notes={complianceNotes}
          currentUserId={currentUserId}
          onChanged={() => {
            void reloadDetail();
            onChanged();
          }}
        />
      )}
      {tab === 'goals' && (
        <GoalsTab
          family={family}
          goals={goals}
          goalResponses={goalResponses}
          currentUserId={currentUserId}
          onChanged={() => {
            void reloadDetail();
            onChanged();
          }}
        />
      )}
      {tab === 'homework' && (
        <HomeworkTab
          family={family}
          homework={homework}
          sessions={sessions}
          currentUserId={currentUserId}
          onChanged={() => {
            void reloadDetail();
            onChanged();
          }}
        />
      )}
      {tab === 'messages' && (
        <div key={family.id} className="h-[60vh]">
          <StaffThread
            familyId={family.id}
            currentUserId={currentUserId}
            messages={messages}
            onChanged={() => void reloadDetail()}
          />
        </div>
      )}
      {tab === 'notes' && (
        <NotesTab family={family} notes={notes} goals={goals} currentUserId={currentUserId} onChanged={reloadDetail} readOnly={notesReadOnly} />
      )}
    </Drawer>
  );
}

// Read-only summary of the Stories & Media room's Photo & Media Release record
// for this family's adult -- the LCP Director's ask (see inbound-message-triage-2026-10
// Batch 1 item 4): a central place to check each participant's photo/story
// permissions without hunting through individual stories. Pulls from
// fetch_family_consent_summary() (migration 0184) so it works for any
// LCP-full staff regardless of whether they separately have stories_access.
// story_layer2_consents has always been a log, not a single overwritable row
// -- shows the current (most recent) entry prominently, with any earlier
// ones listed below as history, exactly as the underlying data already
// supports (see currentConsentFor/isClearedToPublish in lib/stories.ts).
function ConsentTab({ adult, consents }: { adult: HouseholdAdult | null; consents: StoryLayer2Consent[] }) {
  if (!adult) {
    return (
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        No adult on file yet — add one on General Info first.
      </p>
    );
  }

  const current = currentConsentFor(consents, adult.id);
  const cleared = isClearedToPublish(consents, adult.id);
  const history = consents.filter((c) => c.household_adult_id === adult.id && c.id !== current?.id);

  function namingLabel(c: StoryLayer2Consent): string {
    if (c.naming_choice) return c.naming_choice === 'named' ? 'Named' : 'Anonymous';
    if (c.photo_consent !== null) return '— (prior form)';
    return '—';
  }

  function faceLabel(obscured: boolean | null, legacyConsent: boolean | null): string {
    if (obscured !== null) return obscured ? 'Blurred' : 'Not blurred';
    if (legacyConsent !== null) return legacyConsent ? 'Consented (prior form)' : 'Declined (prior form)';
    return '—';
  }

  function dateLabel(c: StoryLayer2Consent): string {
    return dayLabel(c.date_signed ?? c.created_at);
  }

  return (
    <div className="space-y-5">
      <div className={`rounded-xl px-4 py-3 ${cleared ? 'bg-sparrow-green/10' : 'bg-priority-p1/10'}`}>
        <p className={`text-sm font-medium ${cleared ? 'text-sparrow-green dark:text-sparrow-dark-green' : 'text-priority-p1'}`}>
          {cleared ? '✓ Cleared to publish' : '⚠ Not cleared — no signed photo/media release on file yet'}
        </p>
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          To log or update this, use the Stories &amp; Media room's Photo &amp; Media Release tab — it shows up here automatically.
        </p>
      </div>

      {current ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
            <span className="field-label">Named or Anonymous</span>
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{namingLabel(current)}</p>
          </div>
          <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
            <span className="field-label">Date signed</span>
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{dateLabel(current)}</p>
          </div>
          <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
            <span className="field-label">Her face</span>
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{faceLabel(current.face_obscured, current.photo_consent)}</p>
          </div>
          <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
            <span className="field-label">Kids' faces</span>
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              {faceLabel(
                current.children_face_obscured,
                current.children_photo_consent === 'n/a' ? null : current.children_photo_consent === 'yes',
              )}
            </p>
          </div>
          {current.notes && (
            <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3 sm:col-span-2">
              <span className="field-label">Notes</span>
              <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink whitespace-pre-wrap">{current.notes}</p>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No photo/media release on file for her yet.</p>
      )}

      {history.length > 0 && (
        <div>
          <span className="field-label">Earlier entries</span>
          <ul className="mt-2 space-y-2">
            {history.map((c) => (
              <li
                key={c.id}
                className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray"
              >
                {dateLabel(c)} — {namingLabel(c)}, her face: {faceLabel(c.face_obscured, c.photo_consent)}, kids' faces:{' '}
                {faceLabel(c.children_face_obscured, c.children_photo_consent === 'n/a' ? null : c.children_photo_consent === 'yes')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Shown inline at the moment staff mark a family graduated/left, so the exit
// outcome (check-in #1) gets captured right then instead of relying on
// someone remembering to add it later.
function ExitOutcomePrompt({
  stablyHoused,
  setStablyHoused,
  notes,
  setNotes,
}: {
  stablyHoused: boolean | null;
  setStablyHoused: (v: boolean) => void;
  notes: string;
  setNotes: (v: string) => void;
}) {
  return (
    <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
      <span className="field-label field-label-required">Stably housed?</span>
      <div className="mt-1 flex gap-2">
        <button
          type="button"
          onClick={() => setStablyHoused(true)}
          className={`btn-ghost border ${stablyHoused === true ? 'border-sparrow-green bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}
        >
          Yes
        </button>
        <button
          type="button"
          onClick={() => setStablyHoused(false)}
          className={`btn-ghost border ${stablyHoused === false ? 'border-priority-p1 bg-priority-p1/15 text-priority-p1' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}
        >
          No
        </button>
      </div>
      <textarea
        rows={2}
        className="field-input mt-2"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="What's the situation? (optional, but this is the record you'll have later)"
      />
    </div>
  );
}

// Asked alongside the exit outcome when the family still shows as a current
// Twin Oaks resident — so the lot doesn't stay "occupied" after they leave.
// Yes sends Twin Oaks a move-out request (they approve it in their room).
function ExitMoveOutQuestion({
  lot,
  movedOut,
  setMovedOut,
  date,
  setDate,
}: {
  lot: string;
  movedOut: boolean | null;
  setMovedOut: (v: boolean) => void;
  date: string;
  setDate: (v: string) => void;
}) {
  return (
    <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
      <span className="field-label field-label-required">Have they moved out of Twin Oaks {lot}?</span>
      <div className="mt-1 flex gap-2">
        <button
          type="button"
          onClick={() => setMovedOut(true)}
          className={`btn-ghost border ${movedOut === true ? 'border-sparrow-green bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}
        >
          Yes
        </button>
        <button
          type="button"
          onClick={() => setMovedOut(false)}
          className={`btn-ghost border ${movedOut === false ? 'border-sparrow-green bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}
        >
          Not yet
        </button>
      </div>
      {movedOut === true && (
        <div className="mt-2">
          <label className="field-label field-label-required">Move-out date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="field-input mt-0" />
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Twin Oaks staff get a request to mark the lot vacant.
          </p>
        </div>
      )}
      {movedOut === false && (
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          When they do, use "Family moved out" on the General Info tab.
        </p>
      )}
    </div>
  );
}

// ── Progress ─────────────────────────────────────────────────────────
function ProgressTab({
  family,
  sessions,
  phases,
  programUnitId,
  currentUserId,
  onChanged,
  onRemoved,
}: {
  family: Family;
  currentUserId: string;
  sessions: CurriculumSession[];
  phases: LcpPhaseWithUnits[];
  programUnitId: number | null;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmGraduate, setConfirmGraduate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [attendanceHistory, setAttendanceHistory] = useState<AttendanceHistoryEntry[]>([]);
  const [outcomeCheckins, setOutcomeCheckins] = useState<OutcomeCheckin[]>([]);
  // The exit outcome (stably housed y/n + notes) staff answer right when
  // they click Graduate or Left the program -- becomes check-in #1 the
  // moment they confirm. null = not yet answered, blocks confirming.
  const [exitStablyHoused, setExitStablyHoused] = useState<boolean | null>(null);
  const [exitNotes, setExitNotes] = useState('');
  // Twin Oaks move-out question (only when they're still a current resident there).
  const [tocResidency, setTocResidency] = useState<LcpTocResidency | null>(null);
  const [exitMovedOut, setExitMovedOut] = useState<boolean | null>(null);
  const [exitMoveOutDate, setExitMoveOutDate] = useState('');
  const askMoveOut = tocResidency?.tenant_status === 'active' || tocResidency?.tenant_status === 'applicant';
  const moveOutAnswered = !askMoveOut || exitMovedOut === false || (exitMovedOut === true && !!exitMoveOutDate);
  const [showLogCheckin, setShowLogCheckin] = useState(false);
  const [newCheckinLabel, setNewCheckinLabel] = useState('');
  const [newCheckinDate, setNewCheckinDate] = useState('');
  const [newCheckinStablyHoused, setNewCheckinStablyHoused] = useState<boolean | null>(null);
  const [newCheckinNotes, setNewCheckinNotes] = useState('');

  // Where she joined, when it isn't set yet: suggest the room Thursday Group
  // was on when she moved in (or the group's current room, with no move-in date).
  const [joinPick, setJoinPick] = useState<number | null>(null);
  const [joinFromMoveIn, setJoinFromMoveIn] = useState(false);
  useEffect(() => {
    if (family.joined_unit_id != null) return;
    let cancelled = false;
    setJoinPick(programUnitId);
    setJoinFromMoveIn(false);
    if (family.move_in_date) {
      void fetchGroupUnitOnDate(family.move_in_date.slice(0, 10)).then((unitId) => {
        if (cancelled || unitId == null) return;
        setJoinPick(unitId);
        setJoinFromMoveIn(true);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [family.id, family.joined_unit_id, family.move_in_date, programUnitId]);

  useEffect(() => {
    void fetchAttendanceHistoryForFamily(family.id).then(setAttendanceHistory);
    void fetchOutcomeCheckins(family.id).then(setOutcomeCheckins);
    if (family.toc_tenant_id) void fetchTocResidency(family.id).then(setTocResidency).catch(() => setTocResidency(null));
  }, [family.id, family.toc_tenant_id]);

  function resetExitMoveOut() {
    setExitMovedOut(null);
    setExitMoveOutDate(todayIso());
  }

  async function sendExitMoveOut() {
    if (askMoveOut && exitMovedOut === true && exitMoveOutDate) {
      await requestLcpTocMoveOut(family.id, exitMoveOutDate);
    }
  }

  function todayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async function logCheckin() {
    if (newCheckinStablyHoused === null || !newCheckinDate) return;
    setBusy(true);
    setErr(null);
    try {
      await addOutcomeCheckin(
        family.id,
        {
          checkin_date: newCheckinDate,
          label: newCheckinLabel || 'Check-in',
          stably_housed: newCheckinStablyHoused,
          notes: newCheckinNotes || null,
        },
        currentUserId,
      );
      setOutcomeCheckins(await fetchOutcomeCheckins(family.id));
      setShowLogCheckin(false);
      setNewCheckinLabel('');
      setNewCheckinDate('');
      setNewCheckinStablyHoused(null);
      setNewCheckinNotes('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not log the check-in.');
    } finally {
      setBusy(false);
    }
  }

  const allUnits = phases.flatMap((p) => p.units).sort((a, b) => a.sort_order - b.sort_order);
  const currentProgramUnit = programUnitId ? allUnits.find((u) => u.id === programUnitId) : null;
  const currentPhase = programUnitId
    ? phases.find((p) => p.units.some((u) => u.id === programUnitId))
    : null;

  async function setJoinedUnit(unitId: number | null) {
    setBusy(true);
    const patch: Record<string, unknown> = { joined_unit_id: unitId };
    if (unitId != null) {
      const unitName = phases.flatMap((p) => p.units).find((u) => u.id === unitId)?.name;
      if (unitName) {
        const unitSessions = sessions.filter((s) => s.unit?.name === unitName);
        if (unitSessions.length > 0) {
          patch.current_session_number = Math.min(...unitSessions.map((s) => s.session_number));
        }
      }
    }
    await updateFamily(family.id, patch);
    setBusy(false);
    onChanged();
  }
  async function recordExitCheckin() {
    if (exitStablyHoused === null) return;
    await addOutcomeCheckin(
      family.id,
      { checkin_date: todayIso(), label: 'Exit', stably_housed: exitStablyHoused, notes: exitNotes || null },
      currentUserId,
    );
  }
  async function cancelParticipation() {
    if (exitStablyHoused === null || !moveOutAnswered) return;
    setBusy(true);
    setErr(null);
    try {
      await recordExitCheckin();
      await sendExitMoveOut();
      await setFamilyActive(family.id, false);
      onRemoved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not cancel participation.');
      setBusy(false);
    }
  }
  async function graduate() {
    if (exitStablyHoused === null || !moveOutAnswered) return;
    setBusy(true);
    setErr(null);
    try {
      await recordExitCheckin();
      await sendExitMoveOut();
      await graduateFamily(family.id);
      onRemoved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not mark as graduated.');
      setBusy(false);
    }
  }
  async function removeForever() {
    setBusy(true);
    setErr(null);
    try {
      await deleteFamily(family.id);
      onRemoved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not delete the family.');
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-sparrow-gold">Building Your House</p>
        <p className="font-serif text-lg font-semibold text-sparrow-green dark:text-sparrow-dark-green">
          {currentPhase?.name ?? '—'}
        </p>
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          {currentProgramUnit?.name ?? 'Program position not set'}
        </p>
        <div className="mt-3">
          <PhaseProgressBar
            phases={phases}
            programUnitId={programUnitId}
            joinedUnitId={family.joined_unit_id}
            height="md"
          />
        </div>
      </div>

      <div>
        <span className="field-label">Curriculum entry</span>
        {family.joined_unit_id == null ? (
          <div className="mt-1.5 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-4 py-3">
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              Which room was the group on when {familyDisplayName(family)} joined? Her progress counts from there.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                disabled={busy}
                value={joinPick ?? ''}
                onChange={(e) => setJoinPick(e.target.value ? Number(e.target.value) : null)}
                className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-1.5 text-sm text-sparrow-ink dark:text-sparrow-dark-ink"
              >
                <option value="" disabled>Choose a room…</option>
                {phases.map((phase) => (
                  <optgroup key={phase.id} label={phase.name}>
                    {phase.units.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <button
                disabled={busy || joinPick == null}
                onClick={() => joinPick != null && setJoinedUnit(joinPick)}
                className="btn-primary shrink-0"
              >
                Save
              </button>
            </div>
            {joinPick != null && (
              <p className="mt-1.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                {joinFromMoveIn
                  ? 'Filled in from her move-in date: the room Thursday Group was on that week.'
                  : 'Filled in with the room the group is on now.'}
              </p>
            )}
          </div>
        ) : (
          <div className="mt-1.5 flex items-center justify-between">
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              Joined at:{' '}
              <span className="font-medium">
                {phases.flatMap((p) => p.units).find((u) => u.id === family.joined_unit_id)?.name ?? '—'}
              </span>
            </p>
            <select
              disabled={busy}
              value={family.joined_unit_id}
              onChange={(e) => setJoinedUnit(Number(e.target.value))}
              className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray"
            >
              {phases.map((phase) => (
                <optgroup key={phase.id} label={phase.name}>
                  {phase.units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        )}
      </div>

      <div>
        <span className="field-label">Status</span>
        <div className="mt-1">
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${FAMILY_STATUS[family.status].chip}`}>
            {FAMILY_STATUS[family.status].label}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Set automatically — onboarding until a move-in date is entered below, then on track unless
          something's overdue or she's missed 2+ of her last 4 sessions.
        </p>
      </div>

      {attendanceHistory.length > 0 && (
        <div>
          <span className="field-label">Attendance history</span>
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Every Monday/Thursday session, most recent first — select and copy to tally elsewhere.
          </p>
          <ul className="mt-1.5 max-h-56 space-y-1 overflow-y-auto rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-2 text-sm">
            {attendanceHistory.map((a) => (
              <li key={a.session_log_id} className="text-sparrow-ink dark:text-sparrow-dark-ink">
                {dayLabel(a.session_date)} · {SESSION_LOG_LABEL[a.session_type]} · {ATTENDANCE_LABEL[a.status]}
                {a.reason && ` — ${a.reason}`}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
        <span className="field-label">Participation</span>
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Graduating and leaving early both remove {familyDisplayName(family)} from the active roster but
          keep every record. Deleting erases everything permanently.
        </p>

        <div className="mt-2 flex flex-wrap gap-2">
          {!confirmGraduate ? (
            <button
              disabled={busy}
              onClick={() => {
                setConfirmCancel(false);
                setConfirmDelete(false);
                setExitStablyHoused(null);
                setExitNotes('');
                resetExitMoveOut();
                setConfirmGraduate(true);
              }}
              className="btn-primary"
            >
              🎓 Graduate
            </button>
          ) : (
            <div className="w-full space-y-2 text-sm">
              <span className="text-sparrow-ink dark:text-sparrow-dark-ink">Mark {familyDisplayName(family)} as graduated?</span>
              <ExitOutcomePrompt
                stablyHoused={exitStablyHoused}
                setStablyHoused={setExitStablyHoused}
                notes={exitNotes}
                setNotes={setExitNotes}
              />
              {askMoveOut && (
                <ExitMoveOutQuestion
                  lot={tocResidency?.space_label ? `lot ${tocResidency.space_label}` : 'their lot'}
                  movedOut={exitMovedOut}
                  setMovedOut={setExitMovedOut}
                  date={exitMoveOutDate}
                  setDate={setExitMoveOutDate}
                />
              )}
              <div className="flex flex-wrap gap-2">
                <button disabled={busy || exitStablyHoused === null || !moveOutAnswered} onClick={graduate} className="btn-primary">
                  {busy ? 'Working…' : 'Confirm graduation'}
                </button>
                <button disabled={busy} onClick={() => setConfirmGraduate(false)} className="btn-ghost">
                  Not yet
                </button>
              </div>
            </div>
          )}

          {!confirmCancel && !confirmGraduate && (
            <button
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false);
                setExitStablyHoused(null);
                setExitNotes('');
                resetExitMoveOut();
                setConfirmCancel(true);
              }}
              className="btn-ghost border border-sparrow-rule dark:border-sparrow-dark-border"
            >
              Left the program
            </button>
          )}
        </div>

        <div className="mt-2">
          {confirmCancel && (
            <div className="w-full space-y-2 text-sm">
              <span className="text-sparrow-ink dark:text-sparrow-dark-ink">Mark as having left the program before graduating?</span>
              <ExitOutcomePrompt
                stablyHoused={exitStablyHoused}
                setStablyHoused={setExitStablyHoused}
                notes={exitNotes}
                setNotes={setExitNotes}
              />
              {askMoveOut && (
                <ExitMoveOutQuestion
                  lot={tocResidency?.space_label ? `lot ${tocResidency.space_label}` : 'their lot'}
                  movedOut={exitMovedOut}
                  setMovedOut={setExitMovedOut}
                  date={exitMoveOutDate}
                  setDate={setExitMoveOutDate}
                />
              )}
              <div className="flex flex-wrap gap-2">
                <button disabled={busy || exitStablyHoused === null || !moveOutAnswered} onClick={cancelParticipation} className="btn-primary">
                  {busy ? 'Working…' : 'Confirm, they left'}
                </button>
                <button disabled={busy} onClick={() => setConfirmCancel(false)} className="btn-ghost">
                  Keep active
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
          <div className="flex items-center justify-between">
            <span className="field-label">Outcome check-ins</span>
            {!showLogCheckin && (
              <button
                disabled={busy}
                onClick={() => {
                  setNewCheckinDate(todayIso());
                  setShowLogCheckin(true);
                }}
                className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green"
              >
                + Log a check-in
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            A history, not a single flag — a later check-in (the 3-month check-in, or whenever staff
            reach out) can show a different outcome than the day she left, without erasing what was true then.
          </p>

          {outcomeCheckins.length === 0 ? (
            <p className="mt-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No check-ins logged yet.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {outcomeCheckins.map((c) => (
                <li key={c.id} className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border p-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.stably_housed ? 'bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green' : 'bg-priority-p1/15 text-priority-p1'}`}>
                      {c.stably_housed ? 'Stably housed' : 'Not stably housed'}
                    </span>
                    <span className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{c.label}</span>
                    <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                      {c.checkin_date ? dayLabel(c.checkin_date) : 'date unknown'}
                    </span>
                  </div>
                  {c.notes && <p className="mt-1 text-sparrow-gray dark:text-sparrow-dark-gray">{c.notes}</p>}
                </li>
              ))}
            </ul>
          )}

          {showLogCheckin && (
            <div className="mt-3 space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  className="field-input mt-0"
                  value={newCheckinLabel}
                  onChange={(e) => setNewCheckinLabel(e.target.value)}
                  placeholder="Label (e.g. 3-month check-in)"
                />
                <input
                  type="date"
                  required
                  aria-label="Check-in date"
                  className="field-input mt-0"
                  value={newCheckinDate}
                  onChange={(e) => setNewCheckinDate(e.target.value)}
                />
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setNewCheckinStablyHoused(true)}
                  className={`btn-ghost border ${newCheckinStablyHoused === true ? 'border-sparrow-green bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}
                >
                  Stably housed
                </button>
                <button
                  onClick={() => setNewCheckinStablyHoused(false)}
                  className={`btn-ghost border ${newCheckinStablyHoused === false ? 'border-priority-p1 bg-priority-p1/15 text-priority-p1' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}
                >
                  Not stably housed
                </button>
              </div>
              <textarea
                rows={2}
                className="field-input mt-0"
                value={newCheckinNotes}
                onChange={(e) => setNewCheckinNotes(e.target.value)}
                placeholder="What did you learn? (optional)"
              />
              <div className="flex gap-2">
                <button disabled={busy || newCheckinStablyHoused === null || !newCheckinDate} onClick={logCheckin} className="btn-primary">
                  {busy ? 'Saving…' : 'Save check-in'}
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    setShowLogCheckin(false);
                    setNewCheckinStablyHoused(null);
                  }}
                  className="btn-ghost"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-2">
          {!confirmDelete ? (
            <button
              disabled={busy}
              onClick={() => {
                setConfirmCancel(false);
                setConfirmDelete(true);
              }}
              className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray underline hover:text-priority-p1"
            >
              Delete permanently…
            </button>
          ) : (
            <div className="rounded-lg border border-priority-p1/30 bg-priority-p1/5 p-3">
              <p className="text-xs text-priority-p1">
                Permanently delete {familyDisplayName(family)} and all their homework, attendance,
                messages, notes, and vouchers? This can't be undone. If they already created a
                login, an admin must remove it in Supabase separately.
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  disabled={busy}
                  onClick={removeForever}
                  className="rounded-lg bg-priority-p1 px-3 py-1.5 text-sm font-medium text-white"
                >
                  {busy ? 'Deleting…' : 'Delete permanently'}
                </button>
                <button disabled={busy} onClick={() => setConfirmDelete(false)} className="btn-ghost">
                  Keep
                </button>
              </div>
            </div>
          )}
        </div>

        {err && <p className="mt-2 text-sm text-priority-p1">{err}</p>}
      </div>
    </div>
  );
}

// ── Housing savings ──────────────────────────────────────────────────
// Migration 0150 replaced the old staff-answered "did she have a perfect
// month" system with a fully automatic one: every 4 perfect weeks (on-time
// both Monday Mentoring + Thursday Group, homework done on time -- need not
// be consecutive or line up with a calendar month) = $100, computed by
// recompute_lcp_perfect_weeks() and cached onto housing_savings_cents.
// `months` below is now purely historical -- whatever was answered under
// the old system before the switchover, kept visible but no longer
// editable (housing_savings_legacy_cents froze that total; nothing here
// recalculates it).
function monthStartFromIso(iso: string): Date {
  const [y, m] = iso.slice(0, 7).split('-').map(Number);
  return new Date(y, m - 1, 1);
}
function monthAbbrev(iso: string): string {
  return monthStartFromIso(iso).toLocaleDateString('en-US', { month: 'short' });
}
function weekAbbrev(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function HousingSavingsCard({
  family,
  months,
  weeks,
}: {
  family: Family;
  months: HousingSavingsMonth[];
  weeks: LcpPerfectWeek[];
}) {
  const completeCount = weeks.filter((w) => w.complete).length;
  const towardNext = completeCount % 4;

  return (
    <div className="rounded-xl bg-sparrow-cream dark:bg-sparrow-dark-surface2 p-4">
      <span className="font-serif text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">🏡 Housing Savings</span>
      <p className="mt-1 font-serif text-lg font-semibold text-sparrow-green dark:text-sparrow-dark-green">{money(family.housing_savings_cents)}</p>

      <div className="mt-3">
        <div className="flex items-center justify-between">
          <span className="field-label">Perfect weeks (on-time both nights + homework on time)</span>
          <span className="text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray">{towardNext} of 4 toward the next $100</span>
        </div>
        {weeks.length === 0 ? (
          <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            No weeks evaluated yet -- this fills in automatically once both a Monday and a Thursday session have been logged for a week.
          </p>
        ) : (
          <div className="mt-1 flex flex-wrap gap-3">
            {weeks.map((w) => (
              <div key={w.id} className="flex flex-col items-center gap-1 text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
                <span
                  className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold ${
                    w.complete
                      ? 'bg-sparrow-green text-white'
                      : 'border-2 border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-transparent'
                  }`}
                >
                  {w.complete ? '✓' : ''}
                </span>
                <span>{weekAbbrev(w.week_start)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {months.length > 0 && (
        <div className="mt-4 border-t border-sparrow-rule/60 dark:border-sparrow-dark-border pt-3">
          <span className="field-label">Earned before the switch to weekly tracking</span>
          <div className="mt-1 flex flex-wrap gap-3">
            {months.map((m) => (
              <div key={m.id} className="flex flex-col items-center gap-1 text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
                <span
                  className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold ${
                    m.awarded
                      ? 'bg-sparrow-green text-white'
                      : 'border-2 border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-transparent'
                  }`}
                >
                  {m.awarded ? '✓' : ''}
                </span>
                <span>{monthAbbrev(m.month)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Goals ─────────────────────────────────────────────────────────────
function GoalsTab({
  family,
  goals,
  goalResponses,
  currentUserId,
  onChanged,
}: {
  family: Family;
  goals: Goal[];
  goalResponses: GoalResponse[];
  currentUserId: string;
  onChanged: () => void;
}) {
  const [title, setTitle] = useState('');
  const [area, setArea] = useState<GoalArea>('relational');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [extendingId, setExtendingId] = useState<string | null>(null);
  const [newDue, setNewDue] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const today = localDate();

  function latestResponse(goalId: string): GoalResponse | null {
    const rs = goalResponses.filter((r) => r.goal_id === goalId);
    if (!rs.length) return null;
    return rs.reduce((a, b) => (a.created_at > b.created_at ? a : b));
  }

  function needsTimeFlag(goal: Goal): boolean {
    const r = latestResponse(goal.id);
    return !!r && r.response === 'needs_time' && r.created_at > goal.updated_at;
  }

  async function add() {
    if (!title.trim()) return;
    setBusy(true);
    await createGoal({ family_id: family.id, area, title: title.trim(), due_date: due || null }, currentUserId);
    setTitle('');
    setDue('');
    setArea('relational');
    setBusy(false);
    onChanged();
  }

  async function markMet(goal: Goal) {
    await markGoalMet(goal.id);
    onChanged();
  }

  async function reopen(goal: Goal) {
    await reopenGoal(goal.id);
    onChanged();
  }

  async function extendDue(goal: Goal) {
    if (!newDue) return;
    await reopenGoal(goal.id, newDue);
    setExtendingId(null);
    setNewDue('');
    onChanged();
  }

  async function remove(id: string) {
    await deleteGoal(id);
    onChanged();
  }

  const active = goals.filter((g) => g.status === 'active');
  const met = goals.filter((g) => g.status === 'met');

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
        <span className="field-label">Add a goal</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What is the participant working toward?"
          className="field-input"
        />
        <div className="mt-2 flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-[11px] font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">Goal area</label>
            <select value={area} onChange={(e) => setArea(e.target.value as GoalArea)} className="field-input mt-0 w-full">
              {GOAL_AREAS.map((a) => (
                <option key={a} value={a}>{GOAL_AREA_LABEL[a]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">Due date</label>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="field-input mt-0" />
          </div>
          <button onClick={add} disabled={busy || !title.trim()} className="btn-primary shrink-0">Add</button>
        </div>
      </div>

      {active.length === 0 && met.length === 0 && (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No goals set yet. Add one above.</p>
      )}

      {active.length > 0 && (
        <ul className="space-y-2">
          {active.map((goal) => {
            const flag = needsTimeFlag(goal);
            const dueToday = goal.due_date === today;
            const overdue = goal.due_date && goal.due_date < today;
            const expanded = expandedId === goal.id;
            return (
              <li
                key={goal.id}
                onClick={() => setExpandedId(expanded ? null : goal.id)}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  flag ? 'border-sparrow-gold/50 bg-sparrow-gold/5'
                  : dueToday ? 'border-sparrow-green/40 bg-sparrow-green/5'
                  : overdue ? 'border-priority-p1/30 bg-priority-p1/5'
                  : 'border-sparrow-rule/70 hover:border-sparrow-green/40'
                }`}
              >
                <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{goal.title}</p>
                <p className={`text-xs ${overdue && !flag ? 'text-priority-p1' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
                  {GOAL_AREA_LABEL[goal.area]}
                  {goal.due_date && ` · due ${goal.due_date}`}
                  {dueToday && ' · today'}
                </p>
                {flag && (
                  <p className="mt-1 text-xs font-medium text-sparrow-gold">
                    ⚑ Participant needs more time — consider adjusting the date
                  </p>
                )}
                {expanded && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-3 flex cursor-default flex-wrap items-center gap-2 border-t border-sparrow-rule/50 pt-3"
                  >
                    <button onClick={() => markMet(goal)} className="btn-primary text-xs">Mark met</button>
                    {extendingId === goal.id ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="date"
                          value={newDue}
                          onChange={(e) => setNewDue(e.target.value)}
                          className="field-input mt-0 w-36 text-xs"
                        />
                        <button onClick={() => extendDue(goal)} disabled={!newDue} className="btn-primary text-xs">Save</button>
                        <button onClick={() => setExtendingId(null)} className="btn-ghost text-xs">×</button>
                      </div>
                    ) : (
                      <button
                        onClick={() => { setExtendingId(goal.id); setNewDue(goal.due_date ?? ''); }}
                        className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green"
                      >
                        Adjust date
                      </button>
                    )}
                    <button onClick={() => remove(goal.id)} className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1">Delete</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {met.length > 0 && (
        <div>
          <span className="field-label text-sparrow-gray dark:text-sparrow-dark-gray">Completed goals</span>
          <ul className="mt-1 space-y-2">
            {met.map((goal) => (
              <li key={goal.id} className="flex items-start gap-2 rounded-xl border border-sparrow-rule/50 p-3 opacity-70">
                <div className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-sparrow-green text-white text-xs">✓</div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray line-through">{goal.title}</p>
                  <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{GOAL_AREA_LABEL[goal.area]}</p>
                </div>
                <button onClick={() => reopen(goal)} className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink">
                  Reopen
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── Program fee ──────────────────────────────────────────────────────
// Digitizes the Resident Services Coordinator's paper log: a running payment log (date, amount, method,
// comment). Deliberately no totals or balance-owed math — the Resident Services Coordinator wants a
// plain record, not calculations. Home/program-date fields live on General Info.
function ProgramFeeTab({
  family,
  payments,
  currentUserId,
  onChanged,
}: {
  family: Family;
  payments: ProgramFeePayment[];
  currentUserId: string;
  onChanged: () => void;
}) {
  const [paidDate, setPaidDate] = useState(localDate());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<ProgramFeeMethod>('cash');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const dollars = parseFloat(amount);
  const { missingMessage, validate, fieldClass, fieldError, clear, reset: resetFeeValidation } = useRequiredFields([
    { key: 'fee-date', label: 'Date', valid: !!paidDate },
    { key: 'fee-amount', label: 'Amount', valid: !isNaN(dollars) && dollars > 0 },
  ]);

  async function addPayment() {
    if (!validate()) return;
    setBusy(true);
    await addProgramFeePayment(
      {
        family_id: family.id,
        paid_date: paidDate,
        amount_cents: Math.round(dollars * 100),
        method,
        comment: comment.trim() || null,
      },
      currentUserId,
    );
    setAmount('');
    setComment('');
    setMethod('cash');
    setBusy(false);
    resetFeeValidation();
    onChanged();
  }

  async function remove(id: string) {
    await deleteProgramFeePayment(id);
    onChanged();
  }

  return (
    <div className="space-y-4">
      <span className="field-label">Log a payment</span>
      <div className="grid gap-2 sm:grid-cols-4">
        <div>
          <input
            id="fee-date"
            type="date"
            value={paidDate}
            onChange={(e) => { setPaidDate(e.target.value); clear('fee-date'); }}
            className={fieldClass('fee-date', 'field-input mt-0')}
          />
          {fieldError('fee-date') && <p className="mt-1 text-xs text-priority-p1">{fieldError('fee-date')}</p>}
        </div>
        <div>
          <input
            id="fee-amount"
            type="number"
            step="0.01"
            min="0"
            value={amount}
            onChange={(e) => { setAmount(e.target.value); clear('fee-amount'); }}
            placeholder="Amount"
            className={fieldClass('fee-amount', 'field-input mt-0')}
          />
          {fieldError('fee-amount') && <p className="mt-1 text-xs text-priority-p1">{fieldError('fee-amount')}</p>}
        </div>
        <select value={method} onChange={(e) => setMethod(e.target.value as ProgramFeeMethod)} className="field-input mt-0">
          {(Object.keys(PROGRAM_FEE_METHOD_LABEL) as ProgramFeeMethod[]).map((m) => (
            <option key={m} value={m}>{PROGRAM_FEE_METHOD_LABEL[m]}</option>
          ))}
        </select>
        <button onClick={addPayment} disabled={busy} className="btn-primary">
          Add
        </button>
      </div>
      <input
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Comment (optional)"
        className="field-input"
      />
      {missingMessage && <p className="text-sm text-priority-p1">{missingMessage}</p>}

      <span className="field-label">Payment history</span>
      {payments.length === 0 && <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No payments logged yet.</p>}

      <ul className="space-y-2">
        {payments.map((p) => (
          <li key={p.id} className="flex items-start justify-between gap-2 rounded-xl border border-sparrow-rule/70 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                {money(p.amount_cents)} · {dayLabel(p.paid_date)} · {PROGRAM_FEE_METHOD_LABEL[p.method]}
              </p>
              {p.comment && <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{p.comment}</p>}
              {p.author_name && <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Logged by {p.author_name}</p>}
            </div>
            <button onClick={() => remove(p.id)} className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1">
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Finance (Program Fee + Housing Savings + Perks, all in one place) ──
function FinanceTab({
  family,
  payments,
  vouchers,
  redemptions,
  housingSavingsMonths,
  perfectWeeks,
  currentUserId,
  onChanged,
}: {
  family: Family;
  payments: ProgramFeePayment[];
  vouchers: Voucher[];
  redemptions: Redemption[];
  housingSavingsMonths: HousingSavingsMonth[];
  perfectWeeks: LcpPerfectWeek[];
  currentUserId: string;
  onChanged: () => void;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="mb-2 font-serif text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Program Fee</h3>
        <ProgramFeeTab family={family} payments={payments} currentUserId={currentUserId} onChanged={onChanged} />
      </div>

      <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
        <HousingSavingsCard family={family} months={housingSavingsMonths} weeks={perfectWeeks} />
      </div>

      <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
        <h3 className="mb-2 font-serif text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Perks</h3>
        <RewardsTab family={family} vouchers={vouchers} redemptions={redemptions} currentUserId={currentUserId} onChanged={onChanged} />
      </div>
    </div>
  );
}

// ── Compliance ────────────────────────────────────────────────────────
function ComplianceTab({
  family,
  notes,
  currentUserId,
  onChanged,
}: {
  family: Family;
  notes: ComplianceNote[];
  currentUserId: string;
  onChanged: () => void;
}) {
  const [labelId, setLabelId] = useState<string | null>(null);
  const [whatHappened, setWhatHappened] = useState('');
  const [howHandled, setHowHandled] = useState('');
  const [followUpNeeded, setFollowUpNeeded] = useState(false);
  const [followUpNote, setFollowUpNote] = useState('');
  const [busy, setBusy] = useState(false);

  const {
    fieldClass: complianceFieldClass,
    fieldError: complianceFieldError,
    clear: clearComplianceField,
    validate: validateCompliance,
  } = useRequiredFields([
    { key: 'comp-label', label: 'Label', valid: !!labelId },
    { key: 'comp-what', label: 'What happened', valid: whatHappened.trim().length > 0 },
    { key: 'comp-how', label: 'How it was handled', valid: howHandled.trim().length > 0 },
  ]);

  async function save() {
    if (!validateCompliance() || !labelId) return;
    setBusy(true);
    await addComplianceNote(
      {
        family_id: family.id,
        label_id: labelId,
        what_happened: whatHappened.trim(),
        how_handled: howHandled.trim(),
        follow_up_needed: followUpNeeded,
        follow_up_note: followUpNeeded ? followUpNote.trim() || null : null,
      },
      currentUserId,
    );
    setLabelId(null);
    setWhatHappened('');
    setHowHandled('');
    setFollowUpNeeded(false);
    setFollowUpNote('');
    setBusy(false);
    onChanged();
  }

  async function resolve(noteId: string) {
    setBusy(true);
    await resolveComplianceFollowUp(noteId, currentUserId);
    setBusy(false);
    onChanged();
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Internal only. The log for compliance issues and program rules broken by the participant — men on the
        property, substance use, childcare requirements — so there's a clear record of what happened and how it
        was handled.
      </p>

      <ComplianceLabelPicker
        value={labelId}
        currentUserId={currentUserId}
        onChange={(id) => { setLabelId(id); clearComplianceField('comp-label'); }}
        required
        invalid={!!complianceFieldError('comp-label')}
      />
      {complianceFieldError('comp-label') && <p className="text-xs text-priority-p1">{complianceFieldError('comp-label')}</p>}

      <div>
        <span className="field-label field-label-required">What happened</span>
        <textarea
          value={whatHappened}
          onChange={(e) => { setWhatHappened(e.target.value); clearComplianceField('comp-what'); }}
          placeholder="e.g. Missed the scheduled drug test on Tuesday, no notice given."
          rows={2}
          className={complianceFieldClass('comp-what', 'field-input mt-1')}
        />
        {complianceFieldError('comp-what') && <p className="mt-1 text-xs text-priority-p1">{complianceFieldError('comp-what')}</p>}
      </div>

      <div>
        <span className="field-label field-label-required">How it was handled</span>
        <textarea
          value={howHandled}
          onChange={(e) => { setHowHandled(e.target.value); clearComplianceField('comp-how'); }}
          placeholder="e.g. Met with her Wednesday, rescheduled for Friday, told her a second miss means a written warning per the handbook."
          rows={2}
          className={complianceFieldClass('comp-how', 'field-input mt-1')}
        />
        {complianceFieldError('comp-how') && <p className="mt-1 text-xs text-priority-p1">{complianceFieldError('comp-how')}</p>}
      </div>

      <div>
        <span className="field-label">Follow-up needed?</span>
        <div className="mt-1 flex gap-2">
          <button
            onClick={() => setFollowUpNeeded(true)}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              followUpNeeded ? 'bg-sparrow-gold text-white' : 'bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray'
            }`}
          >
            Yes
          </button>
          <button
            onClick={() => setFollowUpNeeded(false)}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              !followUpNeeded ? 'bg-sparrow-green text-white' : 'bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray'
            }`}
          >
            No
          </button>
        </div>
        {followUpNeeded && (
          <input
            value={followUpNote}
            onChange={(e) => setFollowUpNote(e.target.value)}
            placeholder="e.g. Confirm Friday's test actually happened."
            className="field-input mt-2"
          />
        )}
      </div>

      <button onClick={save} disabled={busy} className="btn-primary">
        Save note
      </button>

      {notes.length === 0 && <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No compliance notes yet.</p>}

      <ul className="space-y-2">
        {notes.map((n) => (
          <li key={n.id} className="rounded-xl border border-sparrow-rule/70 p-3">
            <div className="flex items-center gap-2">
              {n.label_name && <LabelPill label={n.label_name} color={n.label_color ?? 'blue'} />}
              {n.follow_up_needed ? (
                <span className="rounded-full bg-sparrow-cream dark:bg-sparrow-gold/15 px-2 py-0.5 text-[11px] font-bold text-sparrow-gold">
                  ⚑ Needs follow-up
                </span>
              ) : n.follow_up_resolved_at ? (
                <span className="rounded-full bg-sparrow-sage dark:bg-sparrow-green/15 px-2 py-0.5 text-[11px] font-bold text-sparrow-green dark:text-sparrow-dark-green">
                  ✓ Resolved {dayLabel(n.follow_up_resolved_at)}
                  {n.follow_up_resolved_by_name ? ` by ${n.follow_up_resolved_by_name}` : ''}
                </span>
              ) : null}
              <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{dayLabel(n.created_at)}</span>
            </div>
            <p className="mt-1.5 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              <span className="font-semibold">What happened:</span> {n.what_happened}
            </p>
            <p className="mt-1 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              <span className="font-semibold">Handled:</span> {n.how_handled}
            </p>
            {n.follow_up_note && (
              <p className="mt-1 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                <span className="font-semibold">Follow-up:</span> {n.follow_up_note}
              </p>
            )}
            {n.author_name && <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Logged by {n.author_name}</p>}
            {n.follow_up_needed && (
              <button onClick={() => resolve(n.id)} disabled={busy} className="mt-2 text-xs font-semibold text-sparrow-green dark:text-sparrow-dark-green">
                Mark follow-up resolved
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── General info ─────────────────────────────────────────────────────
// A single view/edit toggle for the whole tab — opens read-only (this is
// saved, settled information) with one Edit button, not a form staff could
// accidentally change. Household (who this family actually is) comes first;
// program timeline, home unit/TOC link, and fee status follow. The parent
// FamilyDetailPanel renders this with key={family.id} so switching families
// always remounts fresh instead of carrying over stale local state.
function GeneralInfoTab({
  family,
  tocSpaces,
  householdAdult,
  feePayments,
  initialLoadDone,
  onChanged,
}: {
  family: Family;
  tocSpaces: TocSpaceSlim[];
  householdAdult: HouseholdAdult | null;
  feePayments: ProgramFeePayment[];
  initialLoadDone: boolean;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  // Whether an adult is on file isn't known until the fetch in the parent
  // resolves -- deciding view-vs-edit any earlier than that means judging it
  // off householdAdult's placeholder `null`, which looks identical to "no
  // adult exists" and wrongly lands on a blank edit form. Runs once per
  // family (this component remounts on family switch via its `key` prop).
  const [modeDecided, setModeDecided] = useState(false);
  useEffect(() => {
    if (initialLoadDone && !modeDecided) {
      setMode(householdAdult ? 'view' : 'edit');
      setModeDecided(true);
    }
  }, [initialLoadDone, modeDecided, householdAdult]);
  const [moveInRequest, setMoveInRequest] = useState<LcpMoveInRequest | null>(null);
  // null = migration 0246 not run yet -> the checkbox stays hidden.
  const [excludedFromImpact, setExcludedFromImpact] = useState<boolean | null>(null);

  const reloadRequest = useCallback(async () => {
    setMoveInRequest(await fetchMoveInRequestForFamily(family.id));
  }, [family.id]);

  const reloadExcluded = useCallback(async () => {
    setExcludedFromImpact(await fetchFamilyExcludedFromImpact(family.id));
  }, [family.id]);

  useEffect(() => {
    void reloadRequest();
    void reloadExcluded();
  }, [reloadRequest, reloadExcluded]);

  // If not yet linked to a Twin Oaks resident record, this creates (or leaves
  // alone) a pending review request for TOC staff — it never writes into
  // tenants/household_members directly. If TOC staff already approved a link,
  // this instead pushes the LCP-owned fields into the existing records. Safe
  // to call any time — it no-ops quietly if there's nothing to do yet.
  async function attemptSync() {
    await requestOrSyncLcpToc(family.id);
    await reloadRequest();
  }

  return mode === 'view' ? (
    <GeneralInfoView
      family={family}
      tocSpaces={tocSpaces}
      adult={householdAdult}
      feePayments={feePayments}
      moveInRequest={moveInRequest}
      excludedFromImpact={excludedFromImpact}
      onEdit={() => setMode('edit')}
    />
  ) : (
    <GeneralInfoEdit
      family={family}
      tocSpaces={tocSpaces}
      adult={householdAdult}
      feePayments={feePayments}
      excludedFromImpact={excludedFromImpact}
      onDone={async () => {
        await onChanged();
        await attemptSync();
        await reloadExcluded();
        setMode('view');
      }}
      onCancel={() => setMode('view')}
    />
  );
}

function SyncStatus({ family, moveInRequest }: { family: Family; moveInRequest: LcpMoveInRequest | null }) {
  if (family.toc_tenant_id) {
    return (
      <div className="mt-2 rounded-lg bg-sparrow-green/10 px-3 py-2 text-xs text-sparrow-green dark:text-sparrow-dark-green">
        ✓ Linked to Twin Oaks residents{family.toc_synced_at ? ` — last synced ${dayLabel(family.toc_synced_at)}` : ''}
      </div>
    );
  }
  if (moveInRequest?.status === 'needs_info') {
    return (
      <div className="mt-2 rounded-lg bg-sparrow-gold/15 px-3 py-2 text-xs">
        <p className="font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">⚑ Twin Oaks staff have a question:</p>
        <p className="mt-0.5 text-sparrow-ink dark:text-sparrow-dark-ink">{moveInRequest.notes || '(no note left)'}</p>
        <p className="mt-1 text-sparrow-gray dark:text-sparrow-dark-gray">Reply via chat or a task, then update this family's info here.</p>
      </div>
    );
  }
  if (moveInRequest?.status === 'pending') {
    return (
      <div className="mt-2 rounded-lg bg-sparrow-gold/15 px-3 py-2 text-xs font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
        ✓ Move-in request sent to Twin Oaks — waiting on their review.
      </div>
    );
  }
  return (
    <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Set a home unit and a move-in date to send Twin Oaks a move-in request.</p>
  );
}

function localIsoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * "Family moved out" — tells Twin Oaks staff the family's lot is empty
 * (migration 0241). Twin Oaks staff approve it from a banner in their room,
 * which archives the resident + household and marks the lot vacant, same as
 * their own "Moved out" button. Only shows for families linked to a Twin
 * Oaks resident record.
 */
function TocMoveOutBox({ family }: { family: Family }) {
  const [residency, setResidency] = useState<LcpTocResidency | null>(null);
  const [pending, setPending] = useState<LcpMoveOutRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(localIsoToday);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!family.toc_tenant_id) return;
    try {
      const [r, p] = await Promise.all([
        fetchTocResidency(family.id),
        fetchPendingMoveOutRequestForFamily(family.id),
      ]);
      setResidency(r);
      setPending(p);
    } catch { /* non-fatal — box just stays hidden */ }
  }, [family.id, family.toc_tenant_id]);

  useEffect(() => { void reload(); }, [reload]);

  if (!family.toc_tenant_id || !residency) return null;
  const lot = residency.space_label ? `lot ${residency.space_label}` : 'their lot';

  if (residency.tenant_status === 'moved_out' || residency.tenant_status === 'evicted') {
    return (
      <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Moved out of Twin Oaks {lot}{residency.move_out_date ? ` on ${dayLabel(residency.move_out_date)}` : ''}.
      </p>
    );
  }

  async function send() {
    if (!date) return;
    setBusy(true);
    setErr(null);
    try {
      await requestLcpTocMoveOut(family.id, date);
      setOpen(false);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!pending) return;
    setBusy(true);
    setErr(null);
    try {
      await cancelMoveOutRequest(pending.id);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not cancel.');
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sparrow-gold/15 px-3 py-2 text-xs">
        <span className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
          ✓ Move-out sent to Twin Oaks (moved out {dayLabel(pending.move_out_date)}) — waiting on their approval.
        </span>
        <button onClick={cancel} disabled={busy} className="text-sparrow-gray dark:text-sparrow-dark-gray hover:underline">
          Cancel
        </button>
        {err && <p className="w-full text-priority-p1">{err}</p>}
      </div>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => { setDate(localIsoToday()); setOpen(true); }}
        className="btn-ghost mt-2 border border-sparrow-rule dark:border-sparrow-dark-border text-xs"
      >
        Family moved out
      </button>
    );
  }

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3 text-sm">
      <p className="text-sparrow-ink dark:text-sparrow-dark-ink">
        Tell Twin Oaks staff {familyDisplayName(family)} has moved out of {lot}. Once they approve, the lot shows as
        vacant and the household moves to their Archive.
      </p>
      <label className="field-label field-label-required" htmlFor={`moveout-${family.id}`}>Move-out date</label>
      <input
        id={`moveout-${family.id}`}
        type="date"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        className="field-input mt-0"
      />
      <div className="flex flex-wrap gap-2">
        <button onClick={send} disabled={busy || !date} className="btn-primary">
          {busy ? 'Sending…' : 'Send to Twin Oaks'}
        </button>
        <button onClick={() => setOpen(false)} disabled={busy} className="btn-ghost">Cancel</button>
      </div>
      {err && <p className="text-xs text-priority-p1">{err}</p>}
    </div>
  );
}

function GeneralInfoView({
  family,
  tocSpaces,
  adult,
  feePayments,
  moveInRequest,
  excludedFromImpact,
  onEdit,
}: {
  family: Family;
  tocSpaces: TocSpaceSlim[];
  adult: HouseholdAdult | null;
  feePayments: ProgramFeePayment[];
  moveInRequest: LcpMoveInRequest | null;
  excludedFromImpact: boolean | null;
  onEdit: () => void;
}) {
  const space = tocSpaces.find((s) => s.id === family.toc_space_id) ?? null;
  const overdue = isFeeOverdue(family.move_in_date, family.status, feePayments.map((p) => p.paid_date));

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Saved information</span>
        <button onClick={onEdit} className="btn-primary">
          Edit
        </button>
      </div>

      <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-4">
        <span className="field-label">Mother</span>
        {adult ? (
          <div className="mt-1">
            <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
              {adult.full_name}
              {adult.date_of_birth && ` (${ageFromDob(adult.date_of_birth)})`}
              {adult.date_of_birth && ` · DOB: ${dobLabel(adult.date_of_birth)}`}
            </p>
            <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{adult.phone}</p>
          </div>
        ) : (
          <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No adult on file.</p>
        )}
        {family.login_email && (
          <p className="break-all text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{family.login_email}</p>
        )}
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Children's names, birthdays, and childcare info now live on the Children tab.</p>

        <div className="mt-3">
          <span className="text-xs font-medium uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Emergency contact</span>
          <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink whitespace-pre-wrap">{family.emergency_contact_notes || '—'}</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
          <span className="field-label">Onboarding start</span>
          <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
            {dayLabel(family.onboarding_start_date ?? family.created_at)}
            {family.onboarding_start_date && (
              <span className="ml-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">(set by staff)</span>
            )}
          </p>
        </div>
        <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
          <span className="field-label">Program end date</span>
          <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{family.program_end_date ? dayLabel(family.program_end_date) : 'Not set yet'}</p>
        </div>
      </div>

      {/* Move-in date and home unit sit together: Twin Oaks only hears about a
          move-in once both are set. */}
      <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <span className="field-label">Move-in date</span>
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{family.move_in_date ? dayLabel(family.move_in_date) : 'Not set yet'}</p>
          </div>
          <div>
            <span className="field-label">Home unit</span>
            <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              {space ? `Unit ${space.label}${space.designation_label ? ` | ${space.designation_label}` : ''}` : 'Not assigned yet'}
            </p>
            {space && (
              <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                {[space.street_number, space.street_name].filter(Boolean).join(' ') || 'No address on file'}
              </p>
            )}
          </div>
        </div>
        <SyncStatus family={family} moveInRequest={moveInRequest} />
        <TocMoveOutBox family={family} />
      </div>

      {excludedFromImpact && (
        <p className="rounded-lg bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-3 py-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Not counted in impact numbers.
        </p>
      )}

      <div className={`flex items-center justify-between rounded-xl px-4 py-3 ${overdue ? 'bg-priority-p1/10' : 'bg-sparrow-green/10'}`}>
        <span className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">Program fee status</span>
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${overdue ? 'bg-priority-p1/20 text-priority-p1' : 'bg-sparrow-green/20 text-sparrow-green dark:text-sparrow-dark-green'}`}>
          {overdue ? 'Overdue' : 'Current'}
        </span>
      </div>
    </div>
  );
}

function GeneralInfoEdit({
  family,
  tocSpaces,
  adult,
  feePayments,
  excludedFromImpact,
  onDone,
  onCancel,
}: {
  family: Family;
  tocSpaces: TocSpaceSlim[];
  adult: HouseholdAdult | null;
  feePayments: ProgramFeePayment[];
  excludedFromImpact: boolean | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [adultName, setAdultName] = useState(adult?.full_name ?? '');
  const [adultPhone, setAdultPhone] = useState(adult?.phone ?? '');
  const [adultDob, setAdultDob] = useState(adult?.date_of_birth ?? '');
  const [emergencyContact, setEmergencyContact] = useState(family.emergency_contact_notes ?? '');
  const [onboardingStartDate, setOnboardingStartDate] = useState(family.onboarding_start_date ?? toLocalDate(family.created_at));
  const [moveInDate, setMoveInDate] = useState(family.move_in_date ?? '');
  const [programEndDate, setProgramEndDate] = useState(family.program_end_date ?? '');
  const [spaceId, setSpaceId] = useState(family.toc_space_id ?? '');
  const [excluded, setExcluded] = useState(excludedFromImpact ?? false);
  const [busy, setBusy] = useState(false);
  const [moveInError, setMoveInError] = useState<string | null>(null);
  const overdue = isFeeOverdue(family.move_in_date, family.status, feePayments.map((p) => p.paid_date));

  async function save() {
    // Twin Oaks only gets the move-in once BOTH are set, so they're required
    // together. Only checked when one of them is being changed, so an older
    // record never blocks an unrelated edit.
    const moveInChanged = moveInDate !== (family.move_in_date ?? '') || spaceId !== (family.toc_space_id ?? '');
    if (moveInChanged && moveInDate && !spaceId) {
      setMoveInError('Select Home Unit to submit.');
      return;
    }
    if (moveInChanged && spaceId && !moveInDate) {
      setMoveInError('Select Move-in Date to submit.');
      return;
    }
    setMoveInError(null);
    setBusy(true);
    try {
      if (adultName.trim() || adultPhone.trim() || adultDob) {
        await saveHouseholdAdult(family.id, { full_name: adultName, phone: adultPhone, date_of_birth: adultDob || null });
      }

      const patch: Partial<{
        emergency_contact_notes: string | null;
        move_in_date: string | null;
        toc_space_id: string | null;
        onboarding_start_date: string | null;
        program_end_date: string | null;
      }> = {};
      if (emergencyContact !== (family.emergency_contact_notes ?? '')) patch.emergency_contact_notes = emergencyContact.trim() || null;
      if (moveInDate !== (family.move_in_date ?? '')) patch.move_in_date = moveInDate || null;
      if (spaceId !== (family.toc_space_id ?? '')) patch.toc_space_id = spaceId || null;
      // Defaults to created_at's date in the field above, so "unchanged" means it still
      // matches whichever of onboarding_start_date/created_at was showing -- an empty
      // field means "clear the override, go back to showing created_at" (null), not
      // literally blank.
      const onboardingDefault = family.onboarding_start_date ?? toLocalDate(family.created_at);
      if (onboardingStartDate !== onboardingDefault) patch.onboarding_start_date = onboardingStartDate || null;
      if (programEndDate !== (family.program_end_date ?? '')) patch.program_end_date = programEndDate || null;
      if (Object.keys(patch).length > 0) await updateFamily(family.id, patch);
      if (excludedFromImpact !== null && excluded !== excludedFromImpact) {
        await setFamilyExcludedFromImpact(family.id, excluded);
      }

      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-4">
        <span className="field-label">Mother</span>

        <div className="mt-2 space-y-2">
          <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <label htmlFor="mother-name" className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Name
            </label>
            <input
              id="mother-name"
              value={adultName}
              onChange={(e) => setAdultName(e.target.value)}
              placeholder="Full name"
              className="field-input mt-0 max-w-xs"
            />
          </div>
          <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <label htmlFor="mother-phone" className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Phone
            </label>
            <input
              id="mother-phone"
              value={adultPhone}
              onChange={(e) => setAdultPhone(e.target.value)}
              placeholder="(555) 555-5555"
              className="field-input mt-0 max-w-[10rem]"
            />
          </div>
          <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <label htmlFor="mother-dob" className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Birthday
            </label>
            <input
              id="mother-dob"
              type="date"
              value={adultDob}
              onChange={(e) => setAdultDob(e.target.value)}
              className="field-input mt-0 max-w-[10rem]"
            />
          </div>
          <div className="grid grid-cols-[5rem_1fr] items-baseline gap-2">
            <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Email</span>
            <div className="min-w-0">
              <p className="break-all text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{family.login_email || '—'}</p>
              <p className="text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">Her portal sign-in. To change it, ask an admin.</p>
            </div>
          </div>
          <p className="pt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Children's names, birthdays, and childcare info now live on the Children tab.</p>
        </div>

        <div className="mt-4">
          <span className="field-label">Emergency contact</span>
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Write as much as this family needs — one contact for everyone, a separate contact per
            person, several contacts, whatever fits.
          </p>
          <textarea
            value={emergencyContact}
            onChange={(e) => setEmergencyContact(e.target.value)}
            rows={4}
            className="field-input"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
          <span className="field-label">Onboarding start</span>
          <input
            type="date"
            value={onboardingStartDate}
            onChange={(e) => setOnboardingStartDate(e.target.value)}
            className="mt-0.5 w-full rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-1 text-sm"
          />
          <p className="mt-1 text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
            Defaults to when this profile was created — override only if she actually joined LCP earlier (or later) than that.
          </p>
        </div>
        <div className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-3">
          <span className="field-label">Program end date</span>
          <input
            type="date"
            value={programEndDate}
            onChange={(e) => setProgramEndDate(e.target.value)}
            className="mt-0.5 w-full rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-1 text-sm"
          />
          <p className="mt-1 text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
            Normally set automatically when a family graduates or leaves — override only if that's wrong (e.g. she left before this system existed).
          </p>
        </div>
      </div>

      {/* Move-in date and home unit together -- Twin Oaks needs both. */}
      <div className={`rounded-xl border p-4 ${moveInError ? 'border-priority-p1' : 'border-sparrow-rule dark:border-sparrow-dark-border'}`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`move-in-${family.id}`} className="field-label">Move-in date</label>
            <input
              id={`move-in-${family.id}`}
              type="date"
              value={moveInDate}
              onChange={(e) => { setMoveInDate(e.target.value); setMoveInError(null); }}
              className="field-input mt-0.5"
            />
          </div>
          <div>
            <label htmlFor={`home-unit-${family.id}`} className="field-label">Home unit</label>
            <select
              id={`home-unit-${family.id}`}
              value={spaceId}
              onChange={(e) => { setSpaceId(e.target.value); setMoveInError(null); }}
              className="field-input mt-0.5"
            >
              <option value="">Not assigned yet</option>
              {tocSpaces.map((s) => (
                <option key={s.id} value={s.id}>
                  Unit {s.label}{s.designation_label ? ` | ${s.designation_label}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
        {moveInError && <p className="mt-2 text-sm font-medium text-priority-p1" role="alert">{moveInError}</p>}
      </div>

      {excludedFromImpact !== null && (
        <label className="flex items-center gap-2 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
          <input type="checkbox" checked={excluded} onChange={(e) => setExcluded(e.target.checked)} />
          Not counted in impact numbers
        </label>
      )}

      <div className={`flex items-center justify-between rounded-xl px-4 py-3 ${overdue ? 'bg-priority-p1/10' : 'bg-sparrow-green/10'}`}>
        <span className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">Program fee status</span>
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${overdue ? 'bg-priority-p1/20 text-priority-p1' : 'bg-sparrow-green/20 text-sparrow-green dark:text-sparrow-dark-green'}`}>
          {overdue ? 'Overdue' : 'Current'}
        </span>
      </div>

      <div className="flex gap-2">
        <button onClick={save} disabled={busy} className="btn-primary">
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button onClick={onCancel} disabled={busy} className="btn-ghost">
          Cancel
        </button>
      </div>
    </div>
  );
}

// ── Children ─────────────────────────────────────────────────────────
// Childcare info from the signed Childcare Waiver/Release form. Kept off
// General Info and off the Twin Oaks sync (see migration 0148) -- this is
// staff-only, LCP-specific info for whoever's actually supervising the kids.
function ChildrenTab({
  familyId,
  kids,
  onChanged,
}: {
  familyId: string;
  kids: HouseholdChild[];
  onChanged: () => void;
}) {
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);

  async function afterSave() {
    setEditingId(null);
    onChanged();
    await requestOrSyncLcpToc(familyId);
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        From the signed Childcare Waiver/Release form. Staff-only — never shown on the participant portal.
      </p>

      {kids.length === 0 && editingId !== 'new' && (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No children on file yet.</p>
      )}

      <div className="space-y-3">
        {kids.map((child) =>
          editingId === child.id ? (
            <ChildEditCard
              key={child.id}
              familyId={familyId}
              child={child}
              onDone={afterSave}
              onCancel={() => setEditingId(null)}
            />
          ) : (
            <ChildViewCard key={child.id} child={child} onEdit={() => setEditingId(child.id)} />
          ),
        )}
      </div>

      {editingId === 'new' ? (
        <ChildEditCard familyId={familyId} onDone={afterSave} onCancel={() => setEditingId(null)} />
      ) : (
        <button onClick={() => setEditingId('new')} className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">
          + Add child
        </button>
      )}
    </div>
  );
}

function ChildViewCard({ child, onEdit }: { child: HouseholdChild; onEdit: () => void }) {
  const fields: [string, string | null][] = [
    ['Allergies (non-food)', child.allergies_general],
    ['Food allergies / dietary restrictions', child.allergies_food],
    ['Physical/sensory limitations', child.physical_limitations],
    ['Mental/behavioral', child.mental_behavioral],
    ['Other special instructions', child.special_instructions],
  ];
  const filled = fields.filter(([, v]) => v);

  return (
    <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{child.full_name}</p>
          {child.date_of_birth && (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              🎂 {dayLabel(child.date_of_birth)} · Age {ageFromDob(child.date_of_birth)}
            </p>
          )}
        </div>
        <button onClick={onEdit} className="shrink-0 text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">
          Edit
        </button>
      </div>
      {filled.length > 0 ? (
        <dl className="mt-3 space-y-1.5">
          {filled.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs font-medium uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">{label}</dt>
              <dd className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">No allergies or special instructions on file.</p>
      )}
    </div>
  );
}

function ChildEditCard({
  familyId,
  child,
  onDone,
  onCancel,
}: {
  familyId: string;
  child?: HouseholdChild;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [fullName, setFullName] = useState(child?.full_name ?? '');
  const [dob, setDob] = useState(child?.date_of_birth ?? '');
  const [allergiesGeneral, setAllergiesGeneral] = useState(child?.allergies_general ?? '');
  const [allergiesFood, setAllergiesFood] = useState(child?.allergies_food ?? '');
  const [physicalLimitations, setPhysicalLimitations] = useState(child?.physical_limitations ?? '');
  const [mentalBehavioral, setMentalBehavioral] = useState(child?.mental_behavioral ?? '');
  const [specialInstructions, setSpecialInstructions] = useState(child?.special_instructions ?? '');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Birthday is required: the LCP Impact Report uses it to decide which
  // report year a child (e.g. a baby born mid-program) starts counting in.
  const { validate, fieldClass, fieldError, clear } = useRequiredFields([
    { key: 'child-name', label: 'Full name', valid: fullName.trim().length > 0 },
    { key: 'child-dob', label: 'Birthday', valid: !!dob },
  ]);

  async function save() {
    if (!validate()) return;
    setBusy(true);
    const payload: ChildInput = {
      full_name: fullName,
      date_of_birth: dob || null,
      allergies_general: allergiesGeneral || null,
      allergies_food: allergiesFood || null,
      physical_limitations: physicalLimitations || null,
      mental_behavioral: mentalBehavioral || null,
      special_instructions: specialInstructions || null,
    };
    if (child) await updateHouseholdChild(child.id, payload);
    else await addHouseholdChild(familyId, payload);
    setBusy(false);
    onDone();
  }

  async function remove() {
    if (!child) return;
    setBusy(true);
    await deleteHouseholdChild(child.id);
    setBusy(false);
    onDone();
  }

  return (
    <div className="space-y-3 rounded-xl border border-sparrow-green/40 dark:border-sparrow-dark-green/40 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <span className="field-label">Full name *</span>
          <input
            id="child-name"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              clear('child-name');
            }}
            placeholder="Full name"
            className={fieldClass('child-name')}
          />
          {fieldError('child-name') && <p className="mt-1 text-xs text-priority-p1">{fieldError('child-name')}</p>}
        </div>
        <div>
          <span className="field-label">Birthday *</span>
          <input
            id="child-dob"
            type="date"
            value={dob}
            onChange={(e) => {
              setDob(e.target.value);
              clear('child-dob');
            }}
            className={fieldClass('child-dob')}
          />
          {fieldError('child-dob') && <p className="mt-1 text-xs text-priority-p1">{fieldError('child-dob')}</p>}
        </div>
      </div>
      <div>
        <span className="field-label">Allergies (non-food — bee stings, medications, etc.)</span>
        <input
          value={allergiesGeneral}
          onChange={(e) => setAllergiesGeneral(e.target.value)}
          placeholder="None on file"
          className="field-input"
        />
      </div>
      <div>
        <span className="field-label">Food allergies / dietary restrictions</span>
        <input
          value={allergiesFood}
          onChange={(e) => setAllergiesFood(e.target.value)}
          placeholder="None on file"
          className="field-input"
        />
      </div>
      <div>
        <span className="field-label">Physical/sensory limitations (hearing, sight, mobility, etc.)</span>
        <input
          value={physicalLimitations}
          onChange={(e) => setPhysicalLimitations(e.target.value)}
          placeholder="None on file"
          className="field-input"
        />
      </div>
      <div>
        <span className="field-label">Mental/behavioral</span>
        <input
          value={mentalBehavioral}
          onChange={(e) => setMentalBehavioral(e.target.value)}
          placeholder="None on file"
          className="field-input"
        />
      </div>
      <div>
        <span className="field-label">Other special instructions</span>
        <textarea
          value={specialInstructions}
          onChange={(e) => setSpecialInstructions(e.target.value)}
          rows={2}
          placeholder="Anything else staff or a childcare volunteer should know"
          className="field-input"
        />
      </div>

      <div className="flex items-center justify-between pt-1">
        <div className="flex gap-2">
          <button onClick={save} disabled={busy} className="btn-primary">
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button onClick={onCancel} disabled={busy} className="btn-ghost">
            Cancel
          </button>
        </div>
        {child &&
          (confirmDelete ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-sparrow-gray dark:text-sparrow-dark-gray">Remove {child.full_name}?</span>
              <button onClick={remove} disabled={busy} className="font-medium text-priority-p1">
                Yes, remove
              </button>
              <button onClick={() => setConfirmDelete(false)} disabled={busy} className="text-sparrow-gray dark:text-sparrow-dark-gray">
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              disabled={busy}
              className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1"
            >
              Remove child
            </button>
          ))}
      </div>
    </div>
  );
}

// ── Homework ─────────────────────────────────────────────────────────
function HomeworkTab({
  family,
  homework,
  sessions,
  currentUserId,
  onChanged,
}: {
  family: Family;
  homework: Homework[];
  sessions: CurriculumSession[];
  currentUserId: string;
  onChanged: () => void;
}) {
  const [title, setTitle] = useState('');
  const [area, setArea] = useState<HomeworkArea>('general');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [extendingId, setExtendingId] = useState<string | null>(null);
  const [newDue, setNewDue] = useState('');

  async function add() {
    if (!title.trim()) return;
    setBusy(true);
    await assignHomework(
      {
        family_id: family.id,
        session_id: family.current_session_number
          ? sessions.find((s) => s.session_number === family.current_session_number)?.id ?? null
          : null,
        session_type: 'ad_hoc',
        area,
        title: title.trim(),
        description: null,
        due_date: due || null,
      },
      currentUserId,
    );
    setTitle('');
    setDue('');
    setArea('general');
    setBusy(false);
    onChanged();
  }

  async function toggle(hw: Homework) {
    await setHomeworkStatus(hw.id, hw.status === 'complete' ? 'assigned' : 'complete');
    onChanged();
  }
  async function remove(id: string) {
    await deleteHomework(id);
    onChanged();
  }
  async function extendDue(hw: Homework) {
    if (!newDue) return;
    await updateHomework(hw.id, { due_date: newDue });
    setExtendingId(null);
    setNewDue('');
    onChanged();
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
        <span className="field-label">Assign homework</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What should they do this week?"
          className="field-input"
        />
        <div className="mt-2 flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-[11px] font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">Homework area</label>
            <select value={area} onChange={(e) => setArea(e.target.value as HomeworkArea)} className="field-input mt-0 w-full">
              {HOMEWORK_AREAS.map((a) => (
                <option key={a} value={a}>
                  {AREA_LABEL[a]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">Due date</label>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="field-input mt-0" />
          </div>
          <button onClick={add} disabled={busy || !title.trim()} className="btn-primary shrink-0">
            Add
          </button>
        </div>
      </div>

      <ul className="space-y-2">
        {homework.length === 0 && <li className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No homework assigned.</li>}
        {homework.map((hw) => (
          <li key={hw.id} className={`flex items-start gap-2 rounded-xl border p-3 ${
            hw.status !== 'complete' && isOverdue(hw.due_date)
              ? 'border-priority-p1/30 bg-priority-p1/5'
              : 'border-sparrow-rule/70'
          }`}>
            <button
              onClick={() => toggle(hw)}
              className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 text-white ${
                hw.status === 'complete' ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green' : 'border-sparrow-rule dark:border-sparrow-dark-border'
              }`}
              aria-label="Toggle complete"
            >
              {hw.status === 'complete' && '✓'}
            </button>
            <div className="min-w-0 flex-1">
              <p className={`text-sm ${hw.status === 'complete' ? 'text-sparrow-gray dark:text-sparrow-dark-gray line-through' : 'text-sparrow-ink dark:text-sparrow-dark-ink'}`}>
                {hw.title}
              </p>
              <p className={`text-xs ${hw.status !== 'complete' && isOverdue(hw.due_date) ? 'text-priority-p1' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
                {AREA_LABEL[hw.area]} · {dueLabel(hw.due_date)}
                {hw.status === 'submitted' && ' · submitted online'}
              </p>
              {extendingId === hw.id && (
                <div className="mt-2 flex items-center gap-1">
                  <input
                    type="date"
                    value={newDue}
                    onChange={(e) => setNewDue(e.target.value)}
                    className="field-input mt-0 w-36 text-xs"
                  />
                  <button onClick={() => extendDue(hw)} disabled={!newDue} className="btn-primary text-xs">Save</button>
                  <button onClick={() => setExtendingId(null)} className="btn-ghost text-xs">×</button>
                </div>
              )}
            </div>
            {extendingId !== hw.id && (
              <button
                onClick={() => { setExtendingId(hw.id); setNewDue(hw.due_date ?? ''); }}
                className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green"
              >
                Adjust date
              </button>
            )}
            <button onClick={() => remove(hw.id)} className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1">
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Notes ────────────────────────────────────────────────────────────
function NotesTab({
  family,
  notes,
  goals,
  currentUserId,
  onChanged,
  readOnly,
}: {
  family: Family;
  notes: StaffNoteWithSession[];
  goals: Goal[];
  currentUserId: string;
  onChanged: () => void;
  readOnly?: boolean;
}) {
  // "Goals set this session" (2026-12-20): goals live on the Goals tab, but
  // staff look back through notes, so each goal also shows once under the
  // notes of the session it was set at: the latest session on or before the
  // day it was added, within 6 days. Shown under that session's top note.
  const { goalsForNote } = useMemo(() => {
    const sessionDate = new Map<string, string>();
    const topNoteOfSession = new Map<string, string>();
    for (const n of notes) {
      if (!n.session_log_id || !n.session_log_date) continue;
      sessionDate.set(n.session_log_id, n.session_log_date.slice(0, 10));
      if (!topNoteOfSession.has(n.session_log_id)) topNoteOfSession.set(n.session_log_id, n.id);
    }
    const dayMs = 86_400_000;
    const out: Record<string, Goal[]> = {};
    for (const g of goals) {
      const added = localDateOf(new Date(g.created_at));
      let best: { id: string; date: string } | null = null;
      for (const [id, date] of sessionDate) {
        if (date > added) continue;
        if ((Date.parse(`${added}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / dayMs > 6) continue;
        if (!best || date > best.date) best = { id, date };
      }
      if (!best) continue;
      const noteId = topNoteOfSession.get(best.id)!;
      (out[noteId] ??= []).push(g);
    }
    return { goalsForNote: out };
  }, [notes, goals]);

  const [body, setBody] = useState('');
  const [composerKey, setComposerKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [saving, setSaving] = useState(false);

  async function add() {
    if (!body.trim()) return;
    setBusy(true);
    await addStaffNote(family.id, body.trim(), currentUserId);
    setBody('');
    setComposerKey((k) => k + 1); // RichTextField is uncontrolled -- force a remount to actually clear it
    setBusy(false);
    onChanged();
  }

  async function saveEdit(id: string) {
    if (!editBody.trim()) return;
    setSaving(true);
    await updateStaffNote(id, editBody.trim());
    setEditingId(null);
    setSaving(false);
    onChanged();
  }

  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-2 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">
        🔒 Internal — never visible to the family or to non-LCP staff.
      </p>
      {readOnly && (
        <p className="rounded-lg bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-3 py-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Read-only view of past notes. To continue a note you're mid-writing tonight, go back to the session
          log and use its own note box for {familyDisplayName(family)} — not this screen.
        </p>
      )}
      {!readOnly && (
        <div>
          <RichTextField
            key={composerKey}
            initialValue={body}
            onChange={setBody}
            toolbar
            minHeightRem={4}
            placeholder="Add a note for the LCP team…"
          />
          <button onClick={add} disabled={busy || !body.trim()} className="btn-primary mt-2">
            Add note
          </button>
        </div>
      )}
      <ul className="space-y-2">
        {notes.length === 0 && <li className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No notes yet.</li>}
        {notes.map((n) => (
          <li key={n.id} className="rounded-xl border border-sparrow-rule/70 p-3">
            {editingId === n.id ? (
              <div className="space-y-2">
                <RichTextField
                  initialValue={editBody}
                  onChange={setEditBody}
                  toolbar
                  minHeightRem={4}
                />
                <div className="flex gap-2">
                  <button
                    onClick={() => saveEdit(n.id)}
                    disabled={saving || !editBody.trim()}
                    className="btn-primary text-xs"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingId(null)}
                    disabled={saving}
                    className="btn-ghost text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <RichOrPlainView text={n.body} />
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                    {n.updated_at && n.updated_at !== n.created_at
                      ? `Edited ${dayLabel(n.updated_at)}`
                      : dayLabel(n.created_at)}
                    {n.author_name && ` · ${n.author_name}`}
                  </p>
                  {!readOnly && (
                    isNoteEditable(n.created_at) ? (
                      <button
                        onClick={() => { setEditingId(n.id); setEditBody(n.body); }}
                        className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green"
                      >
                        Edit
                      </button>
                    ) : (
                      <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray" title="Notes lock 30 days after they're written">
                        🔒 Locked
                      </span>
                    )
                  )}
                </div>
                {goalsForNote[n.id] && (
                  <div className="mt-2 rounded-lg bg-sparrow-gold/15 px-3 py-2">
                    <p className="text-xs font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Goals set this session</p>
                    <ul className="mt-1 space-y-0.5 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                      {goalsForNote[n.id].map((g) => (
                        <li key={g.id}>
                          • {g.title}
                          {g.status === 'met' && (
                            <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray"> (done)</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Rewards ──────────────────────────────────────────────────────────
function RewardsTab({
  family,
  vouchers,
  redemptions,
  currentUserId,
  onChanged,
}: {
  family: Family;
  vouchers: Voucher[];
  redemptions: Redemption[];
  currentUserId: string;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const unspent = vouchers.filter((v) => !v.redemption_id).length;
  const pending = redemptions.filter((r) => r.status === 'requested');
  const past = redemptions.filter((r) => r.status === 'fulfilled');

  async function award() {
    setBusy(true);
    await awardVoucher(family.id, 'On-time attendance + homework', currentUserId);
    setBusy(false);
    onChanged();
  }
  async function fulfill(r: Redemption) {
    setBusy(true);
    await fulfillRedemption(r.id, family.id, r.vouchers_spent, currentUserId);
    setBusy(false);
    onChanged();
  }
  async function redeemInPerson() {
    setBusy(true);
    await redeemVouchersInPerson(family.id, currentUserId);
    setBusy(false);
    onChanged();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-4">
        <div>
          <p className="font-serif text-2xl font-semibold text-sparrow-green dark:text-sparrow-dark-green">{unspent}</p>
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">unspent vouchers</p>
        </div>
        <div className="flex gap-2">
          <button onClick={award} disabled={busy} className="btn-primary">
            + Award voucher
          </button>
          <button onClick={redeemInPerson} disabled={busy || unspent < 3} className="btn-ghost border border-sparrow-rule dark:border-sparrow-dark-border">
            Redeem 3 vouchers
          </button>
        </div>
      </div>

      {pending.length > 0 && (
        <div>
          <span className="field-label">Redemption requests</span>
          <ul className="mt-1 space-y-2">
            {pending.map((r) => (
              <li key={r.id} className="flex items-center justify-between rounded-xl border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 p-3">
                <span className="text-sm">
                  {money(r.gift_card_value_cents)} gift card · {r.vouchers_spent} vouchers
                </span>
                <button onClick={() => fulfill(r)} disabled={busy} className="btn-primary">
                  Mark gift card given
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {past.length > 0 && (
        <div>
          <span className="field-label">Past redemptions</span>
          <ul className="mt-1 space-y-2">
            {past.map((r) => (
              <li key={r.id} className="rounded-xl border border-sparrow-rule/70 p-3 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                {money(r.gift_card_value_cents)} gift card · {r.vouchers_spent} vouchers
                <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Fulfilled {r.fulfilled_at ? dayLabel(r.fulfilled_at) : '—'}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
