import { supabase } from './supabase';
import { createTask } from './data';
import type { Profile, TaskWithPeople } from './types';

// Meeting notes → tasks (migration 0270).
// A line captured from notes becomes a draft in the "Tasks from this meeting"
// tray (task_drafts, private to its writer). "Add all to Tasks" turns drafts
// into real tasks; each draft's id becomes the task's origin_key, which is what
// the "✓ Task" tag in the notes points at (href="#notetask-<key>").

export type OriginKind = 'meeting' | 'notepad';
export type NoteField = 'prep' | 'live' | 'shared' | 'notepad';

export interface TaskDraft {
  id: string;
  owner_id: string;
  origin_kind: OriginKind;
  origin_id: string;
  origin_label: string | null;
  origin_field: NoteField;
  title: string;
  assignee_id: string | null;
  due_date: string | null;
  plan_date: string | null;
  created_at: string;
}

export const NOTE_TASK_HREF_PREFIX = '#notetask-';

export function isMissingTable(message: string): boolean {
  return /task_drafts|origin_|schema cache|does not exist/i.test(message);
}

export async function fetchDrafts(kind: OriginKind, originId: string): Promise<TaskDraft[]> {
  const { data, error } = await supabase
    .from('task_drafts')
    .select('*')
    .eq('origin_kind', kind)
    .eq('origin_id', originId)
    .order('created_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as TaskDraft[];
}

export async function insertDraft(d: Omit<TaskDraft, 'created_at'>): Promise<void> {
  const { error } = await supabase.from('task_drafts').insert(d);
  if (error) throw new Error(error.message);
}

export async function updateDraft(id: string, patch: Partial<Pick<TaskDraft, 'title' | 'assignee_id' | 'due_date' | 'plan_date'>>): Promise<void> {
  const { error } = await supabase.from('task_drafts').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteDraft(id: string): Promise<void> {
  const { error } = await supabase.from('task_drafts').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/**
 * Turns a captured line into a draft title + who it's for.
 * "@Andrew ask Nelson for the book title" → { title: "Ask Nelson for the book title", assignee: Andrew }.
 * Matches @First or @First Last against active staff; anything else is yours.
 */
export function parseCapturedLine(raw: string, profiles: Profile[], meId: string): { title: string; assigneeId: string } {
  let text = raw.replace(/\s+/g, ' ').replace(/\/task\s*$/i, '').replace(/✓ Task\s*$/, '').trim();
  let assigneeId = meId;
  const m = text.match(/@([A-Za-z][\w'-]*)(\s+[A-Za-z][\w'-]*)?/);
  if (m) {
    const first = m[1].toLowerCase();
    const full = (m[1] + (m[2] ?? '')).toLowerCase();
    const byFull = profiles.find((p) => p.full_name.toLowerCase() === full);
    const byFirst = profiles.filter((p) => p.full_name.split(' ')[0].toLowerCase() === first);
    const hit = byFull ?? (byFirst.length === 1 ? byFirst[0] : null);
    if (hit) {
      assigneeId = hit.id;
      const used = byFull ? m[0] : `@${m[1]}`;
      text = text.replace(used, '').replace(/\s+/g, ' ').trim();
    }
  }
  if (text) text = text[0].toUpperCase() + text.slice(1);
  return { title: text || raw.trim(), assigneeId };
}

/** Creates one task per draft, then clears the tray. Returns the keys created (for Undo). */
export async function addDraftsToTasks(drafts: TaskDraft[], me: Profile, profiles: Profile[]): Promise<string[]> {
  const created: string[] = [];
  for (const d of drafts) {
    const assignee = d.assignee_id ?? me.id;
    const isPrivate = d.origin_field !== 'shared';
    const forSomeoneElse = assignee !== me.id;
    const dept = profiles.find((p) => p.id === assignee)?.department ?? me.department;
    await createTask(
      {
        title: d.title,
        // Private notes: the other person can't open them, so copy the line in.
        notes: isPrivate && forSomeoneElse && d.origin_label ? `From ${d.origin_label}: "${d.title}"` : null,
        due_date: d.due_date,
        plan_date: d.plan_date,
        department: dept,
        priority: 'p3',
        assignee_id: assignee,
        status: 'todo',
        origin_key: d.id,
        origin_kind: d.origin_kind,
        origin_id: d.origin_id,
        origin_label: d.origin_label,
        origin_private: isPrivate,
      },
      me.id,
    );
    await deleteDraft(d.id);
    created.push(d.id);
  }
  return created;
}

/** Undo for "Add all": deletes the tasks just made and puts the drafts back. */
export async function undoAddedTasks(drafts: TaskDraft[]): Promise<void> {
  const keys = drafts.map((d) => d.id);
  const { error } = await supabase.from('tasks').delete().in('origin_key', keys);
  if (error) throw new Error(error.message);
  for (const d of drafts) {
    const { created_at: _c, ...rest } = d;
    await insertDraft(rest);
  }
}

const TASK_SELECT =
  '*, assignee:profiles!tasks_assignee_id_fkey(id,full_name), creator:profiles!tasks_created_by_fkey(id,full_name)';

export async function fetchTaskByOriginKey(key: string): Promise<TaskWithPeople | null> {
  const { data, error } = await supabase.from('tasks').select(TASK_SELECT).eq('origin_key', key).maybeSingle();
  if (error) throw new Error(error.message);
  return (data ?? null) as TaskWithPeople | null;
}

/** "Ops meeting · Dec 22" */
export function meetingOriginLabel(title: string, startsAt: string): string {
  const d = new Date(startsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${title} · ${d}`;
}

// ── Opening notes from a task ("Open notes") ──────────────────────────
export interface OpenNotesRequest {
  kind: OriginKind;
  id: string;
  key?: string | null;
}
export const OPEN_NOTES_EVENT = 'sparrow:openNotes';
export const PENDING_NOTES_KEY = 'sparrow.pendingNotesOpen';

export function openNotesFromTask(req: OpenNotesRequest) {
  sessionStorage.setItem(PENDING_NOTES_KEY, JSON.stringify(req));
  window.dispatchEvent(new CustomEvent<OpenNotesRequest>(OPEN_NOTES_EVENT, { detail: req }));
}

export function takePendingNotesRequest(kind?: OriginKind): OpenNotesRequest | null {
  const raw = sessionStorage.getItem(PENDING_NOTES_KEY);
  if (!raw) return null;
  try {
    const req = JSON.parse(raw) as OpenNotesRequest;
    if (kind && req.kind !== kind) return null;
    sessionStorage.removeItem(PENDING_NOTES_KEY);
    return req;
  } catch {
    sessionStorage.removeItem(PENDING_NOTES_KEY);
    return null;
  }
}
