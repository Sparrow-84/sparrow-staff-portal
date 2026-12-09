import { useEffect, useRef, useState } from 'react';
import { Drawer } from '@/components/lcp/Drawer';
import { checkRoomConflict, checkWholeOfficeBlocked, fetchCalendarLabels, fetchOfficeRooms, withTzOffset } from '@/lib/calendar';
import { createPoll } from '@/lib/polls';
import { DEPARTMENTS, type Department, type OfficeRoom, type Profile } from '@/lib/types';
import { useRequiredFields } from '@/hooks/useRequiredFields';
import { SPARROW_OFFICE_ADDRESS, SPARROW_OFFICE_LOCATION } from '@/lib/sparrowOffice';

type Slot = { key: string; date: string; time: string };

const DURATIONS = [
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes' },
  { value: 60, label: '1 hour' },
  { value: 90, label: '1½ hours' },
  { value: 120, label: '2 hours' },
];

function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function plusDays(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return localISO(d);
}
function newSlot(): Slot {
  return { key: crypto.randomUUID(), date: '', time: '' };
}
function slotRange(s: Slot, minutes: number): { starts_at: string; ends_at: string } | null {
  if (!s.date || !s.time) return null;
  const start = new Date(withTzOffset(s.date, s.time));
  const end = new Date(start.getTime() + minutes * 60_000);
  const endTime = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
  return { starts_at: withTzOffset(s.date, s.time), ends_at: withTzOffset(localISO(end), endTime) };
}

