import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { fetchDeclinedEvents, restoreDeclinedEvents, type DeclinedEvent } from '@/lib/calendar';

// Admin-only: upcoming events this person said No to. Declined events disappear from
// their calendar, so if they change their mind they ask an admin, who puts it back here.
// A recurring series they declined shows as one row covering every upcoming occurrence.

type Group = { key: string; events: DeclinedEvent[] };

function groupEvents(events: DeclinedEvent[]): Group[] {
  const map = new Map<string, DeclinedEvent[]>();
  for (const ev of events) {
    const key = ev.recurrence_id ?? ev.id;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(ev);
  }
  return [...map.entries()].map(([key, evs]) => ({ key, events: evs }));
}

function dateLabel(ev: DeclinedEvent): string {
  // All-day events are stored at UTC midnight; timed events show in Pacific time.
  return new Date(ev.starts_at).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(ev.all_day ? { timeZone: 'UTC' } : { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }),
  });
}

export function DeclinedEventsSection({ staffId, staffName }: { staffId: string; staffName: string }) {
  const { profile } = useAuth();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setGroups(groupEvents(await fetchDeclinedEvents(staffId)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load events.');
      setGroups([]);
    }
  }

  useEffect(() => {
    setGroups(null);
    setError(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffId]);

  async function putBack(group: Group) {
    if (!profile) return;
    setBusyKey(group.key);
    setError(null);
    try {
      await restoreDeclinedEvents(group.events, staffId, profile.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not put it back.');
    } finally {
      setBusyKey(null);
    }
  }

  const firstName = staffName.split(' ')[0] || 'They';

  return (
    <div className="mt-4 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-3">
      <p className="text-sm font-medium">Events {firstName} said No to</p>
      <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Saying No hides an event from their calendar. If they change their mind, click Put back:
        it shows on their calendar and My Week again as attending, and they get a notification.
      </p>

      {groups === null ? (
        <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Loading…</p>
      ) : groups.length === 0 ? (
        <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">None coming up.</p>
      ) : (
        <ul className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
          {groups.map((g) => {
            const first = g.events[0];
            const more = g.events.length - 1;
            return (
              <li key={g.key} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{first.title}</p>
                  <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                    {dateLabel(first)}
                    {more > 0 ? ` + ${more} more in this series` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void putBack(g)}
                  disabled={busyKey !== null}
                  className="btn-ghost shrink-0 text-xs"
                >
                  {busyKey === g.key ? 'Putting back…' : more > 0 ? 'Put back all' : 'Put back'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {error && <p className="mt-2 text-xs text-priority-p1">{error}</p>}
    </div>
  );
}
