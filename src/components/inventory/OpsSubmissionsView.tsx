import { useState, useEffect, useCallback } from 'react';
import {
  fetchAllLocations, fetchAllSubmissions,
  fetchAllLocationAssignments, addLocationAssignment, removeLocationAssignment,
  setLocationOwner,
  fetchInventoryReviewer, setInventoryReviewer, notifyInvReviewChanged,
  type LocationAssignees, type LocationAssignee,
} from '@/lib/inventory';
import { fetchProfiles } from '@/lib/data';
import type { Profile } from '@/lib/types';
import {
  SUBMISSION_STATUS_META, monthName, openSheetPeriod,
  type InvLocation, type InvMonthlySubmission, type SheetPeriod,
} from '@/lib/inventory-types';
import { SubmissionReviewPanel } from './SubmissionReviewPanel';
import { MonthlySubmissionForm } from './MonthlySubmissionForm';

interface OpenSheet {
  period: SheetPeriod;
  sub: InvMonthlySubmission | undefined;
}

interface ActiveForm {
  locationId: string;
  locationName: string;
  month: number;
  year: number;
}

export function OpsSubmissionsView() {
  const [locations,    setLocations]    = useState<InvLocation[]>([]);
  const [submissions,  setSubmissions]  = useState<InvMonthlySubmission[]>([]);
  const [assignees,    setAssignees]    = useState<LocationAssignees>({});
  const [allProfiles,  setAllProfiles]  = useState<Profile[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [err,          setErr]          = useState('');
  const [panelId,      setPanelId]      = useState<string | null>(null);
  const [activeForm,   setActiveForm]   = useState<ActiveForm | null>(null);
  // Separate from the page-level `err` above — a failed assignment edit
  // shouldn't blank out the whole screen (that's what `err` does when set).
  // This was silently swallowed before, which is exactly how a broken RLS
  // policy on inv_location_assignments went unnoticed: the click "worked"
  // (optimistic local state updated) with nothing telling you the actual
  // database write had failed.
  const [assignErr,    setAssignErr]    = useState('');
  // null while loading; ready = false until migration 0268 runs.
  const [reviewer,     setReviewer]     = useState<{ ready: boolean; reviewerId: string | null } | null>(null);

  useEffect(() => { void fetchInventoryReviewer().then(setReviewer); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [locs, subs, assigns, profiles] = await Promise.all([
        fetchAllLocations(),
        fetchAllSubmissions(),
        fetchAllLocationAssignments(),
        fetchProfiles(),
      ]);
      setLocations(locs);
      setSubmissions(subs);
      setAssignees(assigns);
      // Exclude system accounts from the picker
      setAllProfiles(profiles.filter(
        (p) => p.email !== 'it@sparrowinc.org' && p.email !== 'systems@sparrowinc.org' && p.email !== 'ryanlhanson@gmail.com',
      ));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function handleAdd(locationId: string, userId: string) {
    setAssignErr('');
    try {
      await addLocationAssignment(locationId, userId);
      setAssignees((prev) => {
        const person = allProfiles.find((p) => p.id === userId);
        if (!person) return prev;
        return {
          ...prev,
          [locationId]: [...(prev[locationId] ?? []), { id: person.id, full_name: person.full_name, is_owner: false }],
        };
      });
    } catch (e) {
      setAssignErr(e instanceof Error ? e.message : 'Could not add that person.');
    }
  }

  async function handleRemove(locationId: string, userId: string) {
    setAssignErr('');
    try {
      await removeLocationAssignment(locationId, userId);
      setAssignees((prev) => ({
        ...prev,
        [locationId]: (prev[locationId] ?? []).filter((u) => u.id !== userId),
      }));
    } catch (e) {
      setAssignErr(e instanceof Error ? e.message : 'Could not remove that person.');
    }
  }

  async function handleSetOwner(locationId: string, userId: string) {
    setAssignErr('');
    try {
      await setLocationOwner(locationId, userId);
      setAssignees((prev) => ({
        ...prev,
        [locationId]: (prev[locationId] ?? []).map((u) => ({ ...u, is_owner: u.id === userId })),
      }));
    } catch (e) {
      setAssignErr(e instanceof Error ? e.message : 'Could not set the designated submitter.');
    }
  }

  // Each location's open sheet: the oldest month not yet submitted, same
  // rule staff see (openSheetPeriod). Lets ops see who still owes what,
  // whatever month it is now.
  const openSheets: Record<string, OpenSheet> = {};
  for (const loc of locations) {
    const period = openSheetPeriod(loc, submissions);
    openSheets[loc.id] = {
      period,
      sub: submissions.find(
        (s) => s.location_id === loc.id && s.period_month === period.month && s.period_year === period.year,
      ),
    };
  }

  function handleRowClick(loc: InvLocation) {
    const { period, sub } = openSheets[loc.id];
    if (sub?.status === 'submitted' || sub?.status === 'approved') {
      setPanelId(sub.id);
    } else {
      setActiveForm({ locationId: loc.id, locationName: loc.name, month: period.month, year: period.year });
    }
  }

  if (activeForm) {
    return (
      <MonthlySubmissionForm
        locationId={activeForm.locationId}
        locationName={activeForm.locationName}
        month={activeForm.month}
        year={activeForm.year}
        onSubmitted={() => { void load(); setActiveForm(null); }}
        onBack={() => setActiveForm(null)}
      />
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-40 text-sparrow-gray dark:text-sparrow-dark-gray text-sm">
        Loading…
      </div>
    );
  }

  if (err) {
    return <p className="p-4 text-sm text-priority-p1">{err}</p>;
  }

  const physicalLocations = locations.filter((l) => !l.is_remote);
  const remoteLocations   = locations.filter((l) => l.is_remote);
  const sortOrder = new Map(locations.map((l) => [l.id, l.sort_order]));
  // Every submitted sheet from any month, so nothing hides behind a month
  // change (sheets come in around the turn of the month).
  const awaitingReview = submissions
    .filter((s) => s.status === 'submitted')
    .sort((a, b) =>
      (a.period_year * 12 + a.period_month) - (b.period_year * 12 + b.period_month)
      || (sortOrder.get(a.location_id) ?? 0) - (sortOrder.get(b.location_id) ?? 0));
  const overdue = locations.filter((l) => openSheets[l.id]?.period.overdue).length;

  return (
    <>
      {assignErr && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-priority-p1/30 bg-priority-p1/5 px-3 py-2 text-sm text-priority-p1">
          <span>{assignErr}</span>
          <button onClick={() => setAssignErr('')} className="shrink-0 hover:opacity-70" aria-label="Dismiss">✕</button>
        </div>
      )}

      {/* Waiting for review — every month */}
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray mb-2">
          Waiting for review
        </p>
        {awaitingReview.length > 0 ? (
          <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface overflow-hidden divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
            {awaitingReview.map((s) => (
              <button
                key={s.id}
                onClick={() => setPanelId(s.id)}
                className="w-full flex items-center gap-4 px-4 py-3 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                    {s.location?.name ?? 'Unknown location'}
                    <span className="font-normal text-sparrow-gray dark:text-sparrow-dark-gray"> · {monthName(s.period_month)} {s.period_year}</span>
                  </p>
                  {s.submitter && (
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
                      {s.submitter.full_name}
                      {s.submitted_at &&
                        ` · ${new Date(s.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}
                    </p>
                  )}
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${SUBMISSION_STATUS_META.submitted.chip}`}>
                  Review
                </span>
                <span className="text-sparrow-gray dark:text-sparrow-dark-gray shrink-0">›</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Nothing waiting.</p>
        )}
      </div>

      {/* Each location's open sheet */}
      <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray mb-1">
        Locations
      </p>
      <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mb-3">
        Each location's current sheet. A month stays open until it's submitted.
        {overdue > 0 && <span className="text-priority-p1"> {overdue} behind.</span>}
      </p>
      <LocationSection
        locations={physicalLocations}
        openSheets={openSheets}
        assignees={assignees}
        allProfiles={allProfiles}
        onRowClick={handleRowClick}
        onAdd={handleAdd}
        onRemove={handleRemove}
        onSetOwner={handleSetOwner}
      />

      {/* Remote staff */}
      {remoteLocations.length > 0 && (
        <div className="mt-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray mb-2">
            Remote Staff Submissions
          </p>
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mb-3">
            Items in staff possession outside of a fixed Sparrow location.
          </p>
          <LocationSection
            locations={remoteLocations}
            openSheets={openSheets}
            assignees={assignees}
            allProfiles={allProfiles}
            onRowClick={handleRowClick}
            onAdd={handleAdd}
            onRemove={handleRemove}
            onSetOwner={handleSetOwner}
          />
        </div>
      )}

      {reviewer && (
        <div className="mt-8">
          <ReviewerSettings
            reviewer={reviewer}
            staff={allProfiles.filter((p) => p.ops_access || p.id === reviewer.reviewerId)}
            onSaved={(id) => {
              setReviewer({ ready: true, reviewerId: id });
              notifyInvReviewChanged();
            }}
          />
        </div>
      )}

      <SubmissionReviewPanel
        submissionId={panelId}
        open={!!panelId}
        onClose={() => setPanelId(null)}
        onApproved={() => { void load(); setPanelId(null); }}
      />
    </>
  );
}

// ── Location section ──────────────────────────────────────────────────────

function LocationSection({
  locations,
  openSheets,
  assignees,
  allProfiles,
  onRowClick,
  onAdd,
  onRemove,
  onSetOwner,
}: {
  locations: InvLocation[];
  openSheets: Record<string, OpenSheet>;
  assignees: LocationAssignees;
  allProfiles: Profile[];
  onRowClick: (loc: InvLocation) => void;
  onAdd: (locationId: string, userId: string) => Promise<void>;
  onRemove: (locationId: string, userId: string) => Promise<void>;
  onSetOwner: (locationId: string, userId: string) => Promise<void>;
}) {
  return (
    <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface overflow-hidden divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
      {locations.map((loc) => (
        <LocationRow
          key={loc.id}
          loc={loc}
          sub={openSheets[loc.id]?.sub}
          period={openSheets[loc.id]?.period}
          assigned={assignees[loc.id] ?? []}
          allProfiles={allProfiles}
          onRowClick={onRowClick}
          onAdd={(userId) => onAdd(loc.id, userId)}
          onRemove={(userId) => onRemove(loc.id, userId)}
          onSetOwner={(userId) => onSetOwner(loc.id, userId)}
        />
      ))}
    </div>
  );
}

// ── Location row ──────────────────────────────────────────────────────────

function LocationRow({
  loc,
  sub,
  period,
  assigned,
  allProfiles,
  onRowClick,
  onAdd,
  onRemove,
  onSetOwner,
}: {
  loc: InvLocation;
  sub: InvMonthlySubmission | undefined;
  period: SheetPeriod | undefined;
  assigned: LocationAssignee[];
  allProfiles: Profile[];
  onRowClick: (loc: InvLocation) => void;
  onAdd: (userId: string) => Promise<void>;
  onRemove: (userId: string) => Promise<void>;
  onSetOwner: (userId: string) => Promise<void>;
}) {
  const [assignOpen,   setAssignOpen]   = useState(false);
  const [adding,       setAdding]       = useState(false);
  const [removing,     setRemoving]     = useState<string | null>(null);
  const [settingOwner, setSettingOwner] = useState(false);

  const assignedIds  = new Set(assigned.map((u) => u.id));
  const unassigned   = allProfiles.filter((p) => !assignedIds.has(p.id));
  const status       = sub?.status;

  async function handleAdd(userId: string) {
    setAdding(true);
    try { await onAdd(userId); } finally { setAdding(false); }
  }

  async function handleRemove(userId: string) {
    setRemoving(userId);
    try { await onRemove(userId); } finally { setRemoving(null); }
  }

  async function handleSetOwner(userId: string) {
    setSettingOwner(true);
    try { await onSetOwner(userId); } finally { setSettingOwner(false); }
  }

  return (
    <div>
      {/* Main row — two sibling clickable zones, no nesting */}
      <div className="flex items-stretch">
        {/* Left: click to open form/panel */}
        <button
          onClick={() => onRowClick(loc)}
          className="flex-1 flex items-center gap-4 px-4 py-3.5 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition min-w-0"
        >
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{loc.name}</p>
            {/* Assignee names */}
            {assigned.length > 0 ? (
              <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
                {assigned.map((u) => u.is_owner
                  ? `${u.full_name.split(' ')[0]} (submits)`
                  : u.full_name.split(' ')[0]
                ).join(' · ')}
              </p>
            ) : (
              <p className="text-xs text-priority-p1 mt-0.5">No one assigned</p>
            )}
            {/* Which month's sheet this row is showing */}
            {period && (
              <p className={`text-xs mt-0.5 ${period.overdue ? 'text-priority-p1' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
                {monthName(period.month)} {period.year} sheet{period.overdue ? ' · not submitted yet' : ''}
              </p>
            )}
            {/* Submission hint */}
            {sub?.submitter && (
              <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                {sub.submitter.full_name}
                {sub.submitted_at &&
                  ` · ${new Date(sub.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}
              </p>
            )}
            {!sub && <p className="text-xs text-sparrow-gray/70">Click to fill in or submit for them</p>}
            {sub?.status === 'draft' && (
              <p className="text-xs text-sparrow-gray/70">Draft in progress — click to review or submit for them</p>
            )}
          </div>

          {status ? (
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${SUBMISSION_STATUS_META[status].chip}`}>
              {SUBMISSION_STATUS_META[status].label}
            </span>
          ) : (
            <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray">
              Not started
            </span>
          )}
          <span className="text-sparrow-gray dark:text-sparrow-dark-gray shrink-0">›</span>
        </button>

        {/* Right: assign toggle button */}
        <button
          onClick={() => setAssignOpen((v) => !v)}
          title="Manage assignees"
          className={`shrink-0 px-3 border-l border-sparrow-rule dark:border-sparrow-dark-border hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition ${
            assignOpen ? 'text-sparrow-green dark:text-sparrow-dark-green bg-sparrow-sage dark:bg-sparrow-green/15' : 'text-sparrow-gray dark:text-sparrow-dark-gray'
          }`}
        >
          <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
            <path d="M10 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-7 9a7 7 0 1 1 14 0H3zm14.5-9.5a.5.5 0 0 1 .5.5v1h1a.5.5 0 0 1 0 1h-1v1a.5.5 0 0 1-1 0v-1h-1a.5.5 0 0 1 0-1h1v-1a.5.5 0 0 1 .5-.5z"/>
          </svg>
        </button>
      </div>

      {/* Inline assignment editor */}
      {assignOpen && (
        <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist/30 px-4 py-3 space-y-2">
          {/* Current assignees with owner radio */}
          {assigned.length > 0 ? (
            <div className="space-y-1.5">
              {assigned.map((u) => (
                <div key={u.id} className="flex items-center gap-2">
                  {/* Owner radio */}
                  <button
                    onClick={() => void handleSetOwner(u.id)}
                    disabled={settingOwner || u.is_owner}
                    title={u.is_owner ? 'Designated submitter' : 'Make designated submitter'}
                    className={`shrink-0 h-4 w-4 rounded-full border-2 flex items-center justify-center transition ${
                      u.is_owner
                        ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green'
                        : 'border-sparrow-rule dark:border-sparrow-dark-border hover:border-sparrow-green dark:hover:border-sparrow-dark-green'
                    } disabled:opacity-60`}
                  >
                    {u.is_owner && <span className="h-1.5 w-1.5 rounded-full bg-white dark:bg-sparrow-dark-surface" />}
                  </button>
                  {/* Name chip */}
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                    u.is_owner ? 'bg-sparrow-sage dark:bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green' : 'bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray'
                  }`}>
                    {u.full_name.split(' ')[0]}
                    {u.is_owner && <span className="text-[10px] opacity-70">submits</span>}
                    <button
                      onClick={() => void handleRemove(u.id)}
                      disabled={removing === u.id}
                      className="ml-0.5 hover:text-priority-p1 transition disabled:opacity-50"
                      aria-label={`Remove ${u.full_name}`}
                    >
                      ×
                    </button>
                  </span>
                </div>
              ))}
              {assigned.length > 1 && !assigned.some((u) => u.is_owner) && (
                <p className="text-[11px] text-sparrow-gray/70 italic">Click a radio to set the designated submitter</p>
              )}
            </div>
          ) : (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray italic">Nobody assigned yet</p>
          )}

          {/* Add person */}
          {unassigned.length > 0 && (
            <select
              defaultValue=""
              disabled={adding}
              onChange={(e) => {
                if (e.target.value) void handleAdd(e.target.value);
                e.target.value = '';
              }}
              className="rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2.5 py-1.5 text-sm text-sparrow-ink dark:text-sparrow-dark-ink focus:outline-none focus:ring-1 focus:ring-sparrow-green dark:focus:ring-sparrow-dark-green disabled:opacity-50"
            >
              <option value="" disabled>{adding ? 'Adding…' : '+ Add person'}</option>
              {unassigned.map((p) => (
                <option key={p.id} value={p.id}>{p.full_name}</option>
              ))}
            </select>
          )}
        </div>
      )}
    </div>
  );
}

// ── Settings: Inventory reviewer (migration 0268) ─────────────────────────
// Same pattern as the House flip lead (House Flips → Settings): one person,
// stored on inv_settings, changed through an ops-only function.

function ReviewerSettings({
  reviewer,
  staff,
  onSaved,
}: {
  reviewer: { ready: boolean; reviewerId: string | null };
  staff: Profile[];
  onSaved: (id: string | null) => void;
}) {
  const [open,   setOpen]   = useState(reviewer.ready && !reviewer.reviewerId);
  const [saving, setSaving] = useState(false);
  const [err,    setErr]    = useState('');
  const [saved,  setSaved]  = useState('');

  async function choose(id: string | null) {
    setSaving(true);
    setErr('');
    setSaved('');
    try {
      await setInventoryReviewer(id);
      const name = staff.find((p) => p.id === id)?.full_name;
      setSaved(id ? `${name ?? 'They'} will now see the count of sheets waiting for review.` : 'Reviewer cleared. No one sees the count now.');
      onSaved(id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Settings</span>
        <span className="text-sparrow-gray dark:text-sparrow-dark-gray">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border px-4 py-4 space-y-1.5">
          <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Inventory reviewer</p>
          {!reviewer.ready ? (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              This setting will be ready after the next database update.
            </p>
          ) : (
            <>
              <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                Sees a red number next to Operations in the sidebar when sheets are waiting for review. It goes down as they approve them.
              </p>
              {err && <p className="text-xs text-priority-p1">{err}</p>}
              {saved && <p className="text-xs text-sparrow-green dark:text-sparrow-dark-green">{saved}</p>}
              <select
                value={reviewer.reviewerId ?? ''}
                disabled={saving}
                onChange={(e) => void choose(e.target.value || null)}
                className="w-full rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-3 py-2 text-sm focus:outline-none focus:border-sparrow-green dark:focus:border-sparrow-dark-green"
              >
                <option value="">No one set</option>
                {staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
              <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                Only people with Operations access are listed.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
