import { useEffect, useState } from 'react';
import { useRequiredFields } from '@/hooks/useRequiredFields';
import {
  EVENT_LABEL,
  SESSION_LOG_LABEL,
  type Family,
  type Homework,
  type LcpEvent,
  type LcpPhaseWithUnits,
  type SessionLog,
  type SessionLogType,
} from '@/lib/lcp-types';
import {
  fetchNotePreviewsForSessionLogs,
  fetchRecentSessionLogs,
  fetchSessionCurriculumNotes,
  fetchSessionLogPrepNotes,
  fetchSessionMentorContent,
  fetchSessionResources,
  fetchTodayEvents,
  findOrCreateThursdaySessionLog,
  updateCurriculumNotes,
  updatePrepNotes,
} from '@/lib/lcp';
import { timeLabel } from '@/lib/lcp-format';
import { computeCurriculumTrack, computeNextSession, findSessionById } from '@/lib/curriculum-track';
import { CurriculumTrackVertical } from './CurriculumTrack';
import { MondaySessionPanel } from './MondaySessionPanel';
import { SessionLogByBucket } from './SessionLogByBucket';
import { SessionLogByParticipant } from './SessionLogByParticipant';
import { SessionLogEntry } from './SessionLogEntry';
import { SessionLogViewer } from './SessionLogViewer';
import { SessionSplitLayout, type MondayMentorContent, type ThursdayGuideContent, type ThursdayNotes } from './SessionSplitLayout';
import { stripHtml } from './RichText';

type PastView = 'recent' | 'group' | 'participant' | 'bucket';

interface Props {
  families: Family[];
  homeworkByFamily: Map<string, Homework[]>;
  currentUserId: string;
  currentUserName: string;
  phases: LcpPhaseWithUnits[];
  programUnitId: number | null;
  programSessionId: number | null;
  onChanged: () => void;
  onOpenFamily: (familyId: string) => void;
}

