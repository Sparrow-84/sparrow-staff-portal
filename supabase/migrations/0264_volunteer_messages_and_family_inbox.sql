-- ============================================================
-- 0264 — Volunteer messages, LCP family messages in staff Messages,
--         fill-in coverage for volunteer leads, "You're all set" email tracking
-- Run AFTER 0257–0263.
--
-- 1. Fill-in coverage: each program can name fill-in lead(s) "covering until"
--    a date. Until then they get everything the lead gets (bells, volunteer
--    chats), then it switches back on its own.
-- 2. Volunteer messages: a volunteer and a program's staff talk in one chat per
--    program (plus one with Partnerships). Staff see these chats in their
--    normal Messages list, tagged "Volunteer", if they're that program's lead
--    or fill-in. Volunteers can only message staff.
-- 3. LCP family messages now also show in the normal staff Messages list for
--    LCP staff, with unread counts (they still live on the family record too).
-- 4. Tracks when the "You're all set" email went out for a cleared role.
-- Idempotent.
-- ============================================================

-- ─── 1. Fill-in coverage ─────────────────────────────────────────────
alter table volunteer_programs add column if not exists cover_ids uuid[] not null default '{}';
alter table volunteer_programs add column if not exists cover_until date;

-- Everyone who should hear about a program's volunteers right now.
create or replace function volunteer_program_leads(p_program text) returns uuid[]
  language sql security definer set search_path = public stable as $$
  select coalesce(array(
    select distinct u from volunteer_programs vp,
      unnest(vp.lead_ids || case when vp.cover_until >= (now() at time zone 'America/Los_Angeles')::date
                                 then vp.cover_ids else '{}'::uuid[] end) u
     where vp.key = p_program
  ), '{}');
$$;

-- Bells now go to fill-ins too (same signature as 0257).
create or replace function volunteer_emit_to_leads(
  p_program  text,
  p_ref      text,
  p_title    text,
  p_notes    text default null,
  p_priority priority default 'p3',
  p_due      date default null
) returns void
  language plpgsql security definer set search_path = public as $$
declare
  v_room text; v_lead uuid; v_dept department;
begin
  select room into v_room from volunteer_programs where key = p_program;
  if not found then return; end if;
  v_dept := (case v_room when 'lcp' then 'lcp' when 'twin-oaks' then 'toc' else 'partnerships' end)::department;
  foreach v_lead in array volunteer_program_leads(p_program) loop
    perform emit_system_task('volunteer', p_ref || ':' || v_lead::text, v_lead, p_title, v_dept, p_priority, p_due, p_notes);
  end loop;
end $$;
revoke execute on function volunteer_emit_to_leads(text, text, text, text, priority, date) from public, anon, authenticated;

-- ─── 4. "You're all set" email ───────────────────────────────────────
alter table volunteer_assignments add column if not exists cleared_emailed_at timestamptz;

