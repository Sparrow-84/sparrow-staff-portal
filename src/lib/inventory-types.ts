// ── Enums & constants ─────────────────────────────────────────────────────

export type InvBentonSchedule = 'schedule_2' | 'schedule_4' | 'schedule_5a' | 'schedule_5b';
export type InvFilingStatus   = 'not_filed' | 'added' | 'updated' | 'carried_over';

export const BENTON_SCHEDULE_LABELS: Record<InvBentonSchedule, string> = {
  schedule_2:  'Schedule 2 — Noninventory Supplies',
  schedule_4:  'Schedule 4 — Professional Library',
  schedule_5a: 'Schedule 5A — Other Taxable Personal Property',
  schedule_5b: 'Schedule 5B — Small Hand Tools',
};

export const BENTON_SCHEDULE_SHORT: Record<InvBentonSchedule, string> = {
  schedule_2:  'Sched 2',
  schedule_4:  'Sched 4',
  schedule_5a: 'Sched 5A',
  schedule_5b: 'Sched 5B',
};

export const FILING_STATUS_META: Record<InvFilingStatus, { label: string; chip: string }> = {
  added:        { label: 'New',       chip: 'bg-sparrow-green/10 text-sparrow-green' },
  updated:      { label: 'Updated',   chip: 'bg-sparrow-gold/20 text-sparrow-gold' },
  carried_over: { label: 'On File',   chip: 'bg-sparrow-mist text-sparrow-gray' },
  not_filed:    { label: 'Not Filed', chip: 'bg-priority-p1/10 text-priority-p1' },
};

export const CONSUMABLES_CATEGORIES = [
  'General Office Supplies',
  'Maintenance Supplies',
  'Operating Supplies',
  'Spare Parts',
  'Other Noninventory Supplies',
] as const;

export type ConsumablesCategory = (typeof CONSUMABLES_CATEGORIES)[number];

export const BATCH_CATEGORIES = [
  'Misc office supplies (non-consumable)',
  'Misc small hand tools',
  'Building Materials',
  'Misc kitchen supplies',
  'Misc household decor',
  'Misc holiday / seasonal decor',
  'Misc cleaning equipment (non-consumable)',
  'Misc books',
  "Misc children's books",
  "Misc children's toys",
  "Children's outdoor toys",
] as const;

export type BatchCategory = (typeof BATCH_CATEGORIES)[number];

export const BATCH_CATEGORY_HINTS: Record<string, string> = {
  'Misc office supplies (non-consumable)':
    'Durable supplies — staplers, tape dispensers, calculators. Not paper, ink, or pens (those are consumables).',
  'Misc small hand tools':
    'Non-power tools only — screwdrivers, wrenches, measuring tape, hammers. Any power tool or anything $50+ gets its own line.',
  'Building Materials':
    'Parts and materials kept on hand for repairs — plumbing fittings, pipe, lumber, hardware. Anything $50+ gets its own line.',
  'Misc kitchen supplies':
    'Spatulas, dish racks, measuring cups, serving utensils, can openers.',
  'Misc household decor':
    'Framed prints, vases, throw pillows, decorative items.',
  'Misc holiday / seasonal decor':
    'Christmas ornaments, wreaths, seasonal decorations.',
  'Misc cleaning equipment (non-consumable)':
    'Mops, brooms, dustpans, buckets. Not cleaning products — those are consumables.',
  'Misc books':
    'General reading books — inexpensive, non-technical. All go in Schedule 5A.',
  "Misc children's books":
    "Children's picture books and early readers.",
  "Misc children's toys":
    'Indoor toys, games, stuffed animals. Each item must be under $50.',
  "Children's outdoor toys":
    'Outdoor play items. Each must be under $50 — ride-ons and larger toys often exceed this; list those individually.',
};

export const BATCH_TALLY_SCHEDULE: Record<string, InvBentonSchedule> = {
  'Misc small hand tools': 'schedule_5b',
};

export function getBatchSchedule(category: string): InvBentonSchedule {
  return BATCH_TALLY_SCHEDULE[category] ?? 'schedule_5a';
}

// ── Batch tally ───────────────────────────────────────────────────────────

export interface InvBatchTally {
  id: string;
  location_id: string;
  location: { id: string; name: string; sort_order: number };
  category: string;
  year: number;
  schedule: InvBentonSchedule;
  filed_value: number | null;
  decision: 'keep' | 'update' | 'assess' | null;
  notes: string | null;
  updated_at: string;
  updated_by: string | null;
}

