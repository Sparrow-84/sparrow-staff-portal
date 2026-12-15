import { useEffect, useMemo, useRef, useState } from 'react';
import { PostNeedButton } from '@/components/volunteers/PostNeedButton';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { DeptCalendar } from '@/components/calendar/DeptCalendar';
import {
  fetchComms,
  fetchMilestones,
  seedCommsForYear,
  seedMilestonesForComms,
  updateMilestone,
  type CommType,
  type PartnershipComm,
  type PartnershipCommsMilestone,
} from '@/lib/partnerships-tabs';

// Color groups publications by the KIND of production work behind them, not by individual
// title — matches the approved mockup (https://claude.ai/artifact/XvLqFAbQrNJk7HFui14xnL).
const COLOR_BY_FAMILY: Record<string, { bg: string; text: string; legend: string }> = {
  tsm: { bg: '#1E4D30', text: '#fff', legend: 'TSM' },
  sparrow_spotlight: { bg: '#F0A500', text: '#1A1A1A', legend: 'The Sparrow Spotlight' },
  annual_report: { bg: '#6B3F69', text: '#fff', legend: 'Annual Report' },
  giving_tuesday: { bg: '#4A6FA5', text: '#fff', legend: 'Standalone Asks' },
  christmas_cards: { bg: '#8C5A3C', text: '#fff', legend: 'Physical mail production' },
};

function familyFor(commType: CommType): string {
  return commType.startsWith('tsm') ? 'tsm' : commType;
}

// Bars are only as tall as their content: padding + (title line) + (milestone label lines).
// Each lane takes the height of its tallest bar that week.
const BAR_GAP = 4;
const PAD_Y = 5;
const PAD_X = 8;
const TITLE_LINE = 15;
const TITLE_GAP = 3;
const LABEL_LINE = 12; // 10px font × 1.2 line-height
const LABEL_FONT_PX = 10;
const MIN_BAR = 14;
// Vertical scrollbar in DeptCalendar's grid eats into the width the columns get.
const SCROLLBAR_ALLOWANCE = 17;

let measureCtx: CanvasRenderingContext2D | null = null;
const widthCache = new Map<string, number>();
/** Rendered pixel width of a milestone label (600-weight, 10px, page font). */
function labelWidth(text: string): number {
  const cached = widthCache.get(text);
  if (cached !== undefined) return cached;
  if (!measureCtx) {
    measureCtx = document.createElement('canvas').getContext('2d');
    if (!measureCtx) return text.length * 6;
  }
  measureCtx.font = `600 ${LABEL_FONT_PX}px ${getComputedStyle(document.body).fontFamily}`;
  const w = measureCtx.measureText(text).width;
  widthCache.set(text, w);
  return w;
}

type MilestoneMark = WeekSegment['milestoneMarks'][number];

function markText(m: MilestoneMark): string {
  return `${m.completed_at ? '✓ ' : ''}${m.label}`;
}

/** Height a bar segment needs, given the pixel width of one day column. */
function segmentHeight(seg: Pick<WeekSegment, 'title' | 'span' | 'milestoneMarks'>, colW: number): number {
  const innerW = seg.span * colW - 4 - PAD_X * 2;
  let body = 0;
  for (const g of markGroups(seg.milestoneMarks)) {
    let h: number;
    if (g.marks.length > 1) {
      // Stacked marks are clamped to one line each.
      h = g.marks.length * LABEL_LINE + (g.marks.length - 1);
    } else {
      // A lone mark wraps to (at most) two lines when it doesn't fit its slot.
      const textW = (innerW * g.widthPct) / 100 - 4 - 2 - 3; // calc(-4px), border, padding
      h = labelWidth(markText(g.marks[0])) > textW - 1 ? LABEL_LINE * 2 : LABEL_LINE;
    }
    body = Math.max(body, h);
  }
  const title = seg.title ? TITLE_LINE : 0;
  const gap = seg.title && body ? TITLE_GAP : 0;
  return Math.max(MIN_BAR, PAD_Y * 2 + title + gap + body);
}

/** Milestones in one bar segment, grouped by day, each with the width up to the next day's
 *  milestone (or the end of the bar). */
function markGroups(marks: MilestoneMark[]): { leftPct: number; widthPct: number; marks: MilestoneMark[] }[] {
  const byLeft = new Map<number, MilestoneMark[]>();
  for (const m of marks) byLeft.set(m.leftPct, [...(byLeft.get(m.leftPct) ?? []), m]);
  const lefts = [...byLeft.keys()].sort((a, b) => a - b);
  return lefts.map((left, i) => ({
    leftPct: left,
    widthPct: (lefts[i + 1] ?? 100) - left,
    marks: byLeft.get(left)!,
  }));
}

