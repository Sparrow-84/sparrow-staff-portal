import { useEffect, useState, useTransition } from 'react';
import {
  DEPARTMENTS,
  ROLES,
  type AppRole,
  type Department,
  type Profile,
} from '@/lib/types';
import { createStaff, updateStaff, type StaffInput } from '@/lib/admin';
import { SOP_ROOMS, type SopRoom } from '@/lib/documents-types';
import { useRequiredFields } from '@/hooks/useRequiredFields';
import { DeclinedEventsSection } from './DeclinedEventsSection';

interface Props {
  open: boolean;
  staff: Profile | null; // null = add new
  allStaff: Profile[];
  onClose: () => void;
  onChanged: () => void;
}

export function StaffPanel({ open, staff, allStaff, onClose, onChanged }: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AppRole>('staff');
  const [department, setDepartment] = useState<Department>('ops');
  const [managerEmail, setManagerEmail] = useState<string>('');
  const [roleDescription, setRoleDescription] = useState('');
  const [active, setActive] = useState(true);
  const [tocAccess, setTocAccess] = useState(false);
  const [lcpFull, setLcpFull] = useState(false);
  const [lcpCurriculumAccess, setLcpCurriculumAccess] = useState(false);
  const [partnershipsAccess, setPartnershipsAccess] = useState(false);
  const [opsAccess, setOpsAccess] = useState(false);
  const [storiesAccess, setStoriesAccess] = useState(false);
  const [residentServicesAccess, setResidentServicesAccess] = useState(false);
  const [sopAdminRooms, setSopAdminRooms] = useState<SopRoom[]>([]);
  const [hiddenFromLists, setHiddenFromLists] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (staff) {
      setFullName(staff.full_name);
      setEmail(staff.email);
      setRole(staff.role);
      setDepartment(staff.department);
      setManagerEmail(staff.manager_email ?? '');
      setRoleDescription(staff.role_description ?? '');
      setActive(staff.active);
      setTocAccess(staff.toc_access);
      setLcpFull(staff.lcp_role === 'full');
      setLcpCurriculumAccess(staff.lcp_curriculum_access);
      setPartnershipsAccess(staff.partnerships_access);
      setOpsAccess(staff.ops_access);
      setStoriesAccess(staff.stories_access);
      setResidentServicesAccess(staff.resident_services_access ?? false);
      setSopAdminRooms(staff.sop_admin_rooms ?? []);
      setHiddenFromLists(staff.hidden_from_lists ?? false);
    } else {
      setFullName('');
      setEmail('');
      setRole('staff');
      setDepartment('ops');
      setManagerEmail('');
      setRoleDescription('');
      setActive(true);
      setTocAccess(false);
      setLcpFull(false);
      setLcpCurriculumAccess(false);
      setPartnershipsAccess(false);
      setOpsAccess(false);
      setStoriesAccess(false);
      setResidentServicesAccess(false);
      setSopAdminRooms([]);
      setHiddenFromLists(false);
    }
  }, [open, staff]);

  const { fieldClass, fieldError, clear, validate } = useRequiredFields([
    { key: 's-name', label: 'Full name', valid: fullName.trim().length > 0 },
    { key: 's-email', label: 'Google email', valid: email.trim().length > 0 },
  ]);

  function save() {
    if (!validate()) return;
    const base: StaffInput = {
      full_name: fullName.trim(),
      email: email.trim(),
      role,
      department,
      manager_email: managerEmail || null,
      role_description: roleDescription.trim() || null,
      // Checkbox governs the `full` tier only. When unchecked, preserve an existing
      // `extended` grant (set via SQL / Phase-2 read views) rather than clobbering it.
      toc_access: tocAccess,
      lcp_role: lcpFull ? 'full' : staff?.lcp_role === 'extended' ? 'extended' : null,
      // Curriculum edit rights are meaningless without full LCP access — clear them if it's revoked.
      lcp_curriculum_access: lcpFull && lcpCurriculumAccess,
      partnerships_access: partnershipsAccess,
      ops_access: opsAccess,
      stories_access: storiesAccess,
    };
    // Only send when changed — the column doesn't exist until migration 0189 runs,
    // and sending it unconditionally would break every staff save before then.
    const originalRooms = staff?.sop_admin_rooms ?? [];
    const roomsChanged =
      sopAdminRooms.length !== originalRooms.length || sopAdminRooms.some((r) => !originalRooms.includes(r));
    if (roomsChanged) base.sop_admin_rooms = sopAdminRooms;
    // Same reason: column arrives with migration 0191.
    if (hiddenFromLists !== (staff?.hidden_from_lists ?? false)) base.hidden_from_lists = hiddenFromLists;
    // Same reason: column arrives with migration 0199.
    if (residentServicesAccess !== (staff?.resident_services_access ?? false)) base.resident_services_access = residentServicesAccess;
    startTransition(async () => {
      try {
        if (staff) await updateStaff(staff.id, { ...base, active });
        else await createStaff(base);
        onChanged();
        onClose();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save.');
      }
    });
  }

  const managerOptions = allStaff.filter((s) => s.id !== staff?.id);

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-sparrow-ink/30 transition-opacity ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-modal="true"
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-white dark:bg-sparrow-dark-surface shadow-xl transition-transform ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-5 py-4">
          <h2 className="font-serif text-lg font-semibold">{staff ? 'Edit staff' : 'Add staff'}</h2>
          <button onClick={onClose} className="btn-ghost" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <label className="field-label field-label-required" htmlFor="s-name">
            Full name
          </label>
          <input
            id="s-name"
            className={fieldClass('s-name')}
            value={fullName}
            onChange={(e) => { setFullName(e.target.value); clear('s-name'); }}
          />
          {fieldError('s-name') && <p className="mt-1 text-xs text-priority-p1">{fieldError('s-name')}</p>}

          <div className="mt-4">
            <label className="field-label field-label-required" htmlFor="s-email">
              Google email <span className="text-sparrow-gray dark:text-sparrow-dark-gray">(sign-in address)</span>
            </label>
            {staff ? (
              <p className="mt-1 rounded-lg bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-3 py-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{email}</p>
            ) : (
              <>
                <input
                  id="s-email"
                  type="email"
                  className={fieldClass('s-email')}
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); clear('s-email'); }}
                  placeholder="name@sparrowinc.org"
                />
                {fieldError('s-email') && <p className="mt-1 text-xs text-priority-p1">{fieldError('s-email')}</p>}
              </>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <div>
              <label className="field-label" htmlFor="s-role">
                Role
              </label>
              <select id="s-role" className="field-input" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="s-dept">
                Department
              </label>
              <select
                id="s-dept"
                className="field-input"
                value={department}
                onChange={(e) => setDepartment(e.target.value as Department)}
              >
                {DEPARTMENTS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4">
            <label className="field-label" htmlFor="s-mgr">
              Reports to
            </label>
            <select
              id="s-mgr"
              className="field-input"
              value={managerEmail}
              onChange={(e) => setManagerEmail(e.target.value)}
            >
              <option value="">No manager</option>
              {managerOptions.map((s) => (
                <option key={s.id} value={s.email}>
                  {s.full_name}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-4">
            <label className="field-label" htmlFor="s-role-desc">
              Role description <span className="font-normal text-sparrow-gray dark:text-sparrow-dark-gray">(shown on Team page)</span>
            </label>
            <input
              id="s-role-desc"
              type="text"
              className="field-input"
              value={roleDescription}
              onChange={(e) => setRoleDescription(e.target.value)}
              placeholder="e.g. Family Services Team Lead"
            />
          </div>

          <p className="mt-4 rounded-lg bg-sparrow-sage/50 dark:bg-sparrow-green/15 px-3 py-2 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">
            Role + department set what this person can see: <strong>Admin</strong> sees everything,
            <strong> Manager</strong> sees their reports' tasks, and <strong>Twin Oaks</strong> staff
            (or admins) can see resident records.
          </p>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={tocAccess}
                onChange={(e) => setTocAccess(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">Twin Oaks Room access</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Opens the Twin Oaks Room — resident records, lot map, notices, and incident log.
                  Twin Oaks department staff already have it; grant this to others who need resident
                  data (e.g. Exec or Ops staff).
                </span>
              </span>
            </label>
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={lcpFull}
                onChange={(e) => setLcpFull(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">LifeChange Room access (full)</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Opens the LifeChange Room — participant records, messages, staff notes, and
                  vouchers. Grant only to LCP staff. Separate from Role and Department.
                </span>
              </span>
            </label>
            {staff?.lcp_role === 'extended' && (
              <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                Currently has <strong>extended</strong> (read-only, Phase 2) access — leaving this
                unchecked keeps that.
              </p>
            )}
            {lcpFull && (
              <label className="mt-3 flex items-start gap-2 border-t border-sparrow-gold/30 pt-3 text-sm">
                <input
                  type="checkbox"
                  checked={lcpCurriculumAccess}
                  onChange={(e) => setLcpCurriculumAccess(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-sparrow-green"
                />
                <span>
                  <span className="font-medium">Curriculum edit access</span>
                  <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                    Shows the Curriculum tab and lets this person edit it — Teacher Guides,
                    devotionals, Monday Mentoring content, Slideshow/Handout links. Leave
                    unchecked for staff who just run sessions day to day; they won't see the
                    Curriculum tab at all.
                  </span>
                </span>
              </label>
            )}
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={partnershipsAccess}
                onChange={(e) => setPartnershipsAccess(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">Partnerships Room access</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Opens the Partnerships Room — the donor / church / volunteer CRM. Admins and the
                  Partnerships department already have it; grant this to other relationship owners
                  (e.g. FST or volunteer leads). Separate from Role and Department.
                </span>
              </span>
            </label>
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={opsAccess}
                onChange={(e) => setOpsAccess(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">Operations Room access</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Opens the Operations Room — staff records, HR notes, issue log, 1:1 tracker, and
                  performance reviews. Grant only to people-managers. Separate from Role and
                  Department.
                </span>
              </span>
            </label>
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={storiesAccess}
                onChange={(e) => setStoriesAccess(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">Stories &amp; Media Room access</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Opens the Stories &amp; Media Room — story drafts, photo release tracking (all
                  three consent layers), and community event log. Grant to communications staff and
                  anyone who gathers or publishes participant stories.
                </span>
              </span>
            </label>
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={residentServicesAccess}
                onChange={(e) => setResidentServicesAccess(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">Resident Services Room access</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  Opens the Resident Services Room — the list of outside services residents can be
                  referred to, and publishing them to the website. Partnerships staff always have
                  it. Resident Services staff also need Partnerships access to edit an
                  organization's contact info.
                </span>
              </span>
            </label>
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <p className="text-sm font-medium">Room admin</p>
            <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Lets this person add, edit, and remove SOPs in these rooms, and link in docs from elsewhere.
              Resident Services' room admin also gets that room's tasks: organizations sent over to review,
              and 9-month re-checks. If nobody is set, those go to admins.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
              {SOP_ROOMS.map((r) => (
                <label key={r.value} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={sopAdminRooms.includes(r.value)}
                    onChange={(e) =>
                      setSopAdminRooms((prev) =>
                        e.target.checked ? [...prev, r.value] : prev.filter((x) => x !== r.value),
                      )
                    }
                    className="h-4 w-4 accent-sparrow-green"
                  />
                  {r.label}
                </label>
              ))}
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-sparrow-gold/40 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={hiddenFromLists}
                onChange={(e) => setHiddenFromLists(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sparrow-green"
              />
              <span>
                <span className="font-medium">Hide from Team page and staff lists</span>
                <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  For people who need to sign in but aren't Sparrow staff, like a subcontractor. They
                  keep all the access set above, but don't appear on the Team page, in assignee
                  pickers, or in the new-message list.
                </span>
              </span>
            </label>
          </div>

          {staff && (
            <label className="mt-4 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="h-4 w-4 accent-sparrow-green"
              />
              Active (can sign in)
            </label>
          )}
          {staff && !active && (
            <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Unchecked = deactivated: they're signed out and can't sign in. Their past messages,
              tasks and notes stay.
            </p>
          )}

          {staff && <DeclinedEventsSection staffId={staff.id} staffName={staff.full_name} />}

          {error && <p className="mt-4 text-sm text-priority-p1">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-sparrow-rule dark:border-sparrow-dark-border px-5 py-4">
          <button onClick={onClose} className="btn-ghost">
            Cancel
          </button>
          <button onClick={save} disabled={pending} className="btn-primary">
            {pending ? 'Saving…' : staff ? 'Save' : 'Add staff'}
          </button>
        </div>
      </aside>
    </>
  );
}
