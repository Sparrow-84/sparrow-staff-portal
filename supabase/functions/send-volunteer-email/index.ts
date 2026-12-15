import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SignJWT, importPKCS8 } from 'https://esm.sh/jose@5';

// Sends a volunteer email from the clicking staff member's own @sparrowinc.org Gmail
// (same Google Workspace domain-wide delegation as send-external-invite, so it carries
// their real signature, lands in their Sent folder, and replies come back to them).
//
// Kinds:
//   app_invite — "here's your volunteer app, create your password with this email"
//   reminder   — paperwork expiring/expired (Send reminder on the Volunteers tab)
//
// Only Partnerships (or admins) can send. Each send is logged on the volunteer's history;
// reminders also stamp volunteer_items.reminder_sent_at/by.
// Secrets: GOOGLE_SERVICE_ACCOUNT_JSON (already set for send-external-invite).

const LOGO_URL = 'https://staff.sparrowinc.org/brand/logo-primary-circle-green.png';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function encodeHeader(s: string): string {
  if (/^[\x20-\x7E]*$/.test(s)) return s;
  const bytes = new TextEncoder().encode(s);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function htmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getDelegatedAccessToken(
  serviceAccount: { client_email: string; private_key: string },
  impersonateEmail: string,
  scopes: string[],
): Promise<string> {
  const privateKey = await importPKCS8(serviceAccount.private_key, 'RS256');
  const assertion = await new SignJWT({ scope: scopes.join(' ') })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(serviceAccount.client_email)
    .setSubject(impersonateEmail)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(`Google token exchange failed: ${JSON.stringify(json)}`);
  return json.access_token as string;
}

function wrapHtml(paragraphs: string[], button: { label: string; url: string } | null, signatureHtml: string | null): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#1A1A1A">${p}</p>`).join('');
  const btn = button
    ? `<p style="margin:6px 0 20px"><a href="${htmlEscape(button.url)}" style="display:inline-block;background:#1E4D30;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:10px">${htmlEscape(button.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#ffffff">
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:Arial,Helvetica,sans-serif">
<img src="${LOGO_URL}" alt="Sparrow" width="44" height="44" style="display:block;margin:0 0 18px">
${body}${btn}
${signatureHtml ? `<div style="margin-top:18px">${signatureHtml}</div>` : ''}
</div></body></html>`;
}

function fmtDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const handled = await handle(req);
  const headers = new Headers(handled.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  headers.set('Content-Type', 'application/json');
  return new Response(handled.body, { status: handled.status, headers });
});

