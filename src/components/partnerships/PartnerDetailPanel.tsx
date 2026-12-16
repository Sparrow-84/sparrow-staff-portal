import { useCallback, useEffect, useRef, useState } from 'react';
import { useRequiredFields } from '@/hooks/useRequiredFields';
import { localDate } from '@/lib/date';
import type { Profile } from '@/lib/types';
import { deletePartner, deleteTouchpoint, fetchDonations, fetchTouchpoints, logTouchpoint, mergePartners, updatePartner, updateTouchpoint } from '@/lib/partnerships';
import { supabase } from '@/lib/supabase';
import { NotesConflict } from './NotesConflict';
import { saveNotesIfUnchanged } from '@/lib/partner-notes';
import {
  DONOR_TIER,
  MOU_STATUS,
  PARTNER_PROVIDES_PRESETS,
  PARTNER_STAGE,
  PARTNER_SUB_CATEGORY,
  PARTNER_TYPE,
  PARTNER_TYPES,
  STEWARDSHIP,
  SUB_CATEGORIES_FOR_TYPE,
  TOUCHPOINT_METHOD,
  TOUCHPOINT_METHODS,
  categoriesPatch,
  composePartnerName,
  partnerCategories,
  displayPartnerName,
  stagePatch,
  dueLabel,
  hasPartnershipTerms,
  partnerMatchesType,
  isPersonRecord,
  shortDate,
  stewardshipStatus,
  type Donation,
  type DonorStat,
  type DonorTier,
  type MouStatus,
  type Partner,
  type PartnerProvidesTag,
  type PartnerStage,
  type PartnerSubCategory,
  type PartnerType,
  type Touchpoint,
  type TouchpointMethod,
} from '@/lib/partnerships-types';
import { Drawer } from '../lcp/Drawer';
import { RichTextView } from '../lcp/RichText';
import { RichTextEditor } from '../stories/RichTextEditor';
import { GivingMethodEditor } from './GivingMethodEditor';
import { MultiSelectDropdown } from '@/components/MultiSelectDropdown';
import { createInterest, setPartnerInterests, type PartnershipInterest } from '@/lib/partnership-interests';
import { BusinessCardPhotos } from './BusinessCardPhotos';
import {
  fetchOpenReviewForPartner,
  fetchPartnerInfoChecked,
  fetchServicesForPartner,
  markPartnerInfoChecked,
  sendToResidentServices,
  type PartnerInfoChecked,
  type ResidentService,
  type ServiceReview,
} from '@/lib/resident-services';
import { FreshnessStamp, StillCorrectButton } from '../resident-services/Freshness';
import { OrgContacts } from './OrgContacts';
import { OrgAddresses } from './OrgAddresses';
import { CheckinList } from './Checkins';
import { SharedWithRs } from './SharedWithRs';

// Naming (decided 2026-11-13): what used to be called a "touchpoint" is a check-in. Scheduled
// ones are "Upcoming check-ins" (partner_checkins); what already happened is "Check-in history"
// (partner_touchpoints -- the table and code names stay as they are).

