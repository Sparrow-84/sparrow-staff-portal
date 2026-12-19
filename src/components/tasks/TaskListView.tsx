import { useMemo, useState, type DragEvent } from 'react';
import { carriedOverFrom, isDeadlineNow, isLate, isNewTask, weekListGroups } from '@/lib/tasks';
import type { TaskWithPeople } from '@/lib/types';
import { PriorityChip } from '../PriorityChip';
import { DeptTag } from '../DeptTag';
import { LabelPill } from '../LabelPill';
import { CarriedOverChip, CommentBadge, DeadlineText, DueTodayBadge, LateBadge, NewBadge } from './TaskBadges';

interface Props {
  tasks: TaskWithPeople[];
  today: string;
  currentUserId: string;
  showAssignee: boolean;
  newCommentIds: Set<string>;
  onToggle: (task: TaskWithPeople) => void;
  onOpen: (task: TaskWithPeople) => void;
  /** Moves the task's plan day (null = Unscheduled). */
  onMoveDate: (taskId: string, dateIso: string | null) => void;
}

// A group's key is a real ISO date (drop to plan it that day) or 'no_date'
// (drop to unschedule). The Deadlines group isn't a day, so it can't take drops.
function isDroppableKey(key: string): boolean {
  return key !== 'deadlines';
}

export function TaskListView({ tasks, today, currentUserId, showAssignee, newCommentIds, onToggle, onOpen, onMoveDate }: Props) {
  const groups = useMemo(
    () => weekListGroups(tasks, today, (t) => isNewTask(t, currentUserId) || newCommentIds.has(t.id)),
    [tasks, today, currentUserId, newCommentIds],
  );
  const [overKey, setOverKey] = useState<string | null>(null);

  if (tasks.length === 0) return <EmptyState />;

  function onDrop(e: DragEvent, key: string) {
    e.preventDefault();
    setOverKey(null);
    if (!isDroppableKey(key)) return;
    const id = e.dataTransfer.getData('text/plain');
    if (id) onMoveDate(id, key === 'no_date' ? null : key);
  }

  return (
    <div className="space-y-8">
      {groups.map(({ key, label, items }) => {
        const isDeadlines = key === 'deadlines';
        if (key === 'no_date' && items.length === 0) return null;
        return (
          <section
            key={key}
            onDragOver={isDroppableKey(key) ? (e) => { e.preventDefault(); setOverKey(key); } : undefined}
            onDragLeave={isDroppableKey(key) ? () => setOverKey((k) => (k === key ? null : k)) : undefined}
            onDrop={isDroppableKey(key) ? (e) => onDrop(e, key) : undefined}
          >
            <h2
              className={`mb-2 text-xs font-semibold uppercase tracking-wide ${
                isDeadlines ? 'text-priority-p1' : 'text-sparrow-gray dark:text-sparrow-dark-gray'
              }`}
            >
              {label} <span className="opacity-70">· {items.length}</span>
            </h2>
            <ul
              className={`divide-y overflow-hidden rounded-xl border transition ${
                overKey === key
                  ? 'border-sparrow-gold bg-amber-50 dark:bg-amber-500/15 divide-sparrow-rule dark:divide-sparrow-dark-border'
                  : isDeadlines
                    ? 'border-red-200 dark:border-red-500/30 bg-red-50/60 dark:bg-red-500/10 divide-red-100 dark:divide-red-500/20'
                    : 'border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface divide-sparrow-rule dark:divide-sparrow-dark-border'
              }`}
            >
              {items.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  today={today}
                  allTasks={tasks}
                  showAssignee={showAssignee}
                  isNew={isNewTask(t, currentUserId)}
                  hasNewComment={newCommentIds.has(t.id)}
                  onToggle={() => onToggle(t)}
                  onOpen={() => onOpen(t)}
                  onMoveDate={onMoveDate}
                />
              ))}
              {items.length === 0 && (
                <li className="px-4 py-6 text-center text-xs text-sparrow-gray/70">Drop a task here</li>
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function EmptyState() {
  return (
    <p className="rounded-xl border border-dashed border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-8 text-center text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
      Nothing here yet. Click <span className="font-medium text-sparrow-green dark:text-sparrow-dark-green">+ New task</span> to add one.
    </p>
  );
}

function TaskRow({
  task,
  today,
  allTasks,
  showAssignee,
  isNew,
  hasNewComment,
  onToggle,
  onOpen,
  onMoveDate,
}: {
  task: TaskWithPeople;
  today: string;
  allTasks: TaskWithPeople[];
  showAssignee: boolean;
  isNew: boolean;
  hasNewComment: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onMoveDate: (taskId: string, dateIso: string | null) => void;
}) {
  const done = task.status === 'done';
  const late = isLate(task, today);
  const dueNow = isDeadlineNow(task, today);
  const carried = carriedOverFrom(task, today);

  return (
    <li
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/plain', task.id)}
      onClick={onOpen}
      className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2"
    >
      <input
        type="checkbox"
        checked={done}
        onChange={onToggle}
        onClick={(e) => e.stopPropagation()}
        aria-label={done ? 'Mark not done' : 'Mark done'}
        className="h-4 w-4 shrink-0 cursor-pointer accent-sparrow-green"
      />
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            {isNew && <NewBadge />}
            {late && <LateBadge />}
            {!late && dueNow && <DueTodayBadge />}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onOpen(); }}
              className={`text-left text-sm ${done ? 'text-sparrow-gray dark:text-sparrow-dark-gray line-through' : 'text-sparrow-ink dark:text-sparrow-dark-ink'}`}
            >
              {task.title}
            </button>
            {hasNewComment && <CommentBadge />}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {task.label && task.label_color && <LabelPill label={task.label} color={task.label_color} />}
            {task.due_date && !dueNow && <DeadlineText due={task.due_date} />}
            {late && task.due_date && (
              <span className="text-xs font-medium text-priority-p1">
                Was due {new Date(task.due_date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              </span>
            )}
            {carried && (
              <CarriedOverChip task={task} from={carried} today={today} allTasks={allTasks} onMove={onMoveDate} />
            )}
            {showAssignee && task.assignee && (
              <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{task.assignee.full_name}</span>
            )}
          </span>
        </span>
        <DeptTag d={task.department} />
        <PriorityChip p={task.priority} />
      </div>
    </li>
  );
}
