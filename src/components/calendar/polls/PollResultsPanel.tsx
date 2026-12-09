import { useEffect, useState } from 'react';
import { Drawer } from '@/components/lcp/Drawer';
import {
  ANSWER_META,
  answerByLabel,
  bookPoll,
  bookedMeetingDeleted,
  cancelPoll,
  fetchPollDetail,
  notifyPoll,
  optionDayLabel,
  optionScore,
  optionTimeLabel,
  reopenPoll,
  type PollDetail,
  type PollOption,
} from '@/lib/polls';
import type { Profile } from '@/lib/types';

// The organizer's view: everyone's answers in one grid, Best fit flagged, Book a time.

export function PollResultsPanel({
  pollId,
  profiles,
  onClose,
  onChanged,
  onOpenEvent,
}: {
  pollId: string | null;
  profiles: Profile[];
  onClose: () => void;
  onChanged: () => void;
  onOpenEvent: (eventId: string) => void;
}) {
  const [detail, setDetail] = useState<PollDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmBook, setConfirmBook] = useState<PollOption | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(id: string) {
    setLoading(true);
    try { setDetail(await fetchPollDetail(id)); } finally { setLoading(false); }
  }

  useEffect(() => {
    setConfirmBook(null);
    setConfirmCancel(false);
    setMessage(null);
    setError(null);
    if (!pollId) { setDetail(null); return; }
    void load(pollId);
  }, [pollId]);

  const poll = detail?.poll ?? null;
  const options = detail?.options ?? [];
  const invitees = detail?.invitees ?? [];
  const responses = detail?.responses ?? [];
  const nameOf = (id: string) => profiles.find((p) => p.id === id)?.full_name ?? 'Staff member';
  const people = [...invitees].sort((a, b) => nameOf(a.user_id).localeCompare(nameOf(b.user_id)));
  const answered = invitees.filter((i) => i.responded_at).length;
  const waiting = invitees.filter((i) => !i.responded_at);
  const scores = new Map(options.map((o) => [o.id, optionScore(o.id, responses)]));
  const anyAnswers = responses.length > 0;
  const bestId = anyAnswers
    ? [...options].sort((a, b) => (scores.get(b.id)!.score - scores.get(a.id)!.score) || a.starts_at.localeCompare(b.starts_at))[0]?.id
    : null;
  const notes = people.filter((i) => i.note);
  const isOpen = poll?.status === 'open';
  const bookedOption = poll?.booked_option_id ? options.find((o) => o.id === poll.booked_option_id) : null;
  // Show the meeting's CURRENT time: it may have been moved since it was booked.
  const bookedWhen = detail?.bookedEvent?.ends_at
    ? `${optionDayLabel(detail.bookedEvent)}, ${optionTimeLabel({ starts_at: detail.bookedEvent.starts_at, ends_at: detail.bookedEvent.ends_at })}`
    : bookedOption ? `${optionDayLabel(bookedOption)}, ${optionTimeLabel(bookedOption)}` : '';

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); }
  }

  const book = (o: PollOption) => run(async () => {
    if (!detail) return;
    await bookPoll(detail, o);
    setConfirmBook(null);
    await load(detail.poll.id);
    onChanged();
  });
  const nudge = () => run(async () => {
    if (!poll) return;
    const n = await notifyPoll(poll.id, 'poll_nudge');
    setMessage(n === 1 ? 'Reminder sent to 1 person.' : `Reminder sent to ${n} people.`);
  });
  const reopen = () => run(async () => {
    if (!poll) return;
    await reopenPoll(poll.id);
    await load(poll.id);
    onChanged();
  });
  const cancel = () => run(async () => {
    if (!poll) return;
    await cancelPoll(poll.id);
    setConfirmCancel(false);
    await load(poll.id);
    onChanged();
  });

  const subtitle = poll
    ? [
        `${answered} of ${invitees.length} answered`,
        poll.answer_by ? `answer by ${answerByLabel(poll.answer_by)}` : null,
        poll.office_room?.name ?? null,
      ].filter(Boolean).join(' · ')
    : undefined;

  return (
    <Drawer open={!!pollId} onClose={onClose} title={poll?.title ?? 'Meeting poll'} subtitle={subtitle} wide>
      {loading && !detail ? (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading…</p>
      ) : !detail || !poll ? (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">This poll could not be found.</p>
      ) : (
        <div className="space-y-5">
          {poll.status === 'booked' && detail.bookedEvent && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 dark:border-emerald-500/40 dark:bg-emerald-500/10">
              <p className="flex-1 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                <span className="font-semibold">Booked {bookedWhen}.</span>{' '}
                It's a normal calendar event now: open it to change the time, place or people, or to delete it. Attendees get the usual notifications.
              </p>
              {poll.booked_event_id && (
                <button type="button" onClick={() => onOpenEvent(poll.booked_event_id!)} className="btn-secondary">Open event</button>
              )}
            </div>
          )}
          {detail && bookedMeetingDeleted(detail) && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-4 py-3">
              <p className="flex-1 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                <span className="font-semibold">The booked meeting was deleted.</span> Reopen the poll to book a different time from the same answers, or leave it closed.
              </p>
              <button type="button" onClick={() => void reopen()} disabled={busy} className="btn-primary">Reopen poll</button>
            </div>
          )}
          {poll.status === 'cancelled' && (
            <p className="rounded-xl bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-4 py-3 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
              This poll was cancelled. Nothing was booked.
            </p>
          )}

          <div className="overflow-x-auto rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border">
            <table className="w-full min-w-[32rem] border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className="w-[28%] border-b border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Person</th>
                  {options.map((o) => (
                    <th
                      key={o.id}
                      scope="col"
                      className={`border-b border-l border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2.5 text-left align-bottom ${o.id === bestId && isOpen ? 'bg-emerald-50 dark:bg-emerald-500/10' : ''}`}
                    >
                      {o.id === bestId && isOpen && (
                        <span className="mb-1 inline-block rounded-full bg-sparrow-green px-2 py-0.5 text-[10px] font-semibold text-white">Best fit</span>
                      )}
                      {o.id === poll.booked_option_id && detail.bookedEvent && (
                        <span className="mb-1 inline-block rounded-full bg-sparrow-green px-2 py-0.5 text-[10px] font-semibold text-white">Booked</span>
                      )}
                      <span className="block font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{optionDayLabel(o)}</span>
                      <span className="block text-xs font-normal text-sparrow-gray dark:text-sparrow-dark-gray">{optionTimeLabel(o)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((i) => (
                  <tr key={i.user_id}>
                    <th scope="row" className={`border-b border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2.5 text-left font-medium ${i.responded_at ? 'text-sparrow-ink dark:text-sparrow-dark-ink' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
                      {nameOf(i.user_id)}
                    </th>
                    {options.map((o) => {
                      const a = responses.find((r) => r.option_id === o.id && r.user_id === i.user_id)?.answer;
                      return (
                        <td key={o.id} className={`border-b border-l border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2.5 ${o.id === bestId && isOpen ? 'bg-emerald-50/60 dark:bg-emerald-500/5' : ''}`}>
                          {a ? (
                            <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${ANSWER_META[a].pill}`}>{ANSWER_META[a].label}</span>
                          ) : (
                            <span className="text-xs italic text-sparrow-gray dark:text-sparrow-dark-gray">No answer yet</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="px-3 py-3 text-left text-xs font-medium uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">
                    {isOpen ? 'Pick a time' : 'Totals'}
                  </th>
                  {options.map((o) => {
                    const s = scores.get(o.id)!;
                    return (
                      <td key={o.id} className={`border-l border-sparrow-rule dark:border-sparrow-dark-border px-3 py-3 align-top ${o.id === bestId && isOpen ? 'bg-emerald-50 dark:bg-emerald-500/10' : ''}`}>
                        <p className="text-xs text-sparrow-ink dark:text-sparrow-dark-ink">{s.yes} works · {s.maybe} possible · {s.no} can't</p>
                        {isOpen && (
                          <button
                            type="button"
                            onClick={() => { setConfirmBook(o); setConfirmCancel(false); }}
                            disabled={busy}
                            className={`mt-2 ${o.id === bestId ? 'btn-primary' : 'btn-secondary'} px-3 py-1.5 text-xs`}
                          >
                            Book this time
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            </table>
          </div>

          {confirmBook && isOpen && (
            <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist/50 dark:bg-sparrow-dark-surface2/50 p-3">
              <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                Book <span className="font-semibold">{optionDayLabel(confirmBook)}, {optionTimeLabel(confirmBook)}</span>? It goes on your calendar and all {invitees.length} invited people's as attending, and the poll closes.
                {waiting.length > 0 ? ` ${waiting.length === 1 ? '1 person hasn’t' : `${waiting.length} people haven’t`} answered yet; they're included too and can say No on the event.` : ''}
              </p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => void book(confirmBook)} disabled={busy} className="btn-primary">{busy ? 'Booking…' : 'Yes, book it'}</button>
                <button type="button" onClick={() => setConfirmBook(null)} disabled={busy} className="btn-ghost">Not yet</button>
              </div>
            </div>
          )}

          {isOpen && (
            <div className="flex flex-wrap items-center gap-2">
              {waiting.length > 0 && (
                <button type="button" onClick={() => void nudge()} disabled={busy} className="btn-secondary">
                  Nudge {waiting.length === 1 ? nameOf(waiting[0].user_id).split(' ')[0] : `${waiting.length} people`}
                </button>
              )}
              {!confirmCancel ? (
                <button type="button" onClick={() => { setConfirmCancel(true); setConfirmBook(null); }} disabled={busy} className="btn-ghost text-priority-p1">
                  Cancel poll
                </button>
              ) : (
                <span className="flex flex-wrap items-center gap-2 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                  Cancel this poll? Everyone invited gets a notification.
                  <button type="button" onClick={() => void cancel()} disabled={busy} className="btn-primary bg-priority-p1 hover:bg-priority-p1/90">Yes, cancel it</button>
                  <button type="button" onClick={() => setConfirmCancel(false)} disabled={busy} className="btn-ghost">Keep it</button>
                </span>
              )}
            </div>
          )}
          {message && <p className="text-sm text-sparrow-green dark:text-sparrow-dark-green">{message}</p>}
          {error && <p className="text-sm text-priority-p1">{error}</p>}

          {notes.length > 0 && (
            <div>
              <p className="field-label">Notes people added</p>
              <ul className="mt-1.5 space-y-1">
                {notes.map((i) => (
                  <li key={i.user_id} className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
                    <span className="font-semibold">{nameOf(i.user_id).split(' ')[0]}:</span> {i.note}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isOpen && (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Best fit = the time with the fewest Can't, then the most Works. You can still book any time.
            </p>
          )}
        </div>
      )}
    </Drawer>
  );
}
