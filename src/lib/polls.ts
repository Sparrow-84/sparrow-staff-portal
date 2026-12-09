import { supabase } from './supabase';
import { addEventAttendees, createCalendarEvents } from './calendar';
import type { Department } from './types';

// Meeting polls (migration 0253). The organizer offers 2-5 times; each invitee marks
// every time Works / Possible, not ideal / Can't; the organizer books one, which
// creates a normal calendar event with everyone attending.
// Privacy is enforced by RLS: invitees only ever get their own answers back.

export type PollAnswer = 'yes' | 'maybe' | 'no';
export type PollStatus = 'open' | 'booked' | 'cancelled';

export const ANSWER_META: Record<PollAnswer, { label: string; short: string; pill: string; card: string }> = {
  yes: {
    label: '✓ Works',
    short: 'works',
    pill: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200',
    card: 'border-2 border-emerald-600 bg-emerald-50 dark:border-emerald-400 dark:bg-emerald-500/10',
  },
  maybe: {
    label: '~ Possible, not ideal',
    short: 'possible',
    pill: 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200',
    card: 'border-2 border-amber-500 bg-amber-50 dark:border-amber-400 dark:bg-amber-500/10',
  },
  no: {
    label: "✕ Can't",
    short: "can't",
    pill: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200',
    card: 'border-2 border-red-600 bg-red-50 dark:border-red-400 dark:bg-red-500/10',
  },
};

/** Tap order on the answer screen: 1 tap Works, 2 Possible, 3 Can't, then back to Works. */
export const NEXT_ANSWER: Record<PollAnswer | 'none', PollAnswer> = { none: 'yes', yes: 'maybe', maybe: 'no', no: 'yes' };

export interface MeetingPoll {
  id: string;
  title: string;
  created_by: string;
  duration_minutes: number;
  location: string | null;
  room_id: string | null;
  department: Department | null;
  label_id: string | null;
  answer_by: string | null; // YYYY-MM-DD
  auto_remind: boolean;
  status: PollStatus;
  booked_option_id: string | null;
  booked_event_id: string | null;
  created_at: string;
  creator?: { full_name: string } | null;
  office_room?: { name: string } | null;
}

export interface PollOption { id: string; poll_id: string; starts_at: string; ends_at: string; sort_order: number }
export interface PollInvitee { poll_id: string; user_id: string; note: string | null; responded_at: string | null }
export interface PollResponse { option_id: string; poll_id: string; user_id: string; answer: PollAnswer }

export interface PollDetail {
  poll: MeetingPoll;
  options: PollOption[];
  invitees: PollInvitee[];   // organizer: everyone; invitee: just their own row
  responses: PollResponse[]; // organizer: everyone's; invitee: just their own
  /**
   * The booked meeting as it is NOW on the calendar (it can be edited or deleted like
   * any event). null when not booked, or when the meeting was deleted.
   */
  bookedEvent: { id: string; title: string; starts_at: string; ends_at: string | null } | null;
}

/** Booked, but the meeting was then deleted from the calendar. */
export function bookedMeetingDeleted(d: PollDetail): boolean {
  return d.poll.status === 'booked' && !d.bookedEvent;
}

const POLL_SELECT = '*, creator:profiles!meeting_polls_created_by_fkey(full_name), office_room:room_id(name)';

/**
 * Polls I made plus polls I'm invited to, with whether I've answered.
 * Returns [] if migration 0253 hasn't run yet, so the Calendar never breaks over it.
 */
export type MyPoll = MeetingPoll & { answeredCount: number; inviteeCount: number };
export type InvitedPoll = MeetingPoll & { answered: boolean };

