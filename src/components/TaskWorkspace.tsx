import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { deleteTask, INV_REMINDER_LOCKED_MSG, isLockedInvReminder, setPlanDate, setTaskStatus, updateTask } from '@/lib/data';
import { useNotifications } from '@/chat/NotificationsContext';
import { tasksWithNewComments } from './tasks/TaskBadges';
import { showDay } from '@/lib/tasks';
import type { Profile, TaskComment, TaskStatus, TaskWithPeople } from '@/lib/types';
import { TaskPanel } from './TaskPanel';
import { TaskListView } from './tasks/TaskListView';
import { TaskBoardView } from './tasks/TaskBoardView';
import { TaskCalendarView } from './tasks/TaskCalendarView';
import { TaskArchiveView } from './tasks/TaskArchiveView';
import { TaskPlannerView } from './tasks/TaskPlannerView';

type Layout = 'list' | 'board' | 'planner' | 'calendar' | 'archive';
const LAYOUTS: { value: Layout; label: string }[] = [
  { value: 'list', label: 'List' },
  { value: 'board', label: 'Board' },
  { value: 'planner', label: 'Planner' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'archive', label: 'Archive' },
];

interface Props {
  currentUser: Profile;
  profiles: Profile[];
  tasks: TaskWithPeople[];
  comments: TaskComment[];
  today: string;
  onChanged: () => void;
  topSlot?: ReactNode;
  onHelp?: () => void;
}

