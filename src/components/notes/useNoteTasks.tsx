import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { fetchComments, fetchProfiles } from '@/lib/data';
import {
  addDraftsToTasks,
  fetchDrafts,
  fetchTaskByOriginKey,
  insertDraft,
  parseCapturedLine,
  type NoteField,
  type OriginKind,
  type TaskDraft,
} from '@/lib/noteTasks';
import { isoDate } from '@/lib/tasks';
import type { Profile, TaskComment, TaskWithPeople } from '@/lib/types';
import { TaskPanel } from '@/components/TaskPanel';
import { NoteTaskTray } from './NoteTaskTray';

/**
 * Everything a notes screen needs for "notes → tasks": the drafts in the tray,
 * a capture handler per notes field, what happens when a "✓ Task" tag is
 * clicked, and the tray + task panel to render.
 */
export function useNoteTasks({
  kind,
  originId,
  originLabel,
  trayTitle,
}: {
  kind: OriginKind;
  originId: string | null;
  originLabel: string;
  trayTitle?: string;
}) {
  const { profile } = useAuth();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [drafts, setDrafts] = useState<TaskDraft[]>([]);
  // False until migration 0270 has run (no task_drafts table yet): the feature hides itself.
  const [available, setAvailable] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panelTask, setPanelTask] = useState<TaskWithPeople | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);

  useEffect(() => {
    if (!originId) return;
    let cancelled = false;
    void fetchProfiles().then((p) => { if (!cancelled) setProfiles(p); }).catch(() => {});
    void fetchDrafts(kind, originId)
      .then((d) => { if (!cancelled) { setDrafts(d); setAvailable(true); } })
      .catch(() => { if (!cancelled) setAvailable(false); });
    return () => { cancelled = true; };
  }, [kind, originId]);

  const captureFor = useCallback(
    (field: NoteField) => (key: string, text: string) => {
      if (!profile || !originId) return;
      const { title, assigneeId } = parseCapturedLine(text, profiles, profile.id);
      const draft: TaskDraft = {
        id: key,
        owner_id: profile.id,
        origin_kind: kind,
        origin_id: originId,
        origin_label: originLabel,
        origin_field: field,
        title,
        assignee_id: assigneeId,
        due_date: null,
        plan_date: null,
        created_at: new Date().toISOString(),
      };
      setDrafts((prev) => [...prev, draft]);
      const { created_at: _c, ...row } = draft;
      void insertDraft(row).catch((e) => {
        setError(e instanceof Error ? e.message : 'Could not save that to the tray.');
        setDrafts((prev) => prev.filter((d) => d.id !== key));
      });
    },
    [profile, profiles, kind, originId, originLabel],
  );

  async function openTask(t: TaskWithPeople) {
    setPanelTask(t);
    try {
      const all = await fetchComments();
      setComments(all.filter((c) => c.task_id === t.id));
    } catch {
      setComments([]);
    }
  }

  const onTagClick = useCallback(
    async (key: string) => {
      if (drafts.some((d) => d.id === key)) {
        setHighlightId(null);
        requestAnimationFrame(() => setHighlightId(key));
        return;
      }
      try {
        const t = await fetchTaskByOriginKey(key);
        if (t) await openTask(t);
        else setError('That task was deleted, or you can\u2019t see it.');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not open that task.');
      }
    },
    [drafts],
  );

  async function addAllNow(): Promise<boolean> {
    if (!profile || drafts.length === 0) return true;
    try {
      await addDraftsToTasks(drafts, profile, profiles);
      setDrafts([]);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the tasks.');
      return false;
    }
  }

  const tray: ReactNode =
    available && profile ? (
      <>
        {error && (
          <div className="flex items-center justify-between gap-3 border-t border-priority-p1/30 bg-priority-p1/5 px-6 py-2">
            <p className="text-xs text-priority-p1">{error}</p>
            <button onClick={() => setError(null)} className="btn-ghost text-xs">Dismiss</button>
          </div>
        )}
        <NoteTaskTray
          title={trayTitle}
          drafts={drafts}
          me={profile}
          profiles={profiles}
          highlightId={highlightId}
          onDraftsChange={setDrafts}
        />
      </>
    ) : null;

  const panel: ReactNode =
    profile && panelTask ? (
      <TaskPanel
        open={!!panelTask}
        task={panelTask}
        profiles={profiles}
        currentUser={profile}
        comments={comments}
        today={isoDate(new Date())}
        onClose={() => setPanelTask(null)}
        onChanged={() => {
          if (panelTask.origin_key) void fetchTaskByOriginKey(panelTask.origin_key).then((t) => t && setPanelTask(t)).catch(() => {});
        }}
      />
    ) : null;

  return { available, drafts, captureFor, onTagClick, addAllNow, tray, panel };
}
