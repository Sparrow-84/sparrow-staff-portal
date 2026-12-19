import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { fetchTeamProfiles, fetchCurrentEvents, getAvailability, normalizeSchedule, type AvailabilityStatus } from '@/lib/team';
import { departmentLabel } from '@/lib/types';
import type { Profile } from '@/lib/types';
import { assignAvatarColors } from '@/lib/avatarColors';
import { Avatar } from '@/components/Avatar';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

const DOT_CONFIG: Record<AvailabilityStatus, { color: string; label: string }> = {
  available:  { color: 'bg-emerald-500', label: 'Available' },
  in_meeting: { color: 'bg-amber-400',   label: 'In a meeting' },
  off:        { color: 'bg-slate-300',   label: 'Off right now' },
  unknown:    { color: 'bg-slate-200',   label: 'Schedule not set' },
};

function AvailabilityDot({ status }: { status: AvailabilityStatus }) {
  const { color, label } = DOT_CONFIG[status];
  return (
    <span className="group relative flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
      <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{label}</span>
    </span>
  );
}

function fmtTime(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 || 12;
  return m === 0 ? `${hour}${suffix}` : `${hour}:${String(m).padStart(2, '0')}${suffix}`;
}

function scheduleText(schedule: Profile['work_schedule']): string {
  const blocks = normalizeSchedule(schedule);
  if (blocks.length === 0) return '';
  return blocks
    .map((b) => `${b.days.join(' · ')}  ${fmtTime(b.start)}–${fmtTime(b.end)}`)
    .join(', ');
}

function StaffCard({
  staff,
  status,
  isMe,
  color,
}: {
  staff: Profile;
  status: AvailabilityStatus;
  isMe: boolean;
  color: string;
}) {
  return (
    <div className={`flex gap-4 rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card ${isMe ? 'ring-1 ring-sparrow-green/30' : ''}`}>
      {/* Avatar */}
      <Avatar
        name={staff.full_name}
        photoUrl={staff.photo_url}
        fallback={initials(staff.full_name)}
        className={`h-12 w-12 text-sm font-bold text-white ${color}`}
      />

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-1.5">
          <p className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{staff.full_name}</p>
          {isMe && <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">(you)</span>}
        </div>

        {staff.role_description && (
          <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{staff.role_description}</p>
        )}

        {staff.blurb && (
          <p className="mt-1.5 text-sm text-sparrow-ink/80 italic">&ldquo;{staff.blurb}&rdquo;</p>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <AvailabilityDot status={status} />
          {staff.work_schedule && (
            <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{scheduleText(staff.work_schedule)}</span>
          )}
        </div>

        <p className="mt-1 text-xs text-sparrow-gray/70">{departmentLabel(staff.department)}</p>
      </div>
    </div>
  );
}

export function TeamView() {
  const { profile } = useAuth();
  const [team, setTeam] = useState<Profile[]>([]);
  const [currentEvents, setCurrentEvents] = useState<{ department: string | null; created_by: string | null }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void Promise.all([fetchTeamProfiles(), fetchCurrentEvents()])
      .then(([profiles, events]) => {
        setTeam(profiles);
        setCurrentEvents(events);
      })
      .finally(() => setLoading(false));
  }, []);

  // Refresh the "in meeting" dot every 5 minutes without a full reload
  useEffect(() => {
    const interval = setInterval(() => {
      void fetchCurrentEvents().then(setCurrentEvents);
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  if (!profile) return null;

  const avatarColors = assignAvatarColors(team);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <h1 className="font-serif text-2xl font-semibold">Team</h1>
        <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          Who's on the team, what they do, and when they're typically working.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading…</p>
      ) : (
        <div className="space-y-3">
          {team.map((member) => (
            <StaffCard
              key={member.id}
              staff={member}
              status={getAvailability(member, currentEvents)}
              isMe={member.id === profile.id}
              color={avatarColors[member.id]}
            />
          ))}
        </div>
      )}

      <p className="mt-6 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Update your own schedule and blurb in{' '}
        <span className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Settings → My Profile</span>.
      </p>
    </div>
  );
}