export function TaskWorkspace({ currentUser, profiles, tasks, comments, today, onChanged, topSlot, onHelp }: Props) {
  const [, startTransition] = useTransition();
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [panelTask, setPanelTask] = useState<TaskWithPeople | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelReadOnly, setPanelReadOnly] = useState(false);
  const { items: notifications } = useNotifications();
  const newCommentIds = useMemo(() => tasksWithNewComments(notifications), [notifications]);

  // Remember the last-used view per the brief ("system remembers which view each user was last in").
  const [layout, setLayout] = useState<Layout>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('sparrow.taskView') : null;
    return saved === 'board' || saved === 'planner' || saved === 'calendar' || saved === 'archive' ? saved : 'list';
  });
  useEffect(() => {
    window.localStorage.setItem('sparrow.taskView', layout);
  }, [layout]);

  // When navigating here from the My Week widget task click, open the pending task once loaded.
  const pendingOpenId = useRef<string | null>(
    typeof window !== 'undefined' ? sessionStorage.getItem('sparrow.pendingTaskOpen') : null,
  );
  useEffect(() => {
    if (!pendingOpenId.current || tasks.length === 0) return;
    const id = pendingOpenId.current;
    pendingOpenId.current = null;
    sessionStorage.removeItem('sparrow.pendingTaskOpen');
    const t = tasks.find((x) => x.id === id);
    if (t) {
      setPanelTask(t);
      setPanelReadOnly(false);
      setPanelOpen(true);
    }
  }, [tasks, currentUser.id]);

  // Same-view case: clicking a task notification while already on the Tasks view
  // doesn't remount this component, so the sessionStorage handoff above never fires.
  // The bell also dispatches this event live for that case.
  useEffect(() => {
    function onOpenTask(e: Event) {
      const id = (e as CustomEvent<string>).detail;
      const t = tasks.find((x) => x.id === id);
      if (t) {
        setPanelTask(t);
        setPanelReadOnly(false);
        setPanelOpen(true);
        sessionStorage.removeItem('sparrow.pendingTaskOpen');
      }
    }
    window.addEventListener('sparrow:openTask', onOpenTask);
    return () => window.removeEventListener('sparrow:openTask', onOpenTask);
  }, [tasks]);

  const isAdmin = currentUser.role === 'admin';
  const reports = useMemo(
    () =>
      profiles.filter((p) =>
        isAdmin
          ? p.id !== currentUser.id
          : p.manager_email?.toLowerCase() === currentUser.email.toLowerCase(),
      ),
    [profiles, isAdmin, currentUser],
  );
  const showTeam = reports.length > 0;

  // Tasks the current user created but assigned to someone else. Shown in Archive under
  // "Assigned out" — not in active work views. Open read-only (can comment, can't edit).
  const delegatedTasks = useMemo(
    () => tasks.filter((t) => t.created_by === currentUser.id && t.assignee_id !== currentUser.id),
    [tasks, currentUser.id],
  );
  const delegatedIds = useMemo(
    () => new Set(delegatedTasks.map((t) => t.id)),
    [delegatedTasks],
  );

  const mineTasks = useMemo(
    () => tasks.filter((t) => t.assignee_id === currentUser.id),
    [tasks, currentUser.id],
  );
  const teamTasks = useMemo(() => {
    const reportIds = new Set(reports.map((r) => r.id));
    return tasks.filter((t) => t.assignee_id !== currentUser.id && reportIds.has(t.assignee_id));
  }, [tasks, reports, currentUser.id]);

  const visible =
    scope === 'mine'
      ? mineTasks
      : teamTasks.filter((t) => teamFilter === 'all' || t.assignee_id === teamFilter);

  // Done tasks go to Archive only; list/board/calendar show active work.
  const activeTasks = useMemo(() => visible.filter((t) => t.status !== 'done'), [visible]);
  const doneTasks = useMemo(() => visible.filter((t) => t.status === 'done'), [visible]);

  function openNew() {
    setPanelTask(null);
    setPanelReadOnly(false);
    setPanelOpen(true);
  }
  function openEdit(t: TaskWithPeople) {
    setPanelTask(t);
    setPanelReadOnly(false);
    setPanelOpen(true);
  }
  function toggleDone(t: TaskWithPeople) {
    if (delegatedIds.has(t.id)) return;
    if (isLockedInvReminder(t)) {
      window.alert(INV_REMINDER_LOCKED_MSG);
      return;
    }
    startTransition(async () => {
      await setTaskStatus(t.id, t.status === 'done' ? 'todo' : 'done');
      onChanged();
    });
  }
  function moveToStatus(taskId: string, status: TaskStatus) {
    if (delegatedIds.has(taskId)) return;
    const t = tasks.find((x) => x.id === taskId);
    if (!t || t.status === status) return;
    if (status === 'done' && isLockedInvReminder(t)) {
      window.alert(INV_REMINDER_LOCKED_MSG);
      return;
    }
    startTransition(async () => {
      await setTaskStatus(taskId, status);
      onChanged();
    });
  }
  function clearArchived(taskIds: string[]) {
    startTransition(async () => {
      await Promise.all(taskIds.map((id) => deleteTask(id)));
      onChanged();
    });
  }
  /** List + Planner: dragging moves the day you plan to work on it. */
  function moveToDate(taskId: string, dateIso: string | null) {
    const t = tasks.find((x) => x.id === taskId);
    if (!t || showDay(t) === dateIso) return;
    startTransition(async () => {
      await setPlanDate(taskId, dateIso, t.assignee_id === currentUser.id);
      onChanged();
    });
  }
  /** Calendar (deadlines only): dragging moves the deadline. */
  function moveDeadline(taskId: string, dateIso: string | null) {
    const t = tasks.find((x) => x.id === taskId);
    if (!t || t.due_date === dateIso) return;
    startTransition(async () => {
      await updateTask(taskId, { due_date: dateIso });
      onChanged();
    });
  }

  const firstName = currentUser.full_name.split(' ')[0];
  const dateLabel = new Date(today + 'T00:00:00').toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const showAssignee = scope === 'team';

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      {topSlot}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-semibold">Good to see you, {firstName}.</h1>
          <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{dateLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          {onHelp && (
            <button
              onClick={onHelp}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-sparrow-rule dark:border-sparrow-dark-border text-sm font-semibold text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
              aria-label="My Tasks help"
              title="How My Tasks works"
            >
              ?
            </button>
          )}
          {layout !== 'archive' && (
            <button onClick={openNew} className="btn-primary">
              + New task
            </button>
          )}
        </div>
      </div>

      {/* Controls: view switcher (left) + scope toggle (right) */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          options={LAYOUTS}
          value={layout}
          onChange={(v) => setLayout(v as Layout)}
        />
        {showTeam && (
          <Segmented
            options={[
              { value: 'mine', label: 'My tasks' },
              { value: 'team', label: 'My team' },
            ]}
            value={scope}
            onChange={(v) => setScope(v as 'mine' | 'team')}
          />
        )}
      </div>

      {scope === 'team' && (
        <div className="mt-4 flex flex-wrap gap-2">
          <PersonTab label="Everyone" active={teamFilter === 'all'} onClick={() => setTeamFilter('all')} />
          {reports.map((r) => (
            <PersonTab
              key={r.id}
              label={r.full_name.split(' ')[0]}
              active={teamFilter === r.id}
              onClick={() => setTeamFilter(r.id)}
            />
          ))}
        </div>
      )}

      <div className="mt-8">
        {layout === 'list' && (
          <TaskListView
            tasks={activeTasks}
            today={today}
            currentUserId={currentUser.id}
            showAssignee={showAssignee}
            newCommentIds={newCommentIds}
            onToggle={toggleDone}
            onOpen={openEdit}
            onMoveDate={moveToDate}
          />
        )}
        {layout === 'board' && (
          <TaskBoardView
            tasks={activeTasks}
            today={today}
            userId={currentUser.id}
            showAssignee={showAssignee}
            onOpen={openEdit}
            onMoveStatus={moveToStatus}
          />
        )}
        {layout === 'planner' && (
          <TaskPlannerView
            tasks={activeTasks}
            today={today}
            onOpen={openEdit}
            onMoveDate={moveToDate}
            onMoveDeadline={moveDeadline}
            onToggle={toggleDone}
          />
        )}
        {layout === 'calendar' && (
          <TaskCalendarView tasks={activeTasks} today={today} onOpen={openEdit} onMoveDate={moveDeadline} onMovePlan={moveToDate} />
        )}
        {layout === 'archive' && (
          <TaskArchiveView
            tasks={doneTasks}
            delegatedTasks={delegatedTasks}
            today={today}
            showAssignee={showAssignee}
            onOpen={openEdit}
            onToggle={toggleDone}
            onClearAll={clearArchived}
          />
        )}
      </div>

      <TaskPanel
        open={panelOpen}
        task={panelTask}
        profiles={profiles}
        currentUser={currentUser}
        comments={panelTask ? comments.filter((c) => c.task_id === panelTask.id) : []}
        today={today}
        readOnly={panelReadOnly}
        onClose={() => setPanelOpen(false)}
        onChanged={onChanged}
      />
    </div>
  );
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="inline-flex rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-1 text-sm">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3 py-1.5 font-medium transition ${
            value === o.value ? 'bg-sparrow-green text-white' : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function PersonTab({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-sm transition ${
        active
          ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green text-white'
          : 'border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
      }`}
    >
      {label}
    </button>
  );
}
