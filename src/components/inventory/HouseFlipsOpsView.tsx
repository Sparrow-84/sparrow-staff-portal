// Operations → Inventory → House Flips.
//
// Flags (migration 0245): a move-out on an LCP home's Twin Oaks lot (or a
// manual "Flag flip needed") raises a "Flip needed" flag and a task for the
// House flip lead. The flag and task close when that home's flip is finished.
// Before 0245 runs, flags/settings simply don't show — the list still works.

import { useState, useEffect, useCallback } from 'react';
import {
  fetchRecentFlips,
  fetchAllLocations,
  fetchOpenFlipFlags,
  fetchInvSettings,
  setHouseFlipLead,
  flagFlipNeeded,
  removeFlipFlag,
  listTocSpaces,
  setLocationTocSpace,
} from '@/lib/inventory';
import { fetchProfiles } from '@/lib/data';
import {
  flipStatusLabel,
  type InvHouseFlip, type InvLocation, type InvFlipFlag, type InvSettings,
} from '@/lib/inventory-types';
import type { Profile } from '@/lib/types';

const cardCls =
  'rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface overflow-hidden';
const headCls =
  'text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray mb-2';
const inputCls =
  'w-full rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-3 py-2 text-sm focus:outline-none focus:border-sparrow-green dark:focus:border-sparrow-dark-green';

