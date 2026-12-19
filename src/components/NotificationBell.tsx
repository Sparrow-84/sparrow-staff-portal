import { useState } from 'react';
import { markAllRead, markRead, markUnread, type AppNotification } from '@/lib/social';
import { setMyAttendance } from '@/lib/calendar';
import { useNotifications } from '@/chat/NotificationsContext';
import type { View } from './Sidebar';

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const SOURCE_SYSTEM_LABELS: Record<string, string> = {
  lcp: 'LCP',
  crm: 'Partnerships',
  toc: 'Twin Oaks',
  resident_services: 'Resident Services',
  inv: 'Inventory',
  volunteer: 'Volunteers',
};

function describe(n: AppNotification): string {
  const who = n.actor?.full_name ?? 'Someone';
  if (n.type === 'assigned') {
    const sourceSystem = n.task?.source_system;
    if (sourceSystem) return `New task from ${SOURCE_SYSTEM_LABELS[sourceSystem] ?? sourceSystem}`;
    return `${who} assigned you a task`;
  }
  if (n.type === 'pushed_back') return `${who} pushed back "${n.body ?? 'a task'}"`;
  if (n.type === 'edited') return `${who} updated a task assigned to you`;
  if (n.type === 'mentioned') return `${who} mentioned you in a message`;
  if (n.type === 'event_created') return `${who} posted a new All Staff event`;
  if (n.type === 'event_invited') return `${who} added you to an event`;
  if (n.type === 'event_removed') return `${who} removed you from an event`;
  if (n.type === 'event_updated') return `${who} changed "${n.body ?? 'an event'}"`;
  if (n.type === 'event_deleted') return `${who} deleted "${n.body ?? 'an event'}"`;
  if (n.type === 'lcp_event_updated') return `${who} changed LCP event "${n.body ?? 'an event'}"`;
  if (n.type === 'lcp_event_deleted') return `${who} deleted LCP event "${n.body ?? 'an event'}"`;
  if (n.type === 'poll_invited') return `${who} wants to find a time: ${n.body ?? 'a meeting poll'}`;
  if (n.type === 'poll_nudge') return `Reminder: please answer the poll "${n.body ?? 'meeting poll'}"`;
  if (n.type === 'poll_answered') return `Everyone has answered your poll "${n.body ?? 'meeting poll'}"`;
  if (n.type === 'poll_cancelled') return `${who} cancelled the poll "${n.body ?? 'meeting poll'}"`;
  if (n.type === 'new_contact') return `${who} added a new contact: ${n.body ?? 'a contact'}`;
  if (n.type === 'handoff') return `${who} handed off ${n.body ?? 'a record'} to you`;
  if (n.type === 'commented') return `💬 ${who} commented on a task`;
  return `${who} commented on a task`;
}

function viewForNotification(n: AppNotification): View {
  if (n.type === 'mentioned') return 'messages';
  if (n.type === 'event_created' || n.type === 'event_invited' || n.type === 'event_removed' || n.type === 'event_updated' || n.type === 'event_deleted') return 'calendar';
  if (n.entity === 'meeting_poll') return 'calendar';
  if (n.type === 'lcp_event_updated' || n.type === 'lcp_event_deleted') return 'lcp';
  if (n.type === 'new_contact') return 'partnerships';
  if (n.type === 'handoff') return n.entity === 'resident_service' ? 'resident-services' : 'partnerships';
  return 'tasks';
}