// For the collapsed "Last check-in" preview only -- the full note (with
// formatting) renders in the Check-in history list below via RichTextView.
function plainTextPreview(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

const STAGES: PartnerStage[] = ['prospect', 'active', 'inactive'];
const TIERS: DonorTier[] = ['first_time', 'recurring', 'major', 'lapsed'];
const MOU_STATUSES: MouStatus[] = ['not_needed', 'needed', 'on_file'];

export function PartnerDetailPanel({
  open,
  partner,
  partners,
  profiles,
  currentUserId,
  onClose,
  onChanged,
  donorStat = null,
  interests = [],
  selectedInterestIds = [],
  onInterestsCreated,
  onOpenVolunteer,
}: {
  open: boolean;
  partner: Partner | null;
  partners: Partner[];
  profiles: Profile[];
  currentUserId: string;
  onClose: () => void;
  onChanged: () => void;
  donorStat?: DonorStat | null;
  interests?: PartnershipInterest[];
  selectedInterestIds?: string[];
  onInterestsCreated?: () => void;
  /** Opens this person in Partnerships › Volunteers (their roles are managed there). */
  onOpenVolunteer?: (partnerId: string) => void;
}) {
  const [touchpoints, setTouchpoints] = useState<Touchpoint[]>([]);
  // Their volunteer roles, read-only here (0257+). Empty for anyone without access or roles.
  const [volRoles, setVolRoles] = useState<string[]>([]);
  useEffect(() => {
    setVolRoles([]);
    if (!partner?.id) return;
    let cancelled = false;
    void supabase
      .from('volunteer_assignments')
      .select('status, role:volunteer_roles(name), program:volunteer_programs(label)')
      .eq('partner_id', partner.id)
      .in('status', ['meeting', 'screening', 'active'])
      .then(({ data }) => {
        if (cancelled || !data) return;
        type Row = { status: string; role: { name: string } | { name: string }[] | null; program: { label: string } | { label: string }[] | null };
        const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? x[0] ?? null : x);
        setVolRoles((data as Row[]).map((r) => `${one(r.program)?.label ?? ''} · ${one(r.role)?.name ?? (r.status === 'meeting' ? 'getting started' : 'role not set')}`));
      });
    return () => { cancelled = true; };
  }, [partner?.id]);
  const [donations, setDonations] = useState<Donation[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [editingInfo, setEditingInfo] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Edit/delete an existing touchpoint
  const [editingTouchpointId, setEditingTouchpointId] = useState<string | null>(null);
  const [editMethod, setEditMethod] = useState<TouchpointMethod>('email');
  const [editOccurredOn, setEditOccurredOn] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [touchpointSaving, setTouchpointSaving] = useState(false);
  const [deletingTouchpointId, setDeletingTouchpointId] = useState<string | null>(null);

  // Log-touchpoint form
  const [method, setMethod] = useState<TouchpointMethod>('email');
  const [occurredOn, setOccurredOn] = useState('');
  const [summary, setSummary] = useState('');
  const [stageUpdate, setStageUpdate] = useState<PartnerStage>('active');
  const [donorTierUpdate, setDonorTierUpdate] = useState<DonorTier | ''>('');
  // Resident Services links (migration 0199) -- both quietly empty until it runs.
  const [services, setServices] = useState<ResidentService[]>([]);
  const [infoChecked, setInfoChecked] = useState<PartnerInfoChecked | null>(null);
  // Migration 0206: the open "To review" item in Resident Services, if any.
  const [rsReview, setRsReview] = useState<{ review: ServiceReview | null; available: boolean }>({ review: null, available: false });
  const [sendingToRs, setSendingToRs] = useState(false);
  const [sendRsError, setSendRsError] = useState<string | null>(null);
  // Notes are edited by Resident Services too (decided 2026-12-08). A save first checks
  // nobody else changed them since this box loaded them (saveNotesIfUnchanged); if someone
  // did, nothing is saved and NotesConflict asks what to do.
  const [notesDraft, setNotesDraft] = useState(partner?.notes ?? '');
  const [notesBase, setNotesBase] = useState<string | null>(partner?.notes ?? null);
  const [notesConflict, setNotesConflict] = useState<{ theirs: string | null; mine: string } | null>(null);
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const notesFocused = useRef(false);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  // A different record: start fresh.
  useEffect(() => {
    notesFocused.current = false;
    setNotesConflict(null);
    setNotesError(null);
    setNotesDraft(partner?.notes ?? '');
    setNotesBase(partner?.notes ?? null);
  }, [partner?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Saved notes changed (a reload): show them, but never under someone typing or deciding.
  useEffect(() => {
    if (notesFocused.current || notesConflict) return;
    setNotesDraft(partner?.notes ?? '');
    setNotesBase(partner?.notes ?? null);
  }, [partner?.notes]); // eslint-disable-line react-hooks/exhaustive-deps

  const { fieldClass: logFieldClass, fieldError: logFieldError, clear: clearLogField, validate: validateLog } = useRequiredFields([
    { key: 'pdp-occurred-on', label: 'Date', valid: !!occurredOn },
  ]);

  const partnerId = partner?.id;

  const reload = useCallback(async () => {
    if (!partnerId) return;
    const [all, gifts, svc, checked, review] = await Promise.all([
      fetchTouchpoints(partnerId),
      partner && partnerMatchesType(partner, 'donor') ? fetchDonations(partnerId) : Promise.resolve([]),
      fetchServicesForPartner(partnerId),
      fetchPartnerInfoChecked(partnerId),
      fetchOpenReviewForPartner(partnerId),
    ]);
    setServices(svc);
    setRsReview(review);
    setInfoChecked(checked);
    setTouchpoints([...all].sort((a, b) =>
      new Date(b.occurred_on).getTime() - new Date(a.occurred_on).getTime()
    ));
    setDonations(gifts);
  }, [partnerId, partner?.type]);

  useEffect(() => {
    if (open && partnerId) {
      setMethod('email');
      setOccurredOn(localDate());
      setSummary('');
      setConfirmArchive(false);
      setLogOpen(false);
      setEditingInfo(false);
      setMergeOpen(false);
      setMergeTargetId('');
      setConfirmMerge(false);
      setConfirmDelete(false);
      setDeleteError(null);
      setSendRsError(null);
      void reload();
    }
  }, [open, partnerId, reload]);

  if (!partner) return null;

  const categories = partnerCategories(partner);
  const status = stewardshipStatus(partner);
  const loggerName = (id: string | null) => (id ? profiles.find((p) => p.id === id)?.full_name ?? '—' : '—');
  const nameFor = (id: string | null) => (id ? profiles.find((p) => p.id === id)?.full_name ?? null : null);
  const me = profiles.find((p) => p.id === currentUserId);
  const isAdmin = me?.role === 'admin';
  // Only Partnerships staff change an MOU; Resident Services staff see it (DB enforces this too).
  const isPartnershipsStaff = isAdmin || me?.department === 'partnerships';
  // Anyone with Partnerships access can send a record to Resident Services for review.
  const canSendToRs = isPartnershipsStaff || !!me?.partnerships_access;
  // Everyone reads every note; each person edits/deletes only their own (older notes with no
  // logger recorded stay editable). Matches the 0199 touchpoint policies.
  const canEditTouchpoint = (t: Touchpoint) => isAdmin || !t.logged_by || t.logged_by === currentUserId;
  // Standing ownership map: the Partnerships Coordinator (dept=partnerships) + anyone explicitly granted room
  // access. Exec is excluded even if flagged with partnerships_access — the Executive Director's only role
  // here is the one-time major-donor call task; he should never appear as a selectable
  // standing owner.
  const ownerProfiles = profiles.filter(
    (p) => (p.department === 'partnerships' || p.partnerships_access) && p.department !== 'exec',
  );

  const isDonor = partnerMatchesType(partner, 'donor');
  const showPartnershipTerms = hasPartnershipTerms(partner);
  const lastTouchpoint = touchpoints[0] ?? null;
  // An organization in the Resident Services room (a program there, or waiting in To review):
  // the sections Resident Services staff also see get a "Shared with Resident Services" tag.
  const sharedWithRs = !isPersonRecord(partner) && (services.length > 0 || !!rsReview.review);

  async function saveNotes(next: string | null, force = false) {
    if (!partner) return;
    setNotesBusy(true);
    setNotesError(null);
    try {
      const res = await saveNotesIfUnchanged(partner.id, notesBase, next, force);
      if (!res.saved) { setNotesConflict({ theirs: res.theirs, mine: next ?? '' }); return; }
      setNotesConflict(null);
      setNotesBase(next);
      onChanged();
    } catch (e) {
      setNotesError(e instanceof Error ? e.message : 'Could not save the notes.');
    } finally {
      setNotesBusy(false);
    }
  }

  async function patch(p: Parameters<typeof updatePartner>[1]) {
    if (!partner) return;
    setBusy(true);
    await updatePartner(partner.id, p);
    setBusy(false);
    onChanged();
  }

  async function log() {
    if (!partner || !validateLog()) return;
    setBusy(true);
    await logTouchpoint(
      { partner_id: partner.id, method, occurred_on: occurredOn, summary: summary.trim() || null },
      currentUserId,
    );
    const patches: Parameters<typeof updatePartner>[1] = {};
    if (stageUpdate !== partner.stage) Object.assign(patches, stagePatch(stageUpdate));
    if (donorTierUpdate !== (partner.donor_tier ?? '')) {
      patches.donor_tier = (donorTierUpdate || null) as DonorTier | null;
    }
    if (Object.keys(patches).length > 0) await updatePartner(partner.id, patches);
    setSummary('');
    setLogOpen(false);
    await reload();
    setBusy(false);
    onChanged();
  }

  function startEditTouchpoint(t: Touchpoint) {
    setEditingTouchpointId(t.id);
    setEditMethod(t.method);
    setEditOccurredOn(t.occurred_on);
    setEditSummary(t.summary ?? '');
  }

  function cancelEditTouchpoint() {
    setEditingTouchpointId(null);
  }

  async function saveEditTouchpoint() {
    if (!editingTouchpointId || !editOccurredOn || touchpointSaving) return;
    setTouchpointSaving(true);
    try {
      await updateTouchpoint(editingTouchpointId, {
        method: editMethod,
        occurred_on: editOccurredOn,
        summary: editSummary.trim() || null,
      });
      setEditingTouchpointId(null);
      await reload();
      onChanged();
    } finally {
      setTouchpointSaving(false);
    }
  }

  async function removeTouchpoint(id: string) {
    setDeletingTouchpointId(id);
    try {
      await deleteTouchpoint(id);
      await reload();
      onChanged();
    } finally {
      setDeletingTouchpointId(null);
    }
  }

  async function archive() {
    if (!partner) return;
    setBusy(true);
    await updatePartner(partner.id, { active: false, stage: 'inactive' });
    setBusy(false);
    setConfirmArchive(false);
    onChanged();
    onClose();
  }

  const mergeTarget = mergeTargetId ? partners.find((p) => p.id === mergeTargetId) ?? null : null;
  const mergeCandidates = [...partners]
    .filter((p) => p.id !== partner?.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  async function merge() {
    if (!partner || !mergeTargetId) return;
    setBusy(true);
    await mergePartners(partner.id, mergeTargetId);
    setBusy(false);
    setConfirmMerge(false);
    setMergeOpen(false);
    onChanged();
    onClose();
  }

  async function remove() {
    if (!partner) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await deletePartner(partner.id);
    } catch (e) {
      // Never leave the button stuck on "Deleting…": say what went wrong.
      setDeleteError(e instanceof Error ? e.message : 'Could not delete it.');
      setBusy(false);
      return;
    }
    setBusy(false);
    setConfirmDelete(false);
    onChanged();
    onClose();
  }

  return (
    <>
    <Drawer
      open={open}
      onClose={onClose}
      title={partner.name}
      subtitle={categories.map((t) => `${PARTNER_TYPE[t].icon} ${PARTNER_TYPE[t].label}`).join(' · ')}
    >
      <div className="space-y-5" key={partner.id}>

        {/* ── 1. Stewardship status banner ── */}
        <div className={`flex items-center justify-between rounded-xl px-4 py-3 ${STEWARDSHIP[status].chip}`}>
          <span className="text-sm font-medium">{STEWARDSHIP[status].label}</span>
          <span className="text-xs">{dueLabel(partner)}</span>
        </div>

        {/* ── 2. Last check-in snippet ── */}
        {lastTouchpoint ? (
          <div className="rounded-xl border border-sparrow-rule/70 bg-sparrow-mist/40 dark:bg-sparrow-dark-surface2 px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray">Last check-in <SharedWithRs show={sharedWithRs} className="ml-1" /></span>
              <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                {TOUCHPOINT_METHOD[lastTouchpoint.method]} · {shortDate(lastTouchpoint.occurred_on)}
              </span>
            </div>
            {lastTouchpoint.summary && (
              <p className="mt-1 line-clamp-2 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">{plainTextPreview(lastTouchpoint.summary)}</p>
            )}
          </div>
        ) : (
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">No check-ins logged yet.</p>
        )}

        {/* ── 4. Log a check-in — collapsed behind a button ── */}
        <section>
          <button
            onClick={() => {
              if (!logOpen) {
                setStageUpdate(partner.stage);
                setDonorTierUpdate(partner.donor_tier ?? '');
                setOccurredOn(localDate());
                setSummary('');
              }
              setLogOpen((v) => !v);
            }}
            className={`w-full rounded-xl border px-4 py-2.5 text-sm font-medium transition ${
              logOpen
                ? 'border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray'
                : 'btn-primary'
            }`}
          >
            {logOpen ? '↑ Cancel' : '+ Log a check-in'}
          </button>

          {logOpen && (
            <div className="mt-3 space-y-3 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">

              {/* Method + Date */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="field-label">Method</span>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as TouchpointMethod)}
                    className="field-input mt-0"
                  >
                    {TOUCHPOINT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {TOUCHPOINT_METHOD[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="field-label field-label-required">Date</span>
                  <input
                    type="date"
                    value={occurredOn}
                    onChange={(e) => { setOccurredOn(e.target.value); clearLogField('pdp-occurred-on'); }}
                    className={logFieldClass('pdp-occurred-on', 'field-input mt-0')}
                  />
                  {logFieldError('pdp-occurred-on') && <p className="mt-1 text-xs text-priority-p1">{logFieldError('pdp-occurred-on')}</p>}
                </div>
              </div>

              {/* Notes */}
              <RichTextEditor
                value={summary}
                onChange={setSummary}
                placeholder="What was discussed, any follow-up needed, etc. (optional)"
                className="min-h-[6rem]"
              />
              {sharedWithRs && (
                <p className="text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
                  <SharedWithRs show /> Resident Services staff will see this check-in.
                </p>
              )}

              {/* Inline updates */}
              <div className="space-y-2 border-t border-sparrow-rule/60 pt-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">Also update (optional)</p>
                <div>
                  <span className="field-label">Stage</span>
                  <select
                    value={stageUpdate}
                    onChange={(e) => setStageUpdate(e.target.value as PartnerStage)}
                    className="field-input mt-0"
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {PARTNER_STAGE[s].label}
                      </option>
                    ))}
                  </select>
                  {stageUpdate !== partner.stage && (
                    <p className="mt-1 text-[11px] text-sparrow-green dark:text-sparrow-dark-green">Stage will update when you save ✓</p>
                  )}
                </div>
                <div>
                  <span className="field-label">Donor tier</span>
                  <select
                    value={donorTierUpdate}
                    onChange={(e) => setDonorTierUpdate(e.target.value as DonorTier | '')}
                    className="field-input mt-0"
                  >
                    <option value="">— no change —</option>
                    {TIERS.map((t) => (
                      <option key={t} value={t}>
                        {DONOR_TIER[t]}
                      </option>
                    ))}
                  </select>
                  {donorTierUpdate && donorTierUpdate !== (partner.donor_tier ?? '') && (
                    <p className="mt-1 text-[11px] text-sparrow-green dark:text-sparrow-dark-green">Donor tier will update when you save ✓</p>
                  )}
                </div>
              </div>

              <button onClick={log} disabled={busy} className="btn-primary w-full">
                {busy ? 'Saving…' : 'Log check-in'}
              </button>
            </div>
          )}
        </section>

        {/* ── 5. Stewardship fields — always editable (change most often) ── */}
        <section className="space-y-3">
          <span className="field-label block">Stewardship</span>
          <div>
            <span className="field-label">Categories</span>
            {/* All equal, no "main" one. Removing one keeps everything else on the record. */}
            {/* Volunteer isn't picked here any more: it follows the person's roles in Partnerships › Volunteers. */}
            <MultiSelectDropdown
              options={PARTNER_TYPES.filter((t) => t !== 'volunteer').map((t) => ({ value: t, label: PARTNER_TYPE[t].label, icon: PARTNER_TYPE[t].icon }))}
              selected={categories.filter((t) => t !== 'volunteer')}
              onChange={(next) => {
                const keepVolunteer = categories.includes('volunteer');
                const all = [...(next as PartnerType[]), ...(keepVolunteer ? (['volunteer'] as PartnerType[]) : [])];
                if (all.length > 0) void patch(categoriesPatch(partner, all));
              }}
              disabled={busy}
              placeholder="Pick at least one"
            />
          </div>
          {(categories.includes('donor') || categories.includes('community') || categories.includes('volunteer')) && (
            <div className="grid grid-cols-2 gap-3">
              {(categories.includes('donor') || categories.includes('community')) && (
                <div>
                  <span className="field-label">Sub-category</span>
                  <select
                    value={partner.sub_category ?? ''}
                    onChange={(e) => void patch({ sub_category: (e.target.value || null) as PartnerSubCategory | null })}
                    disabled={busy}
                    className="field-input mt-0"
                  >
                    <option value="" disabled>— Select —</option>
                    {SUB_CATEGORIES_FOR_TYPE.donor.map((sc) => (
                      <option key={sc} value={sc}>{PARTNER_SUB_CATEGORY[sc]}</option>
                    ))}
                  </select>
                </div>
              )}
              {categories.includes('volunteer') && (
                <div>
                  <span className="field-label">Also volunteers</span>
                  <p className="text-sm">{volRoles.length ? volRoles.join(', ') : 'Volunteer'}</p>
                  {onOpenVolunteer && (
                    <button type="button" className="text-xs text-sparrow-green hover:underline dark:text-sparrow-dark-green" onClick={() => onOpenVolunteer(partner.id)}>
                      Open in Volunteers →
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div>
            <span className="field-label">Owner <SharedWithRs show={sharedWithRs} className="ml-1.5" /></span>
            <select
              value={partner.owner_id ?? ''}
              onChange={(e) => void patch({ owner_id: e.target.value || null })}
              disabled={busy}
              className="field-input mt-0"
            >
              <option value="">Unassigned</option>
              {ownerProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </select>
          </div>
          <CheckinList partner={partner} shared={sharedWithRs} onChanged={() => { onChanged(); void reload(); }} />
          <div>
            <span className="field-label">Stage</span>
            <select
              value={partner.stage}
              onChange={(e) => void patch(stagePatch(e.target.value as PartnerStage))}
              disabled={busy}
              className="field-input mt-0"
            >
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {PARTNER_STAGE[s].label}
                </option>
              ))}
            </select>
          </div>
          <div className={isDonor ? '' : 'opacity-50'}>
            <span className="field-label">Donor tier</span>
            <select
              value={partner.donor_tier ?? ''}
              onChange={(e) => void patch({ donor_tier: (e.target.value || null) as DonorTier | null })}
              disabled={busy}
              className="field-input mt-0"
            >
              <option value="">—</option>
              {TIERS.map((t) => (
                <option key={t} value={t}>
                  {DONOR_TIER[t]}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* ── 6. Partner info — view by default, edit on request ── */}
        {/* Key on edit state so uncontrolled inputs reset when toggling */}
        <section key={`info-${editingInfo}-${partner.id}`}>
          <div className="mb-2 flex items-center justify-between">
            <span className="field-label">Partner info <SharedWithRs show={sharedWithRs} className="ml-1.5" /></span>
            <button
              onClick={() => setEditingInfo((v) => !v)}
              className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline"
            >
              {editingInfo ? 'Done editing' : 'Edit'}
            </button>
          </div>

          {!editingInfo ? (
            // View mode — clean readable rows
            <div className="space-y-1.5 rounded-xl border border-sparrow-rule/70 px-3 py-3">
              <InfoRow label="Name" value={displayPartnerName(partner)} />
              {/* An organization's contacts (and its ★ primary) live in the Contacts list below. */}
              {isPersonRecord(partner) && (
                <div className="space-y-1.5 opacity-50">
                  <InfoRow label="Primary Contact Person" value={partner.contact_name} />
                  <InfoRow label="Role" value={partner.role} />
                </div>
              )}
              <InfoRow label="Email" value={partner.email} href={partner.email ? `mailto:${partner.email}` : undefined} />
              <InfoRow label="Phone" value={partner.phone} href={partner.phone ? `tel:${partner.phone}` : undefined} />
              <div className={isPersonRecord(partner) ? 'opacity-50' : ''}>
                <InfoRow label="Website" value={partner.website} href={partner.website ? withScheme(partner.website) : undefined} />
              </div>
              {/* Organizations keep a list of labeled addresses, shared with Resident Services
                  (migration 0224). People keep their one mailing address. */}
              {isPersonRecord(partner)
                ? <InfoRow label="Address" value={partner.address} />
                : <OrgAddresses partnerId={partner.id} onChanged={onChanged} fallback={<InfoRow label="Address" value={partner.address} />} />}
              <InfoRow label="Source" value={partner.source} />
            </div>
          ) : (
            // Edit mode — same fields as before
            <div className="space-y-3">
              {isPersonRecord(partner) && (partner.first_name || partner.last_name) ? (
                <div className="grid grid-cols-2 gap-3">
                  <EditField
                    label="First name"
                    value={partner.first_name ?? ''}
                    required
                    disabled={busy}
                    onSave={(v) => void patch({ first_name: v, name: composePartnerName(v, partner.last_name) })}
                  />
                  <EditField
                    label="Last name"
                    value={partner.last_name ?? ''}
                    required
                    disabled={busy}
                    onSave={(v) => void patch({ last_name: v, name: composePartnerName(partner.first_name, v) })}
                  />
                </div>
              ) : (
                // Also covers an individual record with no first/last split yet (e.g. a
                // genuinely ambiguous name a human hasn't set by hand) -- edits the plain
                // name exactly like an organization would, never a blank pair of fields.
                <EditField
                  label="Name"
                  value={partner.name}
                  required
                  disabled={busy}
                  onSave={(v) => { if (v) void patch({ name: v }); }}
                />
              )}
              {isPersonRecord(partner) && (
                <div className="space-y-3 opacity-50">
                  <div className="grid grid-cols-2 gap-3">
                    <EditField label="Primary Contact Person" value={partner.contact_name ?? ''} disabled={busy} onSave={(v) => void patch({ contact_name: v })} />
                    <EditField label="Role / title" value={partner.role ?? ''} disabled={busy} onSave={(v) => void patch({ role: v })} />
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <EditField
                  label="Email"
                  type="email"
                  value={partner.email ?? ''}
                  disabled={busy}
                  onSave={(v) => void patch({ email: v })}
                  action={partner.email ? <a className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline" href={`mailto:${partner.email}`}>Email</a> : undefined}
                />
                <EditField
                  label="Phone"
                  value={partner.phone ?? ''}
                  disabled={busy}
                  onSave={(v) => void patch({ phone: v })}
                  action={partner.phone ? <a className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline" href={`tel:${partner.phone}`}>Call</a> : undefined}
                />
              </div>
              <div className={isPersonRecord(partner) ? 'opacity-50' : ''}>
                <EditField
                  label="Website"
                  value={partner.website ?? ''}
                  disabled={busy}
                  onSave={(v) => void patch({ website: v })}
                  action={partner.website ? <a className="text-xs text-sparrow-green dark:text-sparrow-dark-green hover:underline" href={withScheme(partner.website)} target="_blank" rel="noreferrer">Visit</a> : undefined}
                />
              </div>
              {(() => {
                const mailing = (
                  <div>
                    <span className="field-label">Mailing address</span>
                    <textarea
                      defaultValue={partner.address ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value.trim() || null;
                        if (v !== (partner.address ?? null)) void patch({ address: v });
                      }}
                      rows={2}
                      placeholder="Street, city, state ZIP"
                      className="field-input"
                    />
                  </div>
                );
                return isPersonRecord(partner) ? mailing : <OrgAddresses partnerId={partner.id} onChanged={onChanged} fallback={mailing} />;
              })()}
              <EditField label="Source (how the connection was made)" value={partner.source ?? ''} disabled={busy} onSave={(v) => void patch({ source: v })} />
            </div>
          )}
        </section>

        {/* ── 6.2. Last checked: is this contact info from 6 years ago or 2 weeks? ── */}
        {infoChecked && !isPersonRecord(partner) && (
          <div className="-mt-2 flex flex-wrap items-center gap-2">
            <FreshnessStamp checkedAt={infoChecked.info_checked_at} checkedBy={infoChecked.info_checked_by} how={infoChecked.info_checked_how} nameFor={nameFor} />
            <StillCorrectButton onConfirm={async (how) => { await markPartnerInfoChecked(partner.id, how, currentUserId); await reload(); }} />
          </div>
        )}

        {/* ── 6.3. Everyone we know there, with roles; ★ = primary contact ── */}
        {!isPersonRecord(partner) && <OrgContacts partnerId={partner.id} onChanged={onChanged} shared={sharedWithRs} />}

        {/* ── 6.4. Business card photo ── */}
        <section>
          <BusinessCardPhotos
            table="partners"
            recordId={partner.id}
            frontPath={partner.business_card_front_path}
            backPath={partner.business_card_back_path}
            onChanged={onChanged}
          />
        </section>

        {/* ── 6.5. Interests ── */}
        <section>
          <span className="field-label">Interests</span>
          <MultiSelectDropdown
            options={interests.map((i) => ({ value: i.id, label: i.label, color: i.color }))}
            selected={selectedInterestIds}
            onChange={(next) => {
              if (!partner) return;
              void setPartnerInterests(partner.id, next).then(() => onChanged());
            }}
            disabled={busy}
            placeholder="None"
            onCreateNew={async (label, color) => {
              await createInterest(label, color);
              onInterestsCreated?.();
            }}
          />
        </section>

        {/* ── 7. Notes ── */}
        <section>
          <span className="field-label">Notes <SharedWithRs show={sharedWithRs} className="ml-1.5" /></span>
          <textarea
            ref={notesRef}
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            onFocus={() => { notesFocused.current = true; }}
            onBlur={() => {
              notesFocused.current = false;
              const v = notesDraft.trim() || null;
              if (!notesConflict && v !== (notesBase?.trim() || null)) void saveNotes(v);
            }}
            disabled={!!notesConflict}
            rows={3}
            placeholder="Context, commitments, history…"
            className="field-input"
          />
          {notesError && <p className="mt-1 text-xs text-priority-p1">{notesError}</p>}
          {notesConflict && (
            <div className="mt-1.5">
              <NotesConflict
                theirs={notesConflict.theirs}
                mine={notesConflict.mine}
                busy={notesBusy}
                onKeepTheirs={() => {
                  setNotesDraft(notesConflict.theirs ?? '');
                  setNotesBase(notesConflict.theirs);
                  setNotesConflict(null);
                  onChanged();
                }}
                onUseMine={() => void saveNotes(notesConflict.mine.trim() || null, true)}
                onCombine={() => {
                  // Both go in the box; clicking away saves the merged text as usual.
                  setNotesDraft([notesConflict.theirs?.trim(), notesConflict.mine.trim()].filter(Boolean).join('\n\n'));
                  setNotesBase(notesConflict.theirs);
                  setNotesConflict(null);
                  setTimeout(() => notesRef.current?.focus(), 0);
                }}
              />
            </div>
          )}
        </section>

        {/* ── Newsletter — every partner type, not just donors. TSM subscription is a
             relationship-wide concept (donors, community partners, and volunteers can all be
             on TSM), not a donor-specific attribute. ── */}
        <section className="space-y-3 rounded-xl border border-sparrow-rule/70 p-3">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={partner.newsletter_subscribed}
              onChange={(e) => void patch({ newsletter_subscribed: e.target.checked })}
              disabled={busy}
              className="h-4 w-4 rounded border-sparrow-rule dark:border-sparrow-dark-border accent-sparrow-green"
            />
            <span className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">Subscribed to TSM</span>
          </label>
        </section>

        {/* ── 8. Donor details — bottom, donor only ── */}
        {isDonor && (
          <section className="space-y-3 rounded-xl border border-sparrow-rule/70 p-3">
            <span className="field-label block">Donor details</span>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="field-label">Giving method</span>
                <GivingMethodEditor
                  value={partner.giving_method}
                  onSave={(v) => void patch({ giving_method: v })}
                  disabled={busy}
                  inputClassName="field-input mt-0"
                />
              </div>
              <div>
                <span className="field-label">First gift date</span>
                <input
                  type="date"
                  defaultValue={partner.first_gift_date ?? ''}
                  onBlur={(e) => {
                    const v = e.target.value || null;
                    if (v !== (partner.first_gift_date ?? null)) void patch({ first_gift_date: v });
                  }}
                  disabled={busy}
                  className="field-input mt-0"
                />
              </div>
            </div>
          </section>
        )}

        {/* ── 9. Partnership terms — bottom, records that are a Community Partner ── */}
        {showPartnershipTerms && (
          <section className="space-y-3 rounded-xl border border-sparrow-rule/70 p-3">
            <span className="field-label block">Partnership terms <SharedWithRs show={sharedWithRs} className="ml-1.5" /></span>
            <div>
              <span className="field-label">What Sparrow provides</span>
              <textarea
                defaultValue={partner.sparrow_provides ?? ''}
                onBlur={(e) => {
                  const v = e.target.value.trim() || null;
                  if (v !== (partner.sparrow_provides ?? null)) void patch({ sparrow_provides: v });
                }}
                rows={2}
                placeholder="Services, support, or access Sparrow offers…"
                disabled={busy}
                className="field-input"
              />
            </div>
            <div>
              <span className="field-label">What they provide</span>
              <MultiSelectDropdown
                options={PARTNER_PROVIDES_PRESETS.map((t) => ({ value: t, label: t }))}
                selected={partner.partner_provides_tags ?? []}
                onChange={(next) => void patch({ partner_provides_tags: next as PartnerProvidesTag[] })}
                disabled={busy}
                placeholder="None"
              />
              <p className="mt-1 text-[11px] leading-snug text-sparrow-gray dark:text-sparrow-dark-gray">
                For anything not on the list, add "Other" detail directly in Notes below.
              </p>
            </div>
            <div>
              <span className="field-label">MOU status</span>
              <select
                value={partner.mou_status ?? ''}
                onChange={(e) => void patch({ mou_status: (e.target.value || null) as MouStatus | null })}
                disabled={busy || !isPartnershipsStaff}
                title={isPartnershipsStaff ? undefined : 'Partnerships staff edit the MOU'}
                className="field-input mt-0 disabled:cursor-not-allowed"
              >
                <option value="">—</option>
                {MOU_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {MOU_STATUS[s]}
                  </option>
                ))}
              </select>
              {partner.mou_status === 'needed' && (
                <div className="mt-2 rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  No MOU on file — needed for this relationship. Coordinate with the Partnerships Manager to create one.
                </div>
              )}
              {partner.mou_status === 'on_file' && (
                <p className="mt-1 text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">On file ✓</p>
              )}
              <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                An MOU is needed when both organizations are formally committing to something — sharing client information, a set referral process, ongoing services, or access to participants. Just passing along Sparrow's contact info doesn't need one. If you're not sure, ask the Partnerships Manager.
              </p>
            </div>
          </section>
        )}

        {/* ── 9.5. Services they offer -- the same records as the Resident Services room ── */}
        {infoChecked && !isPersonRecord(partner) && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="field-label">Services they offer</span>
              {rsReview.available && !rsReview.review && canSendToRs && (
                <button
                  disabled={sendingToRs}
                  onClick={async () => {
                    setSendingToRs(true);
                    setSendRsError(null);
                    try {
                      await sendToResidentServices(partner.id);
                      await reload();
                    } catch (e) {
                      setSendRsError(e instanceof Error ? e.message : 'Could not send it.');
                    } finally {
                      setSendingToRs(false);
                    }
                  }}
                  className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline disabled:opacity-50"
                >
                  {sendingToRs ? 'Sending…' : 'Send to Resident Services'}
                </button>
              )}
            </div>
            {sendRsError && <p className="text-xs text-priority-p1">{sendRsError}</p>}
            {rsReview.review && (
              <p className="rounded-lg bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                Sent to Resident Services {new Date(rsReview.review.sent_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                {nameFor(rsReview.review.sent_by) ? ` by ${nameFor(rsReview.review.sent_by)}` : ''}. Waiting for them to review it and add the programs.
              </p>
            )}
            {services.length === 0 ? (
              !rsReview.review && (
                <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  None recorded. If residents could use anything they offer (shelter, food, legal help…), click Send to Resident Services. Everything on this record goes with it, and Resident Services staff fill in the programs.
                </p>
              )
            ) : (
              <div className="space-y-2">
                {services.map((s) => (
                  <div key={s.id} className="space-y-1.5 rounded-xl border border-sparrow-rule/70 dark:border-sparrow-dark-border px-3 py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-medium">{s.name}</span>
                      <span className="text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
                        {s.service_type}{s.published_at ? ' · on website' : ''}
                      </span>
                    </div>
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{s.serves.join(' · ')}{s.hours ? ` · ${s.hours}` : ''}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Read-only here (decided 2026-12-03): programs are the Resident Services
                          Coordinator's to keep, and what reaches the website goes through them. */}
                      {s.needs_review ? (
                        <span className="rounded-full bg-amber-50 dark:bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-800 dark:text-amber-300">Waiting for review</span>
                      ) : (
                        <FreshnessStamp checkedAt={s.last_checked_at} checkedBy={s.last_checked_by} how={s.last_checked_how} nameFor={nameFor} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">Programs are kept up to date, and put on the website, in the Resident Services room. If something here looks wrong, tell the Resident Services Coordinator.</p>
          </section>
        )}

        {/* ── 10. Check-in history ── */}
        <section>
          <span className="field-label">Check-in history <SharedWithRs show={sharedWithRs} className="ml-1.5" /></span>
          <ul className="mt-1 space-y-2">
            {touchpoints.length === 0 && <li className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No check-ins logged yet.</li>}
            {touchpoints.map((t) => (
              <li key={t.id} className="group rounded-xl border border-sparrow-rule/70 p-3">
                {editingTouchpointId === t.id ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={editMethod}
                        onChange={(e) => setEditMethod(e.target.value as TouchpointMethod)}
                        className="field-input mt-0"
                      >
                        {TOUCHPOINT_METHODS.map((m) => (
                          <option key={m} value={m}>{TOUCHPOINT_METHOD[m]}</option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={editOccurredOn}
                        onChange={(e) => setEditOccurredOn(e.target.value)}
                        className="field-input mt-0"
                      />
                    </div>
                    <RichTextEditor value={editSummary} onChange={setEditSummary} className="min-h-[5rem]" />
                    <div className="flex justify-end gap-2">
                      <button onClick={cancelEditTouchpoint} className="text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink">
                        Cancel
                      </button>
                      <button
                        onClick={() => void saveEditTouchpoint()}
                        disabled={!editOccurredOn || touchpointSaving}
                        className="rounded-lg bg-sparrow-green px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {touchpointSaving ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                      <span>{TOUCHPOINT_METHOD[t.method]} · {shortDate(t.occurred_on)}</span>
                      <div className="flex items-center gap-2">
                        <span>{loggerName(t.logged_by)}</span>
                        {canEditTouchpoint(t) && (<>
                        <button
                          onClick={() => startEditTouchpoint(t)}
                          title="Edit"
                          aria-label="Edit check-in"
                          className="opacity-0 hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink group-hover:opacity-100"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                        <button
                          onClick={() => void removeTouchpoint(t.id)}
                          disabled={deletingTouchpointId === t.id}
                          title="Delete"
                          aria-label="Delete check-in"
                          className="opacity-0 hover:text-priority-p1 group-hover:opacity-100 disabled:opacity-50"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M3 6h18" />
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                          </svg>
                        </button>
                        </>)}
                      </div>
                    </div>
                    {t.summary && <RichTextView html={t.summary} />}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>

        {/* ── 11. Giving history (donors only) ── */}
        {isDonor && (
          <section>
            <div className="flex items-baseline justify-between">
              <span className="field-label">Giving history</span>
              {donorStat && donorStat.gift_count > 0 && (
                <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  {donorStat.gift_count} gift{donorStat.gift_count > 1 ? 's' : ''} · last {shortDate(donorStat.last_gift_date)}
                </span>
              )}
            </div>

            {donations.length === 0 ? (
              <p className="mt-1 text-sm text-sparrow-gray/70">
                No gifts on record yet — any new Givebutter donation from this person will show up here automatically.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {donations.map((d) => (
                  <li key={d.id} className="rounded-xl border border-sparrow-rule/70 bg-white dark:bg-sparrow-dark-surface p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                          {shortDate(d.received_on)}
                          {d.amount_above_10k && (
                            <span className="rounded-full bg-sparrow-gold/20 px-2 py-0.5 text-[10px] font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                              $10k+
                            </span>
                          )}
                          {d.recurring && (
                            <span className="rounded-full bg-sparrow-green/10 px-2 py-0.5 text-[10px] font-medium text-sparrow-green dark:text-sparrow-dark-green">
                              Recurring
                            </span>
                          )}
                        </div>
                        {d.designation && (
                          <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{d.designation}</p>
                        )}
                      </div>
                      {d.giving_method && (
                        <span className="shrink-0 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{d.giving_method}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* ── Merge into another partner — for a duplicate spotted any time, not just ones the sync flags ── */}
        <section className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
          <button
            onClick={() => {
              if (!mergeOpen) {
                setMergeTargetId('');
                setConfirmMerge(false);
              }
              setMergeOpen((v) => !v);
            }}
            className="text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink"
          >
            {mergeOpen ? '↑ Cancel merge' : 'Merge into another partner…'}
          </button>

          {mergeOpen && (
            <div className="mt-3 space-y-3 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
              <p className="text-xs leading-snug text-sparrow-gray dark:text-sparrow-dark-gray">
                Use this when you've spotted a duplicate — e.g. this donor already has a joint
                household record under a different name. Pick who {partner.name} should merge into.
              </p>
              <div>
                <span className="field-label">Merge into</span>
                <select
                  value={mergeTargetId}
                  onChange={(e) => { setMergeTargetId(e.target.value); setConfirmMerge(false); }}
                  className="field-input mt-0"
                >
                  <option value="">Select a partner…</option>
                  {mergeCandidates.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              {mergeTarget && (
                <div className="space-y-2 rounded-xl bg-sparrow-mist/50 dark:bg-sparrow-dark-surface2 p-3">
                  <p className="text-xs font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
                    This will move {touchpoints.length} check-in{touchpoints.length === 1 ? '' : 's'}
                    {isDonor && `, ${donations.length} gift${donations.length === 1 ? '' : 's'}`} from{' '}
                    <span className="font-semibold">{partner.name}</span> into{' '}
                    <span className="font-semibold">{mergeTarget.name}</span>, then delete {partner.name}.
                  </p>
                  {(partner.notes || mergeTarget.notes) && (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <p className="font-medium text-sparrow-gray dark:text-sparrow-dark-gray">{partner.name}'s notes (will be discarded)</p>
                        <p className="mt-0.5 whitespace-pre-wrap text-sparrow-ink dark:text-sparrow-dark-ink">{partner.notes || '—'}</p>
                      </div>
                      <div>
                        <p className="font-medium text-sparrow-gray dark:text-sparrow-dark-gray">{mergeTarget.name}'s notes (kept)</p>
                        <p className="mt-0.5 whitespace-pre-wrap text-sparrow-ink dark:text-sparrow-dark-ink">{mergeTarget.notes || '—'}</p>
                      </div>
                    </div>
                  )}
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    Copy anything worth keeping from {partner.name}'s notes into {mergeTarget.name}'s notes before
                    confirming — the merge does not combine them for you.
                  </p>
                </div>
              )}

              {mergeTargetId && !confirmMerge && (
                <button
                  onClick={() => setConfirmMerge(true)}
                  className="rounded-lg border border-priority-p1/40 bg-white dark:bg-sparrow-dark-surface px-3 py-1.5 text-xs font-medium text-priority-p1 transition hover:bg-priority-p1/5"
                >
                  Merge {partner.name} into {mergeTarget?.name}…
                </button>
              )}
              {confirmMerge && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-sparrow-ink dark:text-sparrow-dark-ink">This can't be undone. Merge now?</span>
                  <div className="flex shrink-0 gap-2">
                    <button onClick={() => setConfirmMerge(false)} className="btn-ghost">Cancel</button>
                    <button
                      onClick={merge}
                      disabled={busy}
                      className="rounded-lg bg-priority-p1 px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                    >
                      {busy ? 'Merging…' : 'Merge'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ── 12. Archive / Restore — the normal way to end a relationship that
            was real: history stays, reversible anytime from the Archived tab.
            Styled to stand out (pill, brand green) since this — not Delete
            below — is the button staff should reach for. ── */}
        <section className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
          {partner.active ? (
            confirmArchive ? (
              <div className="space-y-2">
                <p className="text-xs leading-snug text-sparrow-gray dark:text-sparrow-dark-gray">
                  {partner.name} moves to the Archived tab — off your active list, but their full history stays and you can restore them anytime.
                </p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">Archive {partner.name}?</span>
                  <div className="flex shrink-0 gap-2">
                    <button onClick={() => setConfirmArchive(false)} className="btn-ghost">Cancel</button>
                    <button
                      onClick={archive}
                      disabled={busy}
                      className="rounded-full bg-sparrow-green dark:bg-sparrow-dark-green px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                    >
                      {busy ? 'Archiving…' : 'Archive'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <button
                  onClick={() => setConfirmArchive(true)}
                  className="rounded-full bg-sparrow-green dark:bg-sparrow-dark-green px-4 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
                >
                  Archive this partner
                </button>
                <p className="text-[11px] leading-snug text-sparrow-gray dark:text-sparrow-dark-gray">
                  Use this when the relationship has genuinely ended. Their record and history stay — this is reversible from the Archived tab, unlike permanent delete below.
                </p>
              </div>
            )
          ) : (
            <div className="flex items-center justify-between">
              <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">This partner is archived.</span>
              <button
                onClick={() => void patch({ active: true, stage: 'active' })}
                disabled={busy}
                className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline disabled:opacity-50"
              >
                Restore to active
              </button>
            </div>
          )}
        </section>

        {/* ── 13. Delete — for a record that never should have been added (typo'd
            duplicate, wrong org, test entry), not a relationship that genuinely
            ended. That case is Archive, above, which is reversible. Deliberately
            kept as plain muted text, not a pill, so it doesn't compete with
            Archive as the button people reach for. ── */}
        <section className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
          {confirmDelete ? (
            <div className="space-y-2">
              {(touchpoints.length > 0 || donations.length > 0) && (
                <p className="text-xs leading-snug text-amber-800 dark:text-amber-300">
                  {partner.name} has {touchpoints.length} logged check-in{touchpoints.length === 1 ? '' : 's'}
                  {isDonor && donations.length > 0 && ` and ${donations.length} logged gift${donations.length === 1 ? '' : 's'}`} on
                  record. Deleting removes the check-in history for good{isDonor && donations.length > 0 ? ' (gifts stay in the giving records, just unlinked from this partner)' : ''}.
                  If this was a real relationship, use Archive instead — it's reversible.
                </p>
              )}
              {services.length > 0 && (
                <p className="text-xs leading-snug text-amber-800 dark:text-amber-300">
                  Its {services.length} program{services.length === 1 ? '' : 's'} in Resident Services
                  ({services.map((s) => s.name).join(', ')}) will be deleted too, and come off the website.
                </p>
              )}
              {deleteError && <p className="text-xs text-priority-p1">Couldn't delete: {deleteError}</p>}
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">Permanently delete {partner.name}?</span>
                <div className="flex shrink-0 gap-2">
                  <button onClick={() => setConfirmDelete(false)} className="btn-ghost">Cancel</button>
                  <button
                    onClick={() => void remove()}
                    disabled={busy}
                    className="rounded-xl bg-priority-p1 px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {busy ? 'Deleting…' : 'Delete permanently'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1"
            >
              Permanently delete this partner
            </button>
          )}
        </section>

      </div>
    </Drawer>
    </>
  );
}

// ── Sub-components ──

// Website values are typed freehand ("sparrowinc.org") — add a scheme so the link actually
// navigates instead of resolving relative to the current page.
function withScheme(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function InfoRow({ label, value, href }: { label: string; value: string | null; href?: string }) {
  const display = value || '—';
  return (
    <div className="flex gap-3">
      <span className="w-16 shrink-0 text-[11px] uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">{label}</span>
      {href && value ? (
        <a href={href} className="min-w-0 flex-1 text-sm text-sparrow-green dark:text-sparrow-dark-green hover:underline">{display}</a>
      ) : (
        <span className={`min-w-0 flex-1 text-sm ${value ? 'text-sparrow-ink dark:text-sparrow-dark-ink' : 'text-sparrow-gray/50'}`}>{display}</span>
      )}
    </div>
  );
}

function EditField({
  label, value, onSave, type = 'text', placeholder, disabled, required, action,
}: {
  label: string; value: string; onSave: (v: string | null) => void;
  type?: string; placeholder?: string; disabled?: boolean; required?: boolean; action?: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className={`field-label ${required ? 'field-label-required' : ''}`}>{label}</span>
        {action}
      </div>
      <input
        type={type}
        defaultValue={value}
        disabled={disabled}
        placeholder={placeholder}
        onBlur={(e) => {
          const trimmed = e.target.value.trim();
          if (required && !trimmed) { e.target.value = value; return; }
          const next = trimmed || null;
          if (next !== (value || null)) onSave(next);
        }}
        className="field-input mt-0"
      />
    </div>
  );
}
