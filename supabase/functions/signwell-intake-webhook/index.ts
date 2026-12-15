import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// LCP intake: SignWell -> portal status updates (design session 2026-11-30).
// Inbound webhook from SignWell, NOT a signed-in user: the Workspace Admin must turn OFF
// "Enforce JWT Verification" for this function (same as givebutter-webhook).
//
// Authenticity: SignWell sends event.hash = hex HMAC-SHA256 of
// "<event.type>@<event.time>", keyed with the webhook's own ID (returned when
// the webhook is registered). Documented at
// developers.signwell.com/reference/event-hash-verification.
//
// SignWell posts events for EVERY document in the account (volunteer forms,
// Template Link docs, tests...). Anything that isn't one of our intake rows is
// acknowledged and ignored.
//
// Secret: SIGNWELL_WEBHOOK_ID.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

async function hmacHex(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const DONE = new Set(['completed', 'signed_backup']);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  const webhookId = Deno.env.get('SIGNWELL_WEBHOOK_ID');
  if (!webhookId) return json({ error: 'SIGNWELL_WEBHOOK_ID is not set' }, 500);

  // deno-lint-ignore no-explicit-any
  const payload: any = await req.json().catch(() => null);
  const event = payload?.event;
  if (!event?.type || event.time === undefined || !event.hash) return json({ error: 'Malformed event' }, 400);

  const expected = await hmacHex(webhookId, `${event.type}@${event.time}`);
  if (!safeEqual(expected, String(event.hash))) return json({ error: 'Invalid hash' }, 401);

  const doc = payload?.data?.object;
  const signwellId = doc?.id ? String(doc.id) : null;
  if (!signwellId || !String(event.type).startsWith('document_')) return json({ ok: true, ignored: true });

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: row } = await supabase
    .from('lcp_intake_documents')
    .select('id, status, packet_key')
    .eq('signwell_document_id', signwellId).maybeSingle();
  if (!row) {
    // Not an LCP intake form. If it's a finished volunteer form (General
    // Volunteer Agreement, Confidentiality, waiver...), check it off on the
    // volunteer's record (migration 0263). Anything else is ignored.
    if (event.type === 'document_completed') {
      // deno-lint-ignore no-explicit-any
      const recipients: any[] = Array.isArray(doc.recipients) ? doc.recipients : [];
      const emails = [...new Set(recipients.map((r) => String(r?.email ?? '').trim().toLowerCase()).filter(Boolean))];
      const templateIds = [
        ...(Array.isArray(doc.template_ids) ? doc.template_ids : []),
        // deno-lint-ignore no-explicit-any
        ...(Array.isArray(doc.templates) ? doc.templates.map((t: any) => t?.id) : []),
        doc.template_id,
        doc.copied_from_template_id,
      ].filter(Boolean).map(String);
      const { data: outcome, error: volErr } = await supabase.rpc('volunteer_signwell_signed', {
        p_document_id: signwellId,
        p_document_name: doc.name ? String(doc.name) : null,
        p_template_ids: templateIds,
        p_emails: emails,
      });
      // Before 0263 runs the function doesn't exist: acknowledge so SignWell doesn't retry forever.
      if (volErr) return json({ ok: true, ignored: true, volunteer_error: volErr.message });
      return json({ ok: true, volunteer: outcome });
    }
    return json({ ok: true, ignored: true });
  }

  const now = new Date().toISOString();
  // deno-lint-ignore no-explicit-any
  const patch: Record<string, any> = { last_event: event.type, last_event_at: now, updated_at: now };

  // Events can arrive out of order: never move a finished packet backwards.
  if (!DONE.has(row.status)) {
    switch (event.type) {
      case 'document_signed': {
        // deno-lint-ignore no-explicit-any
        const recipients: any[] = Array.isArray(doc.recipients) ? doc.recipients : [];
        const participant = recipients.find((r) => r.placeholder_name === 'Participant') ?? recipients.find((r) => String(r.id) === '1');
        const signerEmail = String(event.related_signer?.email ?? '').toLowerCase();
        const isParticipant = !participant || String(participant.email ?? '').toLowerCase() === signerEmail;
        if (isParticipant && row.status === 'waiting_participant') {
          patch.participant_signed_at = now;
          const { data: packet } = await supabase
            .from('lcp_intake_packets').select('countersigner_label').eq('key', row.packet_key).maybeSingle();
          if (packet?.countersigner_label) patch.status = 'waiting_countersigner';
        }
        break;
      }
      case 'document_completed':
        patch.status = 'completed';
        patch.completed_at = now;
        patch.last_error = null;
        break;
      case 'document_declined':
        patch.status = 'declined';
        patch.last_error = `Declined in SignWell${event.related_signer?.name ? ` by ${event.related_signer.name}` : ''}.`;
        break;
      case 'document_canceled':
      case 'document_expired':
        patch.status = 'canceled';
        patch.last_error = event.type === 'document_expired' ? 'The SignWell form expired before it was signed.' : 'The SignWell form was canceled.';
        break;
      case 'document_bounced':
        patch.status = 'failed';
        patch.last_error = "SignWell couldn't deliver the email. Check the participant's email address, then send again or use the backup links.";
        break;
      case 'document_error':
        patch.status = 'failed';
        patch.last_error = 'SignWell reported an error with this form.';
        break;
    }
  }

  const { error } = await supabase.from('lcp_intake_documents').update(patch).eq('id', row.id);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true });
});
