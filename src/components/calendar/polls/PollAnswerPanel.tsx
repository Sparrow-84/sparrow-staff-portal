import { useEffect, useState } from 'react';
import { Drawer } from '@/components/lcp/Drawer';
import {
  ANSWER_META,
  bookedMeetingDeleted,
  NEXT_ANSWER,
  answerByLabel,
  fetchPollDetail,
  optionDayLabel,
  optionTimeLabel,
  submitPollAnswers,
  type PollAnswer,
  type PollDetail,
} from '@/lib/polls';
import { isSparrowOffice } from '@/lib/sparrowOffice';

// What an invitee sees. Built phone-first: big tap targets, one tap per step.
// Only their own answers ever come back from the database (RLS), never anyone else's.

function durationLabel(min: number): string {
  if (min % 60 === 0) return min === 60 ? '1 hour' : `${min / 60} hours`;
  if (min > 60) return `${Math.floor(min / 60)}½ hours`;
  return `${min} minutes`;
}

export function PollAnswerPanel({
  pollId,
  currentUserId,
  myBusy,
  onClose,
  onChanged,
}: {
  pollId: string | null;
  currentUserId: string;
  myBusy: (startsAt: string, endsAt: string) => string[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<PollDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [answers, setAnswers] = useState<Record<string, PollAnswer>>({});
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pollId) { setDetail(null); return; }
    setLoading(true);
    setError(null);
    void fetchPollDetail(pollId).then((d) => {
      setDetail(d);
      const mine = d?.responses.filter((r) => r.user_id === currentUserId) ?? [];
      setAnswers(Object.fromEntries(mine.map((r) => [r.option_id, r.answer])));
      const me = d?.invitees.find((i) => i.user_id === currentUserId);
      setNote(me?.note ?? '');
      setEditing(!me?.responded_at);
    }).finally(() => setLoading(false));
  }, [pollId, currentUserId]);

  const poll = detail?.poll ?? null;
  const options = detail?.options ?? [];
  const left = options.filter((o) => !answers[o.id]).length;
  const ready = options.length > 0 && left === 0;
  const isOpen = poll?.status === 'open';
  const bookedOption = poll?.booked_option_id ? options.find((o) => o.id === poll.booked_option_id) : null;
  const ev = detail?.bookedEvent ?? null;
  // Only flag "you said Can't" while the meeting is still at the time that was polled.
  const movedSinceBooking = !!ev && !!bookedOption && ev.starts_at !== bookedOption.starts_at
    && new Date(ev.starts_at).getTime() !== new Date(bookedOption.starts_at).getTime();
  const myAnswerForBooked = bookedOption && !movedSinceBooking ? answers[bookedOption.id] : undefined;
  const bookedWhen = ev?.ends_at
    ? `${optionDayLabel(ev)} · ${optionTimeLabel({ starts_at: ev.starts_at, ends_at: ev.ends_at })}`
    : bookedOption ? `${optionDayLabel(bookedOption)} · ${optionTimeLabel(bookedOption)}` : 'A time was picked';

  async function send() {
    if (!poll || !ready) return;
    setSaving(true);
    setError(null);
    try {
      await submitPollAnswers(poll.id, options.map((o) => ({ option_id: o.id, answer: answers[o.id] })), note);
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your answers.');
    } finally {
      setSaving(false);
    }
  }

  const where = poll
    ? [isSparrowOffice(poll.location) ? 'Sparrow office' : poll.location, poll.office_room?.name].filter(Boolean).join(' · ')
    : '';
  const sendLabel = saving
    ? 'Sending…'
    : ready
      ? 'Send my answers'
      : left === 1 ? 'Answer 1 more time' : `Answer ${left} more times`;

  return (
    <Drawer
      open={!!pollId}
      onClose={onClose}
      title={poll?.title ?? 'Meeting poll'}
      subtitle={poll ? `From ${poll.creator?.full_name ?? 'a staff member'} · ${durationLabel(poll.duration_minutes)}${where ? ` · ${where}` : ''}` : undefined}
      footer={isOpen && editing && detail ? (
        <div className="space-y-2">
          {error && <p className="text-sm text-priority-p1">{error}</p>}
          <button onClick={send} disabled={!ready || saving} className="btn-primary w-full py-3 text-base">
            {sendLabel}
          </button>
          <p className="text-center text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Only {poll?.creator?.full_name?.split(' ')[0] ?? 'the organizer'} sees everyone's answers.
          </p>
        </div>
      ) : undefined}
    >
      {loading || !detail ? (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{loading ? 'Loading…' : 'This poll could not be found.'}</p>
      ) : poll?.status === 'cancelled' ? (
        <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">This poll was cancelled. Nothing was booked.</p>
      ) : detail && bookedMeetingDeleted(detail) ? (
        <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">This meeting was cancelled. If a new time is picked, it will show up on your calendar.</p>
      ) : poll?.status === 'booked' ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Booked</p>
          <p className="text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">
            {bookedWhen}
          </p>
          <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            It's on your calendar as attending.
            {myAnswerForBooked === 'no' ? " You said you can't make this time. If that's still true, open the event and say No." : ''}
          </p>
        </div>
      ) : !editing ? (
        <div className="space-y-3">
          <p className="font-serif text-lg font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Thanks, your answers are in</p>
          <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
            {poll?.creator?.full_name?.split(' ')[0] ?? 'The organizer'} will pick a time. When they do, it goes on your calendar and you get a notification.
          </p>
          <ul className="space-y-1.5">
            {options.map((o) => {
              const a = answers[o.id];
              return (
                <li key={o.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-sparrow-ink dark:text-sparrow-dark-ink">{optionDayLabel(o)} · {optionTimeLabel(o)}</span>
                  {a && <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${ANSWER_META[a].pill}`}>{ANSWER_META[a].label}</span>}
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={() => setEditing(true)} className="btn-secondary">Change my answers</button>
        </div>
      ) : (
        <div className="space-y-4">
          {poll?.answer_by && (
            <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Please answer by {answerByLabel(poll.answer_by)}.</p>
          )}

          <div className="space-y-1.5 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
            <p className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">How to answer: tap each time below</p>
            {(['yes', 'maybe', 'no'] as PollAnswer[]).map((a, i) => (
              <div key={a} className="flex items-center gap-3 text-sm">
                <span className="w-12 text-sparrow-gray dark:text-sparrow-dark-gray">{i + 1} {i === 0 ? 'tap' : 'taps'}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ANSWER_META[a].pill}`}>{ANSWER_META[a].label}</span>
              </div>
            ))}
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Tap again to go back to Works.</p>
          </div>

          <div className="space-y-2">
            {options.map((o) => {
              const a = answers[o.id];
              const busy = myBusy(o.starts_at, o.ends_at);
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setAnswers((prev) => ({ ...prev, [o.id]: NEXT_ANSWER[prev[o.id] ?? 'none'] }))}
                  className={`flex min-h-[4.5rem] w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition ${
                    a ? ANSWER_META[a].card : 'border border-dashed border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-base font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{optionDayLabel(o)}</span>
                    <span className="block text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{optionTimeLabel(o)}</span>
                    {busy.length > 0 && (
                      <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">You already have: {busy.join(', ')}</span>
                    )}
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${a ? ANSWER_META[a].pill : 'bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
                    {a ? ANSWER_META[a].label : 'Tap to answer'}
                  </span>
                </button>
              );
            })}
          </div>

          <div>
            <label className="field-label" htmlFor="poll-note">Anything to add? <span className="font-normal normal-case tracking-normal">(optional)</span></label>
            <textarea
              id="poll-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. I can do Wednesday if it ends by 3"
              className="field-input resize-none"
            />
          </div>
        </div>
      )}
    </Drawer>
  );
}
