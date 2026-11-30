-- 0238_lcp_intake_signwell.sql
-- LCP intake forms sent through SignWell from the LCP room, plus admin-only
-- switches for what the participant portal shows (design session 2026-11-30).
--
--   lcp_intake_packets    Which SignWell templates make up intake (2 packets).
--                         Admin-only edits (template id, backup link, countersigner).
--   lcp_intake_documents  One row per packet sent to a family. Written only by the
--                         signwell-intake-* edge functions (service role), except
--                         "signed with the backup links" via mark_lcp_intake_backup_signed().
--   lcp_portal_sections   Admin-only "show to participants" switches per portal section.
--                         Not tied to any family's status.
--
-- Idempotent: safe to run more than once.

-- ─── Intake packets ─────────────────────────────────────────────────
create table if not exists lcp_intake_packets (
  key                  text primary key,
  label                text not null,
  participant_label    text not null,
  description          text,
  signwell_template_id text,          -- null = not connected yet; send refuses with a clear message
  backup_link_url      text,          -- SignWell Template Link, the manual fallback
  countersigner_label  text,          -- SignWell placeholder name of the 2nd signer; null = participant only
  countersigner_email  text,          -- a ROLE address, never a person's own address
  sort_order           int  not null default 0,
  active               boolean not null default true,
  updated_at           timestamptz not null default now(),
  updated_by           uuid references profiles(id) on delete set null
);

insert into lcp_intake_packets
  (key, label, participant_label, description, countersigner_label, countersigner_email, sort_order)
values
  ('intake_information', 'Intake Information', 'Fill out your intake information',
   'Household, health, emergency contacts', null, null, 1),
  ('program_agreements', 'Program Agreements', 'Sign your program agreements',
   'Rules, TCA, Drug Testing, Media Release, Childcare, Home Care',
   'LifeChange Director', 'lifechangedirector@sparrowinc.org', 2)
on conflict (key) do nothing;

-- ─── Intake documents (one per send) ────────────────────────────────
create table if not exists lcp_intake_documents (
  id                    uuid primary key default gen_random_uuid(),
  family_id             uuid not null references families(id) on delete cascade,
  packet_key            text not null references lcp_intake_packets(key),
  status                text not null default 'sending'
    check (status in ('sending', 'waiting_participant', 'waiting_countersigner',
                      'completed', 'signed_backup', 'declined', 'canceled', 'failed')),
  signwell_document_id  text unique,
  test_mode             boolean not null default false,
  sent_by               uuid references profiles(id) on delete set null,
  sent_at               timestamptz,
  participant_signed_at timestamptz,
  completed_at          timestamptz,
  last_error            text,
  last_event            text,
  last_event_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists lcp_intake_documents_family_idx on lcp_intake_documents (family_id);

-- At most one live, real (non-test) packet per family per packet type, so a
-- double-click or two staff at once can't send it twice. failed / declined /
-- canceled rows don't count, so "Try again" always works after a failure.
-- NOTE: partial index -- never use it as an ON CONFLICT target (see 0114);
-- the send function does a plain insert and treats 23505 as "already sent".
create unique index if not exists lcp_intake_documents_one_live
  on lcp_intake_documents (family_id, packet_key)
  where test_mode = false
    and status in ('sending', 'waiting_participant', 'waiting_countersigner', 'completed', 'signed_backup');

-- ─── Participant portal visibility switches ─────────────────────────
create table if not exists lcp_portal_sections (
  key         text primary key,
  label       text not null,
  description text,
  visible     boolean not null default false,
  sort_order  int not null default 0,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references profiles(id) on delete set null
);

insert into lcp_portal_sections (key, label, description, visible, sort_order) values
  ('curriculum',     'Curriculum',           'The Journey tab, this week''s readings, and the unit name on Home', false, 1),
  ('encouragement',  'Weekly encouragement', 'The "A note before group" message on Home',                         false, 2),
  ('homework_goals', 'Goals & homework',     'The Goals tab and assigned homework on Home',                       true,  3),
  ('perks',          'Perks',                'Vouchers and housing savings',                                      true,  4),
  ('calendar',       'Calendar',             'The Calendar tab and this week''s meetings on Home',                true,  5)
on conflict (key) do nothing;

-- ─── Row-level security ─────────────────────────────────────────────
alter table lcp_intake_packets   enable row level security;
alter table lcp_intake_documents enable row level security;
alter table lcp_portal_sections  enable row level security;

-- Packets: anyone signed in can read (participants need the to-do labels).
drop policy if exists lcp_intake_packets_read on lcp_intake_packets;
create policy lcp_intake_packets_read on lcp_intake_packets
  for select to authenticated using (true);
drop policy if exists lcp_intake_packets_admin_update on lcp_intake_packets;
create policy lcp_intake_packets_admin_update on lcp_intake_packets
  for update to authenticated using (is_admin()) with check (is_admin());

-- Documents: LCP staff + admins see all; a participant sees only her own family's.
-- No insert/update/delete policies: only the edge functions (service role) and
-- mark_lcp_intake_backup_signed() write here.
drop policy if exists lcp_intake_documents_read on lcp_intake_documents;
create policy lcp_intake_documents_read on lcp_intake_documents
  for select to authenticated
  using (lcp_has_access() or is_admin() or family_id = current_family());

-- Portal sections: anyone signed in can read; only admins flip them.
drop policy if exists lcp_portal_sections_read on lcp_portal_sections;
create policy lcp_portal_sections_read on lcp_portal_sections
  for select to authenticated using (true);
drop policy if exists lcp_portal_sections_admin_update on lcp_portal_sections;
create policy lcp_portal_sections_admin_update on lcp_portal_sections
  for update to authenticated using (is_admin()) with check (is_admin());

-- ─── Backup path: staff record that a packet was signed with the Template Link ──
create or replace function mark_lcp_intake_backup_signed(p_family_id uuid, p_packet_key text)
  returns void
  language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not (lcp_has_access() or is_admin()) then
    raise exception 'Only LCP staff can mark intake forms as signed';
  end if;

  -- Already done? Nothing to change.
  if exists (
    select 1 from lcp_intake_documents
    where family_id = p_family_id and packet_key = p_packet_key and test_mode = false
      and status in ('completed', 'signed_backup')
  ) then
    return;
  end if;

  -- A live send is still open (e.g. the email never arrived): close it out as backup-signed.
  select id into v_id from lcp_intake_documents
  where family_id = p_family_id and packet_key = p_packet_key and test_mode = false
    and status in ('sending', 'waiting_participant', 'waiting_countersigner')
  order by created_at desc limit 1;

  if v_id is not null then
    update lcp_intake_documents
       set status = 'signed_backup', completed_at = now(), updated_at = now(), last_error = null
     where id = v_id;
  else
    insert into lcp_intake_documents (family_id, packet_key, status, sent_by, completed_at)
    values (p_family_id, p_packet_key, 'signed_backup', auth.uid(), now());
  end if;
end;
$$;

grant execute on function mark_lcp_intake_backup_signed(uuid, text) to authenticated;
