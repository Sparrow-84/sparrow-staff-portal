import { supabase } from './supabase';

// LCP intake forms via SignWell + participant-portal visibility switches.
// Schema: migration 0238_lcp_intake_signwell.sql. Edge functions:
// signwell-intake-send / signwell-intake-link / signwell-intake-webhook.
// Every fetch degrades to "nothing yet" if 0238 hasn't been applied, so the
// LCP room keeps working before the Workspace Admin runs it.

export type IntakeStatus =
  | 'sending'
  | 'waiting_participant'
  | 'waiting_countersigner'
  | 'completed'
  | 'signed_backup'
  | 'declined'
  | 'canceled'
  | 'failed';

export interface IntakePacket {
  key: string;
  label: string;
  participant_label: string;
  description: string | null;
  signwell_template_id: string | null;
  backup_link_url: string | null;
  countersigner_label: string | null;
  countersigner_email: string | null;
  sort_order: number;
  active: boolean;
}

export interface IntakeDocument {
  id: string;
  family_id: string;
  packet_key: string;
  status: IntakeStatus;
  signwell_document_id: string | null;
  test_mode: boolean;
  sent_at: string | null;
  participant_signed_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface PortalSection {
  key: string;
  label: string;
  description: string | null;
  visible: boolean;
  sort_order: number;
}

/** Live = counts as "sent" (blocks a second send). */
export const LIVE_STATUSES: IntakeStatus[] = ['sending', 'waiting_participant', 'waiting_countersigner', 'completed', 'signed_backup'];
export const DONE_STATUSES: IntakeStatus[] = ['completed', 'signed_backup'];

export async function fetchIntakePackets(): Promise<IntakePacket[]> {
  const { data, error } = await supabase.from('lcp_intake_packets').select('*').order('sort_order');
  if (error) return [];
  return (data ?? []) as IntakePacket[];
}

export async function fetchFamilyIntakeDocuments(familyId: string): Promise<IntakeDocument[]> {
  const { data, error } = await supabase
    .from('lcp_intake_documents')
    .select('*')
    .eq('family_id', familyId)
    .order('created_at', { ascending: false });
  if (error) return [];
  return (data ?? []) as IntakeDocument[];
}

/**
 * The row that describes a packet's current state for a family: the newest
 * live row if there is one, else the newest row of any kind (so a failure or
 * decline still shows its reason). Real rows win over test-mode rows.
 */
export function currentIntakeDoc(docs: IntakeDocument[], packetKey: string): IntakeDocument | null {
  const forPacket = docs.filter((d) => d.packet_key === packetKey);
  const pick = (list: IntakeDocument[]) =>
    list.find((d) => LIVE_STATUSES.includes(d.status)) ?? list[0] ?? null;
  return pick(forPacket.filter((d) => !d.test_mode)) ?? pick(forPacket.filter((d) => d.test_mode));
}

/** Rows that need staff attention on LCP Home (all families, real sends only). */
export async function fetchIntakeAttention(): Promise<IntakeDocument[]> {
  const { data, error } = await supabase
    .from('lcp_intake_documents')
    .select('*')
    .eq('test_mode', false)
    .order('created_at', { ascending: false });
  if (error) return [];
  const rows = (data ?? []) as IntakeDocument[];
  // Keep only each family+packet's current row, then the ones staff must act on.
  const seen = new Set<string>();
  const current: IntakeDocument[] = [];
  for (const d of rows) {
    const k = `${d.family_id}:${d.packet_key}`;
    if (seen.has(k)) continue;
    const forKey = rows.filter((r) => r.family_id === d.family_id && r.packet_key === d.packet_key);
    const cur = forKey.find((r) => LIVE_STATUSES.includes(r.status)) ?? forKey[0];
    seen.add(k);
    current.push(cur);
  }
  return current.filter((d) => d.status === 'waiting_countersigner' || d.status === 'failed' || d.status === 'declined');
}

async function invokeOrThrow<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // supabase-js hides the function's own message on non-2xx; surface it.
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const b = await ctx.json().catch(() => null);
      if (b?.error) throw new Error(b.error);
    }
    throw new Error(error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export interface SendResult {
  packetKey: string;
  label: string;
  ok: boolean;
  alreadySent?: boolean;
  error?: string;
}

export async function sendIntakeForms(familyId: string, packetKeys: string[]): Promise<{ results: SendResult[]; testMode: boolean }> {
  return invokeOrThrow('signwell-intake-send', { familyId, packetKeys });
}

export async function getIntakeSigningLink(intakeDocumentId: string): Promise<string> {
  const r = await invokeOrThrow<{ url: string }>('signwell-intake-link', { intakeDocumentId });
  return r.url;
}

/** signedOn = the day she actually signed (YYYY-MM-DD). Needs migration 0247;
 *  before it runs, falls back to the old call, which records today. */
export async function markIntakeSignedWithBackup(familyId: string, packetKey: string, signedOn: string): Promise<void> {
  const { error } = await supabase.rpc('mark_lcp_intake_backup_signed', {
    p_family_id: familyId,
    p_packet_key: packetKey,
    p_signed_on: signedOn,
  });
  if (!error) return;
  if (/p_signed_on|could not find the function/i.test(error.message)) {
    const { error: e2 } = await supabase.rpc('mark_lcp_intake_backup_signed', { p_family_id: familyId, p_packet_key: packetKey });
    if (e2) throw new Error(e2.message);
    return;
  }
  throw new Error(error.message);
}

export async function updateIntakePacket(
  key: string,
  patch: Partial<Pick<IntakePacket, 'signwell_template_id' | 'backup_link_url' | 'countersigner_label' | 'countersigner_email'>>,
  userId: string,
): Promise<void> {
  const { error } = await supabase
    .from('lcp_intake_packets')
    .update({ ...patch, updated_at: new Date().toISOString(), updated_by: userId })
    .eq('key', key);
  if (error) throw new Error(error.message);
}

export async function fetchPortalSections(): Promise<PortalSection[]> {
  const { data, error } = await supabase.from('lcp_portal_sections').select('*').order('sort_order');
  if (error) return [];
  return (data ?? []) as PortalSection[];
}

export async function setPortalSectionVisible(key: string, visible: boolean, userId: string): Promise<void> {
  const { error } = await supabase
    .from('lcp_portal_sections')
    .update({ visible, updated_at: new Date().toISOString(), updated_by: userId })
    .eq('key', key);
  if (error) throw new Error(error.message);
}

/**
 * Opens a SignWell signing page in a new tab. The tab is opened synchronously
 * (inside the click) so pop-up blockers allow it, then pointed at the link
 * once the edge function returns it.
 */
export async function openSigningPage(intakeDocumentId: string): Promise<void> {
  const win = window.open('', '_blank');
  try {
    const url = await getIntakeSigningLink(intakeDocumentId);
    if (win) win.location.href = url;
    else window.location.href = url;
  } catch (e) {
    win?.close();
    throw e;
  }
}
