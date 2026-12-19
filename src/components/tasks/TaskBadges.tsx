import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Priority, TaskWithPeople } from '@/lib/types';
import { addDaysIso, isoDate, shortDate, showDay } from '@/lib/tasks';

/** Opens the browser's month picker on the first click (instead of needing two). */
export function openDatePicker(el: HTMLInputElement | null) {
  try {
    el?.showPicker?.();
  } catch {
    /* older browsers: the normal click still works */
  }
}

// Written out in full so Tailwind keeps these classes.
const RING: Record<Priority, string> = {
  p1: 'border-priority-p1',
  p2: 'border-priority-p2',
  p3: 'border-priority-p3',
  p4: 'border-priority-p4',
};

/** The round, priority-colored check circle used on every task row. */
export function TaskCheckCircle({ priority, done, onClick }: { priority: Priority; done: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={done ? 'Mark not done' : 'Mark done'}
      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 bg-white dark:bg-sparrow-dark-surface transition hover:bg-sparrow-sage dark:hover:bg-sparrow-green/15 ${RING[priority]}`}
    >
      {done && <span className="h-2.5 w-2.5 rounded-full bg-sparrow-green" />}
    </button>
  );
}

// Small badges shared by the Home "My tasks — today" widget and the Tasks page.

export function NewBadge() {
  return (
    <span className="shrink-0 rounded bg-sparrow-green px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
      NEW
    </span>
  );
}

export function LateBadge() {
  return (
    <span className="shrink-0 rounded bg-priority-p1 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
      LATE
    </span>
  );
}

export function DueTodayBadge() {
  return (
    <span className="shrink-0 rounded border border-priority-p1 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-priority-p1">
      DUE TODAY
    </span>
  );
}

export function CommentBadge() {
  return (
    <span className="shrink-0 rounded-full bg-sparrow-sage dark:bg-sparrow-green/15 px-2 py-0.5 text-[11px] text-sparrow-green dark:text-sparrow-dark-green">
      💬 New comment
    </span>
  );
}

/** Small flag + date for a deadline that isn't today/late yet. */
export function DeadlineText({ due }: { due: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
      <FlagIcon /> Deadline {shortDate(due)}
    </span>
  );
}

export function FlagIcon({ className = 'h-3 w-3' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 22V4" />
      <path d="M5 4h12l-2.5 4L17 12H5" />
    </svg>
  );
}

/**
 * "Carried over from Dec 15" — click it to move the task to another day.
 * Opens a small picker: the next two work weeks (with how many tasks are
 * already planned each day), Unscheduled, or any later date. The task chip
 * inside can also be dragged onto a day.
 */
export function CarriedOverChip({
  task,
  from,
  today,
  allTasks,
  onMove,
}: {
  task: TaskWithPeople;
  from: string;
  today: string;
  allTasks: TaskWithPeople[];
  onMove: (taskId: string, planDate: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex">
      <button
        ref={anchor}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300 dark:border-amber-500/40 bg-sparrow-cream dark:bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:border-sparrow-gold"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        Carried over from {shortDate(from)}
        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <MoveDayPopover
          anchor={anchor.current}
          task={task}
          today={today}
          allTasks={allTasks}
          onClose={() => setOpen(false)}
          onPick={(d) => {
            setOpen(false);
            onMove(task.id, d);
          }}
        />
      )}
    </span>
  );
}

function MoveDayPopover({
  anchor,
  task,
  today,
  allTasks,
  onClose,
  onPick,
}: {
  anchor: HTMLElement | null;
  task: TaskWithPeople;
  today: string;
  allTasks: TaskWithPeople[];
  onClose: () => void;
  onPick: (planDate: string | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Rendered on top of the page (not inside the list) so no card edge can clip it.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    function place() {
      if (!anchor) return;
      const a = anchor.getBoundingClientRect();
      const w = Math.min(352, window.innerWidth - 16);
      const h = ref.current?.offsetHeight ?? 320;
      const left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8));
      const below = a.bottom + 8;
      const top = below + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 8) : below;
      setPos({ top, left });
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);
  const [over, setOver] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // Next 10 weekdays starting tomorrow.
  const days = useMemo(() => {
    const out: string[] = [];
    let d = addDaysIso(today, 1);
    while (out.length < 10) {
      const dow = new Date(d + 'T00:00:00').getDay();
      if (dow !== 0 && dow !== 6) out.push(d);
      d = addDaysIso(d, 1);
    }
    return out;
  }, [today]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of allTasks) {
      if (t.status === 'done' || t.id === task.id) continue;
      const day = showDay(t);
      if (day) m.set(day, (m.get(day) ?? 0) + 1);
    }
    return m;
  }, [allTasks, task.id]);

  function dropProps(key: string) {
    return {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        setOver(key);
      },
      onDragLeave: () => setOver((k) => (k === key ? null : k)),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(null);
        onPick(key === 'none' ? null : key);
      },
    };
  }

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="Move to another day"
      onClick={(e) => e.stopPropagation()}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
      className="fixed z-[60] w-[22rem] max-w-[calc(100vw-1rem)] rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card"
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Move to another day</p>
        <button onClick={onClose} className="btn-ghost px-1 text-sparrow-gray" aria-label="Close">✕</button>
      </div>
      <div
        draggable
        onDragStart={(e) => e.dataTransfer.setData('text/plain', task.id)}
        className="mt-2 inline-flex max-w-full cursor-grab items-center gap-2 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-2.5 py-1.5 text-sm shadow-sm active:cursor-grabbing"
        title="Drag onto a day"
      >
        <span aria-hidden className="text-sparrow-gray">⋮⋮</span>
        <span className="truncate text-sparrow-ink dark:text-sparrow-dark-ink">{task.title}</span>
      </div>
      <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Click a day, or drag the task onto one.</p>
      <div className="mt-2 grid grid-cols-5 gap-1.5">
        {days.map((d) => {
          const dt = new Date(d + 'T00:00:00');
          const n = counts.get(d) ?? 0;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              {...dropProps(d)}
              className={`flex flex-col items-center rounded-lg border px-1 py-1.5 text-center transition ${
                over === d
                  ? 'border-sparrow-green bg-sparrow-sage dark:bg-sparrow-green/15'
                  : 'border-sparrow-rule dark:border-sparrow-dark-border hover:border-sparrow-green'
              }`}
            >
              <span className="text-[10px] uppercase text-sparrow-gray dark:text-sparrow-dark-gray">
                {dt.toLocaleDateString(undefined, { weekday: 'short' })}
              </span>
              <span className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{dt.getDate()}</span>
              <span className="text-[10px] text-sparrow-gray dark:text-sparrow-dark-gray">{n === 0 ? '—' : `${n} planned`}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={() => onPick(null)}
          {...dropProps('none')}
          className={`flex-1 rounded-lg border border-dashed px-2 py-2 text-xs transition ${
            over === 'none' ? 'border-sparrow-green bg-sparrow-sage dark:bg-sparrow-green/15' : 'border-sparrow-gray/50 text-sparrow-gray dark:text-sparrow-dark-gray'
          }`}
        >
          Unscheduled
        </button>
        {picking ? (
          <input
            type="date"
            autoFocus
            ref={(el) => openDatePicker(el)}
            onClick={(e) => openDatePicker(e.currentTarget)}
            min={isoDate(new Date())}
            className="field-input flex-1 py-1 text-xs"
            onChange={(e) => e.target.value && onPick(e.target.value)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex-1 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-2 py-2 text-xs text-sparrow-green dark:text-sparrow-dark-green"
          >
            Pick a later date…
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Task ids with an unread comment or @mention in the bell. */
export function tasksWithNewComments(notifications: { read: boolean; type: string; task_id: string | null }[]): Set<string> {
  const s = new Set<string>();
  for (const n of notifications) {
    if (!n.read && n.task_id && (n.type === 'commented' || n.type === 'mentioned')) s.add(n.task_id);
  }
  return s;
}

// ── Tasks on calendars ────────────────────────────────────────────────
// Every calendar shows both dates, styled so you can tell them apart:
// a deadline is a soft-red pill with a flag; a planned day is a dashed green
// outline. If both fall on the same day, it shows once, as the deadline.

export const CAL_DEADLINE_PILL =
  'border border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-400/40 dark:bg-rose-500/10 dark:text-rose-300';
export const CAL_PLAN_PILL =
  'border border-dashed border-sparrow-green/60 bg-white/60 text-sparrow-green dark:border-sparrow-dark-green/60 dark:bg-transparent dark:text-sparrow-dark-green';

export type CalTaskKind = 'deadline' | 'plan';
export interface CalTaskEntry<T> {
  task: T;
  kind: CalTaskKind;
}

/** Day (YYYY-MM-DD) → the task entries to draw that day. */
export function calendarTaskEntries<T extends { due_date: string | null; plan_date?: string | null }>(
  tasks: T[],
): Map<string, CalTaskEntry<T>[]> {
  const map = new Map<string, CalTaskEntry<T>[]>();
  const add = (day: string, e: CalTaskEntry<T>) => {
    const list = map.get(day) ?? [];
    list.push(e);
    map.set(day, list);
  };
  for (const t of tasks) {
    const due = t.due_date?.slice(0, 10) ?? null;
    const plan = t.plan_date?.slice(0, 10) ?? null;
    if (due) add(due, { task: t, kind: 'deadline' });
    if (plan && plan !== due) add(plan, { task: t, kind: 'plan' });
  }
  // Deadlines first within a day.
  for (const list of map.values()) list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'deadline' ? -1 : 1));
  return map;
}

/** The text inside a calendar task pill: a flag for deadlines, "Plan:" for planned days. */
export function CalTaskLabel({ kind, title }: { kind: CalTaskKind; title: string }) {
  return kind === 'deadline' ? (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      <FlagIcon className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">{title}</span>
    </span>
  ) : (
    <span className="block truncate">
      <span className="font-semibold">Plan:</span> {title}
    </span>
  );
}