-- ─── 2. Volunteer messages ───────────────────────────────────────────
create table if not exists volunteer_messages (
  id              uuid primary key default gen_random_uuid(),
  partner_id      uuid not null references volunteers(partner_id) on delete cascade,
  program_key     text not null references volunteer_programs(key) on update cascade,
  sender_kind     text not null check (sender_kind in ('staff', 'volunteer')),
  sender_id       uuid references profiles(id) on delete set null,
  body            text not null default '',
  voice_url       text,
  voice_duration  int,
  image_url       text,
  reply_to_id     uuid references volunteer_messages(id) on delete set null,
  edited_at       timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists volunteer_messages_thread_idx on volunteer_messages (partner_id, program_key, created_at desc);

create table if not exists volunteer_message_reads (
  partner_id    uuid not null references volunteers(partner_id) on delete cascade,
  program_key   text not null,
  reader_id     uuid not null,   -- staff profile id, or the volunteer's sign-in id
  last_read_at  timestamptz not null default now(),
  primary key (partner_id, program_key, reader_id)
);

create table if not exists volunteer_message_reactions (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references volunteer_messages(id) on delete cascade,
  user_id     uuid not null,
  emoji       text not null,
  created_at  timestamptz not null default now(),
  unique (message_id, user_id, emoji)
);

-- Can the signed-in volunteer use this program's chat? (Partnerships always.)
create or replace function volunteer_can_chat(p_program text) returns boolean
  language sql security definer set search_path = public stable as $$
  select current_volunteer() is not null and (
    p_program = 'partnerships'
    or exists (select 1 from volunteer_assignments a
                where a.partner_id = current_volunteer() and a.program_key = p_program
                  and a.status in ('meeting', 'screening', 'active'))
  );
$$;

alter table volunteer_messages          enable row level security;
alter table volunteer_message_reads     enable row level security;
alter table volunteer_message_reactions enable row level security;

do $$ begin
  -- Staff in that program's room (or Partnerships)
  create policy volunteer_messages_staff_read on volunteer_messages for select to authenticated
    using (is_staff() and volunteer_program_access(program_key));
  create policy volunteer_messages_staff_insert on volunteer_messages for insert to authenticated
    with check (is_staff() and volunteer_program_access(program_key) and sender_kind = 'staff' and sender_id = auth.uid());
  create policy volunteer_messages_staff_change on volunteer_messages for update to authenticated
    using (sender_kind = 'staff' and sender_id = auth.uid()) with check (sender_kind = 'staff' and sender_id = auth.uid());
  create policy volunteer_messages_staff_delete on volunteer_messages for delete to authenticated
    using (sender_kind = 'staff' and sender_id = auth.uid());
  -- The volunteer (own chats only)
  create policy volunteer_messages_vol_read on volunteer_messages for select to authenticated
    using (partner_id = current_volunteer() and volunteer_can_chat(program_key));
  create policy volunteer_messages_vol_insert on volunteer_messages for insert to authenticated
    with check (partner_id = current_volunteer() and volunteer_can_chat(program_key) and sender_kind = 'volunteer' and sender_id is null);
  create policy volunteer_messages_vol_change on volunteer_messages for update to authenticated
    using (sender_kind = 'volunteer' and partner_id = current_volunteer())
    with check (sender_kind = 'volunteer' and partner_id = current_volunteer());
  create policy volunteer_messages_vol_delete on volunteer_messages for delete to authenticated
    using (sender_kind = 'volunteer' and partner_id = current_volunteer());

  create policy volunteer_message_reads_own on volunteer_message_reads for all to authenticated
    using (reader_id = auth.uid()) with check (reader_id = auth.uid());

  create policy volunteer_message_reactions_read on volunteer_message_reactions for select to authenticated
    using (exists (select 1 from volunteer_messages m where m.id = message_id));   -- message RLS decides
  create policy volunteer_message_reactions_own on volunteer_message_reactions for insert to authenticated
    with check (user_id = auth.uid() and exists (select 1 from volunteer_messages m where m.id = message_id));
  create policy volunteer_message_reactions_del on volunteer_message_reactions for delete to authenticated
    using (user_id = auth.uid());
exception when duplicate_object then null;
end $$;

-- Photos + voice notes in volunteer chats (same public-link approach as staff chat).
insert into storage.buckets (id, name, public, file_size_limit)
values ('volunteer-chat', 'volunteer-chat', true, 15728640)  -- 15 MB
on conflict (id) do nothing;
do $$ begin
  create policy "Volunteer chat uploads"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'volunteer-chat' and (
      is_staff() or (storage.foldername(name))[1] = current_volunteer()::text));
exception when duplicate_object then null;
end $$;

-- Live updates.
do $$ begin alter publication supabase_realtime add table volunteer_messages; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table lcp_messages; exception when others then null; end $$;

create or replace function volunteer_messages_mark_read(p_partner uuid, p_program text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not ((is_staff() and volunteer_program_access(p_program))
          or (p_partner = current_volunteer() and volunteer_can_chat(p_program))) then
    return;
  end if;
  insert into volunteer_message_reads (partner_id, program_key, reader_id, last_read_at)
  values (p_partner, p_program, auth.uid(), now())
  on conflict (partner_id, program_key, reader_id) do update set last_read_at = now();
end $$;

-- The volunteer app's Messages list: one chat per program they serve in,
-- plus Partnerships, with the lead's first name, contact info and unread count.
create or replace function volunteer_app_threads() returns jsonb
  language plpgsql security definer set search_path = public stable as $$
declare v_me uuid := current_volunteer();
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'program_key', vp.key,
      'program', vp.label,
      'role', case when vp.key = 'partnerships' then 'Partnerships' else vp.label || ' volunteer coordinator' end,
      'first_name', (select split_part(pr.full_name, ' ', 1) from profiles pr where pr.id = vp.lead_ids[1]),
      'phone', vp.contact_phone,
      'email', vp.contact_email,
      'last_body', lm.body,
      'last_kind', lm.kind,
      'last_at', lm.created_at,
      'unread', (select count(*) from volunteer_messages m
                  where m.partner_id = v_me and m.program_key = vp.key and m.sender_kind = 'staff'
                    and m.created_at > coalesce((select r.last_read_at from volunteer_message_reads r
                                                  where r.partner_id = v_me and r.program_key = vp.key
                                                    and r.reader_id = auth.uid()), '-infinity'::timestamptz))
    ) order by (vp.key = 'partnerships'), vp.sort)
    from volunteer_programs vp
    left join lateral (
      select m.body, m.created_at,
             case when m.voice_url is not null then 'voice' when m.image_url is not null then 'image' end as kind
        from volunteer_messages m
       where m.partner_id = v_me and m.program_key = vp.key
       order by m.created_at desc limit 1
    ) lm on true
    where volunteer_can_chat(vp.key)
  ), '[]'::jsonb);
end $$;