function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface ProductionWindow {
  key: string;
  comm: PartnershipComm;
  title: string;
  start: string; // ISO
  end: string; // ISO, inclusive
  milestones: PartnershipCommsMilestone[];
}

/** A comm with a checklist: a bar from its first step to its last step. If it publishes
 *  after its last step (Spotlight drafts on TSM's schedule, then waits for the 4th
 *  Thursday), the publish day gets its own one-day "Publishes" marker instead of the bar
 *  running through the idle days.
 *  A comm with no checklist (Giving Tuesday, Christmas Cards): a short 3-day window
 *  ending on its publish date. */
function windowsFor(comm: PartnershipComm, milestones: PartnershipCommsMilestone[]): ProductionWindow[] {
  if (milestones.length > 0) {
    const start = milestones.reduce((min, m) => (m.due_date < min ? m.due_date : min), milestones[0].due_date);
    const last = milestones.reduce((max, m) => (m.due_date > max ? m.due_date : max), milestones[0].due_date);
    const bar = { key: comm.id, comm, title: comm.title, start, end: last, milestones };
    if (comm.publish_date <= last) return [bar];
    return [
      bar,
      { key: `${comm.id}:publish`, comm, title: 'Publishes', start: comm.publish_date, end: comm.publish_date, milestones: [] },
    ];
  }
  const d = new Date(comm.publish_date + 'T00:00:00');
  d.setDate(d.getDate() - 3);
  return [{ key: comm.id, comm, title: comm.title, start: localISO(d), end: comm.publish_date, milestones: [] }];
}

interface WeekSegment {
  key: string;
  title: string;
  tooltip: string;
  bg: string;
  text: string;
  startCol: number;
  span: number;
  lane: number;
  top: number;
  height: number;
  milestoneMarks: { id: string; commId: string; label: string; due_date: string; owner_id: string | null; completed_at: string | null; leftPct: number }[];
}

interface WeekLayout {
  segments: WeekSegment[];
  height: number;
}

