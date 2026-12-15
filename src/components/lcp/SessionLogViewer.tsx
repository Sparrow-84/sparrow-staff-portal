import { useEffect, useState } from 'react';
import {
  ATTENDANCE_LABEL,
  MONDAY_BUCKETS,
  MONDAY_BUCKET_LABEL,
  SESSION_LOG_LABEL,
  type Family,
  type LcpPhaseWithUnits,
  type SessionLog,
  type StaffNote,
} from '@/lib/lcp-types';
import { familyDisplayName, fetchNotesForSessionLog, updateSessionLog, updateStaffNote } from '@/lib/lcp';
import { dayLabel, isNoteEditable } from '@/lib/lcp-format';
import { useDebouncedEffect } from '@/hooks/useDebouncedEffect';
import { findSessionById } from '@/lib/curriculum-track';
import { RichTextField, RichOrPlainView } from './RichText';

function formatDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric',
  });
}

interface Props {
  log: SessionLog;
  families: Family[];
  phases: LcpPhaseWithUnits[];
  onBack: () => void;
  onChanged: () => void;
  onOpenFamily: (familyId: string) => void;
}

export function SessionLogViewer({ log, families, phases, onBack, onChanged, onOpenFamily }: Props) {
  // Thursday Group only -- which curriculum session this night actually
  // covered (or that it was a special event with none), per the same pinned
  // session_id the live entry screen uses. Previously this read-only view
  // showed no sign of either, so looking back later gave no way to tell
  // "Session 19" from "guest speaker night" apart from whatever ended up in
  // the group note. The Operations Manager asked for this 2026-10-19.
  const pinnedSession = log.session_type === 'thursday_group' ? findSessionById(phases, log.session_id) : null;
  const [notes, setNotes] = useState<StaffNote[]>([]);
  const [groupNote, setGroupNote] = useState(log.group_note ?? '');
  const [savingGroup, setSavingGroup] = useState(false);
  const [groupNoteSaved, setGroupNoteSaved] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteBody, setEditNoteBody] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);

  async function loadNotes() {
    const ns = await fetchNotesForSessionLog(log.id);
    setNotes(ns);
  }

  useEffect(() => { void loadNotes(); }, [log.id]);

  async function saveGroupNote() {
    setSavingGroup(true);
    await updateSessionLog(log.id, groupNote.trim() || null);
    setSavingGroup(false);
    setGroupNoteSaved(true);
    setTimeout(() => setGroupNoteSaved(false), 2500);
    onChanged();
  }

  async function saveNote(id: string) {
    setSavingNote(true);
    await updateStaffNote(id, editNoteBody.trim());
    setEditingNoteId(null);
    await loadNotes();
    setSavingNote(false);
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 2500);
  }

  const familyMap = new Map(families.map((f) => [f.id, f]));
  const groupNoteChanged = groupNote.trim() !== (log.group_note ?? '');

  useDebouncedEffect(() => {
    if (groupNoteChanged) void saveGroupNote();
  }, [groupNote], 1500);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start gap-3">
        <button
          onClick={onBack}
          className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-sparrow-sage dark:bg-sparrow-green/15 px-3 py-1.5 text-sm font-semibold text-sparrow-green dark:text-sparrow-dark-green transition hover:bg-sparrow-sage/70 dark:hover:bg-sparrow-green/25"
        >
          ← Back
        </button>
        <div>
          <h2 className="font-serif text-xl font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">
            {SESSION_LOG_LABEL[log.session_type]}
          </h2>
          <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            {formatDate(log.session_date)}
            {log.created_by_name && ` · Filed by ${log.created_by_name}`}
          </p>
          {log.session_type === 'thursday_group' && (
            <p className="mt-1 text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
              {pinnedSession ? `Session ${pinnedSession.session_number} · ${pinnedSession.title}` : 'Special event — no curriculum covered'}
            </p>
          )}
        </div>
      </div>

      {/* Attendance */}
      {log.attendance.length > 0 && (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
          <span className="field-label">Attendance</span>
          <ul className="mt-3 space-y-2">
            {log.attendance.map((a) => {
              const family = familyMap.get(a.family_id);
              return (
                <li key={a.family_id} className="flex items-center gap-3 text-sm">
                  {family ? (
                    <button
                      onClick={() => onOpenFamily(family.id)}
                      className="flex-1 text-left font-medium text-sparrow-ink dark:text-sparrow-dark-ink hover:text-sparrow-green dark:hover:text-sparrow-dark-green hover:underline"
                    >
                      {familyDisplayName(family)}
                    </button>
                  ) : (
                    <span className="flex-1 font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Unknown family</span>
                  )}
                  <span
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                      a.status === 'no_show'
                        ? 'bg-priority-p1/10 text-priority-p1'
                        : a.status === 'late'
                          ? 'bg-priority-p2/10 text-priority-p2'
                          : 'bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green'
                    }`}
                  >
                    {ATTENDANCE_LABEL[a.status]}
                  </span>
                  {a.voucher_awarded && (
                    <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Voucher</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Group note (Thursday) */}
      {log.session_type === 'thursday_group' && (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
          <div className="flex items-center justify-between">
            <label className="field-label">Group session note</label>
            {groupNoteSaved && <span className="text-xs text-sparrow-green dark:text-sparrow-dark-green">Saved</span>}
          </div>
          <div className="mt-2">
            <RichTextField initialValue={groupNote} onChange={setGroupNote} toolbar minHeightRem={5} />
          </div>
          <button
            onClick={saveGroupNote}
            disabled={savingGroup || !groupNoteChanged}
            className="btn-primary mt-2"
          >
            {savingGroup ? 'Saving…' : 'Save note'}
          </button>
        </section>
      )}

      {/* Per-family notes */}
      {log.session_type === 'monday_mentoring' ? (
        <div className="space-y-4">
          {MONDAY_BUCKETS.map((bucket) => (
            <section key={bucket} className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
              <div className="flex items-center justify-between">
                <span className="field-label">{MONDAY_BUCKET_LABEL[bucket]}</span>
                {noteSaved && <span className="text-xs text-sparrow-green dark:text-sparrow-dark-green">Saved</span>}
              </div>
              <NoteList
                notes={notes.filter((n) => n.bucket === bucket)}
                familyMap={familyMap}
                editingNoteId={editingNoteId}
                editNoteBody={editNoteBody}
                savingNote={savingNote}
                onEditStart={(n) => { setEditingNoteId(n.id); setEditNoteBody(n.body); }}
                onEditCancel={() => setEditingNoteId(null)}
                onEditBodyChange={setEditNoteBody}
                onSave={saveNote}
                onOpenFamily={onOpenFamily}
                emptyMessage="No note logged for this bucket."
              />
            </section>
          ))}
        </div>
      ) : (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
          <div className="flex items-center justify-between">
            <span className="field-label">
              {log.session_type === 'thursday_group' ? 'Individual session notes' : 'Session notes'}
            </span>
            {noteSaved && <span className="text-xs text-sparrow-green dark:text-sparrow-dark-green">Saved</span>}
          </div>
          <NoteList
            notes={notes}
            familyMap={familyMap}
            editingNoteId={editingNoteId}
            editNoteBody={editNoteBody}
            savingNote={savingNote}
            onEditStart={(n) => { setEditingNoteId(n.id); setEditNoteBody(n.body); }}
            onEditCancel={() => setEditingNoteId(null)}
            onEditBodyChange={setEditNoteBody}
            onSave={saveNote}
            onOpenFamily={onOpenFamily}
            emptyMessage="No notes were filed for this session."
          />
        </section>
      )}
    </div>
  );
}

function NoteList({
  notes,
  familyMap,
  editingNoteId,
  editNoteBody,
  savingNote,
  onEditStart,
  onEditCancel,
  onEditBodyChange,
  onSave,
  onOpenFamily,
  emptyMessage,
}: {
  notes: StaffNote[];
  familyMap: Map<string, Family>;
  editingNoteId: string | null;
  editNoteBody: string;
  savingNote: boolean;
  onEditStart: (n: StaffNote) => void;
  onEditCancel: () => void;
  onEditBodyChange: (body: string) => void;
  onSave: (id: string) => void;
  onOpenFamily: (familyId: string) => void;
  emptyMessage: string;
}) {
  if (notes.length === 0) {
    return <p className="mt-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{emptyMessage}</p>;
  }
  return (
    <ul className="mt-3 space-y-3">
      {notes.map((n) => {
        const family = familyMap.get(n.family_id);
        // Any LCP-full staff can edit any note now (2026-10-21) -- the only
        // gate left is the 30-day age lock (isNoteEditable), also enforced at
        // the RLS level (migration 0187) so this isn't just a hidden button.
        const canEdit = isNoteEditable(n.created_at);
        return (
          <li key={n.id} className="rounded-xl border border-sparrow-rule/70 p-3">
            {family && (
              <button
                onClick={() => onOpenFamily(family.id)}
                className="mb-1.5 text-xs font-semibold text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green hover:underline"
                title={`See all of ${familyDisplayName(family)}'s notes`}
              >
                {familyDisplayName(family)}
              </button>
            )}
            {editingNoteId === n.id ? (
              <div className="space-y-2">
                <RichTextField initialValue={editNoteBody} onChange={onEditBodyChange} toolbar minHeightRem={4} />
                <div className="flex gap-2">
                  <button
                    onClick={() => onSave(n.id)}
                    disabled={savingNote || !editNoteBody.trim()}
                    className="btn-primary text-xs"
                  >
                    {savingNote ? 'Saving…' : 'Save'}
                  </button>
                  <button onClick={onEditCancel} disabled={savingNote} className="btn-ghost text-xs">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <RichOrPlainView text={n.body} />
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                    {n.author_name && `${n.author_name} · `}
                    {n.updated_at && n.updated_at !== n.created_at
                      ? `Edited ${dayLabel(n.updated_at)}`
                      : dayLabel(n.created_at)}
                  </p>
                  <div className="flex items-center gap-2">
                    {canEdit ? (
                      <button onClick={() => onEditStart(n)} className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green">
                        Edit
                      </button>
                    ) : (
                      <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray" title="Notes lock 30 days after they're written">
                        🔒 Locked
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
