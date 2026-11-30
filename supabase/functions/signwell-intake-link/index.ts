import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// LCP intake: returns the participant's SignWell signing link for one packet.
// Used by "Sign in person" (staff laptop) and "Start" (participant portal Home).
// The link opens the real SignWell signing page; nothing is marked signed here.
// Status only changes when SignWell reports it (signwell-intake-webhook).
//
// Who may ask: LCP staff / admins, or the participant whose family it is.
// The link is never stored in the database (anyone holding it could sign as
// her), it's fetched fresh from SignWell each time.
//
// Secret: SIGNWELL_API_KEY.

const SIGNWELL_API = 'https://www.signwell.com/api/v1';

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

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData, error: authErr } = await supabase.auth.getUser(jwt);
  if (authErr || !userData?.user) return json({ error: 'Not authenticated' }, 401);
  const userId = userData.user.id;

  const { intakeDocumentId } = (await req.json().catch(() => ({}))) as { intakeDocumentId?: string };
  if (!intakeDocumentId) return json({ error: 'Missing intakeDocumentId' }, 400);

  const { data: doc } = await supabase
    .from('lcp_intake_documents')
    .select('id, family_id, status, signwell_document_id')
    .eq('id', intakeDocumentId).maybeSingle();
  if (!doc) return json({ error: 'Intake form not found' }, 404);

  const [{ data: me }, { data: ownFamily }] = await Promise.all([
    supabase.from('profiles').select('role, lcp_role').eq('id', userId).maybeSingle(),
    supabase.from('families').select('id').eq('auth_id', userId).maybeSingle(),
  ]);
  const isStaff = me?.role === 'admin' || me?.lcp_role === 'full' || me?.lcp_role === 'extended';
  const isOwner = ownFamily?.id === doc.family_id;
  if (!isStaff && !isOwner) return json({ error: "You don't have access to this form." }, 403);

  if (doc.status !== 'waiting_participant' || !doc.signwell_document_id) {
    return json({ error: 'This form is not waiting on the participant right now.' });
  }

  const apiKey = Deno.env.get('SIGNWELL_API_KEY');
  if (!apiKey) return json({ error: "SignWell isn't connected to the portal yet. Use the backup links." });

  const res = await fetch(`${SIGNWELL_API}/documents/${encodeURIComponent(doc.signwell_document_id)}`, {
    headers: { 'X-Api-Key': apiKey },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    return json({ error: `SignWell didn't return the form (${res.status}). Use the email from SignWell or the backup link.` });
  }

  // deno-lint-ignore no-explicit-any
  const recipients: any[] = Array.isArray(body.recipients) ? body.recipients : [];
  const participant =
    recipients.find((r) => r.placeholder_name === 'Participant') ??
    recipients.find((r) => String(r.id) === '1') ??
    recipients[0];
  const url = participant?.embedded_signing_url || participant?.signing_url;
  if (!url) {
    return json({ error: "SignWell didn't include a signing link. Use the email from SignWell or the backup link." });
  }
  return json({ url });
}