export function NotificationBell({ onNavigate, currentUserId }: { onNavigate: (v: View) => void; currentUserId: string }) {
  const { items, unread, refresh: load } = useNotifications();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'unread' | 'all'>('unread');
  const [responded, setResponded] = useState<Map<string, 'attending' | 'opted_out'>>(new Map());

  const displayItems = filter === 'unread' ? items.filter((n) => !n.read) : items;

  async function openMenu() {
    setOpen(true);
    await load();
  }
  async function onItemClick(n: AppNotification) {
    setOpen(false);
    if (n.task_id) {
      // sessionStorage covers navigating in from another view (TaskWorkspace picks it
      // up on mount); the event covers already being on the Tasks view, where nothing
      // remounts to read sessionStorage — without it, clicking a task notification
      // while already on Tasks silently did nothing.
      sessionStorage.setItem('sparrow.pendingTaskOpen', n.task_id);
      window.dispatchEvent(new CustomEvent('sparrow:openTask', { detail: n.task_id }));
    } else if (n.entity === 'calendar_event' && n.entity_id) {
      sessionStorage.setItem('sparrow.pendingEventOpen', n.entity_id);
      window.dispatchEvent(new CustomEvent('sparrow:openEvent', { detail: n.entity_id }));
    } else if (n.entity === 'meeting_poll' && n.entity_id) {
      sessionStorage.setItem('sparrow.pendingPollOpen', n.entity_id);
      window.dispatchEvent(new CustomEvent('sparrow:openPoll', { detail: n.entity_id }));
    }
    onNavigate(viewForNotification(n));
    if (!n.read) {
      await markRead(n.id);
      void load();
    }
  }
  /** The check circle: "I've seen this" — doesn't open it or count as done. */
  async function toggleSeen(n: AppNotification) {
    if (n.read) await markUnread(n.id);
    else await markRead(n.id);
    void load();
  }
  async function clearAll() {
    await markAllRead();
    void load();
  }
  async function respond(n: AppNotification, status: 'attending' | 'opted_out') {
    if (!n.entity_id) return;
    await setMyAttendance(n.entity_id, currentUserId, status);
    setResponded((prev) => new Map(prev).set(n.id, status));
    if (!n.read) {
      await markRead(n.id);
      void load();
    }
  }

  return (
    <div className="relative">
      <button
        onClick={() => (open ? setOpen(false) : void openMenu())}
        className="relative rounded-lg p-2 text-sparrow-gray dark:text-sparrow-dark-gray transition hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
        aria-label="Notifications"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-priority-p1 px-1 text-[10px] font-semibold text-white">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div className="fixed right-4 top-16 z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface shadow-card">
            <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-4 py-2">
              <div className="flex items-center gap-1 text-xs">
                <button
                  onClick={() => setFilter('unread')}
                  className={`rounded-full px-2 py-0.5 font-medium ${filter === 'unread' ? 'bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green' : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'}`}
                >
                  New
                </button>
                <button
                  onClick={() => setFilter('all')}
                  className={`rounded-full px-2 py-0.5 font-medium ${filter === 'all' ? 'bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green' : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'}`}
                >
                  All
                </button>
              </div>
              {unread > 0 && (
                <button onClick={() => void clearAll()} className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline">
                  Mark all seen
                </button>
              )}
            </div>
            <ul className="max-h-96 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border overflow-y-auto">
              {displayItems.length === 0 && (
                <li className="px-4 py-6 text-center text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
                  {filter === 'unread' ? "You're all caught up." : 'No notifications yet.'}
                </li>
              )}
              {displayItems.map((n) => (
                <li key={n.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => void onItemClick(n)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void onItemClick(n); }}
                    className={`block w-full cursor-pointer px-4 py-3 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 ${n.read ? 'opacity-60' : ''}`}
                  >
                    <div className="flex items-start gap-2">
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? 'bg-sparrow-gray/40' : 'bg-sparrow-green'}`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{describe(n)}</p>
                        {n.body && n.type !== 'pushed_back' && n.type !== 'new_contact' && n.type !== 'handoff' && (
                          <p className="truncate text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{n.body}</p>
                        )}
                        <p className="mt-0.5 text-[11px] text-sparrow-gray/70">{timeAgo(n.created_at)}</p>
                        {n.type === 'event_created' && n.entity_id && (
                          responded.has(n.id) ? (
                            <p className="mt-1.5 text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">
                              {responded.get(n.id) === 'attending' ? "You're attending ✓" : "You said you're not attending"}
                            </p>
                          ) : (
                            <div className="mt-1.5 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                              <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Attending?</span>
                              <button
                                onClick={() => void respond(n, 'attending')}
                                className="rounded-md bg-sparrow-green px-2.5 py-1 text-xs font-medium text-white hover:bg-sparrow-green/90"
                              >
                                Yes
                              </button>
                              <button
                                onClick={() => void respond(n, 'opted_out')}
                                className="rounded-md bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-2.5 py-1 text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
                              >
                                No
                              </button>
                            </div>
                          )
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); void toggleSeen(n); }}
                        aria-label={n.read ? 'Seen. Mark as new again' : 'Mark as seen'}
                        title={n.read ? 'Seen. Click to mark as new again' : 'Mark as seen'}
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 transition ${
                          n.read
                            ? 'border-sparrow-green bg-sparrow-green text-white'
                            : 'border-sparrow-green/40 text-sparrow-green/60 hover:border-sparrow-green hover:text-sparrow-green dark:text-sparrow-dark-green'
                        }`}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="M5 12l5 5L20 7" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
