import { useState } from 'react';
import type { Profile } from '@/lib/types';
import { addDraftsToTasks, deleteDraft, undoAddedTasks, updateDraft, type TaskDraft } from '@/lib/noteTasks';
import { openDatePicker } from '@/components/tasks/TaskBadges';
import { isoDate } from '@/lib/tasks';

// "Tasks from this meeting": the tray along the bottom of meeting notes (and
// under a Notepad note). Each captured line is a row you can adjust: wording,
// who, deadline, plan day. "Add all to Tasks" creates them in one go.

export function NoteTaskTray({
  title = 'Tasks from this meeting',
  drafts,
  me,
  profiles,
  highlightId,
  onDraftsChange,
  onAdded,
}: {
  title?: string;
  drafts: TaskDraft[];
  me: Profile;
  profiles: Profile[];
  highlightId: string | null;
  onDraftsChange: (next: TaskDraft[]) => void;
  /** Called after Add all with the drafts that became tasks (for the confirmation + Undo). */
  onAdded?: (added: TaskDraft[]) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastAdded, setLastAdded] = useState<TaskDraft[] | null>(null);

  const today = isoDate(new Date());

  function patch(id: string, p: Partial<TaskDraft>) {
    onDraftsChange(drafts.map((d) => (d.id === id ? { ...d, ...p } : d)));
    void updateDraft(id, p).catch((e) => setError(e instanceof Error ? e.message : 'Could not save that change.'));
  }

  function remove(id: string) {
    onDraftsChange(drafts.filter((d) => d.id !== id));
    void deleteDraft(id).catch(() => {});
  }

  async function addAll() {
    setBusy(true);
    setError(null);
    try {
      const sending = drafts;
      await addDraftsToTasks(sending, me, profiles);
      setLastAdded(sending);
      onDraftsChange([]);
      onAdded?.(sending);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the tasks.');
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!lastAdded) return;
    setBusy(true);
    try {
      await undoAddedTasks(lastAdded);
      onDraftsChange(lastAdded);
      setLastAdded(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not undo.');
    } finally {
      setBusy(false);
    }
  }

  if (drafts.length === 0 && !lastAdded) return null;

  if (drafts.length === 0 && lastAdded) {
    const mine = lastAdded.filter((d) => (d.assignee_id ?? me.id) === me.id).length;
    const others = lastAdded.length - mine;
    const otherNames = [...new Set(lastAdded.filter((d) => (d.assignee_id ?? me.id) !== me.id).map((d) => firstName(profiles, d.assignee_id)))];
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-sparrow-green bg-white px-6 py-3 dark:bg-sparrow-dark-surface">
        <div>
          <p className="text-sm font-semibold text-sparrow-green dark:text-sparrow-dark-green">
            ✓ {lastAdded.length} {lastAdded.length === 1 ? 'task' : 'tasks'} added
          </p>
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            {mine > 0 && `${mine} on your list. `}
            {others > 0 && `${otherNames.join(' and ')}'s ${others === 1 ? 'is' : 'are'} on their list with a NEW badge.`}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void undo()} disabled={busy} className="btn-ghost border border-sparrow-rule text-xs dark:border-sparrow-dark-border">
            Undo
          </button>
          <button onClick={() => setLastAdded(null)} className="btn-ghost text-xs" aria-label="Dismiss">
            ✕
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="border-t-2 border-sparrow-green bg-white shadow-[0_-8px_24px_rgba(0,0,0,0.06)] dark:bg-sparrow-dark-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sparrow-rule px-6 py-2.5 dark:border-sparrow-dark-border">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-serif text-base font-semibold text-sparrow-green dark:text-sparrow-dark-green">{title}</h2>
          <span className="rounded-full bg-sparrow-green px-2 py-0.5 text-[11px] font-semibold text-white">{drafts.length}</span>
          <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Not added yet. Check them, then add them all at once.</span>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setHidden((h) => !h)} className="btn-ghost border border-sparrow-rule text-xs dark:border-sparrow-dark-border">
            {hidden ? 'Show' : 'Hide'}
          </button>
          <button onClick={() => void addAll()} disabled={busy} className="btn-primary text-sm">
            {busy ? 'Adding…' : `Add all ${drafts.length} to Tasks`}
          </button>
        </div>
      </div>
      {error && <p className="px-6 pt-2 text-xs text-priority-p1">{error}</p>}
      {!hidden && (
        <div className="max-h-64 overflow-y-auto px-6 pb-3">
          <div className="hidden grid-cols-[minmax(0,1fr)_11rem_10rem_15rem_2rem] gap-3 pt-2 text-[11px] font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray md:grid">
            <span>Task</span>
            <span>Who</span>
            <span className="text-rose-700 dark:text-rose-300">Deadline</span>
            <span className="text-sparrow-green dark:text-sparrow-dark-green">Plan to work on it</span>
            <span />
          </div>
          {drafts.map((d) => (
            <div
              key={d.id}
              className={`grid grid-cols-1 items-center gap-2 border-b border-sparrow-rule py-2 last:border-0 dark:border-sparrow-dark-border md:grid-cols-[minmax(0,1fr)_11rem_10rem_15rem_2rem] md:gap-3 md:border-0 ${
                highlightId === d.id ? 'notetask-flash rounded-lg' : ''
              }`}
            >
              <input
                aria-label="Task"
                className="field-input !mt-0"
                defaultValue={d.title}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== d.title) patch(d.id, { title: v });
                }}
              />
              <select
                aria-label="Who"
                className="field-input !mt-0"
                value={d.assignee_id ?? me.id}
                onChange={(e) => patch(d.id, { assignee_id: e.target.value })}
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === me.id ? 'Me' : p.full_name}
                  </option>
                ))}
              </select>
              <input
                aria-label="Deadline"
                type="date"
                className="field-input !mt-0"
                value={d.due_date ?? ''}
                onClick={(e) => openDatePicker(e.currentTarget)}
                onChange={(e) => patch(d.id, { due_date: e.target.value || null })}
              />
              <PlanPicker
                value={d.plan_date}
                hasDeadline={!!d.due_date}
                today={today}
                onChange={(v) => patch(d.id, { plan_date: v })}
              />
              <button onClick={() => remove(d.id)} aria-label="Remove from tray" className="btn-ghost px-1 text-lg text-sparrow-gray">
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PlanPicker({ value, hasDeadline, today, onChange }: { value: string | null; hasDeadline: boolean; today: string; onChange: (v: string | null) => void }) {
  const [picking, setPicking] = useState(false);
  const chip = (active: boolean) =>
    `rounded-md border px-2 py-1 text-xs font-medium ${
      active ? 'border-sparrow-green bg-sparrow-green text-white' : 'border-sparrow-rule text-sparrow-green dark:border-sparrow-dark-border dark:text-sparrow-dark-green'
    }`;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" className={chip(!value)} onClick={() => { onChange(null); setPicking(false); }}>
        {hasDeadline ? 'On deadline' : 'Not yet'}
      </button>
      <button type="button" className={chip(value === today)} onClick={() => { onChange(today); setPicking(false); }}>
        Today
      </button>
      {picking || (value && value !== today) ? (
        <input
          type="date"
          aria-label="Plan to work on it on"
          className="field-input !mt-0 w-auto py-1 text-xs"
          value={value ?? ''}
          ref={(el) => { if (picking && el && !value) openDatePicker(el); }}
          onClick={(e) => openDatePicker(e.currentTarget)}
          onChange={(e) => onChange(e.target.value || null)}
        />
      ) : (
        <button type="button" className={chip(false)} onClick={() => setPicking(true)}>
          Pick
        </button>
      )}
    </div>
  );
}

function firstName(profiles: Profile[], id: string | null): string {
  return profiles.find((p) => p.id === id)?.full_name.split(' ')[0] ?? 'Someone';
}