-- ─── 3. LCP family messages: per-staff read state ────────────────────
create table if not exists lcp_message_staff_reads (
  family_id     uuid not null references families(id) on delete cascade,
  user_id       uuid not null references profiles(id) on delete cascade,
  last_read_at  timestamptz not null default now(),
  primary key (family_id, user_id)
);
alter table lcp_message_staff_reads enable row level security;
do $$ begin
  create policy lcp_message_staff_reads_own on lcp_message_staff_reads for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
exception when duplicate_object then null;
end $$;

create or replace function lcp_messages_staff_mark_read(p_family uuid) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not lcp_has_access() then return; end if;
  insert into lcp_message_staff_reads (family_id, user_id, last_read_at)
  values (p_family, auth.uid(), now())
  on conflict (family_id, user_id) do update set last_read_at = now();
end $$;

-- ─── Staff Messages list: volunteer + LCP family chats ───────────────
-- kind 'volunteer': programs where I'm the lead or a fill-in (or, if a
--   program has no lead set, Partnerships staff), any chat with a message.
-- kind 'lcp_family': for LCP department staff, every family with messages.
create or replace function staff_external_conversations() returns table (
  kind          text,
  ext_key       text,
  partner_id    uuid,
  program_key   text,
  family_id     uuid,
  title         text,
  tag           text,
  last_message_at timestamptz,
  last_body     text,
  last_attachment_kind text,
  unread        int
)
  language plpgsql security definer set search_path = public stable as $$
#variable_conflict use_column
declare v_me uuid := auth.uid(); v_lcp boolean;
begin
  if not is_staff() then return; end if;

  return query
  select 'volunteer'::text,
         'vol:' || t.partner_id::text || ':' || t.program_key,
         t.partner_id, t.program_key, null::uuid,
         p.name,
         'Volunteer · ' || vp.label,
         lm.created_at, lm.body, lm.kind,
         (select count(*)::int from volunteer_messages m
           where m.partner_id = t.partner_id and m.program_key = t.program_key and m.sender_kind = 'volunteer'
             and m.created_at > coalesce((select r.last_read_at from volunteer_message_reads r
                                           where r.partner_id = t.partner_id and r.program_key = t.program_key
                                             and r.reader_id = v_me), '-infinity'::timestamptz))
    from (select distinct vm.partner_id, vm.program_key from volunteer_messages vm) t
    join volunteer_programs vp on vp.key = t.program_key
    join partners p on p.id = t.partner_id
    join lateral (
      select m.body, m.created_at,
             case when m.voice_url is not null then 'voice' when m.image_url is not null then 'image' end as kind
        from volunteer_messages m
       where m.partner_id = t.partner_id and m.program_key = t.program_key
       order by m.created_at desc limit 1
    ) lm on true
   where v_me = any(volunteer_program_leads(t.program_key))
      or (cardinality(volunteer_program_leads(t.program_key)) = 0 and partnerships_has_access());

  select exists (select 1 from profiles where id = v_me and department = 'lcp' and active) into v_lcp;
  if v_lcp then
    return query
    select 'lcp_family'::text,
           'fam:' || f.id::text,
           null::uuid, null::text, f.id,
           f.display_name,
           'LCP family',
           lm.created_at, lm.body, lm.kind,
           (select count(*)::int from lcp_messages m
             where m.family_id = f.id and m.sender_kind = 'family'
               and m.created_at > coalesce((select r.last_read_at from lcp_message_staff_reads r
                                             where r.family_id = f.id and r.user_id = v_me), '-infinity'::timestamptz))
      from families f
      join lateral (
        select m.body, m.created_at,
               case when m.voice_url is not null then 'voice' when m.image_url is not null then 'image' end as kind
          from lcp_messages m where m.family_id = f.id
         order by m.created_at desc limit 1
      ) lm on true
     where f.active;
  end if;
end $$;

-- Staff starting a chat with a volunteer: who can they message, in which program?
create or replace function staff_volunteer_chat_options(p_partner uuid) returns jsonb
  language sql security definer set search_path = public stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('program_key', vp.key, 'label', vp.label) order by vp.sort), '[]'::jsonb)
    from volunteer_programs vp
   where is_staff() and volunteer_program_access(vp.key)
     and (vp.key = 'partnerships'
          or exists (select 1 from volunteer_assignments a where a.partner_id = p_partner and a.program_key = vp.key
                       and a.status in ('meeting', 'screening', 'active')));
$$;

revoke execute on function volunteer_messages_mark_read(uuid, text) from public, anon;
revoke execute on function volunteer_app_threads() from public, anon;
revoke execute on function lcp_messages_staff_mark_read(uuid) from public, anon;
revoke execute on function staff_external_conversations() from public, anon;
revoke execute on function staff_volunteer_chat_options(uuid) from public, anon;
grant execute on function volunteer_messages_mark_read(uuid, text) to authenticated;
grant execute on function volunteer_app_threads() to authenticated;
grant execute on function lcp_messages_staff_mark_read(uuid) to authenticated;
grant execute on function staff_external_conversations() to authenticated;
grant execute on function staff_volunteer_chat_options(uuid) to authenticated;
grant execute on function volunteer_program_leads(text) to authenticated;