export async function fetchMyPolls(userId: string): Promise<{ mine: MyPoll[]; invited: InvitedPoll[]; available: boolean }> {
  const [mineRes, invRes] = await Promise.all([
    supabase.from('meeting_polls').select(POLL_SELECT).eq('created_by', userId).order('created_at', { ascending: false }),
    supabase.from('meeting_poll_invitees').select('poll_id, responded_at').eq('user_id', userId),
  ]);
  // available=false: tables missing (0253 not run yet) or unreadable — Calendar hides the poll buttons.
  if (mineRes.error || invRes.error) return { mine: [], invited: [], available: false };
  const minePolls = (mineRes.data ?? []) as MeetingPoll[];
  const counts = new Map<string, { answered: number; total: number }>();
  if (minePolls.length) {
    const { data: rows } = await supabase
      .from('meeting_poll_invitees')
      .select('poll_id, responded_at')
      .in('poll_id', minePolls.map((p) => p.id));
    for (const r of rows ?? []) {
      const c = counts.get(r.poll_id as string) ?? { answered: 0, total: 0 };
      c.total += 1;
      if (r.responded_at) c.answered += 1;
      counts.set(r.poll_id as string, c);
    }
  }
  const mine: MyPoll[] = minePolls.map((p) => ({
    ...p,
    answeredCount: counts.get(p.id)?.answered ?? 0,
    inviteeCount: counts.get(p.id)?.total ?? 0,
  }));
  const invitedRows = invRes.data ?? [];
  let invited: InvitedPoll[] = [];
  if (invitedRows.length) {
    const { data, error } = await supabase
      .from('meeting_polls')
      .select(POLL_SELECT)
      .in('id', invitedRows.map((r) => r.poll_id))
      .order('created_at', { ascending: false });
    if (!error) {
      const answered = new Map(invitedRows.map((r) => [r.poll_id as string, !!r.responded_at]));
      invited = ((data ?? []) as MeetingPoll[]).map((p) => ({ ...p, answered: answered.get(p.id) ?? false }));
    }
  }
  return { mine, invited, available: true };
}

export async function fetchPollDetail(pollId: string): Promise<PollDetail | null> {
  const { data: poll, error } = await supabase.from('meeting_polls').select(POLL_SELECT).eq('id', pollId).maybeSingle();
  if (error || !poll) return null;
  const [opts, inv, resp] = await Promise.all([
    supabase.from('meeting_poll_options').select('*').eq('poll_id', pollId).order('sort_order'),
    supabase.from('meeting_poll_invitees').select('poll_id, user_id, note, responded_at').eq('poll_id', pollId),
    supabase.from('meeting_poll_responses').select('option_id, poll_id, user_id, answer').eq('poll_id', pollId),
  ]);
  let bookedEvent: PollDetail['bookedEvent'] = null;
  if ((poll as MeetingPoll).booked_event_id) {
    const { data: ev } = await supabase
      .from('calendar_events')
      .select('id, title, starts_at, ends_at')
      .eq('id', (poll as MeetingPoll).booked_event_id!)
      .maybeSingle();
    bookedEvent = (ev as PollDetail['bookedEvent']) ?? null;
  }
  return {
    poll: poll as MeetingPoll,
    options: (opts.data ?? []) as PollOption[],
    invitees: (inv.data ?? []) as PollInvitee[],
    responses: (resp.data ?? []) as PollResponse[],
    bookedEvent,
  };
}

export interface NewPollInput {
  title: string;
  created_by: string;
  duration_minutes: number;
  location: string | null;
  room_id: string | null;
  department: Department | null;
  label_id: string | null;
  answer_by: string | null;
  auto_remind: boolean;
  options: { starts_at: string; ends_at: string }[];
  invitee_ids: string[];
}

/** Creates the poll, its times and invitee list, then notifies everyone invited. */
export async function createPoll(input: NewPollInput): Promise<string> {
  const { options, invitee_ids, ...pollRow } = input;
  const { data, error } = await supabase.from('meeting_polls').insert(pollRow).select('id').single();
  if (error) throw new Error(error.message);
  const pollId = data.id as string;
  try {
    const { error: optErr } = await supabase
      .from('meeting_poll_options')
      .insert(options.map((o, i) => ({ poll_id: pollId, starts_at: o.starts_at, ends_at: o.ends_at, sort_order: i })));
    if (optErr) throw new Error(optErr.message);
    const { error: invErr } = await supabase
      .from('meeting_poll_invitees')
      .insert(invitee_ids.map((uid) => ({ poll_id: pollId, user_id: uid })));
    if (invErr) throw new Error(invErr.message);
  } catch (e) {
    // Don't leave a half-made poll behind (cascade removes any times already saved).
    await supabase.from('meeting_polls').delete().eq('id', pollId);
    throw e;
  }
  try {
    await notifyPoll(pollId, 'poll_invited');
  } catch (e) {
    console.error('Poll saved, but invite notifications failed:', e);
  }
  return pollId;
}

