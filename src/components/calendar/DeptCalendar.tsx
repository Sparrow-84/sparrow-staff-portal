import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/auth/AuthContext';
import {
  fetchCalendar,
  fetchEventIdsWithSharedNotes,
  KIND_LABEL,
  KIND_PILL,
  type CalendarEvent,
} from '@/lib/calendar';
import { LABEL_COLORS } from '@/components/LabelPill';

function eventPillClass(ev: CalendarEvent): string {
  if (ev.label?.color) {
    const meta = LABEL_COLORS.find((c) => c.id === ev.label!.color);
    if (meta) return meta.pill;
  }
  return KIND_PILL[ev.kind];
}
import { fetchProfiles } from '@/lib/data';
import type { Department, Profile } from '@/lib/types';
import { AddOrgEventPanel } from './AddOrgEventPanel';
import { OrgEventDetailPanel } from './OrgEventDetailPanel';
import { MeetingNotesView } from './MeetingNotesView';
import { PhoneDayView, type DayViewItem } from './PhoneDayView';
import { useIsPhone } from './useMediaQuery';
import { useBarHighlight } from './useBarHighlight';
import { columnAtPointer, eventDateRange, formatDateRange, getWeekBars, laneDepthByColumn, localISO } from '@/lib/calendar-layout';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Height of a day cell's number row (4px cell padding + the 24px number), so multi-day bars
 *  start just below the dates they belong to. */
const DAY_NUMBER_ROW_PX = 30;
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function shortTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

interface TooltipState { title: string; sub?: string; time?: string; x: number; y: number; }

interface Props {
  department: Department;
  /** Hides department events entirely (bars + day-cell pills) when false. Default true —
   *  every existing caller is unaffected. Lets a caller like Partnerships offer an "Events"
   *  on/off toggle of its own without duplicating this component's event-fetching logic. */
  showEvents?: boolean;
  /** Extra controls rendered in the toolbar, after the "Today" button — e.g. a department-
   *  specific layer toggle. Purely additive; omitted by every other caller. */
  extraToolbar?: ReactNode;
  /** Notified whenever the visible month changes (including on mount), so a caller whose
   *  own overlay needs to know which month is showing (e.g. Comms Production bars) can stay
   *  in sync without this component exposing its internal nav state directly. */
  onMonthChange?: (year: number, month: number) => void;
  /** Renders into the same reserved area as this calendar's own multi-day event bars, one
   *  week at a time — e.g. Comms Production's bars + milestones. Stacked above the event
   *  bars (which shift down to make room). Return null for a week with nothing to show. */
  weekOverlay?: (week: Date[]) => ReactNode | null;
  /** How tall (px) to reserve for `weekOverlay`'s content for the given week. 0/undefined
   *  reserves nothing (the normal, every-other-caller case). */
  weekOverlayHeight?: (week: Date[]) => number;
  /** Lets a room handle clicks on its own synced events (e.g. volunteer needs open the
   *  Volunteers tab). Return true to skip the normal event panel. */
  onEventClick?: (ev: CalendarEvent) => boolean;
}

