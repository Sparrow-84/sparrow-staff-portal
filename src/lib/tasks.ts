import type { Priority, PriorityTier, TaskWithPeople } from './types';

export type Bucket = 'overdue' | 'today' | 'this_week' | 'upcoming' | 'no_date';

export const BUCKETS: { key: Bucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'this_week', label: 'This week' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'no_date', label: 'No date' },
];

/** YYYY-MM-DD for a Date, in local time. */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function bucketFor(dueDate: string | null, done: boolean, today: string): Bucket {
  if (!dueDate) return 'no_date';
  if (dueDate < today) return done ? 'upcoming' : 'overdue';
  if (dueDate === today) return 'today';
  const due = new Date(dueDate + 'T00:00:00');
  const ref = new Date(today + 'T00:00:00');
  const diffDays = Math.round((due.getTime() - ref.getTime()) / 86_400_000);
  return diffDays <= 7 ? 'this_week' : 'upcoming';
}

export function groupTasks(
  tasks: TaskWithPeople[],
  today: string,
): Record<Bucket, TaskWithPeople[]> {
  const groups: Record<Bucket, TaskWithPeople[]> = {
    overdue: [],
    today: [],
    this_week: [],
    upcoming: [],
    no_date: [],
  };
  for (const t of tasks) {
    groups[bucketFor(t.due_date, t.status === 'done', today)].push(t);
  }
  return groups;
}

export interface DayGroup {
  key: string;
  label: string;
  items: TaskWithPeople[];
}

// ── Two dates per task (0266) ─────────────────────────────────────────
// due_date  = a HARD deadline only. Turns red when it's today or past.
// plan_date = "Plan to work on it": the day it shows under Planned for today.
// With no plan_date, a task shows up on its deadline. With neither, it's Unscheduled.

/** The day a task shows up in someone's list (plan first, else the deadline). */
export function showDay(t: Pick<TaskWithPeople, 'plan_date' | 'due_date'>): string | null {
  return t.plan_date ?? t.due_date ?? null;
}

/** Deadline is today or already passed. */
export function isDeadlineNow(t: Pick<TaskWithPeople, 'due_date'>, today: string): boolean {
  return !!t.due_date && t.due_date <= today;
}

export function isLate(t: Pick<TaskWithPeople, 'due_date'>, today: string): boolean {
  return !!t.due_date && t.due_date < today;
}

/** A plan that slipped: planned for an earlier day, not done, and not (yet) a deadline problem. */
export function carriedOverFrom(t: Pick<TaskWithPeople, 'plan_date' | 'due_date'>, today: string): string | null {
  if (!t.plan_date || t.plan_date >= today) return null;
  if (isDeadlineNow(t, today)) return null;
  return t.plan_date;
}

/** NEW = sent by someone else (or the system) and not opened/scheduled yet. */
export function isNewTask(t: Pick<TaskWithPeople, 'triage_status' | 'assignee_id'>, meId: string): boolean {
  return t.triage_status === 'pending' && t.assignee_id === meId;
}