export type InvItemStatus    = 'active' | 'removed';
export type InvItemCondition = 'new' | 'used';
export type InvCostSource    = 'known' | 'estimated';
export type InvCostBasis     = 'per_item' | 'total';
export type InvSubStatus     = 'draft' | 'submitted' | 'approved';
export type InvExitMethod    = 'thrown_out' | 'hauled_away' | 'sold' | 'donated_picked_up';

export const EXIT_METHOD_LABELS: Record<InvExitMethod, string> = {
  thrown_out:        'Thrown out / disposed',
  hauled_away:       'Hauled away',
  sold:              'Sold',
  donated_picked_up: 'Donated & picked up',
};

export const SUBMISSION_STATUS_META: Record<InvSubStatus, { label: string; chip: string }> = {
  draft:     { label: 'Draft',     chip: 'bg-sparrow-mist text-sparrow-gray' },
  submitted: { label: 'Submitted', chip: 'bg-priority-p3/15 text-priority-p3' },
  approved:  { label: 'Approved',  chip: 'bg-sparrow-green/10 text-sparrow-green' },
};

// ── Entity types ──────────────────────────────────────────────────────────

export interface InvLocation {
  id: string;
  name: string;
  sort_order: number;
  is_remote: boolean;
  is_lcp_house: boolean;
  /** 0245: the Twin Oaks lot this LCP home sits on (move-outs there flag a flip). */
  toc_space_id?: string | null;
  /** First month this location owes a sheet ('YYYY-MM-01'). Added by
   *  migration 0243; until it runs, SHEETS_START_DEFAULT is used. */
  sheets_start?: string | null;
}

export interface InvSubLocation {
  id: string;
  location_id: string;
  name: string;
  sort_order: number;
}

export interface InvItem {
  id: string;
  location_id: string;
  sub_location_id: string | null;
  description: string;
  serial_number: string | null;
  is_batch: boolean;
  batch_category: string | null;
  condition: InvItemCondition;
  // null = unknown/never recorded — distinct from false ("known not donated").
  // See feedback from the 2026-08 historical-accuracy pass: most legacy
  // register items never said either way and shouldn't be guessed at.
  is_donated: boolean | null;
  quantity: number;
  unit_cost: number;
  cost_source: InvCostSource;
  status: InvItemStatus;
  acquired_date: string | null;
  removed_date: string | null;
  notes: string | null;
  benton_schedule: InvBentonSchedule;
  filing_status: InvFilingStatus;
  filed_as: string | null;
  who_has_it: string | null;
  review_flag: string | null;
  // Working field for the 2026 line-by-line spreadsheet reconciliation pass —
  // "have I personally checked this line against the original spreadsheet,"
  // not a statement about the item itself. Separate from review_flag (an
  // ongoing "look at me in January" flag) on purpose.
  reconciled: boolean;
  created_at: string;
  updated_at: string;
  sub_location?: InvSubLocation;
}

export interface InvConsumablesSnapshot {
  id: string;
  year: number;
  category: string;
  amount: number;
  notes: string | null;
  updated_at: string;
  updated_by: string | null;
}

export interface InvMonthlySubmission {
  id: string;
  location_id: string;
  period_month: number;
  period_year: number;
  submitted_by: string | null;
  submitted_at: string | null;
  status: InvSubStatus;
  nothing_came_in: boolean;
  nothing_left: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  location?: InvLocation;
  submitter?: { id: string; full_name: string };
  additions?: InvAddition[];
  removals?: InvRemoval[];
  comments?: InvComment[];
}

export interface InvAddition {
  id: string;
  submission_id: string;
  description: string;
  serial_number: string | null;
  is_batch: boolean;
  batch_category: string | null;
  condition: InvItemCondition;
  is_donated: boolean;
  quantity: number;
  cost: number;
  cost_basis: InvCostBasis;
  cost_source: InvCostSource;
  sub_location_id: string | null;
  notes: string | null;
  ops_edited: boolean;
  inv_item_id: string | null;
  created_at: string;
  updated_at: string;
  sub_location?: InvSubLocation;
  created_by?: string | null;
  added_by?: { id: string; full_name: string } | null;
  edited_by?: string | null;
  edited_at?: string | null;
  edited_by_profile?: { id: string; full_name: string } | null;
}

/** "Added by [name] · Nov 14 · Edited by [name] · Nov 15" for an
 *  addition/removal. Either half is left out when it wasn't recorded
 *  (entries from before migration 0228 have neither). */