export function DeptCalendar({ department, showEvents = true, extraToolbar, onMonthChange, weekOverlay, weekOverlayHeight, onEventClick }: Props) {
  const { profile } = useAuth();
  const today = new Date();
  const todayStr = localISO(today);

  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());

  useEffect(() => { onMonthChange?.(year, month); }, [year, month, onMonthChange]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [notedEventIds, setNotedEventIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [addDate, setAddDate] = useState(todayStr);
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  const openEvent = (ev: CalendarEvent) => { if (onEventClick?.(ev)) return; setDetailEvent(ev); };
  const [notesEvent, setNotesEvent] = useState<CalendarEvent | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [expandedDays, setExpandedDays] = useState<Set<string>>(new Set());
  // Phone day view: the day (YYYY-MM-DD) open full-screen, or null for the month grid.
  const isPhone = useIsPhone();
  const [dayViewDate, setDayViewDate] = useState<string | null>(null);
  const barHighlight = useBarHighlight(() => setTooltip(null));
  function openDay(dStr: string) { setTooltip(null); setDayViewDate(dStr); }
  function closeDayView() {
    if (dayViewDate) {
      const d = new Date(dayViewDate + 'T12:00:00');
      setYear(d.getFullYear());
      setMonth(d.getMonth());
    }
    setDayViewDate(null);
  }

  const load = useCallback(async () => {
    try {
      const [evs, profs, noted] = await Promise.all([fetchCalendar(), fetchProfiles(), fetchEventIdsWithSharedNotes()]);
      setEvents(evs);
      setProfiles(profs);
      setNotedEventIds(noted);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Filter to this dept only — no personal, no all-staff. LCP Session Cal
  // entries are real calendar_events rows (synced via DB trigger) by this
  // point, so they need no special-casing here.
  const deptEvents = useMemo(
    () => (showEvents ? events.filter((ev) => ev.department === department && !ev.is_personal) : []),
    [events, department, showEvents],
  );

  // Build grid days — includes real leading/trailing days from the adjacent
  // months (not blank filler) so the last/first week row previews what's
  // just off-screen, same pattern as LcpCalendar/TaskCalendarView.
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDow = new Date(year, month, 1).getDay();
  const days: Date[] = [];
  for (let i = firstDow - 1; i >= 0; i--) days.push(new Date(year, month, -i));
  for (let d = 1; d <= daysInMonth; d++) days.push(new Date(year, month, d));
  while (days.length % 7 !== 0) {
    days.push(new Date(year, month + 1, days.length - daysInMonth - firstDow + 1));
  }

  // Partition into single-day map and multi-day array. Not restricted to the
  // current month — adjacent-month days in the grid need their events too.
  const singleDayByDate = new Map<string, CalendarEvent[]>();
  const visibleMultiDay: CalendarEvent[] = [];
  for (const ev of deptEvents) {
    const startD = ev.all_day ? ev.starts_at.slice(0, 10) : localISO(new Date(ev.starts_at));
    const endD = ev.all_day && ev.ends_at ? ev.ends_at.slice(0, 10) : startD;
    if (ev.all_day && endD > startD) {
      visibleMultiDay.push(ev);
    } else {
      if (!singleDayByDate.has(startD)) singleDayByDate.set(startD, []);
      singleDayByDate.get(startD)!.push(ev);
    }
  }
  for (const arr of singleDayByDate.values()) arr.sort((a, b) => a.starts_at.localeCompare(b.starts_at));

  const weeks: Date[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));

  // Phone day view items: the same department events the grid shows.
  const dayViewItems: DayViewItem[] = dayViewDate
    ? deptEvents.map((ev): DayViewItem => {
        const r = eventDateRange(ev);
        return {
          key: ev.id,
          title: ev.title,
          allDay: ev.all_day,
          startsAt: ev.starts_at,
          endsAt: ev.ends_at,
          startDate: r.start,
          endDate: r.end,
          pillClass: eventPillClass(ev),
          sub: ev.office_room?.name ?? ev.location ?? undefined,
          hasNotes: notedEventIds.has(ev.id),
          // If the room takes over the click (e.g. opens another tab), leave the day view.
          onOpen: () => { if (onEventClick?.(ev)) { setDayViewDate(null); return; } setDetailEvent(ev); },
        };
      })
    : [];

  function prevMonth() {
    if (month === 0) { setYear((y) => y - 1); setMonth(11); } else setMonth((m) => m - 1);
  }
  function nextMonth() {
    if (month === 11) { setYear((y) => y + 1); setMonth(0); } else setMonth((m) => m + 1);
  }
  function openAdd(dStr: string) { setAddDate(dStr); setAddOpen(true); }

  const currentUserId = profile?.id ?? '';
  const isAdmin = profile?.role === 'admin';

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-4 py-3">
        <div className="flex items-center gap-1.5">
          <button
            onClick={prevMonth}
            className="grid h-7 w-7 place-items-center rounded-md text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
            aria-label="Previous month"
          >←</button>
          <span className="min-w-[10rem] text-center text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">
            {MONTHS[month]} {year}
          </span>
          <button
            onClick={nextMonth}
            className="grid h-7 w-7 place-items-center rounded-md text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
            aria-label="Next month"
          >→</button>
          <button
            onClick={() => { setYear(today.getFullYear()); setMonth(today.getMonth()); }}
            className="rounded-md border border-sparrow-rule dark:border-sparrow-dark-border px-2 py-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
          >
            Today
          </button>
          {extraToolbar}
        </div>
        <button onClick={() => openAdd(todayStr)} className="btn-primary text-sm">
          + Add event
        </button>
      </div>

      {/* Grid */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <p className="p-8 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading…</p>
        ) : (
          <div className="border-l border-t border-sparrow-rule dark:border-sparrow-dark-border">
            {/* Day-of-week headers */}
            <div className="grid grid-cols-7">
              {DOW.map((d) => (
                <div key={d} className="border-b border-r border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-2 py-1.5 text-center text-xs font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">
                  {d}
                </div>
              ))}
            </div>

            {/* Week rows */}
            {weeks.map((week, wi) => {
              const bars = getWeekBars(visibleMultiDay, week);
              // Each day reserves space only as deep as its own bars go (plus any caller overlay,
              // which spans the whole week).
              const laneDepth = laneDepthByColumn(bars);
              const overlayH = weekOverlayHeight ? weekOverlayHeight(week) : 0;

              return (
                <div key={wi} className="relative">
                  {/* Caller-supplied overlay (e.g. Comms Production bars). Sits BELOW the day
                      numbers, so a bar reads as belonging to the dates above it. */}
                  {weekOverlay && overlayH > 0 && (
                    <div style={{ position: 'absolute', top: DAY_NUMBER_ROW_PX, left: 0, width: '100%', height: overlayH }}>
                      {weekOverlay(week)}
                    </div>
                  )}

                  {/* Multi-day bars */}
                  {bars.map((bar, bi) => {
                    const range = eventDateRange(bar.event);
                    const rangeLabel = formatDateRange(range.start, range.end);
                    return (
                    <button
                      key={`bar-${bi}`}
                      {...barHighlight.barProps(bar.event.id, {
                        onShow: (e) => setTooltip({ title: bar.event.title, sub: rangeLabel, time: bar.event.label?.name ?? KIND_LABEL[bar.event.kind], x: e.clientX, y: e.clientY }),
                        onHide: () => setTooltip(null),
                        onOpen: (e) => {
                          // Phone: open the day that was tapped; otherwise the event itself.
                          if (isPhone) openDay(localISO(week[columnAtPointer(bar, e.clientX, e.currentTarget.getBoundingClientRect())]));
                          else openEvent(bar.event);
                        },
                      })}
                      aria-label={`${bar.event.title} · ${rangeLabel}`}
                      style={{
                        position: 'absolute',
                        top: DAY_NUMBER_ROW_PX + overlayH + 4 + bar.lane * 22,
                        left: `calc(${bar.startCol / 7 * 100}% + 2px)`,
                        width: `calc(${bar.span / 7 * 100}% - 4px)`,
                        height: 20,
                        borderRadius: bar.isActualStart && bar.isActualEnd ? 4 : bar.isActualStart ? '4px 0 0 4px' : bar.isActualEnd ? '0 4px 4px 0' : 0,
                      }}
                      className={`z-10 flex items-center gap-1 px-1.5 text-left text-[10px] font-medium leading-5 motion-safe:transition ${eventPillClass(bar.event)} ${barHighlight.barStateClass(bar.event.id)}`}
                    >
                      <span className="min-w-0 truncate">{bar.isActualStart ? bar.event.title : ''}</span>
                      {bar.isActualStart && notedEventIds.has(bar.event.id) && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-black/40 bg-white dark:bg-sparrow-dark-surface" aria-hidden />
                      )}
                    </button>
                    );
                  })}

                  <div className="grid grid-cols-7">
                    {week.map((day, col) => {
                      const dStr = localISO(day);
                      const inMonth = day.getMonth() === month;
                      const dayEvents = singleDayByDate.get(dStr) ?? [];
                      const isToday = dStr === todayStr;
                      const isPast = dStr < todayStr;
                      const isExpanded = expandedDays.has(dStr);
                      const shown = isExpanded ? dayEvents : dayEvents.slice(0, 3);
                      const overflow = dayEvents.length - shown.length;
                      const barAreaPx = overlayH + (laneDepth[col] > 0 ? 4 + laneDepth[col] * 22 : 0);

                      return (
                        <div
                          key={`${dStr}-${col}`}
                          className={`group min-h-[6rem] border-b border-r border-sparrow-rule dark:border-sparrow-dark-border p-1 ${!inMonth || isPast ? 'bg-sparrow-mist/30 dark:bg-black/20' : ''} ${isPhone ? 'cursor-pointer' : ''}`}
                          // On a phone the cells are too small to tap into, so any tap opens that day.
                          onClickCapture={isPhone ? (e) => { e.stopPropagation(); e.preventDefault(); openDay(dStr); } : undefined}
                        >
                          {/* Day number first; the multi-day bars are drawn in the gap below it. */}
                          <div className="flex h-6 items-center justify-between">
                            <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${isToday ? 'bg-sparrow-green text-white' : !inMonth ? 'text-sparrow-rule dark:text-sparrow-dark-border' : isPast ? 'text-sparrow-gray dark:text-sparrow-dark-gray' : 'text-sparrow-ink dark:text-sparrow-dark-ink'}`}>
                              {day.getDate()}
                            </span>
                            <button
                              onClick={() => openAdd(dStr)}
                              className="hidden rounded px-1 text-sm leading-none text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green group-hover:block"
                              aria-label={`Add event on ${dStr}`}
                            >+</button>
                          </div>
                          {barAreaPx > 0 && <div style={{ height: barAreaPx + 2 }} aria-hidden />}
                          <div className={`mt-1 space-y-0.5 ${isPast ? 'opacity-60' : ''}`}>
                            {shown.map((ev) => (
                              <button
                                key={ev.id}
                                onClick={() => openEvent(ev)}
                                onMouseEnter={(e) => setTooltip({ title: ev.title, sub: ev.label?.name ?? KIND_LABEL[ev.kind], time: ev.all_day ? undefined : shortTime(ev.starts_at), x: e.clientX, y: e.clientY })}
                                onMouseLeave={() => setTooltip(null)}
                                className={`flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] font-medium leading-tight transition hover:opacity-75 ${eventPillClass(ev)}`}
                              >
                                <span className="min-w-0 truncate">
                                  {ev.all_day ? '' : `${shortTime(ev.starts_at)} · `}{ev.title}
                                </span>
                                {notedEventIds.has(ev.id) && (
                                  <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-black/40 bg-white dark:bg-sparrow-dark-surface" aria-hidden />
                                )}
                              </button>
                            ))}
                            {overflow > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedDays((prev) => new Set(prev).add(dStr))}
                                className="w-full pl-1 text-left text-[10px] font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline"
                              >
                                +{overflow} more
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tooltip */}
      {tooltip && (
        <div
          className="pointer-events-none fixed z-50 w-48 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-3 shadow-lg"
          style={{ left: tooltip.x > window.innerWidth - 220 ? tooltip.x - 204 : tooltip.x + 14, top: tooltip.y + 16 }}
        >
          <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{tooltip.title}</p>
          {tooltip.sub && <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{tooltip.sub}</p>}
          {tooltip.time && <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{tooltip.time}</p>}
        </div>
      )}

      {isPhone && dayViewDate && (
        <PhoneDayView
          date={dayViewDate}
          items={dayViewItems}
          onChangeDate={setDayViewDate}
          onClose={closeDayView}
        />
      )}

      {/* Panels */}
      <AddOrgEventPanel
        open={addOpen}
        defaultDate={addDate}
        currentUserId={currentUserId}
        isAdmin={isAdmin}
        userDepts={[department]}
        profiles={profiles}
        initialDept={department}
        initialPersonal={false}
        onClose={() => setAddOpen(false)}
        onCreated={() => { setAddOpen(false); void load(); }}
      />
      <OrgEventDetailPanel
        event={detailEvent}
        currentUserId={currentUserId}
        isAdmin={isAdmin}
        profiles={profiles}
        onClose={() => setDetailEvent(null)}
        onDeleted={() => { setDetailEvent(null); void load(); }}
        onUpdated={() => void load()}
        onOpenNotes={(ev) => { setDetailEvent(null); setNotesEvent(ev); }}
      />
      {notesEvent && profile && (
        <MeetingNotesView
          event={notesEvent}
          userId={profile.id}
          onClose={() => setNotesEvent(null)}
        />
      )}
    </div>
  );
}