const SOURCE_LABEL: Record<InvFlipFlag['source'], string> = {
  lcp_move_out: 'from LCP “Family moved out”',
  toc_move_out: 'from a Twin Oaks move-out',
  manual:       'flagged by hand',
};

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function HouseFlipsOpsView({
  onOpenFlip,
}: {
  onOpenFlip: (locationId: string, locationName: string) => void;
}) {
  const [flips,     setFlips]     = useState<InvHouseFlip[]>([]);
  const [locations, setLocations] = useState<InvLocation[]>([]);
  const [flags,     setFlags]     = useState<InvFlipFlag[]>([]);
  const [settings,  setSettings]  = useState<InvSettings | null>(null);
  const [staff,     setStaff]     = useState<Profile[]>([]);
  const [spaces,    setSpaces]    = useState<{ id: string; label: string }[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [err,       setErr]       = useState('');
  const [flagFormFor, setFlagFormFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [f, locs, fl, st] = await Promise.all([
        fetchRecentFlips(20),
        fetchAllLocations(),
        fetchOpenFlipFlags(),
        fetchInvSettings(),
      ]);
      setFlips(f);
      setLocations(locs);
      setFlags(fl);
      setSettings(st);
      if (st) {
        const [people, sp] = await Promise.all([fetchProfiles().catch(() => []), listTocSpaces()]);
        setStaff(people);
        setSpaces(sp);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const lcpHouses    = locations.filter((l) => l.is_lcp_house);
  const activeFlips  = flips.filter((f) => f.status !== 'submitted');
  const activeByLoc  = new Map(activeFlips.map((f) => [f.location_id, f]));
  const flagByLoc    = new Map(flags.map((f) => [f.location_id, f]));
  const locName      = (id: string) => locations.find((l) => l.id === id)?.name ?? 'Unknown home';
  const flagsOn      = settings !== null;   // 0245 has run

  async function handleRemoveFlag(flag: InvFlipFlag) {
    if (!window.confirm(`Remove the “flip needed” flag for ${locName(flag.location_id)}? Its task will be removed too.`)) return;
    try {
      await removeFlipFlag(flag.id);
      setFlags((prev) => prev.filter((f) => f.id !== flag.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not remove the flag.');
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-40 text-sparrow-gray dark:text-sparrow-dark-gray text-sm">Loading…</div>;
  }

  return (
    <div className="space-y-6">
      {err && <p className="text-sm text-priority-p1">{err}</p>}

      {flagsOn && !settings.house_flip_lead_id && (
        <div className="rounded-xl border border-sparrow-gold/50 bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-4 py-3 text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
          No House flip lead is set, so “flip needed” tasks go to everyone with Operations access.
          Choose a lead under <strong>Settings</strong> at the bottom of this page.
        </div>
      )}

      {/* Flip needed */}
      {flags.length > 0 && (
        <div>
          <p className={headCls}>Flip Needed</p>
          <ul className={`${cardCls} divide-y divide-sparrow-rule dark:divide-sparrow-dark-border`}>
            {flags.map((flag) => {
              const active = activeByLoc.get(flag.location_id);
              return (
                <li key={flag.id} className="px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{locName(flag.location_id)}</p>
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
                      {flag.reason[0].toUpperCase() + flag.reason.slice(1)} · {SOURCE_LABEL[flag.source]} · {shortDate(flag.created_at)}
                    </p>
                    {active && (
                      <p className="text-xs text-sparrow-green dark:text-sparrow-dark-green mt-0.5">Flip in progress: {flipStatusLabel(active)}</p>
                    )}
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => handleRemoveFlag(flag)}
                      className="flex-1 sm:flex-none rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1 transition"
                    >
                      Remove flag
                    </button>
                    <button
                      onClick={() => onOpenFlip(flag.location_id, locName(flag.location_id))}
                      className="flex-1 sm:flex-none rounded-lg bg-sparrow-green px-3 py-2 text-xs font-medium text-white hover:bg-sparrow-green/90 transition"
                    >
                      {active ? 'Continue flip →' : 'Start flip →'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Active flips */}
      {activeFlips.length > 0 && (
        <div>
          <p className={headCls}>Active Flips</p>
          <ul className={`${cardCls} divide-y divide-sparrow-rule dark:divide-sparrow-dark-border`}>
            {activeFlips.map((flip) => (
              <li key={flip.id}>
                <button
                  onClick={() => onOpenFlip(flip.location_id, flip.location?.name ?? '')}
                  className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{flip.location?.name ?? 'Unknown house'}</p>
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
                      {flip.initiator?.full_name} · {shortDate(flip.created_at)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium bg-sparrow-gold/20 text-sparrow-ink dark:text-sparrow-dark-ink">
                    {flipStatusLabel(flip)}
                  </span>
                  <span className="text-sparrow-gray dark:text-sparrow-dark-gray shrink-0">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* LCP homes with no active flip */}
      <div>
        <p className={headCls}>{activeFlips.length > 0 ? 'Other LCP Homes' : 'LCP Homes'}</p>
        <ul className={`${cardCls} divide-y divide-sparrow-rule dark:divide-sparrow-dark-border`}>
          {lcpHouses.filter((l) => !activeByLoc.has(l.id)).map((loc) => {
            const flagged = flagByLoc.has(loc.id);
            return (
              <li key={loc.id}>
                <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{loc.name}</p>
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
                      {flagged ? 'Flip needed — see above' : 'No active flip'}
                    </p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    {flagsOn && !flagged && (
                      <button
                        onClick={() => setFlagFormFor(flagFormFor === loc.id ? null : loc.id)}
                        className="flex-1 sm:flex-none rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink transition"
                      >
                        Flag flip needed
                      </button>
                    )}
                    <button
                      onClick={() => onOpenFlip(loc.id, loc.name)}
                      className="flex-1 sm:flex-none rounded-lg border border-sparrow-green/40 px-3 py-2 text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition"
                    >
                      Start flip →
                    </button>
                  </div>
                </div>
                {flagFormFor === loc.id && (
                  <FlagForm
                    location={loc}
                    onCancel={() => setFlagFormFor(null)}
                    onSaved={() => { setFlagFormFor(null); void load(); }}
                  />
                )}
              </li>
            );
          })}
          {lcpHouses.filter((l) => !activeByLoc.has(l.id)).length === 0 && (
            <li className="px-4 py-4 text-sm text-sparrow-gray dark:text-sparrow-dark-gray text-center">
              All LCP homes have active flips in progress.
            </li>
          )}
        </ul>
      </div>

      {/* Recently completed */}
      {flips.filter((f) => f.status === 'submitted').length > 0 && (
        <div>
          <p className={headCls}>Recently Completed</p>
          <ul className={`${cardCls} divide-y divide-sparrow-rule dark:divide-sparrow-dark-border`}>
            {flips.filter((f) => f.status === 'submitted').slice(0, 5).map((flip) => (
              <li key={flip.id} className="flex items-center gap-4 px-4 py-3.5">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">{flip.location?.name ?? 'Unknown house'}</p>
                  <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
                    {flip.submitted_at &&
                      new Date(flip.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
                <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green">
                  Complete
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Settings */}
      {flagsOn ? (
        <FlipSettings
          settings={settings}
          staff={staff}
          lcpHouses={lcpHouses}
          spaces={spaces}
          onChanged={load}
        />
      ) : (
        <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          “Flip needed” flags and the House flip lead setting turn on once database update 0245 has been run.
        </p>
      )}
    </div>
  );
}

// ── Manual flag ───────────────────────────────────────────────────────────

function FlagForm({
  location,
  onCancel,
  onSaved,
}: {
  location: InvLocation;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState('');
  const [date,   setDate]   = useState('');
  const [saving, setSaving] = useState(false);
  const [err,    setErr]    = useState('');

  async function save() {
    setSaving(true);
    setErr('');
    try {
      await flagFlipNeeded(location.id, reason, date || null);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not flag.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="px-4 pb-4 space-y-2">
      <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Creates a task for the House flip lead. It closes by itself when this home’s flip is finished.
      </p>
      {err && <p className="text-xs text-priority-p1">{err}</p>}
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Why? (e.g. “volunteer moving out Jan 5”) — optional"
        className={inputCls}
      />
      <label className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Needed by (optional)
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} mt-1`} />
      </label>
      <div className="flex gap-2">
        <button
          onClick={onCancel}
          className="flex-1 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray"
        >
          Cancel
        </button>
        <button
          onClick={save}
          disabled={saving}
          className="flex-1 rounded-lg bg-sparrow-green px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {saving ? 'Flagging…' : 'Flag flip needed'}
        </button>
      </div>
    </div>
  );
}

// ── Settings: lead + lot links ────────────────────────────────────────────

function FlipSettings({
  settings,
  staff,
  lcpHouses,
  spaces,
  onChanged,
}: {
  settings: InvSettings;
  staff: Profile[];
  lcpHouses: InvLocation[];
  spaces: { id: string; label: string }[];
  onChanged: () => void;
}) {
  const [open,   setOpen]   = useState(!settings.house_flip_lead_id);
  const [saving, setSaving] = useState(false);
  const [err,    setErr]    = useState('');
  const [saved,  setSaved]  = useState('');

  async function run(fn: () => Promise<void>, msg: string) {
    setSaving(true);
    setErr('');
    setSaved('');
    try {
      await fn();
      setSaved(msg);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={cardCls}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Settings</span>
        <span className="text-sparrow-gray dark:text-sparrow-dark-gray">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border px-4 py-4 space-y-5">
          {err && <p className="text-xs text-priority-p1">{err}</p>}
          {saved && <p className="text-xs text-sparrow-green dark:text-sparrow-dark-green">{saved}</p>}

          <div className="space-y-1.5">
            <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">House flip lead</p>
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Gets a task whenever an LCP home needs a flip. When someone else takes over flips (e.g. Service Volunteers), change it here — any open flip tasks move to them.
            </p>
            <select
              value={settings.house_flip_lead_id ?? ''}
              disabled={saving}
              onChange={(e) => {
                const id = e.target.value || null;
                const name = staff.find((p) => p.id === id)?.full_name;
                void run(() => setHouseFlipLead(id), id ? `${name} is now the House flip lead.` : 'Lead cleared — tasks will go to everyone with Operations access.');
              }}
              className={inputCls}
            >
              <option value="">No one set (everyone with Operations access)</option>
              {staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Twin Oaks lots</p>
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              When a resident on this lot moves out, the home is flagged for a flip automatically.
            </p>
            {lcpHouses.map((loc) => (
              <label key={loc.id} className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                {loc.name}
                <select
                  value={loc.toc_space_id ?? ''}
                  disabled={saving}
                  onChange={(e) => {
                    const sid = e.target.value || null;
                    void run(() => setLocationTocSpace(loc.id, sid), `Saved lot for ${loc.name}.`);
                  }}
                  className={`${inputCls} mt-1`}
                >
                  <option value="">Not on a Twin Oaks lot</option>
                  {spaces.map((s) => <option key={s.id} value={s.id}>Lot {s.label}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