type EntryConfig = {
  sessionType: SessionLogType;
  sessionDate: string;
  eventId: string | null;
  label: string;
  // Thursday Group's group-session-note autosaves as soon as it's typed (see
  // SessionLogEntry), so reopening an unfiled draft must carry whatever was
  // already saved back in -- otherwise the editor mounts blank and looks like
  // the note was lost, even though it's sitting in the DB the whole time.
  initialGroupNote?: string | null;
};

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Monday Mentoring is one log per week, filed under that week's Monday.
// Opening it on another day (to finish notes on Tuesday, say) used to start a
// brand-new, empty log dated that day, so the real Monday notes looked lost.
function weekMonday(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function formatDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function SessionLog({ families, homeworkByFamily, currentUserId, currentUserName, phases, programUnitId, programSessionId, onChanged, onOpenFamily }: Props) {
  const [logs, setLogs] = useState<SessionLog[]>([]);
  const [todayEvents, setTodayEvents] = useState<LcpEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [entry, setEntry] = useState<EntryConfig | null>(null);
  const [viewing, setViewing] = useState<SessionLog | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [manualDate, setManualDate] = useState(todayISO());
  const [manualType, setManualType] = useState<SessionLogType>('monday_mentoring');
  const { fieldClass, fieldError, clear, validate } = useRequiredFields([
    { key: 'manual-session-date', label: 'Date', valid: manualDate.trim().length > 0 },
  ]);

  const [mondayContent, setMondayContent] = useState<MondayMentorContent | null>(null);
  const [mondayLoading, setMondayLoading] = useState(false);
  const [thursdayGuideContent, setThursdayGuideContent] = useState<ThursdayGuideContent | null>(null);
  const [thursdayGuideLoading, setThursdayGuideLoading] = useState(false);
  const [thursdaySessionLogId, setThursdaySessionLogId] = useState<string | null>(null);
  const [thursdaySessionId, setThursdaySessionId] = useState<number | null>(null);
  const [thursdayPrepNotes, setThursdayPrepNotes] = useState('');
  const [thursdayCurriculumNotes, setThursdayCurriculumNotes] = useState('');
  const [pastView, setPastView] = useState<PastView>('recent');
  const [adHocPreviews, setAdHocPreviews] = useState<Record<string, string>>({});

  async function load() {
    try {
      const [r, ev] = await Promise.all([fetchRecentSessionLogs(8), fetchTodayEvents()]);
      setLogs(r);
      setTodayEvents(ev);
      const adHocIds = r.filter((l) => l.session_type === 'ad_hoc').map((l) => l.id);
      setAdHocPreviews(await fetchNotePreviewsForSessionLogs(adHocIds));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  // Monday Mentoring reads whatever the group most recently covered in
  // Thursday Group — the same session_id Thursday's filing just advanced.
  useEffect(() => {
    if (!entry || entry.sessionType !== 'monday_mentoring') return;
    if (programSessionId == null) {
      setMondayContent(null);
      return;
    }
    setMondayLoading(true);
    fetchSessionMentorContent(programSessionId)
      .then((s) => {
        setMondayContent(
          s
            ? {
                sessionNumber: s.session_number,
                sessionTitle: s.title,
                unitName: s.unit_name,
                phaseName: s.phase_name,
                brief: s.mentor_brief,
                handoutEcho: s.mentor_handout_echo,
                goingDeeper: s.mentor_going_deeper,
              }
            : null,
        );
      })
      .finally(() => setMondayLoading(false));
  }, [entry, programSessionId]);

  // Thursday Group's left pane shows the actual Teacher Guide for whichever
  // session this specific log is PINNED to (lcp_session_logs.session_id,
  // migration 0180) -- not recomputed live from lcp_program_position every
  // render. Also creates (or finds) tonight's log row right away, so prep
  // notes have somewhere to save before the session is actually filed.
  // findOrCreateThursdaySessionLog only uses computeNextSession's guess for
  // a genuinely NEW row -- an existing row's own pinned session_id always
  // wins, so re-running this effect (e.g. programSessionId changing while
  // this screen is open) can never silently overwrite a correction.
  useEffect(() => {
    if (!entry || entry.sessionType !== 'thursday_group') return;
    let cancelled = false;
    const defaultSession = computeNextSession(phases, programSessionId);
    setThursdayGuideLoading(true);
    findOrCreateThursdaySessionLog(entry.sessionDate, entry.eventId, currentUserId, defaultSession?.id ?? null)
      .then(({ id: logId, session_id: pinnedId }) => {
        if (cancelled) return;
        setThursdaySessionLogId(logId);
        const pinned = findSessionById(phases, pinnedId) ?? defaultSession;
        setThursdaySessionId(pinned?.id ?? null);
        if (!pinned) {
          setThursdayGuideContent(null);
          setThursdayPrepNotes('');
          setThursdayCurriculumNotes('');
          return;
        }
        return Promise.all([
          fetchSessionResources(pinned.id),
          fetchSessionCurriculumNotes(pinned.id),
          fetchSessionLogPrepNotes(logId),
        ]).then(([resources, curriculumNotes, prepNotes]) => {
          if (cancelled) return;
          const guide = resources.find((r) => r.kind === 'teacher_guide') ?? null;
          setThursdayGuideContent({
            sessionNumber: pinned.session_number,
            sessionTitle: pinned.title,
            teacherGuide: guide?.content ?? null,
            teacherGuideDriveUrl: guide?.drive_url ?? null,
          });
          setThursdayCurriculumNotes(curriculumNotes.notes ?? '');
          setThursdayPrepNotes(prepNotes ?? '');
        });
      })
      .finally(() => {
        if (!cancelled) setThursdayGuideLoading(false);
      });
    return () => { cancelled = true; };
  }, [entry, phases, programSessionId, currentUserId]);

  // Fired when SessionLogEntry's "Fix it" picker relabels tonight's session
  // -- refreshes the Teacher Guide / resources pane to match, without
  // re-running the find-or-create above (the row already exists).
  function handleSessionCorrected(newSessionId: number | null) {
    const pinned = newSessionId == null ? null : findSessionById(phases, newSessionId);
    setThursdaySessionId(pinned?.id ?? null);
    if (!pinned) {
      // Marked as a special event (no curriculum tonight) -- clear the
      // Teacher Guide pane instead of leaving the previous session's content
      // showing stale, same as the initial find-or-create effect already does.
      setThursdayGuideContent(null);
      setThursdayCurriculumNotes('');
      return;
    }
    setThursdayGuideLoading(true);
    Promise.all([fetchSessionResources(pinned.id), fetchSessionCurriculumNotes(pinned.id)])
      .then(([resources, curriculumNotes]) => {
        const guide = resources.find((r) => r.kind === 'teacher_guide') ?? null;
        setThursdayGuideContent({
          sessionNumber: pinned.session_number,
          sessionTitle: pinned.title,
          teacherGuide: guide?.content ?? null,
          teacherGuideDriveUrl: guide?.drive_url ?? null,
        });
        setThursdayCurriculumNotes(curriculumNotes.notes ?? '');
      })
      .finally(() => setThursdayGuideLoading(false));
  }

  function handleFiled() {
    setEntry(null);
    void load();
    onChanged();
  }

  // A filed session opens the read-only summary. A draft (started but not
  // filed -- whether prep notes for a future date, or a past date that
  // hasn't been filed yet) reopens the same full editing panel "Log tonight's
  // session" uses, picking back up exactly where it was left, instead of a
  // dead end that only "Log a different session" could get back into.
  function selectLog(log: SessionLog) {
    if (log.filed_at) {
      setViewing(log);
    } else {
      setEntry({
        sessionType: log.session_type,
        sessionDate: log.session_date,
        eventId: log.event_id,
        label: SESSION_LOG_LABEL[log.session_type],
        initialGroupNote: log.group_note,
      });
    }
  }

  if (entry) {
    const thursdayNotes: ThursdayNotes | null =
      entry.sessionType === 'thursday_group'
        ? {
            prepNotes: thursdayPrepNotes,
            curriculumNotes: thursdayCurriculumNotes,
            onPrepNotesSave: (text) => {
              setThursdayPrepNotes(text);
              if (thursdaySessionLogId) void updatePrepNotes(thursdaySessionLogId, text || null);
            },
            onCurriculumNotesSave: (text) => {
              setThursdayCurriculumNotes(text);
              if (thursdaySessionId != null) void updateCurriculumNotes(thursdaySessionId, text || null);
            },
          }
        : null;

    return (
      <SessionSplitLayout
        sessionLabel={entry.label}
        sessionDate={entry.sessionDate}
        sessionType={entry.sessionType}
        mondayContent={mondayContent}
        mondayLoading={mondayLoading}
        thursdayGuideContent={thursdayGuideContent}
        thursdayGuideLoading={thursdayGuideLoading}
        thursdayNotes={thursdayNotes}
        phases={phases}
        currentUnitId={programUnitId}
        currentSessionId={programSessionId}
        currentUserId={currentUserId}
        onProgramPositionChanged={onChanged}
      >
        {entry.sessionType === 'monday_mentoring' ? (
          <MondaySessionPanel
            families={families}
            currentUserId={currentUserId}
            sessionDate={entry.sessionDate}
            eventId={entry.eventId}
            onBack={() => { setEntry(null); void load(); }}
            onOpenFamily={onOpenFamily}
            onChanged={onChanged}
          />
        ) : (
          <SessionLogEntry
            {...entry}
            sessionLogId={entry.sessionType === 'thursday_group' ? thursdaySessionLogId : null}
            families={families}
            homeworkByFamily={homeworkByFamily}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            phases={phases}
            programUnitId={programUnitId}
            pinnedSessionId={entry.sessionType === 'thursday_group' ? thursdaySessionId : null}
            onSessionCorrected={handleSessionCorrected}
            onBack={() => setEntry(null)}
            onFiled={handleFiled}
            onOpenFamily={onOpenFamily}
          />
        )}
      </SessionSplitLayout>
    );
  }

  if (viewing) {
    return (
      <SessionLogViewer
        key={viewing.id}
        log={viewing}
        families={families}
        phases={phases}
        onBack={() => setViewing(null)}
        onChanged={() => { void load(); onChanged(); }}
        onOpenFamily={onOpenFamily}
      />
    );
  }

  function openManual() {
    if (!validate()) return;
    // Thursday Group is one log per date (findOrCreateThursdaySessionLog keys
    // on session_date + session_type), so picking an already-logged date here
    // was never actually starting something new -- it silently found the
    // same DB row (which is why individual family notes still showed up) but
    // built a brand-new `entry` with no `initialGroupNote`, so the group note
    // looked wiped even though it wasn't. The Resident Services Coordinator hit this editing a Thursday
    // log the day after writing it (2026-10-19). Routing through the exact
    // same selectLog() used when scrolling down and clicking the session
    // directly fixes this for good, instead of two different code paths that
    // can drift. Ad-hoc is deliberately excluded -- unlike Thursday, several
    // genuinely separate ad-hoc sessions can happen on the same date.
    if (manualType === 'thursday_group') {
      const existing = logs.find((l) => l.session_date === manualDate && l.session_type === 'thursday_group');
      if (existing) {
        selectLog(existing);
        setShowDatePicker(false);
        return;
      }
    }
    const sessionDate = manualType === 'monday_mentoring' ? weekMonday(manualDate) : manualDate;
    setEntry({ sessionType: manualType, sessionDate, eventId: null, label: SESSION_LOG_LABEL[manualType] });
    setShowDatePicker(false);
  }

  // Group logs by date for display -- split into Upcoming (drafts dated
  // after today, e.g. prep notes started ahead of time) vs Past (everything
  // that's already happened, filed or not) so a session that hasn't run yet
  // doesn't read as an overdue/unfiled past session.
  const today = todayISO();
  const logsByDate = new Map<string, SessionLog[]>();
  const upcomingByDate = new Map<string, SessionLog[]>();
  for (const log of logs) {
    const target = log.session_date > today ? upcomingByDate : logsByDate;
    const list = target.get(log.session_date) ?? [];
    list.push(log);
    target.set(log.session_date, list);
  }

  if (loading) return <p className="py-8 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading session log…</p>;

  const track = computeCurriculumTrack(phases, programUnitId, programSessionId);

  return (
    <div>

      <div className="grid gap-4 md:grid-cols-[1fr_11rem]">
      {/* ── Section 1: what you can log right now ───────────────────── */}
      <section className="rounded-2xl bg-sparrow-sage/40 dark:bg-sparrow-green/15 p-4 sm:p-5">
        <h2 className="font-serif text-lg font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Log tonight's session</h2>
        <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          Today's scheduled sessions, or start one for a different date.
        </p>
        {todayEvents.length === 0 && (
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            There is no session scheduled for tonight on the Session Cal — that's why there's no "Log this
            session" button below. Add tonight's session to the Session Cal, or use "+ Log a different
            session" below instead.
          </p>
        )}

        {todayEvents.length > 0 && (
          <div className="mt-4 space-y-3">
            {todayEvents.map((ev) => {
              // Only curriculum/one_on_one calendar events map to a real session
              // type. Anything else (dinner, volunteer, other) doesn't get to
              // silently become "Ad-hoc" — that's how a mistagged calendar event
              // once passed as a real filed session. Log it manually below instead.
              const type: SessionLogType | null =
                ev.kind === 'curriculum' ? 'thursday_group'
                : ev.kind === 'one_on_one' ? 'monday_mentoring'
                : null;
              return (
                <div key={ev.id} className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
                  <p className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{ev.title}</p>
                  <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
                    {timeLabel(ev.starts_at)} · {families.length} {families.length === 1 ? 'family' : 'families'} active
                  </p>
                  <div className="mt-3">
                    {type ? (
                      <button
                        onClick={() => setEntry({
                          sessionType: type,
                          sessionDate: type === 'monday_mentoring' ? weekMonday(todayISO()) : todayISO(),
                          eventId: ev.id,
                          label: ev.title,
                        })}
                        className="btn-primary"
                      >
                        Log this session
                      </button>
                    ) : (
                      <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                        This calendar event's type ({EVENT_LABEL[ev.kind]}) isn't one Session Log tracks — if this
                        should be a Thursday Group or Monday Mentoring session, check the calendar entry's type.
                        Otherwise, log a session manually below.
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Manual / spontaneous */}
        <div className="mt-4">
          {!showDatePicker ? (
            <button
              onClick={() => setShowDatePicker(true)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-sparrow-green dark:border-sparrow-dark-green px-4 py-2 text-sm font-medium text-sparrow-green dark:text-sparrow-dark-green transition hover:bg-white dark:hover:bg-sparrow-dark-surface"
            >
              + Log a different session
            </button>
          ) : (
            <div className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
              <p className="mb-3 text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Log a session</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="field-label field-label-required" htmlFor="manual-session-date">Date</label>
                  <input
                    id="manual-session-date"
                    type="date"
                    value={manualDate}
                    max={todayISO()}
                    onChange={(e) => {
                      setManualDate(e.target.value > todayISO() ? todayISO() : e.target.value);
                      clear('manual-session-date');
                    }}
                    className={fieldClass('manual-session-date')}
                  />
                  {fieldError('manual-session-date') && (
                    <p className="mt-1 text-xs text-priority-p1">{fieldError('manual-session-date')}</p>
                  )}
                </div>
                <div>
                  <label className="field-label">Session type</label>
                  <select
                    value={manualType}
                    onChange={(e) => setManualType(e.target.value as SessionLogType)}
                    className="field-input"
                  >
                    <option value="monday_mentoring">Monday Mentoring</option>
                    <option value="thursday_group">Thursday Group</option>
                    <option value="ad_hoc">Ad-hoc Session</option>
                  </select>
                </div>
              </div>
              {manualType === 'monday_mentoring' && manualDate && weekMonday(manualDate) !== manualDate && (
                <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Monday Mentoring is kept with that week&apos;s Monday, so this opens {formatDate(weekMonday(manualDate))}&apos;s
                  notes.
                </p>
              )}
              <div className="mt-3 flex gap-2">
                <button onClick={openManual} className="btn-primary">Continue</button>
                <button onClick={() => setShowDatePicker(false)} className="btn-ghost">Cancel</button>
              </div>
            </div>
          )}
        </div>
      </section>

      {track.currentUnit && (
        <div className="p-4">
          <CurriculumTrackVertical track={track} />
        </div>
      )}
      </div>

      {/* ── Section 1.5: prep started for a date that hasn't happened yet ── */}
      {upcomingByDate.size > 0 && (
        <section className="mt-10">
          <h2 className="font-serif text-lg font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Upcoming sessions</h2>
          <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Prep started ahead of time for a date that hasn't happened yet.</p>
          <div className="mt-4">
            <SessionLogList
              logsByDate={new Map(Array.from(upcomingByDate.entries()).sort(([a], [b]) => a.localeCompare(b)))}
              adHocPreviews={adHocPreviews}
              onSelect={selectLog}
              emptyMessage=""
            />
          </div>
        </section>
      )}

      {/* ── Section 2: what's already been logged ───────────────────── */}
      <section className="mt-10">
        <h2 className="font-serif text-lg font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Past sessions</h2>
        <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Everything logged so far, most recent first.</p>

        <div className="mt-4 inline-flex flex-wrap gap-0.5 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 p-1">
          {([
            ['recent', 'Recent'],
            ['group', 'Group Notes'],
            ['participant', 'By Participant'],
            ['bucket', 'By Monday Type'],
          ] as [PastView, string][]).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setPastView(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                pastView === key ? 'bg-white dark:bg-sparrow-dark-surface text-sparrow-green dark:text-sparrow-dark-green shadow-sm' : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-4">
          {pastView === 'recent' && (
            <SessionLogList
              logsByDate={logsByDate}
              adHocPreviews={adHocPreviews}
              onSelect={selectLog}
              emptyMessage="No sessions logged in the past 8 weeks."
            />
          )}
          {pastView === 'group' && (
            <SessionLogList
              logsByDate={filterLogsByDate(logsByDate, (l) => l.session_type === 'thursday_group')}
              adHocPreviews={adHocPreviews}
              onSelect={selectLog}
              emptyMessage="No Thursday Group sessions logged in the past 8 weeks."
            />
          )}
          {pastView === 'participant' && <SessionLogByParticipant families={families} />}
          {pastView === 'bucket' && <SessionLogByBucket families={families} />}
        </div>
      </section>
    </div>
  );
}

function filterLogsByDate(logsByDate: Map<string, SessionLog[]>, predicate: (log: SessionLog) => boolean): Map<string, SessionLog[]> {
  const out = new Map<string, SessionLog[]>();
  for (const [date, list] of logsByDate) {
    const filtered = list.filter(predicate);
    if (filtered.length > 0) out.set(date, filtered);
  }
  return out;
}

function SessionLogList({
  logsByDate,
  adHocPreviews,
  onSelect,
  emptyMessage,
}: {
  logsByDate: Map<string, SessionLog[]>;
  adHocPreviews: Record<string, string>;
  onSelect: (log: SessionLog) => void;
  emptyMessage: string;
}) {
  if (logsByDate.size === 0) {
    return <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{emptyMessage}</p>;
  }
  return (
    <ul className="space-y-1">
      {Array.from(logsByDate.entries()).map(([date, dateLogs]) => (
        <li key={date} className="overflow-hidden rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface">
          <div className="bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-4 py-2">
            <span className="text-xs font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">{formatDate(date)}</span>
          </div>
          {dateLogs.map((log) => {
            const rawPreview =
              log.session_type === 'thursday_group' ? log.group_note
              : log.session_type === 'ad_hoc' ? adHocPreviews[log.id]
              : null;
            const preview = rawPreview ? stripHtml(rawPreview) : rawPreview;
            const draft = !log.filed_at;
            return (
              <button
                key={log.id}
                onClick={() => onSelect(log)}
                className="flex w-full items-center gap-3 border-t border-sparrow-rule dark:border-sparrow-dark-border px-4 py-3 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2"
              >
                <span className="shrink-0 text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                  {SESSION_LOG_LABEL[log.session_type]}
                </span>
                {draft && preview == null && (
                  <span className="text-xs font-medium text-sparrow-gold">Draft — prep notes started, not filed</span>
                )}
                {preview && (
                  <span className="min-w-0 flex-1 truncate text-sm text-sparrow-gray dark:text-sparrow-dark-gray">"{preview}"</span>
                )}
                {!preview && !draft && <span className="flex-1" />}
                <span className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  {log.attendance.length} {log.attendance.length === 1 ? 'family' : 'families'}
                </span>
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${draft ? 'bg-sparrow-gold' : 'bg-sparrow-green'}`}
                  title={draft ? 'Draft' : 'Filed'}
                />
              </button>
            );
          })}
        </li>
      ))}
    </ul>
  );
}