export function addDaysIso(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

/** "Dec 15" */
export function shortDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Tue, Dec 22" */
export function dayDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

// Oldest first, so a task you just added lands at the bottom of its list.
const byAdded = (a: TaskWithPeople, b: TaskWithPeople) => a.created_at.localeCompare(b.created_at);

/** Home "My tasks — today": real deadlines, today's plan, and deadlines this week with no plan. */
export function todaySections(tasks: TaskWithPeople[], today: string) {
  const open = tasks.filter((t) => t.status !== 'done');
  const deadlines = open
    .filter((t) => isDeadlineNow(t, today))
    .sort((a, b) => (a.due_date! === b.due_date! ? byAdded(a, b) : a.due_date!.localeCompare(b.due_date!)));
  const planned = open
    .filter((t) => !isDeadlineNow(t, today) && !!t.plan_date && t.plan_date <= today)
    .sort(byAdded);
  const weekOut = addDaysIso(today, 6);
  const dueSoonUnplanned = open
    .filter((t) => !!t.due_date && t.due_date > today && t.due_date <= weekOut && !t.plan_date)
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  return { deadlines, planned, dueSoonUnplanned };
}

/**
 * Tasks page list: Deadlines (today and late) pinned first, then one section per
 * remaining day of this week (today through Sunday) by the day each task shows
 * up, then Unscheduled. Anything for a later week stays off the list until its
 * week arrives (it's on the calendar). Day sections always render so every day
 * is a drag-and-drop target.
 */
export function weekListGroups(
  tasks: TaskWithPeople[],
  today: string,
  isFlagged: (t: TaskWithPeople) => boolean = () => false,
): DayGroup[] {
  const todayD = new Date(today + 'T00:00:00');
  const mondayOffset = (todayD.getDay() + 6) % 7; // days since Monday (0 = Monday)
  const weekStart = new Date(todayD);
  weekStart.setDate(weekStart.getDate() - mondayOffset);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  const weekEndIso = isoDate(weekEnd);

  const deadlines: TaskWithPeople[] = [];
  const byDate = new Map<string, TaskWithPeople[]>();
  const unscheduled: TaskWithPeople[] = [];

  for (const t of tasks) {
    if (isDeadlineNow(t, today)) {
      deadlines.push(t);
      continue;
    }
    const day = showDay(t);
    if (!day) {
      unscheduled.push(t);
    } else if (day <= weekEndIso) {
      const key = day < today ? today : day; // carried-over plans sit in Today
      const list = byDate.get(key) ?? [];
      list.push(t);
      byDate.set(key, list);
    }
  }

  deadlines.sort((a, b) => (a.due_date! === b.due_date! ? byAdded(a, b) : a.due_date!.localeCompare(b.due_date!)));
  // New things (NEW badge or a new comment) go to the top of Unscheduled.
  unscheduled.sort((a, b) => Number(isFlagged(b)) - Number(isFlagged(a)) || byAdded(a, b));

  const groups: DayGroup[] = [];
  if (deadlines.length > 0) groups.push({ key: 'deadlines', label: 'Deadlines — today and late', items: deadlines });

  for (const d = new Date(todayD); ; d.setDate(d.getDate() + 1)) {
    const iso = isoDate(d);
    if (iso > weekEndIso) break;
    groups.push({
      key: iso,
      label: iso === today ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'long' }),
      items: (byDate.get(iso) ?? []).sort(byAdded),
    });
  }

  groups.push({ key: 'no_date', label: 'Unscheduled', items: unscheduled });

  return groups;
}

export const PRIORITY_META: Record<Priority, { label: string; dot: string; text: string; pill: string }> = {
  p1: { label: 'P1', dot: 'bg-priority-p1', text: 'text-priority-p1', pill: 'bg-priority-p1/15 text-priority-p1' },
  p2: { label: 'P2', dot: 'bg-priority-p2', text: 'text-priority-p2', pill: 'bg-priority-p2/15 text-priority-p2' },
  p3: { label: 'P3', dot: 'bg-priority-p3', text: 'text-priority-p3', pill: 'bg-priority-p3/15 text-priority-p3' },
  p4: { label: 'P4', dot: 'bg-priority-p4', text: 'text-priority-p4', pill: 'bg-priority-p4/15 text-priority-p4' },
};

// ── Three-tier priority overlay (the brief's only priority vocabulary) ──
// 🔴 Before you sleep · 🟡 This week · ⚪ When you get to it. Maps onto the stored
// p1–p4 enum so we keep the existing schema/data: p1→sleep, p2/p3→week, p4→whenever.
export const TIERS: { value: PriorityTier; label: string; emoji: string }[] = [
  { value: 'sleep', label: 'Before you sleep', emoji: '🔴' },
  { value: 'week', label: 'This week', emoji: '🟡' },
  { value: 'whenever', label: 'When you get to it', emoji: '⚪' },
];

export const TIER_META: Record<PriorityTier, { label: string; emoji: string; dot: string; text: string }> = {
  sleep: { label: 'Before you sleep', emoji: '🔴', dot: 'bg-priority-p1', text: 'text-priority-p1' },
  week: { label: 'This week', emoji: '🟡', dot: 'bg-priority-p2', text: 'text-priority-p2' },
  whenever: { label: 'When you get to it', emoji: '⚪', dot: 'bg-priority-p4', text: 'text-priority-p4' },
};

export function tierForPriority(p: Priority): PriorityTier {
  if (p === 'p1') return 'sleep';
  if (p === 'p4') return 'whenever';
  return 'week';
}

export function priorityForTier(t: PriorityTier): Priority {
  if (t === 'sleep') return 'p1';
  if (t === 'whenever') return 'p4';
  return 'p3';
}

/** Friendly relative label for a due date (for task rows). */
export function dueLabel(dueDate: string | null, today: string): string {
  if (!dueDate) return '';
  if (dueDate === today) return 'Today';
  const due = new Date(dueDate + 'T00:00:00');
  const ref = new Date(today + 'T00:00:00');
  const diff = Math.round((due.getTime() - ref.getTime()) / 86_400_000);
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff < 0) return `${Math.abs(diff)} days ago`;
  return due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
