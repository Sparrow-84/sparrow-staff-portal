import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Phone notification for a new volunteer or LCP family message (migration 0264).
// Called by whoever just sent the message, with { kind, messageId }. The function
// looks the message up itself, checks the caller really sent it, and works out the
// recipients server-side, so nobody can use it to push arbitrary text.
//
//   volunteer → staff : the program's volunteer lead(s) + fill-ins (staff OneSignal app)
//   staff → volunteer : the volunteer (volunteer OneSignal app, if set up)
//   family → staff    : active LCP department staff (staff OneSignal app)
//   staff → family    : the family (LCP OneSignal app)
//
// Secrets: ONESIGNAL_APP_ID / ONESIGNAL_API_KEY (staff), ONESIGNAL_LCP_APP_ID /
// ONESIGNAL_LCP_API_KEY (families), and optional ONESIGNAL_VOLUNTEER_APP_ID /
// ONESIGNAL_VOLUNTEER_API_KEY (volunteers; skipped quietly until set).

const ONESIGNAL_API = 'https://api.onesignal.com/notifications?c=push';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const STAFF_URL = 'https://staff.sparrowinc.org/messages';

function preview(m: { body?: string | null; voice_url?: string | null; image_url?: string | null }): string {
  if (m.voice_url) return 'Voice message';
  if (m.image_url) return 'Photo';
  const b = String(m.body ?? '');
  return b.length > 90 ? `${b.slice(0, 90)}…` : b;
}

async function push(appIdVar: string, keyVar: string, externalIds: string[], title: string, body: string, url?: string) {
  const appId = Deno.env.get(appIdVar);
  const apiKey = Deno.env.get(keyVar);
  if (!appId || !apiKey || externalIds.length === 0) return { sent: 0, reason: !appId || !apiKey ? 'not configured' : 'no recipients' };
  const payload: Record<string, unknown> = {
    app_id: appId, target_channel: 'push', include_aliases: { external_id: externalIds },
    headings: { en: title }, contents: { en: body },
  };
  if (url) payload.web_url = url;
  const res = await fetch(ONESIGNAL_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Key ${apiKey}` },
    body: JSON.stringify(payload),
  });
  return await res.json().catch(() => ({ status: res.status }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData, error: authErr } = await supabase.auth.getUser(jwt);
  if (authErr || !userData?.user) return json({ error: 'Not authenticated' }, 401);
  const caller = userData.user.id;

  const { kind, messageId } = await req.json().catch(() => ({})) as { kind?: string; messageId?: string };
  if (!messageId || (kind !== 'volunteer' && kind !== 'lcp_family')) return json({ error: 'Missing kind or messageId' }, 400);

  // Only fresh messages (stops replays of old ones).
  const tooOld = (iso: string) => Date.now() - new Date(iso).getTime() > 5 * 60_000;

  if (kind === 'volunteer') {
    const { data: m } = await supabase.from('volunteer_messages')
      .select('id, partner_id, program_key, sender_kind, sender_id, body, voice_url, image_url, created_at')
      .eq('id', messageId).maybeSingle();
    if (!m || tooOld(m.created_at)) return json({ sent: 0 });
    const { data: vol } = await supabase.from('volunteers').select('auth_id').eq('partner_id', m.partner_id).maybeSingle();
    const { data: partner } = await supabase.from('partners').select('name').eq('id', m.partner_id).maybeSingle();

    if (m.sender_kind === 'volunteer') {
      if (!vol?.auth_id || vol.auth_id !== caller) return json({ error: 'Not your message' }, 403);
      const { data: leads } = await supabase.rpc('volunteer_program_leads', { p_program: m.program_key });
      const ids = (leads ?? []) as string[];
      const { data: on } = ids.length
        ? await supabase.from('profiles').select('id').in('id', ids).eq('active', true).eq('push_enabled', true)
        : { data: [] };
      return json(await push('ONESIGNAL_APP_ID', 'ONESIGNAL_API_KEY', (on ?? []).map((p: { id: string }) => p.id),
        `${partner?.name ?? 'A volunteer'} (volunteer)`, preview(m), STAFF_URL));
    }
    if (m.sender_id !== caller) return json({ error: 'Not your message' }, 403);
    if (!vol?.auth_id) return json({ sent: 0, reason: 'volunteer has no app account yet' });
    return json(await push('ONESIGNAL_VOLUNTEER_APP_ID', 'ONESIGNAL_VOLUNTEER_API_KEY', [vol.auth_id],
      'New message from Sparrow', preview(m)));
  }

  // LCP family messages
  const { data: m } = await supabase.from('lcp_messages')
    .select('id, family_id, sender_kind, sender_id, body, voice_url, image_url, created_at')
    .eq('id', messageId).maybeSingle();
  if (!m || tooOld(m.created_at)) return json({ sent: 0 });
  const { data: fam } = await supabase.from('families').select('id, auth_id, display_name').eq('id', m.family_id).maybeSingle();
  if (m.sender_kind === 'family') {
    if (!fam?.auth_id || fam.auth_id !== caller) return json({ error: 'Not your message' }, 403);
    const { data: on } = await supabase.from('profiles').select('id')
      .eq('department', 'lcp').eq('active', true).eq('push_enabled', true);
    return json(await push('ONESIGNAL_APP_ID', 'ONESIGNAL_API_KEY', (on ?? []).map((p: { id: string }) => p.id),
      `${fam.display_name ?? 'An LCP family'} (LCP family)`, preview(m), STAFF_URL));
  }
  if (m.sender_id !== caller) return json({ error: 'Not your message' }, 403);
  // The LCP portal signs families in to OneSignal with their family id.
  return json(await push('ONESIGNAL_LCP_APP_ID', 'ONESIGNAL_LCP_API_KEY', [m.family_id], 'New message from Sparrow', preview(m)));
});
