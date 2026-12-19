import { supabase } from './supabase';
import { syncGoogleCalendarImport } from './googleCalendarSync';
import { sendPush } from './push';
import type { Department, OfficeRoom } from './types';

// ── Calendar labels ───────────────────────────────────────────────────

export type LabelScope = 'preset' | 'all_staff' | 'dept' | 'personal';

export interface CalendarLabel {
  id: string;
  name: string;
  color: string;       // matches a LABEL_COLORS id ('green', 'blue', 'lime', etc.)
  scope: LabelScope;
  department: Department | null;
  is_preset: boolean;
  sort_order: number;
  created_by: string | null;
}

/** Multi-layer mode: event pill color is determined by its source layer, not its label.
 * Uses the same muted tint style as LABEL_COLORS pills (light bg + colored text) rather
 * than solid saturated backgrounds — the old bold/white-text style read as "garish" once
 * several layers were on at once. */
export const LAYER_PILL: Record<string, string> = {
  all_staff:    'bg-sparrow-sage dark:bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green',
  personal:     'bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300',
  toc:          'bg-teal-100 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300',
  lcp:          'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300',
  partnerships: 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300',
  ops:          'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

export function getLayerPill(ev: { is_personal: boolean; department: Department | null }): string {
  if (ev.is_personal) return LAYER_PILL.personal;
  if (!ev.department) return LAYER_PILL.all_staff;
  return LAYER_PILL[ev.department] ?? LAYER_PILL.all_staff;
}

export async function fetchCalendarLabels(): Promise<CalendarLabel[]> {
  const { data, error } = await supabase
    .from('calendar_labels')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) return []; // table may not exist until 0065 is applied
  return (data ?? []) as CalendarLabel[];
}