export function PollCreatePanel({
  open,
  currentUserId,
  userDepts,
  profiles,
  myBusy,
  onClose,
  onCreated,
}: {
  open: boolean;
  currentUserId: string;
  userDepts: Department[];
  profiles: Profile[];
  /** Titles of my own calendar events overlapping a time (for the clash hint). */
  myBusy: (startsAt: string, endsAt: string) => string[];
  onClose: () => void;
  onCreated: (pollId: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState<Department | null>(userDepts[0] ?? null);
  const [duration, setDuration] = useState(60);
  const [atOffice, setAtOffice] = useState(true);
  const [location, setLocation] = useState('');
  const [rooms, setRooms] = useState<OfficeRoom[]>([]);
  const [roomId, setRoomId] = useState('');
  const [slots, setSlots] = useState<Slot[]>(() => [newSlot(), newSlot(), newSlot()]);
  const [clashes, setClashes] = useState<Record<string, string>>({});
  const [inviteeIds, setInviteeIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [answerBy, setAnswerBy] = useState(plusDays(3));
  const [autoRemind, setAutoRemind] = useState(true);
  const [labelId, setLabelId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => { void fetchOfficeRooms().then(setRooms); }, []);
  // Booked polls become meetings: use the everyone-can-see "Internal Meeting" preset label.
  useEffect(() => {
    void fetchCalendarLabels().then((ls) => {
      const preset = ls.find((l) => l.is_preset && l.name === 'Internal Meeting');
      setLabelId(preset?.id ?? null);
    });
  }, []);
  useEffect(() => {
    if (!department && userDepts.length) setDepartment(userDepts[0]);
  }, [userDepts, department]);

  // Clash hints per time: the chosen office room is already booked, the whole office is
  // blocked by a private meeting, or I already have something on my own calendar.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const next: Record<string, string> = {};
      for (const s of slots) {
        const r = slotRange(s, duration);
        if (!r) continue;
        const notes: string[] = [];
        if (atOffice && roomId) {
          if (await checkRoomConflict(roomId, r.starts_at, r.ends_at)) notes.push('Room already booked');
        }
        if (atOffice && await checkWholeOfficeBlocked(r.starts_at, r.ends_at)) notes.push('Office blocked (private meeting)');
        const mine = myBusy(r.starts_at, r.ends_at);
        if (mine.length) notes.push(`You have: ${mine[0]}${mine.length > 1 ? ` +${mine.length - 1}` : ''}`);
        if (notes.length) next[s.key] = notes.join(' · ');
      }
      if (!cancelled) setClashes(next);
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [slots, duration, roomId, atOffice, myBusy]);

  const filled = slots.map((s) => slotRange(s, duration)).filter((r): r is { starts_at: string; ends_at: string } => !!r);
  const distinct = new Set(filled.map((r) => r.starts_at)).size === filled.length;
  const nowIso = new Date().toISOString();
  const allFuture = filled.every((r) => new Date(r.starts_at).toISOString() > nowIso);
  const firstDate = filled.length ? filled.map((r) => r.starts_at.slice(0, 10)).sort()[0] : null;

  const { missingMessage, validate, fieldClass, fieldError, clear, reset: resetValidation } = useRequiredFields([
    { key: 'poll-title', label: "What it's for", valid: title.trim().length > 0 },
    { key: 'poll-dept', label: 'Calendar', valid: !!department },
    { key: 'poll-times', label: 'At least 2 times', valid: filled.length >= 2 },
    { key: 'poll-people', label: 'At least 1 person', valid: inviteeIds.length > 0 },
  ]);

  function updateSlot(key: string, patch: Partial<Slot>) {
    setSlots((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));
    clear('poll-times');
  }

  function reset() {
    setTitle('');
    setDuration(60);
    setAtOffice(true);
    setLocation('');
    setRoomId('');
    setSlots([newSlot(), newSlot(), newSlot()]);
    setClashes({});
    setInviteeIds([]);
    setSearch('');
    setAnswerBy(plusDays(3));
    setAutoRemind(true);
    setError(null);
    resetValidation();
  }

  function handleClose() {
    reset();
    onClose();
  }

  async function submit() {
    if (!validate() || submittingRef.current) return;
    if (!distinct) { setError('Two of the times are the same. Change or remove one.'); return; }
    if (!allFuture) { setError('One of the times is in the past.'); return; }
    submittingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const options = [...filled].sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
      const pollId = await createPoll({
        title: title.trim(),
        created_by: currentUserId,
        duration_minutes: duration,
        location: atOffice ? SPARROW_OFFICE_LOCATION : (location.trim() || null),
        room_id: atOffice && roomId ? roomId : null,
        department,
        label_id: labelId,
        answer_by: answerBy || null,
        auto_remind: !!answerBy && autoRemind,
        options,
        invitee_ids: inviteeIds,
      });
      reset();
      onCreated(pollId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the poll.');
    } finally {
      setSaving(false);
      submittingRef.current = false;
    }
  }

  const matches = search.trim()
    ? profiles.filter((p) =>
        p.id !== currentUserId &&
        !inviteeIds.includes(p.id) &&
        p.full_name.toLowerCase().includes(search.trim().toLowerCase()),
      )
    : [];
  const answerByLate = !!answerBy && !!firstDate && answerBy >= firstDate;

  return (
    <Drawer
      open={open}
      onClose={handleClose}
      title="New meeting poll"
      subtitle="Offer a few times; everyone marks which work"
      footer={
        <div className="space-y-2">
          {(error || missingMessage) && <p className="text-sm text-priority-p1">{error ?? missingMessage}</p>}
          <button onClick={submit} disabled={saving} className="btn-primary w-full">
            {saving ? 'Sending…' : 'Send poll'}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <div>
          <label className="field-label field-label-required" htmlFor="poll-title">What's it for</label>
          <input
            id="poll-title"
            type="text"
            value={title}
            onChange={(e) => { setTitle(e.target.value); clear('poll-title'); }}
            placeholder="e.g. Partnerships check-in"
            className={fieldClass('poll-title')}
          />
          {fieldError('poll-title') && <p className="mt-1 text-xs text-priority-p1">{fieldError('poll-title')}</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="poll-duration">How long</label>
            <select id="poll-duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="field-input">
              {DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label field-label-required" htmlFor="poll-dept">Goes on calendar</label>
            <select
              id="poll-dept"
              value={department ?? ''}
              onChange={(e) => { setDepartment((e.target.value || null) as Department | null); clear('poll-dept'); }}
              className={fieldClass('poll-dept')}
            >
              {userDepts.map((d) => (
                <option key={d} value={d}>{DEPARTMENTS.find((x) => x.value === d)?.label ?? d}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
            <input
              type="checkbox"
              checked={atOffice}
              onChange={(e) => setAtOffice(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-green focus:ring-sparrow-green"
            />
            <span><span className="font-semibold">Sparrow Office:</span> {SPARROW_OFFICE_ADDRESS}</span>
          </label>
          {atOffice ? (
            <div className="mt-2">
              <label className="field-label" htmlFor="poll-room">Office room <span className="font-normal normal-case tracking-normal">(optional)</span></label>
              <select id="poll-room" value={roomId} onChange={(e) => setRoomId(e.target.value)} className="field-input">
                <option value="">No room booked</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          ) : (
            <div className="mt-2">
              <label className="field-label" htmlFor="poll-location">Where <span className="font-normal normal-case tracking-normal">(optional)</span></label>
              <input id="poll-location" type="text" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Zoom, or a coffee shop" className="field-input" />
            </div>
          )}
        </div>

        <div id="poll-times">
          <p className="field-label field-label-required">Times you can do</p>
          <div className="mt-1 space-y-2">
            {slots.map((s, i) => (
              <div key={s.key}>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label={`Time ${i + 1} date`}
                    value={s.date}
                    onChange={(e) => updateSlot(s.key, { date: e.target.value })}
                    className={`${fieldClass('poll-times')} mt-0 flex-1`}
                  />
                  <input
                    type="time"
                    aria-label={`Time ${i + 1} start`}
                    value={s.time}
                    onChange={(e) => updateSlot(s.key, { time: e.target.value })}
                    className={`${fieldClass('poll-times')} mt-0 w-32`}
                  />
                  {slots.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setSlots((prev) => prev.filter((x) => x.key !== s.key))}
                      className="btn-ghost px-2"
                      aria-label={`Remove time ${i + 1}`}
                    >
                      ×
                    </button>
                  )}
                </div>
                {clashes[s.key] && (
                  <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">{clashes[s.key]}</p>
                )}
              </div>
            ))}
          </div>
          {slots.length < 5 && (
            <button
              type="button"
              onClick={() => setSlots((prev) => [...prev, newSlot()])}
              className="mt-2 text-sm font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline"
            >
              + Add another time
            </button>
          )}
          {fieldError('poll-times') && <p className="mt-1 text-xs text-priority-p1">Fill in at least 2 times (date and start time).</p>}
        </div>

        <div className="relative" id="poll-people">
          <label className="field-label field-label-required" htmlFor="poll-people-search">Who's invited</label>
          {inviteeIds.length > 0 && (
            <div className="mb-2 mt-1 flex flex-wrap gap-1.5">
              {inviteeIds.map((id) => {
                const name = profiles.find((p) => p.id === id)?.full_name ?? 'Staff member';
                return (
                  <span key={id} className="flex items-center gap-1 rounded-full bg-sparrow-sage dark:bg-sparrow-green/15 px-2.5 py-0.5 text-xs font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                    {name}
                    <button
                      type="button"
                      onClick={() => setInviteeIds((prev) => prev.filter((x) => x !== id))}
                      className="ml-0.5 text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
                      aria-label={`Remove ${name}`}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          <input
            id="poll-people-search"
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setDropdownOpen(true); }}
            onFocus={() => setDropdownOpen(true)}
            onBlur={() => setTimeout(() => setDropdownOpen(false), 150)}
            placeholder="Add staff…"
            className={fieldClass('poll-people')}
          />
          {dropdownOpen && matches.length > 0 && (
            <ul className="absolute z-20 mt-1 max-h-40 w-full overflow-y-auto rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface shadow-lg">
              {matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onMouseDown={() => { setInviteeIds((prev) => [...prev, p.id]); setSearch(''); clear('poll-people'); }}
                    className="w-full px-3 py-2 text-left text-sm text-sparrow-ink dark:text-sparrow-dark-ink hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2"
                  >
                    {p.full_name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {fieldError('poll-people') && <p className="mt-1 text-xs text-priority-p1">{fieldError('poll-people')}</p>}
        </div>

        <div>
          <label className="field-label" htmlFor="poll-answer-by">Answer by <span className="font-normal normal-case tracking-normal">(optional)</span></label>
          <input id="poll-answer-by" type="date" value={answerBy} onChange={(e) => setAnswerBy(e.target.value)} className="field-input" />
          {answerByLate && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">That's on or after your first time. You may want an earlier date.</p>
          )}
          <label className={`mt-2 flex items-start gap-2.5 text-sm ${answerBy ? 'cursor-pointer text-sparrow-ink dark:text-sparrow-dark-ink' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
            <input
              type="checkbox"
              checked={!!answerBy && autoRemind}
              disabled={!answerBy}
              onChange={(e) => setAutoRemind(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-green focus:ring-sparrow-green"
            />
            Remind anyone who hasn't answered the day before
          </label>
        </div>
      </div>
    </Drawer>
  );
}
