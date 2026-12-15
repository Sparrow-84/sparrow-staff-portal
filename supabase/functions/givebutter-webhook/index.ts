import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Givebutter -> Sparrow CRM auto-sync (Design Session H).
// Inbound webhook from Givebutter, NOT a signed-in Sparrow user — auth is a
// signing secret, not a JWT, unlike every other function in this folder.
//
// 2026-07-30: verified field names + amount units against a real test
// `transaction.succeeded` event sent from Givebutter's dashboard (see
// commit history / the Workspace Admin's pending list for the actual payload). `amount`
// confirmed to arrive in **dollars**, not cents (a 100-unit amount carried a
// 2.9-unit fee — exactly 2.9%, a normal card-processing rate; would be an
// absurd 290% fee if amount were cents). Donor identity fields are flat on
// `data` (first_name/last_name/email), not nested under a `giver` object as
// originally guessed.
//
// 2026-07-30: JWT blocker resolved — the Workspace Admin turned off Supabase's platform
// "Enforce JWT Verification" for this function, so it now actually receives
// requests. That surfaced a second bug: this file originally guessed
// Givebutter signs webhooks the common way (HMAC-SHA256 of the raw body,
// hex-encoded). Givebutter's own help center says otherwise — "review your
// code to see if the webhook request received contains a header called
// Signature. This should contain the same value in your dashboard" — i.e.
// the `Signature` header is just the raw signing secret sent as-is, not a
// computed hash. Fixed below to a direct comparison. (No third-party
// integration writeup found that documents this differently — if a real
// test still 401s after this fix, that's the next thing to question.)

const SUPABASE_URL     = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const WEBHOOK_SECRET    = Deno.env.get('GIVEBUTTER_WEBHOOK_SECRET')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, signature',
};

function verifySignature(signatureHeader: string | null): boolean {
  return signatureHeader === WEBHOOK_SECRET;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const rawBody = await req.text();
  const signature = req.headers.get('signature') ?? req.headers.get('Signature');
  if (!verifySignature(signature)) {
    return new Response(JSON.stringify({ error: 'Invalid signature' }), {
      status: 401,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const payload = JSON.parse(rawBody);
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE);

  if (payload.event !== 'transaction.succeeded') {
    // Ack everything else (contact.created, plan.*, etc.) — only donations sync for now.
    return new Response(JSON.stringify({ ok: true, skipped: payload.event }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  try {
    await handleTransactionSucceeded(supabase, payload.data ?? {});
    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleTransactionSucceeded(supabase: ReturnType<typeof createClient>, data: any) {
  const givebutterId: string     = String(data.id ?? data.transaction_id);
  // Donor identity is flat on `data` (first_name/last_name/company_name), not nested under
  // a `giver` object as originally guessed — confirmed against a real test payload 2026-07-30.
  const firstName: string | null = typeof data.first_name === 'string' && data.first_name.trim() ? data.first_name.trim() : null;
  const lastName: string | null  = typeof data.last_name === 'string' && data.last_name.trim() ? data.last_name.trim() : null;
  const fullName                 = [firstName, lastName].filter(Boolean).join(' ');
  const givenByName: string      = fullName || data.company_name || data.company || 'Unknown donor';
  const givenByEmail: string | null = data.email ?? null;
  const amount: number           = Number(data.amount ?? 0); // confirmed dollars, not cents
  const amountAbove10k           = amount >= 10_000;
  // Gift date in Pacific time. created_at is UTC, so slicing it would record an evening gift
  // (after 4/5pm Pacific) as the next day.
  const receivedOn: string       = new Date(data.created_at ?? Date.now())
    .toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const designation: string | null = data.campaign_title ?? null;
  const recurring: boolean       = Boolean(data.is_recurring);

  // 1. Upsert the donation row itself — retry-safe on givebutter_id (0044).
  const { data: donationRow, error: upsertErr } = await supabase
    .from('donations')
    .upsert(
      {
        givebutter_id: givebutterId,
        given_by_name: givenByName,
        given_by_email: givenByEmail,
        amount_above_10k: amountAbove10k,
        designation,
        giving_method: 'Givebutter',
        recurring,
        received_on: receivedOn,
      },
      { onConflict: 'givebutter_id' },
    )
    .select('id')
    .single();
  if (upsertErr) throw new Error(upsertErr.message);
  const donationId = donationRow.id as string;

  // 2. Exact email match — attach directly, no ambiguity.
  if (givenByEmail) {
    const { data: exact } = await supabase
      .from('partners')
      .select('id')
      .ilike('email', givenByEmail)
      .eq('active', true)
      .limit(1)
      .maybeSingle();
    if (exact) {
      await supabase.from('donations').update({ partner_id: exact.id }).eq('id', donationId);
      await supabase.rpc('attach_gift_to_partner', {
        p_partner_id: exact.id,
        p_amount_above_10k: amountAbove10k,
        p_gift_date: receivedOn,
      });
      return;
    }
  }

  // 3. No email match — check for a loose name match (see find_possible_donor_match, 0088).
  const { data: candidateId } = await supabase.rpc('find_possible_donor_match', { p_name: givenByName });
  if (candidateId) {
    // Ambiguous — hold for human review rather than guessing. Assign to the
    // candidate's own owner (who'd know the relationship) if set, else the
    // standing CRM owner.
    await supabase.from('donations').update({ possible_match_partner_id: candidateId }).eq('id', donationId);
    const { data: candidatePartner } = await supabase
      .from('partners')
      .select('name, owner_id')
      .eq('id', candidateId)
      .single();
    const { data: fallbackOwner } = await supabase.rpc('default_partnerships_owner');
    const assignee = candidatePartner?.owner_id ?? fallbackOwner;
    if (assignee) {
      const due = new Date();
      due.setDate(due.getDate() + 2);
      await supabase.rpc('emit_system_task', {
        p_system: 'crm',
        p_ref: `possible_duplicate_donor:${donationId}`,
        p_assignee: assignee,
        p_title: `Possible duplicate donor — confirm match: "${givenByName}" vs existing "${candidatePartner?.name ?? 'partner'}"`,
        p_department: 'partnerships',
        p_priority: 'p1',
        p_due: due.toLocaleDateString('en-CA'),
      });
    }
    return;
  }

  // 4. No match at all — genuinely new donor, safe to auto-create.
  const { data: newPartnerId } = await supabase.rpc('create_donor_partner_from_gift', {
    p_name: givenByName,
    p_email: givenByEmail,
    p_amount_above_10k: amountAbove10k,
    p_source: 'Givebutter',
    p_gift_date: receivedOn,
  });
  await supabase.from('donations').update({ partner_id: newPartnerId }).eq('id', donationId);

  // A gift with a person's name is an individual: fill Sub-category + First/Last name the way
  // staff do by hand, so the Directory shows "Last, First" like every other person. A gift
  // with only a company name stays unclassified (business, church or nonprofit is a human call).
  if (newPartnerId && fullName) {
    await supabase
      .from('partners')
      .update({ sub_category: 'individual', first_name: firstName, last_name: lastName })
      .eq('id', newPartnerId);
  }
}
