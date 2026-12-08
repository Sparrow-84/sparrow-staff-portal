import { supabase } from './supabase';

// Website approval (migration 0249, decided 2026-12-03). sparrowinc.org shows the copy of each
// published program that the Resident Services room admin approved. When anyone else changes
// what the website would show -- the program, or its organization's name, website or
// addresses in the Directory -- the change waits here until the room admin publishes or undoes it.

/** The approved copy / the live record, in the same raw shape (see rs_service_snapshot). */
export interface WebSnapshot {
  name: string | null;
  /** Migration 0252; missing from copies saved before it. */
  description?: string | null;
  service_type: string | null;
  serves: string[] | null;
  help_phone: string | null;
  hours: string | null;
  how_to_access: string | null;
  website: string | null;
  location_remote: boolean | null;
  location_unknown: boolean | null;
  provider_name: string | null;
  partner_id: string | null;
  partner_name: string | null;
  partner_website: string | null;
  locations: { address_id: string; label: string; street: string | null; city: string | null; is_private: boolean }[];
}

export interface PendingWebChange {
  service_id: string;
  published: WebSnapshot;
  live: WebSnapshot;
  /** Everyone whose change is waiting; null = a system change. */
  changed_by: (string | null)[] | null;
  changed_at: string | null;
}

/** Null until migration 0249 runs (nothing waits before then). */
export async function fetchPendingWebChanges(): Promise<PendingWebChange[] | null> {
  const { data, error } = await supabase.rpc('rs_pending_web_changes');
  if (error) return null;
  return (data ?? []) as PendingWebChange[];
}

export async function publishWebChange(serviceId: string): Promise<void> {
  const { error } = await supabase.rpc('rs_publish_web_change', { p_service: serviceId });
  if (error) throw new Error(error.message);
}

export async function undoWebChange(serviceId: string): Promise<void> {
  const { error } = await supabase.rpc('rs_undo_web_change', { p_service: serviceId });
  if (error) throw new Error(error.message);
}

/** What the website shows, field by field, in plain words -- for the old → new list. */
function shown(d: WebSnapshot): [string, string][] {
  const where = d.location_unknown
    ? 'Not shown (location unknown)'
    : [
        ...(d.locations ?? []).map((l) => (l.is_private
          ? `${l.label}: ${l.city ?? ''} · call them for the location`
          : `${l.label}: ${[l.street, l.city].filter(Boolean).join(', ')}`)),
        ...(d.location_remote ? ['Remote'] : []),
      ].join('\n') || 'None';
  return [
    ['Program', d.name ?? ''],
    ['Organization', d.partner_name ?? d.provider_name ?? ''],
    ['Description', d.description ?? ''],
    ['Type', d.service_type ?? ''],
    ['Who it serves', (d.serves ?? []).join(', ')],
    ['Phone people call', d.help_phone ?? ''],
    ['Hours', d.hours ?? ''],
    ['First steps', d.how_to_access ?? ''],
    ['Website', d.website ?? d.partner_website ?? ''],
    ['Where people go', where],
  ];
}

/** Only the fields that differ between the website and the live record. */
export function webDiff(c: PendingWebChange): { field: string; was: string; now: string }[] {
  const before = shown(c.published);
  const after = new Map(shown(c.live));
  return before
    .filter(([field, was]) => after.get(field) !== was)
    .map(([field, was]) => ({ field, was, now: after.get(field) ?? '' }));
}
