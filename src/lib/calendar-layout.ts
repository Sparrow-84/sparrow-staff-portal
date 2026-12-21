// Pure layout helpers shared by the month grids (CalendarView, DeptCalendar) and the
// phone day view. No data fetching here — see calendar.ts for that.

import type { CalendarEvent } from './calendar';

/** Local YYYY-MM-DD for a Date (never slice a timestamptz for a local date). */
export function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local-noon Date for a YYYY-MM-DD string, so date math never slips a day across DST. */
export function dateFromISO(dStr: string): Date {
  return new Date(dStr + 'T12:00:00');
}

export function addDaysISO(dStr: string, n: number): string {
  const d = dateFromISO(dStr);
  d.setDate(d.getDate() + n);
  return localISO(d);
}

/**
 * Start/end calendar dates (YYYY-MM-DD) of an event. All-day events are stored as literal
 * UTC midnight of the picked date, so their date is the first 10 characters; timed events
 * use the viewer's local date.
 */
export function eventDateRange(ev: Pick<CalendarEvent, 'all_day' | 'starts_at' | 'ends_at'>): { start: string; end: string } {
  if (ev.all_day) {
    const start = ev.starts_at.slice(0, 10);
    const end = ev.ends_at ? ev.ends_at.slice(0, 10) : start;
    return { start, end: end > start ? end : start };
  }
  const start = localISO(new Date(ev.starts_at));
  const end = ev.ends_at ? localISO(new Date(ev.ends_at)) : start;
  return { start, end: end > start ? end : start };
}

/** "Sat, Dec 26 – Fri, Jan 1" (adds the year when the range isn't all in this year). */
export function formatDateRange(start: string, end: string): string {
  const s = dateFromISO(start);
  const e = dateFromISO(end);
  const thisYear = new Date().getFullYear();
  const showYear = s.getFullYear() !== thisYear || e.getFullYear() !== thisYear;
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', ...(showYear ? { year: 'numeric' } : {}) };
  if (start === end) return s.toLocaleDateString(undefined, opts);
  return `${s.toLocaleDateString(undefined, opts)} – ${e.toLocaleDateString(undefined, opts)}`;
}

// ── Month grid: multi-day bars ────────────────────────────────────────

export type MultiDayBar = {
  event: CalendarEvent;
  startCol: number;
  span: number;
  lane: number;
  isActualStart: boolean;
  isActualEnd: boolean;
};

/**
 * Bars for one week row. Lanes are packed greedily per week: longer bars first (then
 * earlier ones), and each bar takes the lowest lane whose days are all free. Bars that
 * don't overlap share a lane — an event later in the week no longer blocks a whole lane
 * for the days before it.
 */
export function getWeekBars(multiDay: CalendarEvent[], week: Date[]): MultiDayBar[] {
  const weekDates = week.map(localISO);
  const weekStart = weekDates[0];
  const weekEnd = weekDates[weekDates.length - 1];

  type Raw = Omit<MultiDayBar, 'lane'>;
  const raw: Raw[] = [];
  for (const ev of multiDay) {
    const { start: evStart, end: evEnd } = eventDateRange(ev);
    if (evEnd < weekStart || evStart > weekEnd) continue;
    let startCol = 0;
    for (let c = 0; c < weekDates.length; c++) {
      if (weekDates[c] >= evStart) { startCol = c; break; }
    }
    let endCol = weekDates.length - 1;
    for (let c = weekDates.length - 1; c >= 0; c--) {
      if (weekDates[c] <= evEnd) { endCol = c; break; }
    }
    raw.push({
      event: ev,
      startCol,
      span: endCol - startCol + 1,
      isActualStart: evStart >= weekStart,
      isActualEnd: evEnd <= weekEnd,
    });
  }

  // Longer first, then earlier start, then title so the order is stable between renders.
  raw.sort((a, b) => b.span - a.span || a.startCol - b.startCol || a.event.title.localeCompare(b.event.title));

  const lanes: boolean[][] = []; // lanes[lane][col] = taken
  return raw.map((bar) => {
    const endCol = bar.startCol + bar.span - 1;
    let lane = 0;
    for (;; lane++) {
      if (!lanes[lane]) lanes[lane] = new Array(weekDates.length).fill(false);
      let free = true;
      for (let c = bar.startCol; c <= endCol; c++) {
        if (lanes[lane][c]) { free = false; break; }
      }
      if (free) break;
    }
    for (let c = bar.startCol; c <= endCol; c++) lanes[lane][c] = true;
    return { ...bar, lane };
  });
}

/** How many bar lanes each day column actually needs (highest used lane + 1). */
export function laneDepthByColumn(bars: MultiDayBar[], cols = 7): number[] {
  const depth = new Array(cols).fill(0);
  for (const b of bars) {
    for (let c = b.startCol; c < b.startCol + b.span; c++) depth[c] = Math.max(depth[c], b.lane + 1);
  }
  return depth;
}

/** Which day column of a bar a pointer landed on (for taps on a bar that spans several days). */
export function columnAtPointer(bar: Pick<MultiDayBar, 'startCol' | 'span'>, clientX: number, rect: DOMRect): number {
  const per = rect.width / bar.span;
  const offset = Math.min(bar.span - 1, Math.max(0, Math.floor((clientX - rect.left) / per)));
  return bar.startCol + offset;
}

// ── Day view: timed events placed side by side when they overlap ─────

export interface TimedSlot<T> {
  item: T;
  /** Minutes from the day's midnight, clipped to the day. */
  startMin: number;
  endMin: number;
  col: number;
  cols: number;
}

/**
 * Classic calendar overlap layout: events that overlap (directly or through a chain of
 * overlaps) form a group; within a group each event takes the first free column, and every
 * event in the group is drawn 1/cols wide.
 */
export function layoutTimed<T>(items: { item: T; startMin: number; endMin: number }[]): TimedSlot<T>[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out: TimedSlot<T>[] = [];
  let group: TimedSlot<T>[] = [];
  let colEnds: number[] = [];
  let groupEnd = -1;

  function flush() {
    const cols = colEnds.length;
    for (const s of group) s.cols = cols;
    out.push(...group);
    group = [];
    colEnds = [];
  }

  for (const it of sorted) {
    if (group.length > 0 && it.startMin >= groupEnd) flush();
    let col = colEnds.findIndex((end) => end <= it.startMin);
    if (col === -1) { col = colEnds.length; colEnds.push(it.endMin); } else colEnds[col] = it.endMin;
    group.push({ ...it, col, cols: 1 });
    groupEnd = group.length === 1 ? it.endMin : Math.max(groupEnd, it.endMin);
  }
  if (group.length > 0) flush();
  return out;
}