export function addedByLabel(entry: {
  created_at: string;
  added_by?: { full_name: string } | null;
  edited_at?: string | null;
  edited_by_profile?: { full_name: string } | null;
}): string | null {
  const short = (d: string) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const parts: string[] = [];
  const adder = entry.added_by?.full_name?.split(' ')[0];
  if (adder) parts.push(`Added by ${adder} · ${short(entry.created_at)}`);
  const editor = entry.edited_by_profile?.full_name?.split(' ')[0];
  if (editor && entry.edited_at) parts.push(`Edited by ${editor} · ${short(entry.edited_at)}`);
  return parts.length ? parts.join(' · ') : null;
}

export interface InvRemoval {
  id: string;
  submission_id: string;
  inv_item_id: string | null;
  description: string;
  serial_number: string | null;
  quantity_removed: number;
  how_it_left: InvExitMethod;
  notes: string | null;
  ops_edited: boolean;
  created_at: string;
  updated_at: string;
  item?: Pick<InvItem, 'id' | 'description' | 'quantity' | 'unit_cost' | 'serial_number'>;
  created_by?: string | null;
  added_by?: { id: string; full_name: string } | null;
  edited_by?: string | null;
  edited_at?: string | null;
  edited_by_profile?: { id: string; full_name: string } | null;
}

export interface InvComment {
  id: string;
  submission_id: string;
  addition_id: string | null;
  removal_id: string | null;
  author_id: string;
  body: string;
  created_at: string;
  author?: { id: string; full_name: string };
}

// ── Display helpers ───────────────────────────────────────────────────────

export function monthName(month: number): string {
  return new Date(2000, month - 1, 1).toLocaleString('default', { month: 'long' });
}