const fail = (error: string, status = 400) => new Response(JSON.stringify({ error }), { status });

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return fail('Method Not Allowed', 405);
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData, error: authErr } = await supabase.auth.getUser(jwt);
  if (authErr || !userData?.user) return fail('Not authenticated', 401);
  const senderId = userData.user.id;

  const { data: sender } = await supabase
    .from('profiles').select('id, full_name, email, role, department, partnerships_access, active').eq('id', senderId).single();
  if (!sender?.email || !sender.active) return fail('Your staff profile has no email on file', 400);
  if (!(sender.role === 'admin' || sender.department === 'partnerships' || sender.partnerships_access)) {
    return fail('Only Partnerships can email volunteers from here', 403);
  }

  const { partnerId, kind, requirementKey, appUrl } = await req.json() as {
    partnerId: string; kind: 'app_invite' | 'reminder'; requirementKey?: string; appUrl?: string;
  };
  if (!partnerId || (kind !== 'app_invite' && kind !== 'reminder')) return fail('Missing partnerId or kind');

  const { data: partner } = await supabase.from('partners').select('id, name, first_name, email').eq('id', partnerId).single();
  if (!partner?.email) return fail('This volunteer has no email address in the Directory');
  const firstName = partner.first_name || String(partner.name).split(' ')[0];

  let subject: string;
  let paragraphs: string[];
  let button: { label: string; url: string } | null = null;
  let logText: string;

  if (kind === 'app_invite') {
    if (!appUrl || !/^https:\/\//.test(appUrl)) return fail('The volunteer app link isn\'t set yet');
    subject = 'Your Sparrow volunteer app';
    paragraphs = [
      `Hi ${htmlEscape(firstName)},`,
      'Thank you for volunteering with Sparrow! We have a simple app where you can see your schedule, sign up for open spots, log your hours, and keep your paperwork up to date.',
      `To get started, open the link below and choose <b>"Create your password"</b>. Use this email address: <b>${htmlEscape(partner.email)}</b>.`,
      'Tip: on your phone, add it to your home screen so it opens like an app.',
    ];
    button = { label: 'Open the volunteer app', url: appUrl };
    logText = 'Volunteer app invite emailed';
  } else {
    if (!requirementKey) return fail('Missing requirementKey');
    const [{ data: item }, { data: reqRow }] = await Promise.all([
      supabase.from('volunteer_items').select('expires_on').eq('partner_id', partnerId).eq('requirement_key', requirementKey).maybeSingle(),
      supabase.from('volunteer_requirements').select('label').eq('key', requirementKey).single(),
    ]);
    if (!reqRow) return fail('Unknown paperwork item');
    const label = String(reqRow.label).toLowerCase();
    const expired = item?.expires_on ? new Date(`${item.expires_on}T23:59:59Z`) < new Date() : false;
    subject = `Your ${label} for volunteering with Sparrow`;
    paragraphs = [
      `Hi ${htmlEscape(firstName)},`,
      `Thank you for all you do with Sparrow! Our records show your ${htmlEscape(label)} ${expired ? 'expired on' : 'expires on'} ${item?.expires_on ? fmtDate(item.expires_on) : 'soon'}.`,
      appUrl
        ? 'When you get a chance, you can upload the new one in the volunteer app (Paperwork), or just reply to this email with a photo.'
        : 'When you get a chance, could you reply to this email with a photo of the new one?',
      'Thank you so much!',
    ];
    if (appUrl) button = { label: 'Open the volunteer app', url: appUrl };
    logText = `Reminder emailed about ${reqRow.label}`;
  }

  const saJson = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (!saJson) return fail('Email sending isn\'t set up yet (GOOGLE_SERVICE_ACCOUNT_JSON missing)', 200);
  let serviceAccount: { client_email: string; private_key: string };
  try { serviceAccount = JSON.parse(saJson); } catch { return fail('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON', 500); }

  let accessToken: string;
  try {
    accessToken = await getDelegatedAccessToken(serviceAccount, sender.email,
      ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.settings.basic']);
  } catch (e) {
    return fail(`Could not send as ${sender.email}: ${e instanceof Error ? e.message : e}`, 500);
  }

  let signatureHtml: string | null = null;
  try {
    const sigRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs', { headers: { Authorization: `Bearer ${accessToken}` } });
    const sigJson = await sigRes.json();
    const primary = (sigJson.sendAs ?? []).find((s: { isPrimary?: boolean }) => s.isPrimary) ?? sigJson.sendAs?.[0];
    signatureHtml = primary?.signature || null;
  } catch { /* send without a signature */ }

  const html = wrapHtml(paragraphs, button, signatureHtml);
  const plain = paragraphs.map((p) => p.replace(/<[^>]+>/g, '')).join('\r\n\r\n') + (button ? `\r\n\r\n${button.url}` : '');
  const alt = `sparrow_alt_${crypto.randomUUID()}`;
  const mime =
    `From: ${encodeHeader(sender.full_name ?? 'Sparrow')} <${sender.email}>\r\n` +
    `To: ${partner.email}\r\n` +
    `Subject: ${encodeHeader(subject)}\r\n` +
    `MIME-Version: 1.0\r\n` +
    `Content-Type: multipart/alternative; boundary="${alt}"\r\n\r\n` +
    `--${alt}\r\nContent-Type: text/plain; charset="UTF-8"\r\n\r\n${plain}\r\n\r\n` +
    `--${alt}\r\nContent-Type: text/html; charset="UTF-8"\r\n\r\n${html}\r\n\r\n` +
    `--${alt}--`;

  const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: base64UrlEncode(new TextEncoder().encode(mime)) }),
  });
  if (!sendRes.ok) return fail(`Gmail send failed: ${await sendRes.text()}`, 502);

  await supabase.from('volunteer_events').insert({ partner_id: partnerId, actor_id: senderId, text: logText });
  if (kind === 'reminder' && requirementKey) {
    await supabase.from('volunteer_items')
      .update({ reminder_sent_at: new Date().toISOString(), reminder_sent_by: senderId })
      .eq('partner_id', partnerId).eq('requirement_key', requirementKey);
  }
  return new Response(JSON.stringify({ sent: true }), { status: 200 });
}