export function CommsProductionCalendar({ profiles, onOpenVolunteerNeed }: { profiles: Profile[]; onOpenVolunteerNeed?: (program: string) => void }) {
  const [calKey, setCalKey] = useState(0);
  const [showComms, setShowComms] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [visibleYear, setVisibleYear] = useState(new Date().getFullYear());
  const [visibleMonth, setVisibleMonth] = useState(new Date().getMonth());
  const [comms, setComms] = useState<PartnershipComm[]>([]);
  const [milestonesByComm, setMilestonesByComm] = useState<Record<string, PartnershipCommsMilestone[]>>({});
  const [openMilestoneId, setOpenMilestoneId] = useState<string | null>(null);
  const [openCommId, setOpenCommId] = useState<string | null>(null);
  // Day-column width drives whether a milestone label wraps, which drives bar height.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapWidth, setWrapWidth] = useState(1000);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWrapWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const colW = Math.max(40, (wrapWidth - SCROLLBAR_ALLOWANCE) / 7);

  const ownerProfiles = profiles.filter(
    (p) => (p.department === 'partnerships' || p.partnerships_access) && p.department !== 'exec',
  );
  // Default milestone owner: the Partnerships Coordinator (the Partnerships department staff member).
  const coordinatorId = profiles.find((p) => p.department === 'partnerships' && p.active)?.id ?? null;

  useEffect(() => {
    const years = new Set([visibleYear]);
    if (visibleMonth === 0) years.add(visibleYear - 1);
    if (visibleMonth === 11) years.add(visibleYear + 1);

    let cancelled = false;
    (async () => {
      for (const y of years) await seedCommsForYear(y);
      const rows = (await Promise.all(Array.from(years).map((y) => fetchComms(y)))).flat();
      if (cancelled) return;
      setComms(rows);
      await seedMilestonesForComms(rows, coordinatorId);
      const milestones = await fetchMilestones(rows.map((r) => r.id));
      if (cancelled) return;
      const grouped: Record<string, PartnershipCommsMilestone[]> = {};
      for (const m of milestones) (grouped[m.comm_id] ??= []).push(m);
      setMilestonesByComm(grouped);
    })().catch(console.error);

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleYear, visibleMonth, coordinatorId]);

  const windows = useMemo(
    () => comms.flatMap((c) => windowsFor(c, milestonesByComm[c.id] ?? [])),
    [comms, milestonesByComm],
  );

  function layoutForWeek(week: Date[]): WeekLayout {
    const weekDates = week.map(localISO);
    const weekStart = weekDates[0];
    const weekEnd = weekDates[6];

    type Raw = Omit<WeekSegment, 'lane' | 'top' | 'height'>;
    const raw: Raw[] = [];
    for (const w of windows) {
      if (w.end < weekStart || w.start > weekEnd) continue;
      let startCol = 0;
      for (let c = 0; c < 7; c++) { if (weekDates[c] >= w.start) { startCol = c; break; } }
      let endCol = 6;
      for (let c = 6; c >= 0; c--) { if (weekDates[c] <= w.end) { endCol = c; break; } }
      const span = endCol - startCol + 1;
      const family = familyFor(w.comm.comm_type);
      const colors = COLOR_BY_FAMILY[family] ?? COLOR_BY_FAMILY.tsm;
      const isStart = w.start >= weekStart;
      // The top row of the month grid also gets the title, so a bar carried in from last
      // month (e.g. Giving Tuesday's window ending Dec 1) isn't a blank block.
      const isFirstRowOfMonth = weekDates.includes(localISO(new Date(visibleYear, visibleMonth, 1)));

      const milestoneMarks = w.milestones
        .filter((m) => m.due_date >= weekStart && m.due_date <= weekEnd)
        .map((m) => {
          const col = weekDates.indexOf(m.due_date);
          const posInSeg = col - startCol;
          const leftPct = span > 1 ? (posInSeg / span) * 100 : 0;
          return { id: m.id, commId: w.comm.id, label: m.label, due_date: m.due_date, owner_id: m.owner_id, completed_at: m.completed_at, leftPct };
        });

      raw.push({
        key: w.key,
        title: isStart ? w.title : isFirstRowOfMonth ? `${w.title} (cont.)` : '',
        tooltip: w.key.endsWith(':publish') ? `${w.comm.title} publishes` : w.comm.title,
        bg: colors.bg,
        text: colors.text,
        startCol,
        span,
        milestoneMarks,
      });
    }

    raw.sort((a, b) => b.span - a.span || a.startCol - b.startCol);
    const laneEnds: number[] = [];
    const placed = raw.map((seg) => {
      let lane = laneEnds.findIndex((end) => end < seg.startCol);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = seg.startCol + seg.span - 1;
      return { ...seg, lane, height: segmentHeight(seg, colW) };
    });

    // Each lane is as tall as its tallest bar; lanes stack top to bottom.
    const laneHeights: number[] = laneEnds.map(() => 0);
    for (const s of placed) laneHeights[s.lane] = Math.max(laneHeights[s.lane], s.height);
    const laneTops: number[] = [];
    let y = 0;
    for (const h of laneHeights) { laneTops.push(y); y += h + BAR_GAP; }

    const segments: WeekSegment[] = placed.map((s) => ({ ...s, top: laneTops[s.lane], height: laneHeights[s.lane] }));
    return { segments, height: y };
  }

  function weekOverlayHeight(week: Date[]): number {
    if (!showComms) return 0;
    return layoutForWeek(week).height;
  }

  function weekOverlay(week: Date[]) {
    if (!showComms) return null;
    const { segments } = layoutForWeek(week);
    if (segments.length === 0) return null;
    return (
      <>
        {segments.map((seg, i) => (
          <div
            key={`${seg.key}-${i}`}
            title={seg.tooltip}
            style={{
              position: 'absolute',
              top: seg.top,
              left: `calc(${(seg.startCol / 7) * 100}% + 2px)`,
              width: `calc(${(seg.span / 7) * 100}% - 4px)`,
              height: seg.height,
              background: seg.bg,
              borderRadius: 8,
              padding: `${PAD_Y}px ${PAD_X}px`,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              gap: TITLE_GAP,
              overflow: 'visible',
            }}
          >
            {seg.title && (
              <span style={{ color: seg.text, fontSize: 12, lineHeight: `${TITLE_LINE}px`, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {seg.title}
              </span>
            )}
            <div style={{ position: 'relative', flex: 1 }}>
              {markGroups(seg.milestoneMarks).map((g) => (
                // Each day's labels get the room up to the next milestone (or the bar's end) and
                // wrap inside it, so neighbouring labels never run into each other.
                <div
                  key={g.leftPct}
                  style={{
                    position: 'absolute',
                    left: `${g.leftPct}%`,
                    width: `calc(${g.widthPct}% - 4px)`,
                    top: 0,
                    bottom: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 1,
                    borderLeft: `2px solid ${seg.text}`,
                    paddingLeft: 3,
                    overflow: 'hidden',
                  }}
                >
                  {g.marks.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      title={m.label}
                      onClick={(e) => { e.stopPropagation(); setOpenCommId(m.commId); setOpenMilestoneId(m.id); }}
                      style={{
                        all: 'unset',
                        cursor: 'pointer',
                        display: '-webkit-box',
                        WebkitBoxOrient: 'vertical',
                        WebkitLineClamp: g.marks.length > 1 ? 1 : 2,
                        overflow: 'hidden',
                        fontSize: 10,
                        lineHeight: `${LABEL_LINE}px`,
                        fontWeight: 600,
                        color: seg.text,
                        textDecoration: m.completed_at ? 'line-through' : 'none',
                        opacity: m.completed_at ? 0.55 : 1,
                      }}
                    >
                      {markText(m)}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </>
    );
  }

  const openMilestone = openMilestoneId
    ? (milestonesByComm[openCommId ?? ''] ?? []).find((m) => m.id === openMilestoneId) ?? null
    : null;

  function patchOpenMilestone(patch: Partial<Pick<PartnershipCommsMilestone, 'due_date' | 'owner_id' | 'completed_at'>>) {
    if (!openMilestoneId || !openCommId) return;
    setMilestonesByComm((prev) => ({
      ...prev,
      [openCommId]: (prev[openCommId] ?? []).map((m) => (m.id === openMilestoneId ? { ...m, ...patch } : m)),
    }));
    updateMilestone(openMilestoneId, patch).catch(console.error);
  }

  return (
    <div ref={wrapRef} className="relative h-[calc(100vh-260px)] min-h-[500px]">
      <DeptCalendar
        key={calKey}
        department="partnerships"
        onEventClick={(ev) => {
          if (ev.source_system !== 'volunteer_need' || !onOpenVolunteerNeed) return false;
          const needId = (ev.source_ref ?? '').split(':')[0];
          void supabase.from('volunteer_needs').select('program_key').eq('id', needId).maybeSingle()
            .then(({ data }) => onOpenVolunteerNeed((data?.program_key as string | undefined) ?? 'general'));
          return true;
        }}
        showEvents={showEvents}
        onMonthChange={(y, m) => { setVisibleYear(y); setVisibleMonth(m); }}
        weekOverlay={weekOverlay}
        weekOverlayHeight={weekOverlayHeight}
        extraToolbar={
          <div className="ml-2 flex items-center gap-1.5">
            <button
              onClick={() => setShowEvents((v) => !v)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium ${showEvents ? 'bg-sparrow-green text-white' : 'border border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray'}`}
            >
              Events
            </button>
            <button
              onClick={() => setShowComms((v) => !v)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium ${showComms ? 'bg-sparrow-green text-white' : 'border border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray'}`}
            >
              Comms Production
            </button>
            <PostNeedButton program="general" onPosted={() => setCalKey((k) => k + 1)} />
          </div>
        }
      />

      {showComms && (
        <div className="flex flex-wrap gap-4 px-4 pb-2 pt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          {Object.values(COLOR_BY_FAMILY).map((c) => (
            <span key={c.legend} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c.bg }} />
              {c.legend}
            </span>
          ))}
        </div>
      )}

      {openMilestone && (
        <div
          className="fixed bottom-7 left-1/2 z-20 w-[360px] -translate-x-1/2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-xl"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{openMilestone.label}</span>
            <button
              onClick={() => { setOpenMilestoneId(null); setOpenCommId(null); }}
              aria-label="Close"
              className="text-base leading-none text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
            >
              ×
            </button>
          </div>
          <label className="mb-2.5 block text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
            Due date
            <input
              type="date"
              value={openMilestone.due_date}
              onChange={(e) => patchOpenMilestone({ due_date: e.target.value })}
              className="field-input mt-0.5 w-full py-1.5 text-sm"
            />
          </label>
          <label className="mb-3 block text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
            Owner
            <select
              value={openMilestone.owner_id ?? ''}
              onChange={(e) => patchOpenMilestone({ owner_id: e.target.value || null })}
              className="field-input mt-0.5 w-full py-1.5 text-sm"
            >
              <option value="">Unassigned</option>
              {ownerProfiles.map((op) => (
                <option key={op.id} value={op.id}>{op.full_name}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center justify-between">
            <button
              onClick={() => patchOpenMilestone({ completed_at: openMilestone.completed_at ? null : new Date().toISOString() })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                openMilestone.completed_at
                  ? 'border-sparrow-green bg-sparrow-green text-white'
                  : 'border-sparrow-green text-sparrow-green dark:text-sparrow-dark-green'
              }`}
            >
              {openMilestone.completed_at ? 'Mark not done' : 'Mark done'}
            </button>
            <button
              onClick={() => { setOpenMilestoneId(null); setOpenCommId(null); }}
              className="btn-primary py-1.5 text-xs"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
