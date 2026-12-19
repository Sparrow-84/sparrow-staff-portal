// Grant Prospects pipeline — leads before they're real grants. Mirrors
// supabase/migrations/0137_grant_prospects.sql. Same ops_access gate as the rest of
// the Grants module (Operations access).

export type GrantProspectLabelKind = 'tier' | 'source';

export interface GrantProspectLabel {
  id: string;
  kind: GrantProspectLabelKind;
  name: string;
  color: string;
  created_by: string | null;
  created_at: string;
}

export type GrantProspectStatus =
  | 'not_researched'
  | 'researching'
  | 'decided_pursue'
  | 'waiting_to_open'
  | 'decided_no'
  | 'not_this_cycle'
  | 'applied'
  | 'awarded';

export const PROSPECT_STATUSES: { value: GrantProspectStatus; label: string }[] = [
  { value: 'not_researched', label: 'Not researched' },
  { value: 'researching', label: 'Researching' },
  { value: 'decided_pursue', label: 'Decided — Pursue' },
  { value: 'waiting_to_open', label: 'Waiting to open' },
  // Stored value stays 'decided_no'; only the label changed (2026-12-18).
  { value: 'decided_no', label: 'Not a fit' },
  // Added by migration 0267. Until it runs, picking this shows a plain error.
  { value: 'not_this_cycle', label: 'Not this cycle' },
  { value: 'applied', label: 'Applied' },
  { value: 'awarded', label: 'Awarded 🎉' },
];

export function prospectStatusLabel(s: GrantProspectStatus): string {
  return PROSPECT_STATUSES.find((x) => x.value === s)?.label ?? s;
}

/** Tailwind chip classes per status — matches the certification/priority chip pattern
 * already used elsewhere in Grants (grants-types.ts's certificationTone). */
export function prospectStatusChip(s: GrantProspectStatus): string {
  switch (s) {
    case 'not_researched':
      return 'bg-sparrow-rule dark:bg-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray';
    case 'researching':
      return 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300';
    case 'decided_pursue':
      return 'bg-sparrow-sage dark:bg-sparrow-green/15 text-sparrow-green dark:text-sparrow-dark-green';
    case 'waiting_to_open':
      return 'bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300';
    case 'decided_no':
      return 'bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray';
    case 'not_this_cycle':
      return 'bg-sky-100 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300';
    case 'applied':
      return 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300';
    case 'awarded':
      return 'bg-sparrow-green text-white';
  }
}

/** Statuses still "in motion" — shown in the Being Pursued tab. */
export const PROSPECT_ACTIVE_STATUSES: GrantProspectStatus[] = [
  'not_researched',
  'researching',
  'decided_pursue',
  'waiting_to_open',
  'applied',
];

/** Statuses shown in the Not Moving Forward tab: "Not a fit" (decided_no) and
 * "Not this cycle" (might come back later — see revisit_on). */
export const PROSPECT_NOT_MOVING_STATUSES: GrantProspectStatus[] = ['decided_no', 'not_this_cycle'];

/** "Not this cycle · revisit Mar 1", or just "Not this cycle" with no date. */
export function notThisCycleLabel(revisitOn: string | null | undefined): string {
  if (!revisitOn) return 'Not this cycle';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(revisitOn);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(revisitOn);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const day = d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return `Not this cycle · revisit ${day}`;
}

export interface GrantProspect {
  id: string;
  name: string;
  tier_label_id: string | null;
  source_label_id: string | null;
  status: GrantProspectStatus;
  application_opens: string | null;
  application_deadline: string | null;
  applied_date: string | null;
  outcome_date: string | null;
  est_amount: number | null;
  /** Free-text "Award range" ("$5,000", "$20k–$60k"), migration 0234. Undefined (not
   * null) means the column doesn't exist yet — the migration hasn't run. */
  award_range?: string | null;
  /** "Rolling — no fixed dates" (migration 0236). Undefined until that migration runs. */
  rolling?: boolean;
  /** "Not this cycle" prospects: the day the owner gets a "Take another look" task
   * (migration 0267). Undefined until that migration runs. */
  revisit_on?: string | null;
  findings: string | null;
  decision_reasoning: string | null;
  action_steps: string | null;
  converted_grant_id: string | null;
  owner_id: string | null;
  lead_time_days: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** What to show for Award range. Before migration 0234 runs (award_range undefined), falls
 * back to the old numeric estimate so the column isn't blank in the meantime. */
export function prospectAwardRange(p: { award_range?: string | null; est_amount: number | null }): string | null {
  if (p.award_range !== undefined) return p.award_range?.trim() || null;
  return p.est_amount != null ? `$${p.est_amount.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : null;
}

/** The one "Notes" box. Findings and Decision reasoning used to be two separate fields;
 * they're now shown (and saved) as one, in `findings`. Rows saved before the merge may
 * still have text in `decision_reasoning` — it's appended here so nothing is hidden, and
 * the next save of that prospect folds it into `findings` and clears the old field. */
export function prospectNotes(p: { findings: string | null; decision_reasoning: string | null }): string | null {
  const parts = [p.findings, p.decision_reasoning].map((s) => s?.trim()).filter((s): s is string => !!s);
  return parts.length ? parts.join('\n\n') : null;
}

/** An append-only timeline entry — the historical record of what happened and when,
 * separate from the current-state fields (Findings/Decision Reasoning/Action Steps)
 * above, which get overwritten as understanding evolves. `milestone` is an optional
 * short label (e.g. "Applied", "Awarded", "Declined") that marks an entry as a key
 * event rather than routine narrative — the UI gives these a distinct visual treatment
 * so they don't get lost once the log grows. */
export interface GrantProspectUpdate {
  id: string;
  prospect_id: string;
  body: string;
  milestone: string | null;
  created_by: string | null;
  created_at: string;
}

export interface GrantProspectLink {
  id: string;
  prospect_id: string;
  label: string;
  url: string;
  created_by: string | null;
  created_at: string;
}

export interface GrantProspectDocument {
  id: string;
  prospect_id: string;
  label: string;
  storage_path: string;
  summary: string | null;
  created_by: string | null;
  created_at: string;
}

/** A named contact for this prospect — kept independent of status so info isn't lost
 * if a prospect moves to Not Moving Forward and is later revisited. Carried forward
 * automatically to the resulting Grant if this prospect is awarded — see
 * grant_prospect_contacts_carry_forward in 0171_grant_contacts.sql. */
export interface GrantProspectContact {
  id: string;
  prospect_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
}