export async function submitPollAnswers(pollId: string, answers: { option_id: string; answer: PollAnswer }[], note: string): Promise<void> {
  const { error } = await supabase.rpc('submit_meeting_poll_answers', { p_poll_id: pollId, p_answers: answers, p_note: note });
  if (error) throw new Error(error.message);
}

/** Returns how many people were notified. */
export async function notifyPoll(pollId: string, type: 'poll_invited' | 'poll_nudge' | 'poll_cancelled'): Promise<number> {
  const { data, error } = await supabase.rpc('notify_meeting_poll', { p_poll_id: pollId, p_type: type });
  if (error) throw new Error(error.message);
  return (data as number) ?? 0;
}

export async function cancelPoll(pollId: string): Promise<void> {
  const { error } = await supabase.from('meeting_polls').update({ status: 'cancelled' }).eq('id', pollId).eq('status', 'open');
  if (error) throw new Error(error.message);
  try { await notifyPoll(pollId, 'poll_cancelled'); } catch (e) { console.error(e); }
}

/**
 * Books one of the poll's times: creates a normal calendar event with the organizer
 * and every invitee attending (they each get the usual "added you to an event"
 * notification), reserves the room, and closes the poll.
 */
export async function bookPoll(detail: PollDetail, option: PollOption): Promise<string> {
  const { poll, invitees } = detail;
  const [eventId] = await createCalendarEvents([{
    kind: 'meeting',
    title: poll.title,
    starts_at: option.starts_at,
    ends_at: option.ends_at,
    all_day: false,
    location: poll.location,
    recurrence_id: null,
    created_by: poll.created_by,
    department: poll.department,
    room_id: poll.room_id,
    label_id: poll.label_id,
  }]);
  const people = Array.from(new Set([poll.created_by, ...invitees.map((i) => i.user_id)]));
  await addEventAttendees([eventId], poll.title, people, poll.created_by);
  const { error } = await supabase
    .from('meeting_polls')
    .update({ status: 'booked', booked_option_id: option.id, booked_event_id: eventId })
    .eq('id', poll.id);
  if (error) throw new Error(error.message);
  return eventId;
}

/**
 * The booked meeting was deleted: put the poll back to open with the same times and
 * answers, so the organizer can book a different time. Nobody is notified; booking
 * again sends everyone the usual "added you to an event" notification.
 */
export async function reopenPoll(pollId: string): Promise<void> {
  const { error } = await supabase
    .from('meeting_polls')
    .update({ status: 'open', booked_option_id: null, booked_event_id: null })
    .eq('id', pollId);
  if (error) throw new Error(error.message);
}

/** Score for "Best fit": fewest Can't, then most Works, then most Possible. Higher is better. */
export function optionScore(optionId: string, responses: PollResponse[]): { yes: number; maybe: number; no: number; score: number } {
  const r = responses.filter((x) => x.option_id === optionId);
  const yes = r.filter((x) => x.answer === 'yes').length;
  const maybe = r.filter((x) => x.answer === 'maybe').length;
  const no = r.filter((x) => x.answer === 'no').length;
  return { yes, maybe, no, score: -no * 10000 + yes * 100 + maybe };
}

const DAY_FMT: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' };
const TIME_FMT: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };

export function optionDayLabel(o: { starts_at: string }): string {
  return new Date(o.starts_at).toLocaleDateString('en-US', DAY_FMT);
}
export function optionTimeLabel(o: { starts_at: string; ends_at: string }): string {
  return `${new Date(o.starts_at).toLocaleTimeString('en-US', TIME_FMT)}–${new Date(o.ends_at).toLocaleTimeString('en-US', TIME_FMT)}`;
}
export function answerByLabel(d: string | null): string | null {
  if (!d) return null;
  return new Date(`${d}T12:00:00`).toLocaleDateString('en-US', DAY_FMT);
}