export async function createCalendarLabel(input: {
  name: string;
  color: string;
  scope: LabelScope;
  department?: Department | null;
  created_by: string;
}): Promise<CalendarLabel> {
  const { data, error } = await supabase
    .from('calendar_labels')
    .insert({
      name: input.name,
      color: input.color,
      scope: input.scope,
      department: input.department ?? null,
      created_by: input.created_by,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as CalendarLabel;
}

export async function updateCalendarLabel(id: string, patch: { name?: string; color?: string }): Promise<void> {
  const { error } = await supabase.from('calendar_labels').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteCalendarLabel(id: string): Promise<void> {
  const { error } = await supabase.from('calendar_labels').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ── Event comments ────────────────────────────────────────────────────

export interface EventComment {
  id: string;
  event_id: string;
  author_id: string;
  body: string;
  created_at: string;
  author: { full_name: string } | null;
}

export async function fetchEventComments(eventId: string): Promise<EventComment[]> {
  const { data, error } = await supabase
    .from('event_comments')
    .select('*, author:profiles!event_comments_author_id_fkey(full_name)')
    .eq('event_id', eventId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as EventComment[];
}

export async function addEventComment(eventId: string, body: string, authorId: string): Promise<void> {
  const { error } = await supabase
    .from('event_comments')
    .insert({ event_id: eventId, author_id: authorId, body });
  if (error) throw new Error(error.message);
}

export async function notifyEventCommentMentions(
  mentionedIds: string[],
  actorId: string,
  eventId: string,
  body: string,
): Promise<void> {
  if (!mentionedIds.length) return;
  const { error } = await supabase.rpc('event_comment_notify_mentions', {
    p_mentioned_ids: mentionedIds,
    p_actor_id: actorId,
    p_event_id: eventId,
    p_body: body,
  });
  if (error) throw new Error(error.message);
}

export function withTzOffset(dateStr: string, timeStr: string): string {
  const d = new Date(`${dateStr}T${timeStr}:00`);
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const mm = String(Math.abs(offset) % 60).padStart(2, '0');
  return `${dateStr}T${timeStr}:00${sign}${hh}:${mm}`;
}

// Supabase returns timestamptz as UTC (e.g. "2026-07-01T16:00:00Z").
// These helpers extract the correct local date/time using the browser's timezone.
export function toLocalDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function toLocalTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export type CalendarKind = 'meeting' | 'closure' | 'holiday' | 'ooo' | 'lcp_session' | 'toc' | 'other' | 'birthday' | 'grant' | 'volunteer';

export interface CalendarEvent {
  id: string;
  kind: CalendarKind;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  location: string | null;
  recurrence: string | null; // null | 'weekly' | 'biweekly' (legacy field)
  recurrence_id: string | null; // groups recurring series created with the new UI
  department: Department | null;
  is_personal: boolean;
  created_by: string | null;
  created_at: string;
  room_id: string | null;
  is_private_meeting: boolean;
  office_room: { name: string } | null;
  label_id: string | null;
  label: CalendarLabel | null;
  creator: { id: string; full_name: string } | null;
  source_system: string | null; // 'lcp_session' for Session Cal-synced events; title/time/location/delete are Session Cal-only for these
  /** e.g. '<need id>:<date>' for volunteer needs (0258). Selected via '*'. */
  source_ref?: string | null;
  recurs_annually: boolean; // this row is the anchor for emit_annual_calendar_events() -- see 0158
}

export interface EventOccurrence {
  event: CalendarEvent;
  occursAt: Date;
}

export const KIND_PILL: Record<CalendarKind, string> = {
  meeting:     'bg-slate-500 text-white',
  closure:     'bg-priority-p1 text-white',
  holiday:     'bg-sparrow-green text-white',
  ooo:         'bg-sparrow-gray text-white',
  lcp_session: 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300',
  toc:         'bg-teal-600 text-white',
  other:       'bg-sparrow-gold text-sparrow-ink',
  birthday:    'bg-pink-500 text-white',
  grant:       'bg-orange-500 text-white',
  volunteer:   'bg-teal-600 text-white',
};

export const KIND_LABEL: Record<CalendarKind, string> = {
  meeting:     'Meeting',
  closure:     'Office closed',
  holiday:     'Holiday',
  ooo:         'Out of office',
  lcp_session: 'LCP',
  toc:         'TOC',
  other:       'Org event',
  birthday:    'Birthday',
  grant:       'Grant',
  volunteer:   'Volunteers',
};

/** Kinds available when creating an org-wide event. */
export const ADD_KINDS: { value: CalendarKind; label: string }[] = [
  { value: 'other',   label: 'Org event' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'holiday', label: 'Holiday' },
  { value: 'closure', label: 'Office closed' },
];

export interface CalendarEventInput {
  kind: CalendarKind;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  location: string | null;
  recurrence_id: string | null;
  created_by: string;
  department?: Department | null;
  is_personal?: boolean;
  room_id?: string | null;
  is_private_meeting?: boolean;
  label_id?: string | null;
  lcp_family_visible?: boolean;
  recurs_annually?: boolean;
}

export async function createCalendarEvents(inputs: CalendarEventInput[]): Promise<string[]> {
  // recurrence_id is omitted from non-recurring rows until migration 0035 is applied;
  // once the column exists, recurring events include it so series deletes work.
  const rows = inputs.map(({ recurrence_id, department, is_personal, room_id, is_private_meeting, label_id, lcp_family_visible, recurs_annually, ...rest }) => {
    const row: Record<string, unknown> = { ...rest };
    if (recurrence_id) row.recurrence_id = recurrence_id;
    if (department) row.department = department;
    if (is_personal) row.is_personal = true;
    if (room_id) row.room_id = room_id;
    if (is_private_meeting) row.is_private_meeting = true;
    if (label_id) row.label_id = label_id;
    if (lcp_family_visible) row.lcp_family_visible = true;
    if (recurs_annually) row.recurs_annually = true;
    return row;
  });
  const { data, error } = await supabase.from('calendar_events').insert(rows).select('id');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.id as string);
}

// ── Attendance / RSVP ────────────────────────────────────────────────

export interface EventAttendee {
  event_id: string;
  staff_id: string;
  status: 'attending' | 'opted_out';
  added_by: string | null;
  created_at: string;
}

/** Fetch all attendance rows for a specific event (for the detail panel). */
export async function fetchEventAttendees(eventId: string): Promise<EventAttendee[]> {
  const { data, error } = await supabase
    .from('event_attendees')
    .select('*')
    .eq('event_id', eventId);
  // Table may not exist yet (migration pending) — degrade gracefully
  if (error) return [];
  return (data ?? []) as EventAttendee[];
}

/** Fetch the current user's attendance rows across all events (for widget filtering). */
export async function fetchMyAttendance(userId: string): Promise<EventAttendee[]> {
  const { data, error } = await supabase
    .from('event_attendees')
    .select('*')
    .eq('staff_id', userId);
  // Table may not exist yet (migration pending) — degrade gracefully
  if (error) return [];
  return (data ?? []) as EventAttendee[];
}

/** Set current user's own attendance status (upsert). */
export async function setMyAttendance(
  eventId: string,
  userId: string,
  status: 'attending' | 'opted_out',
): Promise<void> {
  const { error } = await supabase
    .from('event_attendees')
    .upsert({ event_id: eventId, staff_id: userId, status, added_by: userId });
  if (error) throw new Error(error.message);
}

/** Remove an attendance row (self opt-back-to-default, or creator removing someone). */
export async function removeAttendee(eventId: string, staffId: string): Promise<void> {
  const { error } = await supabase
    .from('event_attendees')
    .delete()
    .eq('event_id', eventId)
    .eq('staff_id', staffId);
  if (error) throw new Error(error.message);
}

/** IDs of this occurrence and every later one in a recurring series. */
export async function fetchSeriesEventIds(recurrenceId: string, fromStartsAt: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('calendar_events')
    .select('id')
    .eq('recurrence_id', recurrenceId)
    .gte('starts_at', fromStartsAt);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.id as string);
}

/**
 * Set the current user's own attendance across every occurrence in a recurring
 * series from this one forward (mirrors the "this event / this + all future"
 * pattern used for editing and deleting recurring events).
 */
export async function setMyAttendanceForSeries(
  recurrenceId: string,
  fromStartsAt: string,
  userId: string,
  attending: boolean,
  isAllStaff: boolean,
): Promise<void> {
  const ids = await fetchSeriesEventIds(recurrenceId, fromStartsAt);
  if (!ids.length) return;

  // All Staff defaults to attending, so a Yes there just clears the row. Any No (All Staff
  // or dept) is stored as 'opted_out' so the calendar can keep showing the declined event
  // greyed out — deleting the row made a declined dept event vanish with no way back.
  const needsRow = !(isAllStaff && attending);
  if (needsRow) {
    const { error: upsertErr } = await supabase.from('event_attendees').upsert(
      ids.map((id) => ({
        event_id: id,
        staff_id: userId,
        status: (attending ? 'attending' : 'opted_out') as 'attending' | 'opted_out',
        added_by: userId,
      })),
    );
    if (upsertErr) throw new Error(upsertErr.message);
  } else {
    const { error: delErr } = await supabase
      .from('event_attendees')
      .delete()
      .eq('staff_id', userId)
      .in('event_id', ids);
    if (delErr) throw new Error(delErr.message);
  }
}

export type DeclinedEvent = {
  id: string;
  title: string;
  starts_at: string;
  all_day: boolean;
  department: Department | null;
  recurrence_id: string | null;
};

/**
 * Admin: upcoming events a staff member said No to. Declined events are hidden from
 * that person's calendar, so this is the way back if they change their mind.
 */
export async function fetchDeclinedEvents(staffId: string): Promise<DeclinedEvent[]> {
  const { data, error } = await supabase
    .from('event_attendees')
    .select('event:calendar_events(id, title, starts_at, all_day, department, recurrence_id)')
    .eq('staff_id', staffId)
    .eq('status', 'opted_out');
  if (error) throw new Error(error.message);
  const cutoff = Date.now() - 24 * 60 * 60 * 1000; // keep today's events in the list
  return (data ?? [])
    .map((r) => (Array.isArray(r.event) ? r.event[0] : r.event) as DeclinedEvent | null)
    .filter((ev): ev is DeclinedEvent => !!ev && new Date(ev.starts_at).getTime() >= cutoff)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

/**
 * Admin: undo someone's No on these events. All Staff events go back to the default
 * (attending); dept events get an 'attending' row added by the admin. The person is
 * notified, so they know it's back on their calendar.
 * RLS: admins can delete any attendee row (0237); anyone can insert a row they add.
 */
export async function restoreDeclinedEvents(
  events: DeclinedEvent[],
  staffId: string,
  adminId: string,
): Promise<void> {
  if (!events.length) return;
  const { error: delErr } = await supabase
    .from('event_attendees')
    .delete()
    .eq('staff_id', staffId)
    .in('event_id', events.map((e) => e.id));
  if (delErr) throw new Error(delErr.message);

  const deptRows = events
    .filter((e) => e.department !== null)
    .map((e) => ({ event_id: e.id, staff_id: staffId, status: 'attending' as const, added_by: adminId }));
  if (deptRows.length) {
    const { error: insErr } = await supabase.from('event_attendees').insert(deptRows);
    if (insErr) throw new Error(insErr.message);
  }

  if (staffId !== adminId) {
    await supabase.rpc('notify_event_attendees', {
      p_staff_ids: [staffId],
      p_actor_id: adminId,
      p_event_id: events[0].id,
      p_event_title: events[0].title,
      p_notification_type: 'event_invited',
    });
  }
}

/**
 * Who hears about an edit or delete of this event (migration 0254): All Staff event =
 * everyone who hasn't said No; dept event = everyone attending; plus the creator.
 * Never the person making the change. Read BEFORE deleting (the attendee rows go with it).
 * Returns [] if 0254 hasn't run yet.
 */
export async function fetchEventNotifyRecipients(eventId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('event_notify_recipients', { p_event_id: eventId });
  if (error) return [];
  return (data as string[] | null) ?? [];
}

/**
 * Tells attendees an event was changed or deleted: a bell notification AND a phone push,
 * to the same people (every notification goes in the bell; pushes never go alone).
 * Never throws: the edit/delete already happened, a notification failure mustn't undo that.
 */
export async function notifyEventChange(
  recipientIds: string[],
  actorId: string,
  eventId: string,
  eventTitle: string,
  type: 'event_updated' | 'event_deleted',
): Promise<void> {
  const ids = recipientIds.filter((id) => id !== actorId);
  if (!ids.length) return;
  try {
    await supabase.rpc('notify_event_attendees', {
      p_staff_ids: ids,
      p_actor_id: actorId,
      p_event_id: eventId,
      p_event_title: eventTitle,
      p_notification_type: type,
    });
  } catch (e) {
    console.error('Could not send event change notifications:', e);
  }
  const pushTitle = type === 'event_updated' ? 'Event changed' : 'Event cancelled';
  const pushBody = type === 'event_updated' ? `${eventTitle} was changed. Open the calendar to see the details.` : `${eventTitle} was deleted from the calendar.`;
  for (const userId of ids) {
    void sendPush({ to: 'user', userId, title: pushTitle, body: pushBody, url: `${window.location.origin}/calendar` });
  }
}

/**
 * Creator adds a list of staff as attendees across all event IDs in a series.
 * Sends one notification per attendee (not per occurrence).
 */
export async function addEventAttendees(
  eventIds: string[],
  eventTitle: string,
  staffIds: string[],
  actorId: string,
): Promise<void> {
  const rows = eventIds.flatMap((eid) =>
    staffIds.map((sid) => ({ event_id: eid, staff_id: sid, status: 'attending' as const, added_by: actorId })),
  );
  // Skip rows that already exist: an UPDATE on someone else's row is blocked by
  // RLS (only your own row is updatable), so a plain upsert would fail.
  const { error } = await supabase
    .from('event_attendees')
    .upsert(rows, { onConflict: 'event_id,staff_id', ignoreDuplicates: true });
  if (error) throw new Error(error.message);

  const toNotify = staffIds.filter((id) => id !== actorId);
  if (toNotify.length > 0) {
    await supabase.rpc('notify_event_attendees', {
      p_staff_ids: toNotify,
      p_actor_id: actorId,
      p_event_id: eventIds[0],
      p_event_title: eventTitle,
      p_notification_type: 'event_invited',
    });
  }
}

/**
 * Notify all staff (except the creator) that a new All Staff meeting/event was posted,
 * so they can RSVP inline from the notification instead of having to open the event
 * to opt out of the default "attending" status.
 */
export async function notifyNewAllStaffEvent(
  eventId: string,
  eventTitle: string,
  staffIds: string[],
  actorId: string,
): Promise<void> {
  const toNotify = staffIds.filter((id) => id !== actorId);
  if (!toNotify.length) return;
  const { error } = await supabase.rpc('notify_event_attendees', {
    p_staff_ids: toNotify,
    p_actor_id: actorId,
    p_event_id: eventId,
    p_event_title: eventTitle,
    p_notification_type: 'event_created',
  });
  if (error) throw new Error(error.message);
}

/** Creator removes a staff member from all events in a series and notifies them. */
export async function removeEventAttendee(
  eventIds: string[],
  eventTitle: string,
  staffId: string,
  actorId: string,
): Promise<void> {
  const { error } = await supabase
    .from('event_attendees')
    .delete()
    .eq('staff_id', staffId)
    .in('event_id', eventIds);
  if (error) throw new Error(error.message);
  if (staffId !== actorId) {
    await supabase.rpc('notify_event_attendees', {
      p_staff_ids: [staffId],
      p_actor_id: actorId,
      p_event_id: eventIds[0],
      p_event_title: eventTitle,
      p_notification_type: 'event_removed',
    });
  }
}

export async function updateCalendarEvent(
  id: string,
  patch: Partial<Pick<CalendarEvent, 'kind' | 'title' | 'starts_at' | 'ends_at' | 'all_day' | 'location' | 'label_id' | 'room_id' | 'is_private_meeting'>>,
): Promise<void> {
  const { error } = await supabase.from('calendar_events').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function updateCalendarEventAndFuture(
  recurrenceId: string,
  fromStartsAt: string,
  fields: Partial<Pick<CalendarEvent, 'kind' | 'title' | 'all_day' | 'location' | 'label_id' | 'room_id' | 'is_private_meeting'>>,
  startTime?: string,
  endTime?: string | null,
  dateDeltaMs?: number,
): Promise<void> {
  if (Object.keys(fields).length > 0) {
    const { error } = await supabase
      .from('calendar_events')
      .update(fields)
      .eq('recurrence_id', recurrenceId)
      .gte('starts_at', fromStartsAt);
    if (error) throw new Error(error.message);
  }

  if (startTime !== undefined || dateDeltaMs) {
    const { data, error } = await supabase
      .from('calendar_events')
      .select('id, starts_at, ends_at')
      .eq('recurrence_id', recurrenceId)
      .gte('starts_at', fromStartsAt);
    if (error) throw new Error(error.message);

    // Shift each occurrence's date by the same delta the edited event moved by
    // (so the rest of the series keeps its own relative time), then reapply a
    // time-of-day change on top if one was made.
    const updates = (data ?? []).map((row) => {
      const shiftedStartsAt = dateDeltaMs
        ? new Date(new Date(row.starts_at).getTime() + dateDeltaMs).toISOString()
        : row.starts_at;
      if (startTime !== undefined) {
        return {
          id: row.id,
          starts_at: withTzOffset(toLocalDate(shiftedStartsAt), startTime),
          ends_at: endTime ? withTzOffset(toLocalDate(shiftedStartsAt), endTime) : null,
        };
      }
      const shiftedEndsAt =
        dateDeltaMs && row.ends_at ? new Date(new Date(row.ends_at).getTime() + dateDeltaMs).toISOString() : row.ends_at;
      return { id: row.id, starts_at: shiftedStartsAt, ends_at: shiftedEndsAt };
    });

    // Use individual UPDATEs — upsert triggers the INSERT RLS check (requires created_by)
    // even when the row already exists, causing a policy violation.
    await Promise.all(updates.map(u =>
      supabase.from('calendar_events')
        .update({ starts_at: u.starts_at, ends_at: u.ends_at })
        .eq('id', u.id)
        .then(({ error }) => { if (error) throw new Error(error.message); })
    ));
  }
}

export async function deleteCalendarEvent(id: string): Promise<void> {
  const { error } = await supabase.from('calendar_events').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/** A date that comes from the Grants room (certification due, application opens/deadline). */
export function isGrantCalendarEvent(ev: Pick<CalendarEvent, 'kind' | 'source_system'>): boolean {
  return ev.kind === 'grant' || !!ev.source_system?.startsWith('grant_');
}

/** Removes a Grants-room date from the calendar for good: first remembers it in
 * calendar_dismissed_sources (migration 0267) so emit_grant_calendar_events() doesn't put it
 * back on the next calendar load, then deletes the event. If remembering fails (e.g. 0267
 * hasn't run yet) nothing is deleted and a plain error is thrown instead. */
export async function dismissGrantCalendarEvent(
  ev: Pick<CalendarEvent, 'id' | 'source_system' | 'source_ref'>,
  userId: string,
): Promise<void> {
  if (!ev.source_system || !ev.source_ref) {
    await deleteCalendarEvent(ev.id);
    return;
  }
  const { error: dismissError } = await supabase
    .from('calendar_dismissed_sources')
    .upsert(
      { source_ref: ev.source_ref, source_system: ev.source_system, dismissed_by: userId || null },
      { onConflict: 'source_ref', ignoreDuplicates: true },
    );
  if (dismissError) {
    const tableMissing = dismissError.code === 'PGRST205' || dismissError.code === '42P01';
    throw new Error(
      tableMissing
        ? "Can't remove this date yet. It needs today's database update (0267), which hasn't run. Nothing was changed."
        : "Couldn't remove this date. Check your internet and try again. Nothing was changed.",
    );
  }
  await deleteCalendarEvent(ev.id);
}

export async function deleteCalendarEventAndFuture(recurrenceId: string, fromStartsAt: string): Promise<void> {
  const { error } = await supabase
    .from('calendar_events')
    .delete()
    .eq('recurrence_id', recurrenceId)
    .gte('starts_at', fromStartsAt);
  if (error) throw new Error(error.message);
}

export async function fetchOfficeRooms(): Promise<OfficeRoom[]> {
  const { data, error } = await supabase
    .from('office_rooms')
    .select('*')
    .eq('is_active', true)
    .order('sort_order');
  if (error) return []; // graceful if migration not yet applied
  return (data ?? []) as OfficeRoom[];
}

/** Returns true if the given room is already booked during [startsAt, endsAt]. */
export async function checkRoomConflict(
  roomId: string,
  startsAt: string,
  endsAt: string,
  excludeEventId?: string,
): Promise<boolean> {
  let q = supabase
    .from('calendar_events')
    .select('id')
    .eq('room_id', roomId)
    .lt('starts_at', endsAt)
    .gt('ends_at', startsAt);
  if (excludeEventId) q = q.neq('id', excludeEventId);
  const { data } = await q;
  return (data?.length ?? 0) > 0;
}

/** Returns true if there is a private Resident Services booking during [startsAt, endsAt]. */
export async function checkWholeOfficeBlocked(
  startsAt: string,
  endsAt: string,
  excludeEventId?: string,
): Promise<boolean> {
  let q = supabase
    .from('calendar_events')
    .select('id, office_room:room_id(blocks_whole_office)')
    .eq('is_private_meeting', true)
    .lt('starts_at', endsAt)
    .gt('ends_at', startsAt);
  if (excludeEventId) q = q.neq('id', excludeEventId);
  const { data } = await q;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).some((r: any) => {
    const room = Array.isArray(r.office_room) ? r.office_room[0] : r.office_room;
    return room?.blocks_whole_office === true;
  });
}

/** Fire-and-forget: ensures this year's + next year's birthday events exist before reading. */
async function syncStaffBirthdayEvents(): Promise<void> {
  try {
    await supabase.rpc('emit_staff_birthday_events');
  } catch {
    // best-effort — a failed sync just means birthdays wait for the next calendar load
  }
}

/** Fire-and-forget: ensures LCP participant birthdays are current -- emits this year's +
 *  next year's occurrence for active families, and prunes any belonging to families
 *  that have since moved to the "Past" tab -- before reading. */
async function syncLcpFamilyBirthdayEvents(): Promise<void> {
  try {
    await supabase.rpc('emit_lcp_family_birthday_events');
  } catch {
    // best-effort — a failed sync just means birthdays wait for the next calendar load
  }
}

/** Fire-and-forget: ensures this year's + next year's stat holidays exist before reading. */
async function syncStatHolidayEvents(): Promise<void> {
  try {
    await supabase.rpc('emit_stat_holiday_events');
  } catch {
    // best-effort — a failed sync just means holidays wait for the next calendar load
  }
}

/** Fire-and-forget: ensures grant certification/application dates are on the calendar. */
async function syncGrantCalendarEvents(): Promise<void> {
  try {
    await supabase.rpc('emit_grant_calendar_events');
  } catch {
    // best-effort — a failed sync just means grant dates wait for the next calendar load
  }
}

/** Fire-and-forget: ensures every "repeats every year" event has this year's + next year's copy. */
async function syncAnnualCalendarEvents(): Promise<void> {
  try {
    await supabase.rpc('emit_annual_calendar_events');
  } catch {
    // best-effort — a failed sync just means annual copies wait for the next calendar load
  }
}

export async function fetchCalendar(): Promise<CalendarEvent[]> {
  await syncStaffBirthdayEvents();
  await syncLcpFamilyBirthdayEvents();
  await syncStatHolidayEvents();
  await syncGrantCalendarEvents();
  await syncAnnualCalendarEvents();
  void syncGoogleCalendarImport(); // best-effort, fire-and-forget — see googleCalendarSync.ts
  try {
    const { data, error } = await supabase
      .from('calendar_events')
      .select('*, office_room:room_id(name), label:label_id(id, name, color, scope, department, is_preset, sort_order, created_by), creator:profiles!calendar_events_created_by_fkey(id, full_name)')
      .order('starts_at');
    if (error) throw error;
    return (data ?? []) as unknown as CalendarEvent[];
  } catch {
    // label_id column may not exist until migration 0065 is applied — degrade gracefully
    const { data, error } = await supabase
      .from('calendar_events')
      .select('*, office_room:room_id(name)')
      .order('starts_at');
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown as CalendarEvent[]).map((ev) => ({ ...ev, label_id: null, label: null }));
  }
}

/** Event ids that currently carry a non-empty shared meeting note (for the tile dot indicator). */
export async function fetchEventIdsWithSharedNotes(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('event_shared_notes')
    .select('event_id')
    .neq('notes', '');
  if (error) return new Set(); // table may not exist yet — degrade gracefully
  return new Set((data ?? []).map((r) => r.event_id as string));
}

/**
 * Expand recurring events into concrete occurrences within [from, to]. One-off events
 * are included when their start falls in range; weekly/biweekly events are stepped
 * forward from their anchor. (Times use millisecond arithmetic — a recurrence that
 * crosses a DST boundary may shift by an hour, acceptable for the schedule view.)
 */
export function expandEvents(events: CalendarEvent[], from: Date, to: Date): EventOccurrence[] {
  const out: EventOccurrence[] = [];
  for (const ev of events) {
    // All-day events are stored as literal UTC midnight of the picked date
    // (see AddOrgEventPanel) -- reading that straight through `new Date()`
    // and then a local getFullYear/getMonth/getDate lands one calendar day
    // early for anyone in a timezone behind UTC. Anchor to local noon of the
    // same date string instead, matching how CalendarView/DeptCalendar/
    // OrgEventDetailPanel already read all-day events correctly.
    const base = ev.all_day ? new Date(ev.starts_at.slice(0, 10) + 'T12:00:00') : new Date(ev.starts_at);
    const stepDays = ev.recurrence === 'weekly' ? 7 : ev.recurrence === 'biweekly' ? 14 : 0;
    if (stepDays === 0) {
      if (base >= from && base <= to) out.push({ event: ev, occursAt: base });
      continue;
    }
    const step = stepDays * 86_400_000;
    let t = base.getTime();
    if (t < from.getTime()) {
      const periods = Math.ceil((from.getTime() - t) / step);
      t += periods * step;
    }
    while (t <= to.getTime()) {
      if (t >= from.getTime()) out.push({ event: ev, occursAt: new Date(t) });
      t += step;
    }
  }
  out.sort((a, b) => a.occursAt.getTime() - b.occursAt.getTime());
  return out;
}
