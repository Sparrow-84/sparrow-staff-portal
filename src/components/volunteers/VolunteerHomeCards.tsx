// Small "Volunteers" cards for room Home pages, so whoever is covering the room
// sees volunteer handoffs even when the volunteer lead is away. Each card hides
// itself when there's nothing to do (or before migration 0257 runs).
import { useEffect, useState } from 'react';
import { WidgetCard } from '@/components/home/widgets';
import { fetchProgramVolunteers, fetchVolunteerData, partnershipsNeeds, type PartnershipsNeed, type ProgramVolunteer } from '@/lib/volunteers';
import { addDays, dayLabel, fetchNeeds, occurrencesBetween, type Occurrence } from '@/lib/volunteer-needs';
import { localDate } from '@/lib/date';

/** Partnerships Home: everything on the Volunteers tab's "Needs you" list. */
export function PartnershipsVolunteerCard({ onOpen, className = 'mt-6' }: { onOpen: () => void; className?: string }) {
  const [needs, setNeeds] = useState<PartnershipsNeed[]>([]);
  useEffect(() => {
    let live = true;
    fetchVolunteerData()
      .then((d) => { if (live && d.available) setNeeds(partnershipsNeeds(d)); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (needs.length === 0) return null;
  return (
    <div className={className}>
      <WidgetCard title={`Volunteers · ${needs.length} need${needs.length === 1 ? 's' : ''} you`}
        headerRight={<button type="button" className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline" onClick={onOpen}>Open Volunteers</button>}>
        <ul className="space-y-1.5 text-sm">
          {needs.slice(0, 5).map((n) => (
            <li key={n.key}><span className="font-medium">{n.chip}:</span> {n.text}</li>
          ))}
          {needs.length > 5 && <li className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">and {needs.length - 5} more</li>}
        </ul>
      </WidgetCard>
    </div>
  );
}

/** A program room's Home (LCP, Twin Oaks): new volunteers to meet, people asking
 *  to take a spot, and dates in the next 7 days that still have open spots. */
export function ProgramVolunteerCard({ program, onOpen, className = 'mt-6' }: { program: string; onOpen: () => void; className?: string }) {
  const [rows, setRows] = useState<ProgramVolunteer[]>([]);
  const [occ, setOcc] = useState<Occurrence[]>([]);
  useEffect(() => {
    let live = true;
    fetchProgramVolunteers(program)
      .then((r) => { if (live && r) setRows(r); })
      .catch(() => undefined);
    fetchNeeds(program)
      .then((d) => { if (live && d.available) setOcc(occurrencesBetween(d, localDate(), addDays(localDate(), 6))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [program]);
  const toMeet = rows.filter((r) => r.status === 'meeting');
  const nameOf = (id: string) => rows.find((r) => r.partner_id === id)?.name ?? 'Someone';
  const requests = occ.flatMap((o) => o.requested.map((pid) => ({ o, pid })));
  const open = occ.filter((o) => o.open > 0);
  const total = toMeet.length + requests.length + open.length;
  if (total === 0) return null;
  return (
    <div className={className}>
      <WidgetCard title={`Volunteers · ${total} need${total === 1 ? 's' : ''} you`}
        headerRight={<button type="button" className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline" onClick={onOpen}>Open Volunteers</button>}>
        <ul className="space-y-1.5 text-sm">
          {toMeet.map((r) => (
            <li key={r.assignment_id}>
              <span className="font-medium">To meet:</span> {r.name}
              {r.interests ? <span className="text-sparrow-gray dark:text-sparrow-dark-gray"> · interested in {r.interests}</span> : null}
            </li>
          ))}
          {requests.map(({ o, pid }) => (
            <li key={`${o.need.id}:${o.date}:${pid}`}><span className="font-medium">Wants a spot:</span> {nameOf(pid)} · {o.need.title}, {dayLabel(o.date)}</li>
          ))}
          {open.map((o) => (
            <li key={`${o.need.id}:${o.date}`}><span className="font-medium">Open spot:</span> {o.need.title}, {dayLabel(o.date)} ({o.open} open)</li>
          ))}
        </ul>
      </WidgetCard>
    </div>
  );
}
