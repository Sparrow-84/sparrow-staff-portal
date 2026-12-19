import { useState, useEffect, useRef, type ReactNode } from 'react';
import type { Profile, TaskComment, TaskStatus, TaskWithPeople } from '@/lib/types';
import type { AppNotification } from '@/lib/social';
import type { QuickWin } from '@/lib/quickwins';
import type { CalendarEvent } from '@/lib/calendar';
import type { View } from '../Sidebar';
import { acceptTask, deferTask, INV_REMINDER_LOCKED_MSG, isLockedInvReminder, pushBackTask, setTaskStatus } from '@/lib/data';
import { markAllRead, markRead } from '@/lib/social';
import { addQuickWinNote, QUICK_WIN_EMOJI } from '@/lib/quickwins';
import { expandEvents, KIND_LABEL, getLayerPill } from '@/lib/calendar';
import { carriedOverFrom, dayDate, isLate, isNewTask, isoDate, PRIORITY_META, shortDate, TIER_META, tierForPriority, todaySections } from '@/lib/tasks';
import { CarriedOverChip, DeadlineText, DueTodayBadge, FlagIcon, LateBadge, NewBadge, tasksWithNewComments } from '../tasks/TaskBadges';

/** Everything a widget might need — passed whole so each widget reads what it uses. */
export interface WidgetContext {
  me: Profile;
  tasks: TaskWithPeople[];
  comments: TaskComment[];
  notifications: AppNotification[];
  wins: QuickWin[];
  events: CalendarEvent[];
  notedEventIds: Set<string>;
  reports: Profile[];
  today: string;
  onChanged: () => void;
  onOpenTask: (t: TaskWithPeople) => void;
  onOpenEvent: (e: CalendarEvent) => void;
  onNavigate: (v: View) => void;
  weekendVisible: boolean;
  onToggleWeekend: () => void;
}

export type WidgetKey =
  | 'today_tasks'
  | 'triage'
  | 'team_pulse'
  | 'upcoming_meetings'
  | 'notifications'
  | 'quick_wins'
  | 'mini_calendar'
  | 'my_week';

interface WidgetDef {
  key: WidgetKey;
  label: string;
  Comp: (props: { ctx: WidgetContext }) => ReactNode;
  HeaderRight?: (props: { ctx: WidgetContext }) => ReactNode;
  managerOnly?: boolean;
  wide?: boolean; // spans both columns on large screens
}

