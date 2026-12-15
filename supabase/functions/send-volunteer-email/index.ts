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

// Same look as the calendar-invite email (send-external-invite): Sparrow wordmark,
// gray eyebrow, Georgia green heading, light green box for the main part, gold-bar
// personal note, a rule, then the sender's own Gmail signature.
interface EmailBox {
  label?: string;
  lines?: string[];
  bullets?: string[];
  items?: { label: string; url: string | null }[];
  button?: { label: string; url: string };
}
interface EmailParts {
  eyebrow: string;
  heading: string;
  greeting: string;
  intro: string[];
  box?: EmailBox | null;
  outro: string[];
  note?: string | null;
  senderName: string;
}

const P = 'font-size:15px;line-height:1.6;color:#1A1A1A;margin:0 0 16px;';
const safeUrl = (u: string | null | undefined) => (u && /^https:\/\//.test(u) ? u : null);
// Plain text in, safe HTML out; *The Sparrow Monthly* becomes the newsletter link.
function para(t: string): string {
  return htmlEscape(t)
    .replace(/The Sparrow Monthly/g, '<a href="https://www.sparrowinc.org/get-involved#newsletter" style="color:#1E4D30;font-weight:600;">The Sparrow Monthly</a>')
    .replace(/\n/g, '<br />');
}

function renderBranded(e: EmailParts, signatureHtml: string | null): string {
  const note = e.note && e.note.trim()
    ? `<div style="border-left:3px solid #F0A500;padding:2px 0 2px 16px;margin:0 0 22px;"><p style="margin:0;font-size:14.5px;font-style:italic;color:#1A1A1A;line-height:1.6;">&ldquo;${para(e.note.trim())}&rdquo;</p><span style="font-style:normal;font-size:12.5px;color:#767676;margin-top:6px;display:block;">&mdash; ${htmlEscape(e.senderName)}</span></div>`
    : '';
  let box = '';
  if (e.box) {
    const lab = e.box.label ? `<span style="color:#767676;font-size:12.5px;text-transform:uppercase;letter-spacing:.05em;display:block;margin-bottom:6px;font-weight:600;">${htmlEscape(e.box.label)}</span>` : '';
    const lines = (e.box.lines ?? []).filter((l) => l.trim()).map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;color:#1A1A1A;">${para(l)}</p>`).join('');
    const bullets = (e.box.bullets ?? []).filter((l) => l.trim()).length
      ? `<ul style="margin:0 0 12px;padding-left:20px;font-size:15px;line-height:1.7;color:#1A1A1A;">${(e.box.bullets ?? []).filter((l) => l.trim()).map((l) => `<li>${para(l)}</li>`).join('')}</ul>`
      : '';
    const items = (e.box.items ?? []).map((it, i, arr) => {
      const url = safeUrl(it.url);
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${i < arr.length - 1 ? 'border-bottom:1px solid #CFE0D5;' : ''}"><tr><td style="padding:10px 0;font-size:15px;color:#1A1A1A;">${htmlEscape(it.label)}</td><td align="right" style="padding:10px 0;">${url ? `<a href="${htmlEscape(url)}" style="display:inline-block;background:#1E4D30;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;padding:9px 16px;">Sign</a>` : '<span style="font-size:13px;color:#767676;">Link coming</span>'}</td></tr></table>`;
    }).join('');
    const btnUrl = safeUrl(e.box.button?.url);
    const btn = e.box.button && btnUrl
      ? `<a href="${htmlEscape(btnUrl)}" style="display:inline-block;margin-top:6px;background:#1E4D30;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;padding:10px 18px;">${htmlEscape(e.box.button.label)}</a>`
      : '';
    box = `<div style="background:#E8F2EC;border-radius:12px;padding:20px 22px;margin:0 0 24px;">${lab}${lines}${bullets}${items}${btn}</div>`;
  }
  const ps = (arr: string[]) => arr.filter((t) => t.trim()).map((t) => `<p style="${P}">${para(t)}</p>`).join('');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F5F5F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#FFFFFF;">
      <div style="padding:44px 48px 40px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 34px;"><tr>
          <td style="vertical-align:middle;padding-right:10px;"><img src="${LOGO_URL}" width="36" height="36" alt="" style="display:block;width:36px;height:36px;border:0;" /></td>
          <td style="vertical-align:middle;font-family:Georgia,serif;font-weight:600;font-size:19px;color:#1E4D30;">Sparrow</td>
        </tr></table>
        <p style="font-size:12.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#767676;margin:0 0 10px;">${htmlEscape(e.eyebrow)}</p>
        <h1 style="font-family:Georgia,serif;font-weight:600;font-size:27px;line-height:1.28;color:#1E4D30;margin:0 0 22px;">${htmlEscape(e.heading)}</h1>
        <p style="${P}">${para(e.greeting)}</p>
        ${note}
        ${ps(e.intro)}
        ${box}
        ${ps(e.outro)}
        <hr style="border:none;border-top:1px solid #D8D8D8;margin:6px 0 24px;" />
        ${signatureHtml ? `<div>${signatureHtml}</div>` : ''}
      </div>
    </div>
  </body></html>`;
}

function plainText(e: EmailParts): string {
  const out: string[] = [e.greeting];
  if (e.note?.trim()) out.push(`"${e.note.trim()}" — ${e.senderName}`);
  out.push(...e.intro);
  if (e.box) {
    if (e.box.label) out.push(e.box.label.toUpperCase());
    out.push(...(e.box.lines ?? []));
    out.push(...(e.box.bullets ?? []).map((b) => `• ${b}`));
    out.push(...(e.box.items ?? []).map((it) => `${it.label}${it.url ? `: ${it.url}` : ''}`));
    if (e.box.button) out.push(`${e.box.button.label}: ${e.box.button.url}`);
  }
  out.push(...e.outro);
  return out.filter((t) => t && t.trim()).join('\r\n\r\n');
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

  const input = await req.json() as {
    partnerId: string;
    kind: 'app_invite' | 'reminder' | 'compose';
    requirementKey?: string;
    appUrl?: string;
    // compose: the email as the staff member edited it in the portal
    subject?: string; eyebrow?: string; heading?: string; greeting?: string;
    intro?: string[]; box?: EmailBox | null; outro?: string[]; note?: string | null; logText?: string;
  };
  const { partnerId, kind, requirementKey, appUrl } = input;
  if (!partnerId || !['app_invite', 'reminder', 'compose'].includes(kind)) return fail('Missing partnerId or kind');

  const { data: partner } = await supabase.from('partners').select('id, name, first_name, email').eq('id', partnerId).single();
  if (!partner?.email) return fail('This volunteer has no email address in the Directory');
  const { data: isVolunteer } = await supabase.from('volunteers').select('partner_id').eq('partner_id', partnerId).maybeSingle();
  if (!isVolunteer) return fail('This person isn\'t on the volunteer list');
  const firstName = partner.first_name || String(partner.name).split(' ')[0];
  const senderName = sender.full_name ?? 'Sparrow';
  const clip = (t: unknown, n: number) => String(t ?? '').slice(0, n);

  let subject: string;
  let parts: EmailParts;
  let logText: string;

  if (kind === 'compose') {
    subject = clip(input.subject, 200).trim();
    if (!subject) return fail('The email needs a subject');
    const box = input.box ? {
      label: clip(input.box.label, 80) || undefined,
      lines: (input.box.lines ?? []).slice(0, 8).map((l) => clip(l, 2000)),
      bullets: (input.box.bullets ?? []).slice(0, 20).map((l) => clip(l, 300)),
      items: (input.box.items ?? []).slice(0, 12).map((it) => ({ label: clip(it.label, 120), url: safeUrl(it.url) })),
      button: input.box.button && safeUrl(input.box.button.url) ? { label: clip(input.box.button.label, 60), url: input.box.button.url } : undefined,
    } : null;
    parts = {
      eyebrow: clip(input.eyebrow || 'Volunteering', 40),
      heading: clip(input.heading, 120) || subject,
      greeting: clip(input.greeting || `Hi ${firstName},`, 120),
      intro: (input.intro ?? []).slice(0, 10).map((p) => clip(p, 3000)),
      box,
      outro: (input.outro ?? []).slice(0, 10).map((p) => clip(p, 3000)),
      note: input.note ? clip(input.note, 1500) : null,
      senderName,
    };
    logText = clip(input.logText, 120) || `Emailed: ${subject}`;
  } else if (kind === 'app_invite') {
    if (!safeUrl(appUrl)) return fail('The volunteer app link isn\'t set yet');
    subject = 'Your Sparrow volunteer app';
    parts = {
      eyebrow: 'Volunteering', heading: 'Your volunteer app', greeting: `Hi ${firstName},`, senderName,
      intro: ['Thank you for volunteering with Sparrow! Your volunteer app is where you can see your schedule, sign up for open spots, log your hours, message your coordinator, and keep your paperwork up to date.'],
      box: {
        label: 'Get started',
        lines: [`Tap the button and choose "Create your password." Use this email address: ${partner.email}`,
          'On your phone, you can then add it to your home screen so it works like an app. The page shows you how.'],
        button: { label: 'Open the volunteer app', url: `${appUrl}${appUrl!.includes('?') ? '&' : '?'}new=1&email=${encodeURIComponent(partner.email)}` },
      },
      outro: ['Questions? Just reply to this email.'],
    };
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
    parts = {
      eyebrow: 'Volunteering', heading: 'A quick paperwork update', greeting: `Hi ${firstName},`, senderName,
      intro: [`Thank you for all you do with Sparrow! Our records show your ${label} ${expired ? 'expired on' : 'expires on'} ${item?.expires_on ? fmtDate(item.expires_on) : 'soon'}.`],
      box: safeUrl(appUrl)
        ? { lines: ['When you get a chance, upload the new one in your volunteer app (Paperwork), or just reply to this email with a photo.'], button: { label: 'Open the volunteer app', url: appUrl! } }
        : { lines: ['When you get a chance, could you reply to this email with a photo of the new one?'] },
      outro: ['Thank you so much!'],
    };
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

  const html = renderBranded(parts, signatureHtml);
  const plain = plainText(parts);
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
