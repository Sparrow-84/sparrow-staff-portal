import { useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react';
import { addDaysISO, dateFromISO, formatDateRange, layoutTimed, localISO } from '@/lib/calendar-layout';
import { usePrefersReducedMotion } from './useMediaQuery';
import { CAL_DEADLINE_PILL, CAL_PLAN_PILL } from '@/components/tasks/TaskBadges';

/** One calendar entry, already filtered and colored by the calendar that opens the day view. */
export interface DayViewItem {
  key: string;
  title: string;
  allDay: boolean;
  /** ISO timestamp (timed) or the stored all-day timestamp. */
  startsAt: string;
  endsAt: string | null;
  /** Local calendar dates (YYYY-MM-DD) the item covers. */
  startDate: string;
  endDate: string;
  pillClass: string;
  /** Short extra line, e.g. a room name. */
  sub?: string;
  hasNotes?: boolean;
  onOpen?: () => void;
}

export interface DayViewTask {
  id: string;
  title: string;
  due_date: string | null;
  /** "Plan to work on it" (migration 0266) — missing until that runs, so treat undefined as null. */
  plan_date?: string | null;
}

interface Props {
  date: string;
  items: DayViewItem[];
  /** Omit (undefined) when tasks are switched off; see `onShowTasks`. */
  tasks?: DayViewTask[];
  /** When tasks are hidden, offers a "Show them" button that turns the Deadlines layer on. */
  onShowTasks?: () => void;
  onChangeDate: (date: string) => void;
  onClose: () => void;
  /** Settings → "Hide weekends on my phone": Mon–Fri strip; swiping skips Sat/Sun. */
  hideWeekends?: boolean;
}

const HOUR_PX = 56;
const GUTTER = '3.5rem';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function minutesOf(iso: string): number {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}
function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function hourLabel(h: number): string {
  return new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
}

/**
 * Full-screen, hour-by-hour view of one day for phones. Opened by tapping a day in a month
 * grid. Swipe left/right (or the arrows) to move a day; tap an event for its details.
 */
export function PhoneDayView({ date, items, tasks, onShowTasks, onChangeDate, onClose, hideWeekends = false }: Props) {
  // Next/previous day, skipping the weekend when it's hidden.
  const step = (from: string, dir: 1 | -1) => {
    let d = addDaysISO(from, dir);
    if (hideWeekends) while ([0, 6].includes(dateFromISO(d).getDay())) d = addDaysISO(d, dir);
    return d;
  };
  const reducedMotion = usePrefersReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const todayStr = localISO(now);
  const isToday = date === todayStr;
  const selected = dateFromISO(date);

  // Keep the red "now" line moving.
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // The page behind shouldn't scroll while the day view covers it.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') onChangeDate(step(date, -1));
      if (e.key === 'ArrowRight') onChangeDate(step(date, 1));
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [date, onChangeDate, onClose]);

  // Week strip (Sun–Sat) around the selected day.
  const weekDays = useMemo(() => {
    const start = addDaysISO(date, -dateFromISO(date).getDay());
    const all = Array.from({ length: 7 }, (_, i) => addDaysISO(start, i));
    return hideWeekends ? all.slice(1, 6) : all;
  }, [date, hideWeekends]);

  const { allDayItems, timedSlots } = useMemo(() => {
    const onDay = items.filter((it) => it.startDate <= date && it.endDate >= date);
    const allDay = onDay
      .filter((it) => it.allDay)
      .sort((a, b) => {
        const aMulti = a.endDate > a.startDate ? 0 : 1;
        const bMulti = b.endDate > b.startDate ? 0 : 1;
        return aMulti - bMulti || a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title);
      });
    const timed = onDay
      .filter((it) => !it.allDay)
      .map((it) => {
        const startMin = it.startDate === date ? minutesOf(it.startsAt) : 0;
        let endMin = it.endsAt
          ? (it.endDate === date ? minutesOf(it.endsAt) : 24 * 60)
          : startMin + 60;
        endMin = Math.min(24 * 60, Math.max(endMin, startMin + 30)); // short events stay tappable
        return { item: it, startMin, endMin };
      });
    return { allDayItems: allDay, timedSlots: layoutTimed(timed) };
  }, [items, date]);

  const deadlines = tasks?.filter((t) => t.due_date?.slice(0, 10) === date) ?? [];
  const planned = tasks?.filter((t) => (t.plan_date ?? null)?.slice(0, 10) === date && t.due_date?.slice(0, 10) !== date) ?? [];
  const nothingAtAll = allDayItems.length === 0 && timedSlots.length === 0 && deadlines.length === 0 && planned.length === 0;

  const nowMin = now.getHours() * 60 + now.getMinutes();

  // Scroll to "now" when looking at today; otherwise to the first event (or 8 AM).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const firstTimed = timedSlots.length > 0 ? Math.min(...timedSlots.map((s) => s.startMin)) : 8 * 60;
    const targetMin = isToday ? nowMin : Math.min(firstTimed, 8 * 60);
    el.scrollTop = Math.max(0, (targetMin / 60) * HOUR_PX - (isToday ? el.clientHeight / 3 : 8));
    // Only on opening / switching days — not every time the clock ticks.
  }, [date]);

  // ── Swipe left/right to change the day ──
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [dragX, setDragX] = useState(0);
  function onTouchStart(e: ReactTouchEvent) {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  }
  function onTouchMove(e: ReactTouchEvent) {
    if (!touchStart.current || reducedMotion) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStart.current.x;
    const dy = t.clientY - touchStart.current.y;
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) setDragX(dx * 0.4);
  }
  function onTouchEnd(e: ReactTouchEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    setDragX(0);
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) onChangeDate(step(date, dx < 0 ? 1 : -1));
  }

  const heading = selected.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const navBtn = 'grid h-9 w-9 shrink-0 place-items-center rounded-full text-lg text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink';

  return (
    <div
      className="fixed inset-0 z-30 flex flex-col bg-white dark:bg-sparrow-dark-bg"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
    >
      {/* Header: back to the month, week strip, the day's date */}
      <div className="border-b border-sparrow-rule dark:border-sparrow-dark-border px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <button
            onClick={onClose}
            className="flex items-center gap-1 rounded-md px-1 py-1.5 text-sm font-medium text-sparrow-green dark:text-sparrow-dark-green"
          >
            <span aria-hidden className="text-lg leading-none">‹</span> {MONTHS[selected.getMonth()]}
          </button>
          {!isToday && (
            <button
              onClick={() => onChangeDate(todayStr)}
              className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border px-2.5 py-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray"
            >
              Today
            </button>
          )}
        </div>

        <div className={`mt-1 grid ${hideWeekends ? 'grid-cols-5' : 'grid-cols-7'}`}>
          {weekDays.map((d) => {
            const dd = dateFromISO(d);
            const isSel = d === date;
            const isTod = d === todayStr;
            return (
              <button
                key={d}
                onClick={() => onChangeDate(d)}
                className="flex flex-col items-center gap-0.5 py-1"
                aria-label={dd.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
                aria-current={isSel ? 'date' : undefined}
              >
                <span className="text-[11px] font-medium text-sparrow-gray dark:text-sparrow-dark-gray">{DOW_LETTER[dd.getDay()]}</span>
                <span
                  className={`grid h-8 w-8 place-items-center rounded-full text-sm font-semibold ${
                    isSel
                      ? 'bg-sparrow-green text-white'
                      : isTod
                        ? 'text-sparrow-green dark:text-sparrow-dark-green ring-1 ring-sparrow-green dark:ring-sparrow-dark-green'
                        : 'text-sparrow-ink dark:text-sparrow-dark-ink'
                  }`}
                >
                  {dd.getDate()}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-1 flex items-center gap-1">
          <button onClick={() => onChangeDate(step(date, -1))} className={navBtn} aria-label="Previous day">‹</button>
          <h2 className="min-w-0 flex-1 truncate text-center font-serif text-lg font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{heading}</h2>
          <button onClick={() => onChangeDate(step(date, 1))} className={navBtn} aria-label="Next day">›</button>
        </div>
      </div>

      {/* Body — swipe left/right to change the day */}
      <div
        className="flex min-h-0 flex-1 flex-col"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={() => { touchStart.current = null; setDragX(0); }}
        style={dragX !== 0 ? { transform: `translateX(${dragX}px)` } : undefined}
      >
        {/* All day: multi-day/all-day events, then deadlines, then planned tasks */}
        {(allDayItems.length > 0 || deadlines.length > 0 || planned.length > 0 || nothingAtAll || (!tasks && onShowTasks)) && (
          <div className="max-h-[35vh] shrink-0 overflow-y-auto border-b border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2">
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">All day</p>
            <div className="space-y-1.5">
              {allDayItems.map((it) => {
                const multi = it.endDate > it.startDate;
                return (
                  <button
                    key={it.key}
                    onClick={it.onOpen}
                    disabled={!it.onOpen}
                    className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm font-medium ${it.pillClass}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{it.title}</span>
                    {multi && <span className="shrink-0 text-[11px] font-normal opacity-80">{formatDateRange(it.startDate, it.endDate)}</span>}
                    {it.hasNotes && <span className="h-2 w-2 shrink-0 rounded-full bg-sparrow-gold ring-1 ring-black/30 dark:ring-white/40" aria-label="Has meeting notes" />}
                  </button>
                );
              })}
              {deadlines.map((t) => (
                <div
                  key={`due-${t.id}`}
                  className={`truncate rounded-md px-2.5 py-1.5 text-sm ${CAL_DEADLINE_PILL}`}
                >
                  <span className="font-semibold">Deadline:</span> {t.title}
                </div>
              ))}
              {planned.map((t) => (
                <div
                  key={`plan-${t.id}`}
                  className={`truncate rounded-md px-2.5 py-1.5 text-sm ${CAL_PLAN_PILL}`}
                >
                  <span className="font-semibold">Plan:</span> {t.title}
                </div>
              ))}
              {!tasks && onShowTasks && (
                <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Your task deadlines and plans are hidden.{' '}
                  <button onClick={onShowTasks} className="font-medium text-sparrow-green dark:text-sparrow-dark-green underline">Show them</button>
                </p>
              )}
              {nothingAtAll && (
                <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Nothing on the calendar this day.</p>
              )}
            </div>
          </div>
        )}

        {/* Hour-by-hour timeline */}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          <div className="relative" style={{ height: 24 * HOUR_PX }}>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="absolute left-0 right-0 flex" style={{ top: h * HOUR_PX }}>
                <span
                  className="-mt-2 shrink-0 pr-2 text-right text-[10px] text-sparrow-gray dark:text-sparrow-dark-gray"
                  style={{ width: GUTTER }}
                >
                  {h === 0 ? '' : hourLabel(h)}
                </span>
                <div className="flex-1 border-t border-sparrow-rule/70 dark:border-sparrow-dark-border" />
              </div>
            ))}

            {/* Timed events — overlapping ones sit side by side */}
            <div className="absolute inset-y-0 right-1" style={{ left: GUTTER }}>
              {timedSlots.map(({ item: it, startMin, endMin, col, cols }) => {
                const height = ((endMin - startMin) / 60) * HOUR_PX - 2;
                return (
                  <button
                    key={it.key}
                    onClick={it.onOpen}
                    disabled={!it.onOpen}
                    className={`absolute overflow-hidden rounded-md px-1.5 py-1 text-left ring-1 ring-white dark:ring-sparrow-dark-bg ${it.pillClass}`}
                    style={{
                      top: (startMin / 60) * HOUR_PX + 1,
                      height,
                      left: `calc(${(col / cols) * 100}% + 1px)`,
                      width: `calc(${100 / cols}% - 2px)`,
                    }}
                  >
                    <p className="flex items-center gap-1 text-xs font-semibold leading-tight">
                      <span className="min-w-0 truncate">{it.title}</span>
                      {it.hasNotes && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sparrow-gold ring-1 ring-black/30 dark:ring-white/40" aria-label="Has meeting notes" />}
                    </p>
                    {height > 30 && (
                      <p className="truncate text-[11px] leading-tight opacity-80">
                        {timeLabel(it.startsAt)}{it.endsAt ? ` – ${timeLabel(it.endsAt)}` : ''}{it.sub ? ` · ${it.sub}` : ''}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Current time */}
            {isToday && (
              <div className="pointer-events-none absolute left-0 right-0 z-10 h-0" style={{ top: (nowMin / 60) * HOUR_PX }}>
                <span
                  className="absolute left-0 top-0 -translate-y-1/2 bg-white dark:bg-sparrow-dark-bg pr-1.5 text-right text-[10px] font-semibold leading-4 text-red-600 dark:text-red-400"
                  style={{ width: GUTTER }}
                >
                  {now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                </span>
                <span className="absolute right-0 -top-px h-0.5 bg-red-600 dark:bg-red-400" style={{ left: GUTTER }} />
                <span className="absolute -top-[5px] h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-red-600 dark:bg-red-400" style={{ left: GUTTER }} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