export function formatCost(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

export function displayAdditionCost(entry: Pick<InvAddition, 'cost' | 'cost_basis' | 'quantity'>): string {
  if (entry.cost_basis === 'per_item' && entry.quantity > 1)
    return `${formatCost(entry.cost)} × ${entry.quantity} = ${formatCost(entry.cost * entry.quantity)}`;
  if (entry.cost_basis === 'total' && entry.quantity > 1)
    return `${formatCost(entry.cost)} total (${entry.quantity} items)`;
  return formatCost(entry.cost);
}

// ── Which month's sheet is open ───────────────────────────────────────────
// Rule (the Operations Manager, 2026-12-02): each location has one open sheet at a time,
// the oldest month that hasn't been submitted. The next month doesn't open
// until that one is in. If November is still a draft (or never started) on
// Dec 10, the sheet is November's, and December opens once November is
// submitted. Sheets often come in around the turn of the month; this stops
// November's items landing on December's sheet, and keeps the unsubmitted
// month in front of the person until it's done.

/** First month inventory sheets were owed (the staff rollout). */
export const SHEETS_START_DEFAULT = '2026-11-01';

export interface SheetPeriod {
  month: number;
  year: number;
  /** True when this is an earlier month than today's. */
  overdue: boolean;
}

export function openSheetPeriod(
  loc: Pick<InvLocation, 'id' | 'sheets_start'>,
  submissions: Pick<InvMonthlySubmission, 'location_id' | 'period_month' | 'period_year' | 'status'>[],
  now: Date = new Date(),
): SheetPeriod {
  const curY = now.getFullYear();
  const curM = now.getMonth() + 1;
  const [sy, sm] = (loc.sheets_start || SHEETS_START_DEFAULT).split('-').map(Number);
  // Months encoded as year*12 + (month-1) so they count up in order.
  const key = (y: number, m: number) => y * 12 + (m - 1);
  const done = new Set(
    submissions
      .filter((s) => s.location_id === loc.id && (s.status === 'submitted' || s.status === 'approved'))
      .map((s) => key(s.period_year, s.period_month)),
  );
  for (let k = key(sy, sm); k < key(curY, curM); k++) {
    if (!done.has(k)) return { year: Math.floor(k / 12), month: (k % 12) + 1, overdue: true };
  }
  return { month: curM, year: curY, overdue: false };
}

// ── Validation helpers ────────────────────────────────────────────────────

export function isSectionAResolved(
  sub: Pick<InvMonthlySubmission, 'nothing_came_in' | 'additions'>,
): boolean {
  return sub.nothing_came_in || (sub.additions ?? []).length > 0;
}

export function isSectionBResolved(
  sub: Pick<InvMonthlySubmission, 'nothing_left' | 'removals'>,
): boolean {
  return sub.nothing_left || (sub.removals ?? []).length > 0;
}

export function canSubmitForReview(
  sub: Pick<InvMonthlySubmission, 'nothing_came_in' | 'nothing_left' | 'additions' | 'removals'>,
): boolean {
  return isSectionAResolved(sub) && isSectionBResolved(sub);
}

// ── House Flip types ──────────────────────────────────────────────────────

export type InvFlipStatus =
  | 'walkthrough'
  | 'leave_behinds'
  | 'pending_shelly'
  | 'purchasing'
  | 'new_items'
  | 'follow_up'
  | 'submitted';

/** 'guided' = the step-by-step flow; 'quick' = one phone screen for when
 *  you're on site right before move-in (migration 0244). */
export type InvFlipMode = 'guided' | 'quick';

export const FLIP_STATUS_LABELS: Record<InvFlipStatus, string> = {
  walkthrough:    'Walkthrough in progress',
  leave_behinds:  'Logging leave-behinds',
  pending_shelly: 'Awaiting supervisor approval',
  purchasing:     'Purchasing',
  new_items:      'Logging new items',
  follow_up:      'Done on site — follow-ups',
  submitted:      'Complete',
};

/** Status label, with Quick Flips in progress shown as such. */
export function flipStatusLabel(flip: Pick<InvHouseFlip, 'status' | 'mode'>): string {
  if (flip.mode === 'quick' && flip.status === 'walkthrough') return 'Quick flip in progress';
  return FLIP_STATUS_LABELS[flip.status] ?? flip.status;
}

export interface InvHouseFlip {
  id: string;
  location_id: string;
  initiated_by: string;
  status: InvFlipStatus;
  /** Missing until migration 0244 runs — treat undefined as 'guided'. */
  mode?: InvFlipMode;
  shelly_approved_by: string | null;
  shelly_approved_at: string | null;
  shelly_notes: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  location?: InvLocation;
  initiator?: { id: string; full_name: string };
}

export interface InvFlipItemCheck {
  id: string;
  flip_id: string;
  item_id: string;
  checked_present: boolean;
  confirmed_missing: boolean;
  /** 0244: tapped "Not here" / not seen — an open question until answered. */
  not_here?: boolean;
  /** 0244: answered "moved" — the location it went to. */
  moved_to_location_id?: string | null;
  resolved_by?: string | null;
  resolved_at?: string | null;
  notes: string | null;
  created_at: string;
  item?: InvItem;
}

/** A register item nobody has confirmed yet: "did this move or leave?" */
export function isOpenQuestion(c: InvFlipItemCheck): boolean {
  return !!c.not_here && !c.checked_present && !c.confirmed_missing && !c.moved_to_location_id;
}

/** Which details a flip item still needs before the register can be updated. */
export function missingNewItemDetails(ni: InvFlipNewItem): string[] {
  const out: string[] = [];
  if (ni.condition == null)  out.push('new/used');
  if (ni.is_donated == null) out.push('purchased/donated');
  if (ni.cost == null)       out.push('cost');
  return out;
}

export interface InvFlipLeaveBehind {
  id: string;
  flip_id: string;
  description: string;
  condition: string;
  estimated_value: number | null;
  sub_location_id: string | null;
  keeping: boolean;
  notes: string | null;
  created_at: string;
  sub_location?: InvSubLocation;
}

export interface InvFlipNewItem {
  id: string;
  flip_id: string;
  description: string;
  serial_number: string | null;
  is_batch: boolean;
  batch_category: string | null;
  /** null = not filled in yet (allowed since 0244 — only the name is required). */
  condition: string | null;
  is_donated: boolean | null;
  quantity: number;
  cost: number | null;
  cost_basis: InvCostBasis;
  cost_source: InvCostSource;
  sub_location_id: string | null;
  notes: string | null;
  inv_item_id: string | null;
  created_at: string;
  sub_location?: InvSubLocation;
}

// ── House flip flags (migration 0245) ─────────────────────────────────────

/** "This home needs a flip" — raised by a move-out (LCP or Twin Oaks) or by
 *  hand. Creates a task for the House flip lead; closes when the flip is done. */
export interface InvFlipFlag {
  id: string;
  location_id: string;
  source: 'lcp_move_out' | 'toc_move_out' | 'manual';
  reason: string;
  move_out_date: string | null;
  created_at: string;
  closed_at: string | null;
}

export interface InvSettings {
  house_flip_lead_id: string | null;
}