// ── Shared card chrome ────────────────────────────────────────────────
export function WidgetCard({
  title,
  headerRight,
  children,
}: {
  title: string;
  headerRight?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface shadow-card">
      <header className="flex items-center justify-between gap-2 border-b border-sparrow-rule dark:border-sparrow-dark-border px-4 py-2.5">
        <h2 className="font-serif text-base font-semibold text-sparrow-green dark:text-sparrow-dark-green">{title}</h2>
        {headerRight}
      </header>
      <div className="flex-1 px-4 py-3">{children}</div>
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-center text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{children}</p>;
}

function addDays(today: string, n: number): string {
  const d = new Date(today + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

// ── My tasks — today ──────────────────────────────────────────────────
// Two sections: real deadlines (today or late, in red) and what you planned
// for today. Plans you didn't get to roll forward with a "Carried over" tag.
// Click a task to open it (and change its day there).
function TodayTasksWidget({ ctx }: { ctx: WidgetContext }) {
  const [fading, setFading] = useState<Set<string>>(new Set());
  const pendingTimeouts = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    return () => {
      pendingTimeouts.current.forEach((id) => clearTimeout(id));
    };
  }, []);

  const mine = ctx.tasks.filter((t) => t.assignee_id === ctx.me.id && t.status !== 'done');
  const { deadlines, planned, dueSoonUnplanned } = todaySections(mine, ctx.today);
  const newCommentIds = tasksWithNewComments(ctx.notifications);

  function complete(t: TaskWithPeople) {
    if (isLockedInvReminder(t)) {
      window.alert(INV_REMINDER_LOCKED_MSG);
      return;
    }
    setFading((s) => new Set(s).add(t.id));
    const write = setTaskStatus(t.id, 'done');
    const tid = window.setTimeout(() => {
      pendingTimeouts.current.delete(t.id);
      ctx.onChanged();
    }, 450);
    pendingTimeouts.current.set(t.id, tid);
    write.catch(() => {
      setFading((s) => {
        const next = new Set(s);
        next.delete(t.id);
        return next;
      });
    });
  }

  async function plan(id: string, day: string | null) {
    await deferTask(id, day);
    ctx.onChanged();
  }

  if (deadlines.length === 0 && planned.length === 0 && dueSoonUnplanned.length === 0) {
    return (
      <div className="py-3 text-center">
        <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">You've done all of today's tasks! 🎉</p>
        <button onClick={() => ctx.onNavigate('tasks')} className="btn-ghost mt-2 text-sparrow-green dark:text-sparrow-dark-green">
          Get ahead on next week →
        </button>
      </div>
    );
  }

  function row(t: TaskWithPeople, kind: 'deadline' | 'planned') {
    const meta = PRIORITY_META[t.priority];
    const isFading = fading.has(t.id);
    const late = isLate(t, ctx.today);
    const carried = kind === 'planned' ? carriedOverFrom(t, ctx.today) : null;
    return (
      <li
        key={t.id}
        onClick={() => ctx.onOpenTask(t)}
        className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 transition ${
          kind === 'deadline'
            ? 'bg-red-50 dark:bg-red-500/10 hover:bg-red-100/70 dark:hover:bg-red-500/20'
            : 'hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
        } ${isFading ? 'line-through opacity-50' : ''}`}
      >
        <button
          onClick={(e) => {
            e.stopPropagation();
            complete(t);
          }}
          aria-label="Complete task"
          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 bg-white dark:bg-sparrow-dark-surface transition hover:bg-sparrow-sage dark:hover:bg-sparrow-green/15 ${meta.text.replace('text-', 'border-')}`}
        >
          {isFading && <span className="h-2.5 w-2.5 rounded-full bg-sparrow-green" />}
        </button>
        {isNewTask(t, ctx.me.id) && <NewBadge />}
        {kind === 'deadline' && (late ? <LateBadge /> : <DueTodayBadge />)}
        <span className="min-w-0 flex-1 truncate text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{t.title}</span>
        {newCommentIds.has(t.id) && <span title="New comment" aria-label="New comment">💬</span>}
        {kind === 'deadline' && late && t.due_date && (
          <span className="shrink-0 text-xs font-medium text-priority-p1">was due {shortDate(t.due_date)}</span>
        )}
        {kind === 'planned' && t.due_date && <DeadlineText due={t.due_date} />}
        {carried && (
          <span onClick={(e) => e.stopPropagation()}>
            <CarriedOverChip task={t} from={carried} today={ctx.today} allTasks={mine} onMove={(id, d) => void plan(id, d)} />
          </span>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-4">
      {deadlines.length > 0 && (
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-priority-p1">
            <FlagIcon /> Deadlines — due today or late
          </p>
          <ul className="space-y-1">{deadlines.map((t) => row(t, 'deadline'))}</ul>
        </div>
      )}
      {planned.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-sparrow-green dark:text-sparrow-dark-green">
            Planned for today
          </p>
          <ul className="space-y-1">{planned.map((t) => row(t, 'planned'))}</ul>
        </div>
      )}
      {dueSoonUnplanned.length > 0 && (
        <div className="rounded-lg bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-3 py-2">
          <p className="mb-1 text-xs font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">Due this week, not planned for a day yet</p>
          <ul className="space-y-1">
            {dueSoonUnplanned.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                {isNewTask(t, ctx.me.id) && <NewBadge />}
                <button onClick={() => ctx.onOpenTask(t)} className="min-w-0 flex-1 truncate text-left text-sm text-sparrow-ink dark:text-sparrow-dark-ink hover:underline">
                  {t.title}
                </button>
                <span className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Due {dayDate(t.due_date!)}</span>
                <button onClick={() => void plan(t.id, ctx.today)} className="rounded-md bg-sparrow-green px-2 py-1 text-xs font-medium text-white hover:bg-sparrow-green-dark">
                  Plan for today
                </button>
                <button onClick={() => ctx.onOpenTask(t)} className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border px-2 py-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink">
                  Pick a day
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── Triage inbox ──────────────────────────────────────────────────────
// Collapses into the same date input used across the app (type-or-pick-from-calendar)
// once opened, so "Pick a date" isn't limited to a couple of preset offsets.
function DatePickerChip({ active, today, onOpen, onPick }: { active: boolean; today: string; onOpen: () => void; onPick: (date: string) => void }) {
  if (active) {
    return (
      <input
        type="date"
        autoFocus
        min={today}
        className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-1.5 py-1 text-xs text-sparrow-ink dark:text-sparrow-dark-ink focus:border-sparrow-green dark:focus:border-sparrow-dark-green focus:outline-none focus:ring-1 focus:ring-sparrow-green dark:focus:ring-sparrow-dark-green"
        onChange={(e) => onPick(e.target.value)}
      />
    );
  }
  return (
    <button onClick={onOpen} className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border px-2 py-1 text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink">
      Pick a date
    </button>
  );
}

function TriageWidget({ ctx }: { ctx: WidgetContext }) {
  const pending = ctx.tasks.filter(
    (t) => t.assignee_id === ctx.me.id && t.triage_status === 'pending' && t.status !== 'done',
  );
  // Unscheduled tasks now live at the bottom of the Tasks page, so this widget
  // only holds what's new from other people or the system.
  const unscheduled: TaskWithPeople[] = [];

  const [pushBackTarget, setPushBackTarget] = useState<TaskWithPeople | null>(null);
  const [pushBackNote, setPushBackNote] = useState('');
  const [pushBackBusy, setPushBackBusy] = useState(false);
  const [dateTarget, setDateTarget] = useState<string | null>(null);

  async function accept(id: string) {
    await acceptTask(id);
    ctx.onChanged();
  }
  async function defer(id: string, days: number) {
    await deferTask(id, addDays(ctx.today, days));
    ctx.onChanged();
  }
  async function deferToDate(id: string, dueDate: string) {
    if (!dueDate) return;
    await deferTask(id, dueDate);
    setDateTarget(null);
    ctx.onChanged();
  }
  async function confirmPushBack() {
    if (!pushBackTarget) return;
    setPushBackBusy(true);
    try {
      await pushBackTask(pushBackTarget, pushBackNote.trim());
      setPushBackTarget(null);
      ctx.onChanged();
    } finally {
      setPushBackBusy(false);
    }
  }

  if (pending.length === 0 && unscheduled.length === 0)
    return <Empty>No incoming tasks — you're all caught up. ✨</Empty>;

  const showLabels = pending.length > 0 && unscheduled.length > 0;

  return (
    <>
    <div className="space-y-3">
      {pending.length > 0 && (
        <div>
          {showLabels && (
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">
              Needs response
            </p>
          )}
          <ul className="space-y-2">
            {pending.map((t) => (
              <li key={t.id} className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2">
                <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{t.title}</p>
                <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  From {t.creator?.full_name ?? 'the system'}{t.due_date ? ` · Due ${shortDate(t.due_date)}` : ''}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <button onClick={() => void defer(t.id, 0)} className="rounded-md bg-sparrow-green px-2 py-1 font-medium text-white hover:bg-sparrow-green-dark">
                    Today
                  </button>
                  <button onClick={() => void accept(t.id)} className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border px-2 py-1 text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink">
                    Unscheduled
                  </button>
                  <DatePickerChip
                    active={dateTarget === t.id}
                    today={ctx.today}
                    onOpen={() => setDateTarget(t.id)}
                    onPick={(d) => void deferToDate(t.id, d)}
                  />
                  {t.created_by && (
                    <button
                      onClick={() => { setPushBackTarget(t); setPushBackNote(''); }}
                      className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border px-2 py-1 text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
                    >
                      Send back
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {unscheduled.length > 0 && (
        <div>
          {showLabels && (
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">
              Unscheduled
            </p>
          )}
          <ul className="space-y-2">
            {unscheduled.map((t) => (
              <li key={t.id} className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2">
                <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{t.title}</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <button onClick={() => void defer(t.id, 0)} className="rounded-md bg-sparrow-green px-2 py-1 font-medium text-white hover:bg-sparrow-green-dark">
                    Today
                  </button>
                  <DatePickerChip
                    active={dateTarget === t.id}
                    today={ctx.today}
                    onOpen={() => setDateTarget(t.id)}
                    onPick={(d) => void deferToDate(t.id, d)}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
    {pushBackTarget && (
      <div className="fixed inset-0 z-50 grid place-items-center bg-sparrow-ink/30 p-4">
        <div className="w-full max-w-sm rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-5 shadow-card">
          <h3 className="font-serif text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Send back "{pushBackTarget.title}"</h3>
          <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            It goes back to {pushBackTarget.creator?.full_name ?? 'the person who sent it'} with your note as a comment.
          </p>
          <textarea
            autoFocus
            className="field-input mt-3 resize-none"
            rows={3}
            placeholder="e.g. This falls to Resident Services. Can you send it their way?"
            value={pushBackNote}
            onChange={(e) => setPushBackNote(e.target.value)}
          />
          <div className="mt-3 flex justify-end gap-2">
            <button
              onClick={() => setPushBackTarget(null)}
              disabled={pushBackBusy}
              className="btn-ghost text-sm"
            >
              Cancel
            </button>
            <button
              onClick={() => void confirmPushBack()}
              disabled={pushBackBusy}
              className="btn-primary text-sm"
            >
              {pushBackBusy ? 'Sending…' : 'Send back'}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

// ── Notifications ─────────────────────────────────────────────────────
function describe(n: AppNotification): string {
  const who = n.actor?.full_name ?? 'Someone';
  if (n.type === 'mentioned') return `${who} mentioned you`;
  if (n.type === 'event_invited') return `${who} added you to an event`;
  if (n.type === 'event_removed') return `${who} removed you from an event`;
  if (n.type === 'event_updated') return `${who} changed an event`;
  if (n.type === 'event_deleted') return `${who} deleted an event`;
  if (n.type === 'lcp_event_updated') return `${who} changed an LCP event`;
  if (n.type === 'lcp_event_deleted') return `${who} deleted an LCP event`;
  if (n.type === 'poll_invited') return `${who} wants to find a meeting time (Calendar → Polls)`;
  if (n.type === 'poll_nudge') return 'Reminder: a meeting poll needs your answer (Calendar → Polls)';
  if (n.type === 'poll_answered') return 'Everyone has answered your meeting poll';
  if (n.type === 'poll_cancelled') return `${who} cancelled a meeting poll`;
  if (n.type === 'edited') return `${who} updated a task assigned to you`;
  return `${who} commented on a task`;
}

const HIDDEN_TASK_NOTICES = new Set(['assigned', 'edited', 'pushed_back']);

function NotificationsWidget({ ctx }: { ctx: WidgetContext }) {
  // Tasks no longer send 'assigned'/'edited'/'pushed_back' notices (0266); hide old ones.
  const displayItems = ctx.notifications
    .filter((n) => !n.read && !HIDDEN_TASK_NOTICES.has(n.type))
    .slice(0, 6);

  async function open(n: AppNotification) {
    await markRead(n.id);
    const t = n.task_id ? ctx.tasks.find((x) => x.id === n.task_id) : undefined;
    if (t) ctx.onOpenTask(t);
    ctx.onChanged();
  }
  async function clearAll() {
    await markAllRead();
    ctx.onChanged();
  }

  if (displayItems.length === 0) return <Empty>You're all caught up.</Empty>;
  return (
    <>
      <ul className="space-y-1">
        {displayItems.map((n) => (
          <li key={n.id}>
            <button
              onClick={() => void open(n)}
              className="block w-full rounded-lg bg-sparrow-sage/40 dark:bg-sparrow-green/10 px-2 py-1.5 text-left transition hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2"
            >
              <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{describe(n)}</p>
              {n.body && <p className="truncate text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{n.body}</p>}
            </button>
          </li>
        ))}
      </ul>
      <button onClick={() => void clearAll()} className="mt-2 text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline">
        Mark all read
      </button>
    </>
  );
}

// ── Quick wins ────────────────────────────────────────────────────────
function QuickWinsWidget({ ctx }: { ctx: WidgetContext }) {
  if (ctx.wins.length === 0) return <Empty>Wins will show up here as work lands. 🎉</Empty>;

  async function note(id: string) {
    const text = window.prompt('Add a note to this win:');
    if (!text) return;
    await addQuickWinNote(id, text.trim());
    ctx.onChanged();
  }

  return (
    <ul className="space-y-2">
      {ctx.wins.slice(0, 5).map((w) => (
        <li key={w.id} className="flex gap-2">
          <span aria-hidden>{QUICK_WIN_EMOJI[w.kind]}</span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{w.title}</p>
            {w.detail && <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{w.detail}</p>}
            {w.note ? (
              <p className="mt-0.5 text-xs italic text-sparrow-gray dark:text-sparrow-dark-gray">“{w.note}”</p>
            ) : (
              <button onClick={() => void note(w.id)} className="mt-0.5 text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline">
                + Add a note
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

// ── Upcoming meetings (today + next 2 days) ───────────────────────────
function timeLabel(d: Date, allDay: boolean): string {
  if (allDay) return 'all day';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function dayLabel(d: Date, todayStart: Date): string {
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, todayStart)) return 'Today';
  const tomorrow = new Date(todayStart);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameDay(d, tomorrow)) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function UpcomingMeetingsWidget({ ctx }: { ctx: WidgetContext }) {
  const todayStart = new Date(ctx.today + 'T00:00:00');
  const to = new Date(todayStart);
  to.setDate(to.getDate() + 3);
  const now = new Date();
  const occ = expandEvents(ctx.events, todayStart, to)
    .filter((o) => {
      if (o.event.all_day) return true;
      if (!o.event.ends_at) return o.occursAt >= now;
      const durationMs = new Date(o.event.ends_at).getTime() - new Date(o.event.starts_at).getTime();
      return new Date(o.occursAt.getTime() + durationMs) >= now;
    })
    .slice(0, 6);

  if (occ.length === 0) return <Empty>Nothing scheduled in the next few days.</Empty>;

  const groups: { dayKey: string; label: string; items: typeof occ }[] = [];
  for (const o of occ) {
    const d = o.occursAt;
    const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const last = groups[groups.length - 1];
    if (last?.dayKey === dayKey) {
      last.items.push(o);
    } else {
      groups.push({ dayKey, label: dayLabel(d, todayStart), items: [o] });
    }
  }

  return (
    <div className="space-y-3">
      {groups.map((g) => (
        <div key={g.dayKey}>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sparrow-muted">{g.label}</p>
          <ul className="space-y-1.5">
            {g.items.map((o, i) => (
              <li key={`${o.event.id}-${i}`} className="flex items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${getLayerPill(o.event)}`}>
                  {timeLabel(o.occursAt, o.event.all_day)}
                </span>
                <span className="min-w-0 truncate text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{o.event.title}</span>
                {ctx.notedEventIds.has(o.event.id) && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-black/40 bg-white dark:bg-sparrow-dark-surface" aria-hidden />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

// ── Mini calendar (this month; dots on days with events) ──────────────
function MiniCalendarWidget({ ctx }: { ctx: WidgetContext }) {
  const ref = new Date(ctx.today + 'T00:00:00');
  const year = ref.getFullYear();
  const month = ref.getMonth();
  const first = new Date(year, month, 1);
  const startPad = first.getDay(); // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const monthStart = new Date(year, month, 1);
  const monthEnd = new Date(year, month + 1, 0, 23, 59);
  const busy = new Set(expandEvents(ctx.events, monthStart, monthEnd).map((o) => o.occursAt.getDate()));

  const cells: (number | null)[] = [];
  for (let i = 0; i < startPad; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  return (
    <div>
      <p className="mb-2 text-center text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
        {ref.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
      </p>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[11px]">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <span key={i} className="text-sparrow-gray dark:text-sparrow-dark-gray">{d}</span>
        ))}
        {cells.map((d, i) => {
          const isToday = d === ref.getDate();
          return (
            <button
              key={i}
              onClick={() => d && ctx.onNavigate('calendar')}
              disabled={!d}
              className={`relative grid h-7 place-items-center rounded-md ${
                isToday ? 'bg-sparrow-green font-semibold text-white' : d ? 'hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2' : ''
              }`}
            >
              {d}
              {d && busy.has(d) && !isToday && (
                <span className="absolute bottom-1 h-1 w-1 rounded-full bg-sparrow-gold" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Team pulse (managers/admins) ──────────────────────────────────────
function TeamPulseWidget({ ctx }: { ctx: WidgetContext }) {
  if (ctx.reports.length === 0) return <Empty>No direct reports.</Empty>;

  const stat = (id: string) => {
    const theirs = ctx.tasks.filter((t) => t.assignee_id === id && t.status !== 'done');
    const overdue = theirs.filter((t) => isLate(t, ctx.today)).length;
    return { open: theirs.length, overdue };
  };

  return (
    <ul className="space-y-1.5">
      {ctx.reports.map((r) => {
        const s = stat(r.id);
        const color = s.overdue > 0 ? 'bg-priority-p1' : s.open > 0 ? 'bg-sparrow-gold' : 'bg-sparrow-green';
        return (
          <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2 text-sparrow-ink dark:text-sparrow-dark-ink">
              <span className={`h-2 w-2 rounded-full ${color}`} aria-hidden />
              {r.full_name}
            </span>
            <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              {s.open} open{s.overdue > 0 ? ` · ${s.overdue} overdue` : ''}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ── My week (tasks + events, Mon–Sun) ────────────────────────────────
const WEEK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
};

type WeekTooltipState =
  | { kind: 'task'; task: TaskWithPeople; x: number; y: number }
  | { kind: 'event'; event: CalendarEvent; occursAt: Date; x: number; y: number };

function WeekTooltip({ state }: { state: WeekTooltipState }) {
  const left = state.x > window.innerWidth - 290 ? state.x - 274 : state.x + 14;
  const top = state.y + 16;
  if (state.kind === 'task') {
    const tier = TIER_META[tierForPriority(state.task.priority)];
    return (
      <div className="pointer-events-none fixed z-50 w-64 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-3 shadow-lg" style={{ left, top }}>
        <p className="text-sm font-medium leading-snug text-sparrow-ink dark:text-sparrow-dark-ink">{state.task.title}</p>
        <div className="mt-2 flex items-center gap-1.5">
          <span className={`h-2 w-2 shrink-0 rounded-full ${tier.dot}`} aria-hidden />
          <span className={`text-xs font-medium ${tier.text}`}>{tier.label}</span>
        </div>
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{WEEK_STATUS_LABELS[state.task.status]}</p>
        {state.task.notes && <p className="mt-2 line-clamp-3 text-xs text-sparrow-ink/70">{state.task.notes}</p>}
      </div>
    );
  }
  return (
    <div className="pointer-events-none fixed z-50 w-64 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-3 shadow-lg" style={{ left, top }}>
      <p className="text-sm font-medium leading-snug text-sparrow-ink dark:text-sparrow-dark-ink">{state.event.title}</p>
      <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{state.event.is_personal ? 'Personal — only you can see this' : (state.event.label?.name ?? KIND_LABEL[state.event.kind])}</p>
      {!state.event.all_day && (
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          {state.occursAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
        </p>
      )}
      {state.event.location && <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{state.event.location}</p>}
    </div>
  );
}

function getWeekBounds(today: string): { weekStart: string; weekEnd: string } {
  const d = new Date(today + 'T00:00:00');
  const sunday = new Date(d);
  sunday.setDate(d.getDate() - d.getDay()); // back to this week's Sunday
  const saturday = new Date(sunday);
  saturday.setDate(sunday.getDate() + 6);
  return { weekStart: isoDate(sunday), weekEnd: isoDate(saturday) };
}

function DayDetailPopup({
  date,
  events,
  tasks,
  notedEventIds,
  onClose,
  onNavigateToTask,
  onOpenEvent,
}: {
  date: string;
  events: { event: CalendarEvent; occursAt: Date }[];
  tasks: TaskWithPeople[];
  notedEventIds: Set<string>;
  onClose: () => void;
  onNavigateToTask: (id: string) => void;
  onOpenEvent: (e: CalendarEvent) => void;
}) {
  const heading = new Date(date + 'T12:00:00').toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  return (
    <>
      <div className="fixed inset-0 z-40 bg-sparrow-ink/20" onClick={onClose} aria-hidden />
      <div className="fixed left-1/2 top-1/2 z-50 w-80 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-4 py-3">
          <h3 className="font-serif text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{heading}</h3>
          <button onClick={onClose} className="btn-ghost" aria-label="Close">✕</button>
        </div>
        <div className="max-h-96 overflow-y-auto px-4 py-3">
          {events.length === 0 && tasks.length === 0 && (
            <p className="py-4 text-center text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Nothing scheduled for this day.</p>
          )}
          {events.length > 0 && (
            <div className={tasks.length > 0 ? 'mb-4' : ''}>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Events</p>
              <div className="space-y-2">
                {events.map((o, i) => (
                  <button
                    key={`${o.event.id}-${i}`}
                    onClick={() => { onOpenEvent(o.event); onClose(); }}
                    className="block w-full rounded-lg bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-3 py-2 text-left hover:bg-sparrow-sage/30 dark:hover:bg-sparrow-green/10"
                  >
                    <p className="flex items-center gap-1.5 text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                      <span className="min-w-0 truncate">{o.event.title}</span>
                      {notedEventIds.has(o.event.id) && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-black/40 bg-white dark:bg-sparrow-dark-surface" aria-hidden />
                      )}
                    </p>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                      {!o.event.all_day && (
                        <span>{o.occursAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                      )}
                      {o.event.location && <span>{o.event.location}</span>}
                      <span>{o.event.is_personal ? 'Personal' : (o.event.label?.name ?? KIND_LABEL[o.event.kind])}</span>
                      <span className="ml-auto font-medium text-sparrow-green dark:text-sparrow-dark-green">Open notes →</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
          {tasks.length > 0 && (
            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Tasks</p>
              <div className="space-y-1.5">
                {tasks.map((t) => {
                  const tier = TIER_META[tierForPriority(t.priority)];
                  return (
                    <button
                      key={t.id}
                      onClick={() => { onNavigateToTask(t.id); }}
                      className="block w-full rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-3 py-2 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${tier.dot}`} aria-hidden />
                        <span className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{t.title}</span>
                      </div>
                      <div className="mt-0.5 flex gap-3">
                        <span className={`text-xs ${tier.text}`}>{tier.label}</span>
                        <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{WEEK_STATUS_LABELS[t.status]}</span>
                      </div>
                      {t.notes && (
                        <p className="mt-1 line-clamp-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{t.notes}</p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function MyWeekWidget({ ctx }: { ctx: WidgetContext }) {
  const { weekStart, weekEnd } = getWeekBounds(ctx.today);
  const [tooltip, setTooltip] = useState<WeekTooltipState | null>(null);
  const [dayPopup, setDayPopup] = useState<string | null>(null);

  const weekEvents = expandEvents(
    ctx.events,
    new Date(weekStart + 'T00:00:00'),
    new Date(weekEnd + 'T23:59:59'),
  );

  // Week view rule: a deadline in this week shows on its deadline day; otherwise a
  // task shows on the day it's planned for. (No double entries.)
  const inWeek = (d: string | null | undefined) => !!d && d >= weekStart && d <= weekEnd;
  const weekDay = (t: TaskWithPeople): string | null =>
    inWeek(t.due_date) ? t.due_date! : inWeek(t.plan_date) ? t.plan_date! : null;
  const myTasks = ctx.tasks.filter(
    (t) => t.assignee_id === ctx.me.id && t.status !== 'done' && weekDay(t) !== null,
  );

  const weekSunday = new Date(weekStart + 'T12:00:00');
  const allDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekSunday);
    d.setDate(weekSunday.getDate() + i);
    const dStr = isoDate(d);
    const dow = d.getDay();
    return {
      date: dStr,
      weekday: d.toLocaleDateString(undefined, { weekday: 'short' }),
      dayNum: d.getDate(),
      isToday: dStr === ctx.today,
      isPast: dStr < ctx.today,
      isWeekend: dow === 0 || dow === 6,
    };
  });

  const days = allDays.filter((d) => d.isToday || !d.isWeekend || ctx.weekendVisible);

  return (
    <>
      <div className="mb-2 flex justify-end">
        <button
          onClick={() => ctx.onNavigate('calendar')}
          className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline"
        >
          My calendar →
        </button>
      </div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {days.map(({ date, weekday, dayNum, isToday, isPast }) => {
          const dayEvents = weekEvents.filter((o) => isoDate(o.occursAt) === date);
          const dayTasks = myTasks.filter((t) => weekDay(t) === date);

          if (isPast && !isToday) {
            const hasContent = dayEvents.length > 0 || dayTasks.length > 0;
            return (
              <button
                key={date}
                onClick={() => setDayPopup(date)}
                className="flex w-8 shrink-0 flex-col items-center py-1 transition-opacity hover:opacity-70"
                title={`View ${weekday}`}
              >
                <p className="text-[9px] font-medium uppercase leading-none text-sparrow-gray dark:text-sparrow-dark-gray opacity-50">
                  {weekday.charAt(0)}
                </p>
                <p className="mt-0.5 text-[10px] leading-none text-sparrow-gray dark:text-sparrow-dark-gray opacity-40">{dayNum}</p>
                {hasContent && (
                  <span className="mt-1.5 h-1 w-1 rounded-full bg-sparrow-gray dark:bg-sparrow-dark-border opacity-30" aria-hidden />
                )}
              </button>
            );
          }

          return (
            <div
              key={date}
              onClick={() => setDayPopup(date)}
              className={`min-h-[100px] min-w-[64px] flex-1 cursor-pointer rounded-lg p-1.5 transition-colors hover:ring-1 hover:ring-sparrow-green/40 ${
                isToday
                  ? 'bg-sparrow-green/10 ring-1 ring-sparrow-green/30'
                  : 'bg-sparrow-mist/40 dark:bg-black/20'
              }`}
            >
              <div className="mb-1.5 text-center">
                <p className={`text-[10px] font-medium uppercase tracking-wide ${isToday ? 'text-sparrow-green dark:text-sparrow-dark-green' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
                  {weekday}
                </p>
                <p className={`text-sm font-semibold leading-none ${isToday ? 'text-sparrow-green dark:text-sparrow-dark-green' : 'text-sparrow-ink dark:text-sparrow-dark-ink'}`}>
                  {dayNum}
                </p>
              </div>
              {dayEvents.map((o, idx) => (
                <div
                  key={`${o.event.id}-${idx}`}
                  className={`mb-0.5 flex items-center gap-1 rounded px-1 py-0.5 text-[10px] ${getLayerPill(o.event)}`}
                  onMouseEnter={(e) => setTooltip({ kind: 'event', event: o.event, occursAt: o.occursAt, x: e.clientX, y: e.clientY })}
                  onMouseLeave={() => setTooltip(null)}
                >
                  <span className="min-w-0 truncate">
                    {!o.event.all_day && (
                      <span className="mr-0.5 opacity-70">
                        {o.occursAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                      </span>
                    )}
                    {o.event.is_personal && <span className="mr-0.5">·</span>}
                    {o.event.title}
                  </span>
                  {ctx.notedEventIds.has(o.event.id) && (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-black/40 bg-white dark:bg-sparrow-dark-surface" aria-hidden />
                  )}
                </div>
              ))}
              {dayTasks.map((t) => {
                const meta = PRIORITY_META[t.priority];
                return (
                  <button
                    key={t.id}
                    onClick={(e) => { e.stopPropagation(); ctx.onOpenTask(t); }}
                    className="mb-0.5 flex w-full items-center gap-1 rounded bg-white/60 dark:bg-sparrow-dark-surface2/60 px-1 py-0.5 text-left text-[10px] hover:bg-white dark:hover:bg-sparrow-dark-surface"
                    onMouseEnter={(e) => setTooltip({ kind: 'task', task: t, x: e.clientX, y: e.clientY })}
                    onMouseLeave={() => setTooltip(null)}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
                    <span className="truncate text-sparrow-ink dark:text-sparrow-dark-ink">{t.title}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {tooltip && <WeekTooltip state={tooltip} />}
      {dayPopup && (
        <DayDetailPopup
          date={dayPopup}
          events={weekEvents.filter((o) => isoDate(o.occursAt) === dayPopup)}
          tasks={myTasks.filter((t) => weekDay(t) === dayPopup)}
          notedEventIds={ctx.notedEventIds}
          onClose={() => setDayPopup(null)}
          onNavigateToTask={(id) => {
            sessionStorage.setItem('sparrow.pendingTaskOpen', id);
            ctx.onNavigate('tasks');
            setDayPopup(null);
          }}
          onOpenEvent={(ev) => {
            ctx.onOpenEvent(ev);
            setDayPopup(null);
          }}
        />
      )}
    </>
  );
}

function MyWeekHeaderRight({ ctx }: { ctx: WidgetContext }) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
      <input
        type="checkbox"
        checked={ctx.weekendVisible}
        onChange={ctx.onToggleWeekend}
        className="h-3 w-3 accent-sparrow-green"
      />
      Weekends
    </label>
  );
}

// ── Catalog (ordered = the default layout, filtered by availability) ──
export const WIDGET_CATALOG: WidgetDef[] = [
  { key: 'today_tasks',       label: 'My tasks — today',    Comp: TodayTasksWidget },
  { key: 'my_week',           label: 'My week',             Comp: MyWeekWidget, HeaderRight: MyWeekHeaderRight },
  { key: 'triage',            label: 'Incoming tasks',      Comp: TriageWidget },
  { key: 'team_pulse',        label: 'Team pulse',          Comp: TeamPulseWidget, managerOnly: true },
  { key: 'upcoming_meetings', label: 'Upcoming meetings',   Comp: UpcomingMeetingsWidget },
  { key: 'notifications',     label: 'Notifications',       Comp: NotificationsWidget },
  { key: 'quick_wins',        label: 'Quick wins',          Comp: QuickWinsWidget },
  { key: 'mini_calendar',     label: 'Calendar',            Comp: MiniCalendarWidget },
];

/** Widgets this user is allowed to place, in default order. */
export function availableWidgets(showTeam: boolean): WidgetDef[] {
  return WIDGET_CATALOG.filter((w) => !w.managerOnly || showTeam);
}

export function widgetDef(key: WidgetKey): WidgetDef | undefined {
  return WIDGET_CATALOG.find((w) => w.key === key);
}
