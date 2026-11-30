import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// LCP intake: creates a family's intake packets in SignWell from the
// templates listed in lcp_intake_packets (design session 2026-11-30).
//
// Called by LCP staff from the family's "Forms & Consent" tab after they
// confirm the participant's name + email. The portal never writes document
// text: everything legal lives in the SignWell templates. This only says
// "send template X to this person, then to the countersigner".
//
// Safety rails:
// - A row is claimed in lcp_intake_documents BEFORE calling SignWell. The
//   partial unique index (0238) means a double-click or a second staff member
//   gets "already sent", not a duplicate packet.
// - Any failure marks the row 'failed' with SignWell's own error, which frees
//   the slot so "Try again" works. Nothing is ever left silently half-done.
// - SIGNWELL_TEST_MODE defaults to ON. Real (billable, legally binding) packets
//   only go out once someone deliberately sets it to "false".
//
// Secrets: SIGNWELL_API_KEY, SIGNWELL_TEST_MODE ("false" for live).

const SIGNWELL_API = 'https://www.signwell.com/api/v1';
const STALE_SENDING_MS = 3 * 60 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const handled = await handle(req);
  const headers = new Headers(handled.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  headers.set('Content-Type', 'application/json');
  return new Response(handled.body, { status: handled.status, headers });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function signwellError(status: number, body: any): string {
  const detail =
    (body && (body.message || body.error || (body.errors && JSON.stringify(body.errors)))) || '';
  return `SignWell didn't accept the request (${status})${detail ? `: ${String(detail).slice(0, 300)}` : '.'}`;
}

interface PacketResult {
  packetKey: string;
  label: string;
  ok: boolean;
  alreadySent?: boolean;
  error?: string;
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData, error: authErr } = await supabase.auth.getUser(jwt);
  if (authErr || !userData?.user) return json({ error: 'Not authenticated' }, 401);
  const userId = userData.user.id;

  const { data: me } = await supabase.from('profiles').select('role, lcp_role').eq('id', userId).maybeSingle();
  const allowed = me?.role === 'admin' || me?.lcp_role === 'full' || me?.lcp_role === 'extended';
  if (!allowed) return json({ error: 'Only LCP staff can send intake forms.' }, 403);

  const { familyId, packetKeys } = (await req.json().catch(() => ({}))) as { familyId?: string; packetKeys?: string[] };
  if (!familyId) return json({ error: 'Missing familyId' }, 400);

  const apiKey = Deno.env.get('SIGNWELL_API_KEY');
  if (!apiKey) {
    return json({ error: "SignWell isn't connected to the portal yet (no API key). Use the backup links for now." });
  }
  const testMode = (Deno.env.get('SIGNWELL_TEST_MODE') ?? 'true').toLowerCase() !== 'false';

  const { data: family } = await supabase
    .from('families').select('id, display_name, login_email').eq('id', familyId).maybeSingle();
  if (!family) return json({ error: 'Family not found' }, 404);
  const email = (family.login_email ?? '').trim();
  if (!email || !email.includes('@')) {
    return json({ error: "This family has no login email on file. Add it in General Info first." });
  }
  const { data: adult } = await supabase
    .from('household_adults').select('full_name').eq('family_id', familyId)
    .order('created_at', { ascending: true }).limit(1).maybeSingle();
  const participantName = (adult?.full_name ?? family.display_name ?? '').trim() || email;

  const { data: packetsRaw, error: pErr } = await supabase
    .from('lcp_intake_packets').select('*').eq('active', true).order('sort_order');
  if (pErr) return json({ error: `Could not load intake packets: ${pErr.message}` }, 500);
  const packets = (packetsRaw ?? []).filter((p) => !packetKeys || packetKeys.includes(p.key));
  if (packets.length === 0) return json({ error: 'No intake packets to send.' }, 400);

  const results: PacketResult[] = [];

  for (const packet of packets) {
    const base = { packetKey: packet.key as string, label: packet.label as string };

    if (!packet.signwell_template_id) {
      results.push({ ...base, ok: false, error: `${packet.label} isn't connected to a SignWell template yet. An admin adds it in Staff Admin → LCP Portal.` });
      continue;
    }

    // A send that crashed mid-way would otherwise block this packet forever.
    await supabase.from('lcp_intake_documents')
      .update({ status: 'failed', last_error: "The last send didn't finish.", updated_at: new Date().toISOString() })
      .eq('family_id', familyId).eq('packet_key', packet.key).eq('status', 'sending')
      .lt('created_at', new Date(Date.now() - STALE_SENDING_MS).toISOString());

    // Claim the slot first (see header comment).
    const { data: row, error: insErr } = await supabase
      .from('lcp_intake_documents')
      .insert({ family_id: familyId, packet_key: packet.key, status: 'sending', test_mode: testMode, sent_by: userId })
      .select('id').single();
    if (insErr || !row) {
      if (insErr?.code === '23505') {
        results.push({ ...base, ok: false, alreadySent: true, error: `${packet.label} was already sent to this family.` });
      } else {
        results.push({ ...base, ok: false, error: `Could not record the send: ${insErr?.message ?? 'unknown error'}` });
      }
      continue;
    }

    try {
      const recipients: Record<string, string>[] = [
        { id: '1', placeholder_name: 'Participant', name: participantName, email },
      ];
      if (packet.countersigner_label && packet.countersigner_email) {
        recipients.push({
          id: '2',
          placeholder_name: packet.countersigner_label,
          name: packet.countersigner_label,
          email: packet.countersigner_email,
        });
      }

      const res = await fetch(`${SIGNWELL_API}/document_templates/documents`, {
        method: 'POST',
        headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          test_mode: testMode,
          template_id: packet.signwell_template_id,
          name: `${packet.label} — ${participantName}`,
          recipients,
          apply_signing_order: true,
          reminders: true,
          metadata: { family_id: familyId, packet_key: packet.key, intake_document_id: row.id },
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.id) throw new Error(signwellError(res.status, body));

      await supabase.from('lcp_intake_documents').update({
        signwell_document_id: String(body.id),
        status: 'waiting_participant',
        sent_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq('id', row.id);

      results.push({ ...base, ok: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await supabase.from('lcp_intake_documents')
        .update({ status: 'failed', last_error: msg, updated_at: new Date().toISOString() })
        .eq('id', row.id);
      results.push({ ...base, ok: false, error: msg });
    }
  }

  return json({ results, testMode });
}
