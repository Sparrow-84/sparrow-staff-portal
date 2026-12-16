// "+ Volunteer need" on a department calendar: staff start a need right where
// they plan, it lands on this calendar (one event per date) and shows to
// volunteers cleared for the role.
import { useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { saveNeedOrJobs } from '@/lib/volunteer-needs';
import { fetchCatalog, fetchProgramVolunteers, type ProgramVolunteer, type VolunteerRole } from '@/lib/volunteers';
import { NeedForm } from './NeedsSchedule';

export function PostNeedButton({ program, onPosted }: { program: string; onPosted: () => void }) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<ProgramVolunteer[]>([]);
  const [roles, setRoles] = useState<VolunteerRole[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function start() {
    setErr(null);
    try {
      const [list, cat] = await Promise.all([fetchProgramVolunteers(program), fetchCatalog()]);
      if (list === null || !cat.available) {
        setErr('Volunteer needs switch on once the database updates are run.');
        return;
      }
      setPeople(list);
      setRoles(cat.roles.filter((r) => r.program_key === program && r.active));
      setOpen(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not open the form.');
    }
  }

  return (
    <>
      <button type="button" className="btn-secondary text-sm" onClick={() => void start()}>+ Volunteer need</button>
      {err && !open && <span className="text-xs text-priority-p1">{err}</span>}
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sparrow-ink/40 px-4 py-10" onClick={() => setOpen(false)}>
          <div className="w-full max-w-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Post a volunteer need">
            <NeedForm
              program={program}
              need={null}
              regularIds={[]}
              people={people}
              roles={roles}
              busy={busy}
              onCancel={() => setOpen(false)}
              onSave={(input, regs, jobs) => {
                setBusy(true);
                void saveNeedOrJobs(input, regs, jobs, profile?.id ?? '')
                  .then(() => { setOpen(false); onPosted(); })
                  .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'That didn\'t save.'))
                  .finally(() => setBusy(false));
              }}
            />
            {err && <p className="mt-2 rounded-lg bg-white p-2 text-sm text-priority-p1">{err}</p>}
          </div>
        </div>
      )}
    </>
  );
}
