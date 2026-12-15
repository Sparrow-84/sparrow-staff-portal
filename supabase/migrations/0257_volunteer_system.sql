-- ============================================================
-- 0257 — Volunteer System (staff side)
--
-- One front door for every volunteer. Partnerships handles the paperwork
-- (application, agreements, background checks, renewals, close-out); each
-- program (LCP, Twin Oaks, Sparrow General, Partnerships' own Prayer team)
-- meets its volunteers, picks their role(s), runs its own steps (interview,
-- training) and says when someone is done.
--
--   volunteer_programs      who leads each program's volunteers (bell goes to them)
--   volunteer_requirements  the list of paperwork + steps a role can need
--   volunteer_roles         each program's roles and what each one needs
--   volunteers              one row per volunteer (a Directory record)
--   volunteer_assignments   one row per person per role (or per program, before a role is picked)
--   volunteer_items         Partnerships paperwork per person (done date, result, expiry)
--   volunteer_step_checks   a program's own steps per assignment
--   volunteer_events        history shown on the record
--
-- Handoffs become tasks for the program's volunteer lead(s) (bell + Incoming
-- tasks), and the same items show at the top of each room's Volunteers tab
-- and on room Home, so anyone covering the room can handle them.
-- Background check REPORTS are never stored here: only Cleared/Not cleared + date.
-- Idempotent: safe to run more than once.
-- ============================================================

-- ─── Programs ────────────────────────────────────────────────────────
create table if not exists volunteer_programs (
  key        text primary key,
  label      text not null,
  room       text not null check (room in ('partnerships', 'lcp', 'twin-oaks')),
  lead_ids   uuid[] not null default '{}',
  sort       int not null default 0
);

insert into volunteer_programs (key, label, room, sort) values
  ('partnerships', 'Partnerships',    'partnerships', 10),
  ('lcp',          'LCP',             'lcp',          20),
  ('general',      'Sparrow General', 'partnerships', 30),
  ('toc',          'Twin Oaks',       'twin-oaks',    40)
on conflict (key) do nothing;

-- Starting volunteer leads (decided 2026-12-14), matched by role, not name:
--   Partnerships = the Partnerships department staff member
--   LCP          = the LCP manager (LCP volunteer coordinator)
--   General      = the Executive Director + the Partnerships staff member
--   Twin Oaks    = the Executive Director
-- Each is only filled when exactly one profile matches and no lead is set yet.
-- Editable any time on Partnerships › Volunteers › Roles & paperwork.
do $$
declare
  v_ed uuid; v_partnerships uuid; v_lcp uuid;
begin
  select (array_agg(id))[1] into v_ed           from profiles where active and department = 'exec' and role = 'admin' having count(*) = 1;
  select (array_agg(id))[1] into v_partnerships from profiles where active and department = 'partnerships'           having count(*) = 1;
  select (array_agg(id))[1] into v_lcp          from profiles where active and department = 'lcp' and role = 'manager' having count(*) = 1;
  update volunteer_programs set lead_ids = array_remove(array[v_partnerships], null)       where key = 'partnerships' and lead_ids = '{}';
  update volunteer_programs set lead_ids = array_remove(array[v_lcp], null)                where key = 'lcp'          and lead_ids = '{}';
  update volunteer_programs set lead_ids = array_remove(array[v_ed, v_partnerships], null) where key = 'general'      and lead_ids = '{}';
  update volunteer_programs set lead_ids = array_remove(array[v_ed], null)                 where key = 'toc'          and lead_ids = '{}';
end $$;

-- ─── Requirements catalog ────────────────────────────────────────────
-- applies: 'everyone' (every volunteer), 'bg_check' (added when a role needs
-- a background check), 'driving' (added when someone drives participants),
-- 'role' (only when a role lists it).
create table if not exists volunteer_requirements (
  key              text primary key,
  label            text not null,
  kind             text not null check (kind in ('form', 'check', 'upload', 'step')),
  handled_by       text not null default 'partnerships' check (handled_by in ('partnerships', 'program')),
  applies          text not null default 'role' check (applies in ('everyone', 'bg_check', 'driving', 'role')),
  renew_months     int,
  asks_expiration  boolean not null default false,
  link_url         text,
  note             text,
  sort             int not null default 100,
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);

insert into volunteer_requirements (key, label, kind, handled_by, applies, renew_months, asks_expiration, note, sort) values
  ('application',       'Volunteer application',         'form',   'partnerships', 'everyone', null, false, 'The website form counts as the application.', 10),
  ('general_agreement', 'General Volunteer Agreement',   'form',   'partnerships', 'everyone', null, false, 'To be written.', 20),
  ('confidentiality',   'Confidentiality Agreement',     'form',   'partnerships', 'everyone', null, false, null, 30),
  ('bg_consent',        'Background check consent',      'form',   'partnerships', 'bg_check', null, false, null, 40),
  ('bg_check',          'Background check',              'check',  'partnerships', 'bg_check', 24,   false, '$15 · Criminal Information Services. Only the outcome is kept here; the report stays in ShareFile.', 50),
  ('driving_record',    'Driving record check',          'check',  'partnerships', 'driving',  24,   false, '$17 · Criminal Information Services.', 60),
  ('drivers_license',   'Driver''s license',             'upload', 'partnerships', 'driving',  null, true,  null, 70),
  ('car_insurance',     'Proof of car insurance',        'upload', 'partnerships', 'driving',  null, true,  null, 80),
  ('work_crew_waiver',  'Work Crew Release and Waiver',  'form',   'partnerships', 'role',     12,   false, 'Covers any work crew for 12 months.', 90),
  ('mentor_agreement',  'Mentor Agreement',              'form',   'partnerships', 'role',     null, false, 'To be written.', 100),
  ('prayer_agreement',  'Prayer Volunteer Agreement',    'form',   'partnerships', 'role',     null, false, null, 110),
  ('interview',         'Interview',                     'step',   'program',      'role',     null, false, null, 200),
  ('training',          'Training',                      'step',   'program',      'role',     null, false, null, 210)
on conflict (key) do nothing;

-- ─── Roles ───────────────────────────────────────────────────────────
create table if not exists volunteer_roles (
  id                uuid primary key default gen_random_uuid(),
  program_key       text not null references volunteer_programs(key) on update cascade,
  name              text not null,
  description       text,
  path              text not null default 'full' check (path in ('full', 'light', 'one_time')),
  needs_bg_check    boolean not null default false,
  requirement_keys  text[] not null default '{}',
  active            boolean not null default true,
  sort              int not null default 100,
  created_at        timestamptz not null default now()
);
create unique index if not exists volunteer_roles_program_name_uniq on volunteer_roles (program_key, lower(name));

-- Starting roles from Susanna's 2026-12-14 list. Background-check choices are
-- a first guess (she's asking LCP); each is a switch on the Roles page.
insert into volunteer_roles (program_key, name, description, path, needs_bg_check, requirement_keys, sort)
select v.* from (values
  ('lcp',          'Mentor',              null::text,                    'full',     true,  array['mentor_agreement','interview','training'], 10),
  ('lcp',          'Finance coach',       null,                          'full',     true,  array['interview'], 20),
  ('lcp',          'LCP Admin Assistant', 'Groceries, office',           'full',     true,  array['interview'], 30),
  ('lcp',          'Grocery shopping',    'Every other week',            'full',     true,  array['interview'], 40),
  ('lcp',          'House flips',         null,                          'light',    false, array['work_crew_waiver'], 50),
  ('general',      'Specialty',           'A skill or trade they bring', 'full',     false, array['work_crew_waiver','interview'], 10),
  ('general',      'Incidental (gopher)', 'Errands and odd jobs',        'light',    false, array[]::text[], 20),
  ('general',      'One-time work crew',  'A single work day',           'one_time', false, array['work_crew_waiver'], 30),
  ('partnerships', 'Prayer',              'Monthly prayer meeting + weekly prayer requests', 'full', false, array['prayer_agreement'], 10)
) as v(program_key, name, description, path, needs_bg_check, requirement_keys, sort)
where not exists (
  select 1 from volunteer_roles r where r.program_key = v.program_key and lower(r.name) = lower(v.name)
);

-- ─── Volunteers ──────────────────────────────────────────────────────
-- status: 'inquiry' (just came in) → 'paperwork' (general paperwork going out)
-- → 'placed' (introduced to at least one program; assignments carry the rest)
-- → 'stepped_back' (closed out; door stays open).
create table if not exists volunteers (
  partner_id         uuid primary key references partners(id) on delete cascade,
  status             text not null default 'inquiry' check (status in ('inquiry', 'paperwork', 'placed', 'stepped_back')),
  source             text,
  interests          text,
  availability       text,
  about              text,
  references_text    text,
  how_heard          text,
  church             text,
  best_contact       text,
  is_adult           boolean,
  status_changed_at  timestamptz not null default now(),
  closed_note        text,
  created_at         timestamptz not null default now(),
  created_by         uuid references profiles(id) on delete set null
);

create table if not exists volunteer_assignments (
  id                uuid primary key default gen_random_uuid(),
  partner_id        uuid not null references volunteers(partner_id) on delete cascade,
  program_key       text not null references volunteer_programs(key) on update cascade,
  role_id           uuid references volunteer_roles(id) on delete set null,
  -- meeting: waiting for the program to meet them · screening: Partnerships
  -- paperwork for the role · active: cleared to serve · ended / declined: closed
  status            text not null check (status in ('meeting', 'screening', 'active', 'ended', 'declined')),
  drives            boolean not null default false,
  sent_at           timestamptz,
  sent_by           uuid references profiles(id) on delete set null,
  decided_at        timestamptz,
  decided_by        uuid references profiles(id) on delete set null,
  decision_note     text,
  active_at         timestamptz,
  end_requested_at  timestamptz,
  end_requested_by  uuid references profiles(id) on delete set null,
  end_note          text,
  ended_at          timestamptz,
  closed_out_at     timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists volunteer_assignments_partner_idx on volunteer_assignments (partner_id);
create index if not exists volunteer_assignments_program_idx on volunteer_assignments (program_key, status);

create table if not exists volunteer_items (
  partner_id        uuid not null references volunteers(partner_id) on delete cascade,
  requirement_key   text not null references volunteer_requirements(key) on update cascade,
  sent_on           date,
  done_on           date,
  result            text check (result in ('cleared', 'not_cleared')),
  expires_on        date,
  note              text,
  reminder_sent_at  timestamptz,
  reminder_sent_by  uuid references profiles(id) on delete set null,
  updated_at        timestamptz not null default now(),
  updated_by        uuid references profiles(id) on delete set null,
  primary key (partner_id, requirement_key)
);

create table if not exists volunteer_step_checks (
  assignment_id    uuid not null references volunteer_assignments(id) on delete cascade,
  requirement_key  text not null references volunteer_requirements(key) on update cascade,
  done_on          date not null,
  done_by          uuid references profiles(id) on delete set null,
  primary key (assignment_id, requirement_key)
);

create table if not exists volunteer_events (
  id          uuid primary key default gen_random_uuid(),
  partner_id  uuid not null references volunteers(partner_id) on delete cascade,
  at          timestamptz not null default now(),
  actor_id    uuid references profiles(id) on delete set null,
  text        text not null
);
create index if not exists volunteer_events_partner_idx on volunteer_events (partner_id, at desc);

-- ─── Access ──────────────────────────────────────────────────────────
-- Partnerships (and admins) see and edit everything. A program's room sees
-- only its own volunteers, and only through the program RPCs further down
-- (name, contact, role, Cleared / Being screened — never check details).
create or replace function volunteer_program_access(p_program text) returns boolean
  language sql security definer set search_path = public stable as $$
  select partnerships_has_access()
      or exists (select 1 from volunteer_programs vp where vp.key = p_program and has_room_access(vp.room));
$$;

alter table volunteer_programs     enable row level security;
alter table volunteer_requirements enable row level security;
alter table volunteer_roles        enable row level security;
alter table volunteers             enable row level security;
alter table volunteer_assignments  enable row level security;
alter table volunteer_items        enable row level security;
alter table volunteer_step_checks  enable row level security;
alter table volunteer_events       enable row level security;

do $$ begin
  -- Catalogs: any staff can read; Partnerships edits; a program can edit its
  -- own leads/roles and add its own steps.
  create policy volunteer_programs_select on volunteer_programs for select to authenticated using (is_staff());
  create policy volunteer_programs_update on volunteer_programs for update to authenticated
    using (volunteer_program_access(key)) with check (volunteer_program_access(key));

  create policy volunteer_requirements_select on volunteer_requirements for select to authenticated using (is_staff());
  create policy volunteer_requirements_write on volunteer_requirements for all to authenticated
    using (partnerships_has_access() or (handled_by = 'program' and is_staff()))
    with check (partnerships_has_access() or (handled_by = 'program' and is_staff()));

  create policy volunteer_roles_select on volunteer_roles for select to authenticated using (is_staff());
  create policy volunteer_roles_write on volunteer_roles for all to authenticated
    using (volunteer_program_access(program_key)) with check (volunteer_program_access(program_key));

  -- People data: Partnerships only (programs go through the RPCs below).
  create policy volunteers_all on volunteers for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
  create policy volunteer_assignments_all on volunteer_assignments for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
  create policy volunteer_items_all on volunteer_items for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
  create policy volunteer_step_checks_all on volunteer_step_checks for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
  create policy volunteer_events_all on volunteer_events for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
exception when duplicate_object then null;
end $$;

-- ─── Handoff helpers ─────────────────────────────────────────────────
-- One task per lead (source_system 'volunteer'), which rings their bell via
-- the existing task trigger and lands in Incoming tasks.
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
  v_prog volunteer_programs;
  v_lead uuid;
  v_dept department;
begin
  select * into v_prog from volunteer_programs where key = p_program;
  if not found then return; end if;
  v_dept := (case v_prog.room when 'lcp' then 'lcp' when 'twin-oaks' then 'toc' else 'partnerships' end)::department;
  foreach v_lead in array v_prog.lead_ids loop
    perform emit_system_task('volunteer', p_ref || ':' || v_lead::text, v_lead, p_title, v_dept, p_priority, p_due, p_notes);
  end loop;
end $$;

create or replace function volunteer_close_tasks(p_ref_prefix text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  update tasks set status = 'done', updated_at = now()
   where source_system = 'volunteer'
     and source_ref like p_ref_prefix || '%'
     and status <> 'done';
end $$;

create or replace function volunteer_log(p_partner uuid, p_text text) returns void
  language sql security definer set search_path = public as $$
  insert into volunteer_events (partner_id, actor_id, text) values (p_partner, auth.uid(), p_text);
$$;

-- Today in Pacific time (never slice a timestamptz for a date).
create or replace function volunteer_today() returns date
  language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;

-- ─── Is a role cleared? ──────────────────────────────────────────────
-- All Partnerships-handled items the assignment needs are done, cleared (for
-- checks) and not expired.
create or replace function volunteer_assignment_missing(p_assignment uuid) returns text[]
  language sql security definer set search_path = public stable as $$
  select coalesce(array_agg(r.label order by r.sort), '{}')
  from volunteer_assignments a
  left join volunteer_roles ro on ro.id = a.role_id
  join volunteer_requirements r on r.active and r.handled_by = 'partnerships' and (
        r.applies = 'everyone'
     or (r.applies = 'bg_check' and coalesce(ro.needs_bg_check, false))
     or (r.applies = 'driving'  and a.drives)
     or (r.applies = 'role'     and r.key = any(coalesce(ro.requirement_keys, '{}')))
  )
  left join volunteer_items i on i.partner_id = a.partner_id and i.requirement_key = r.key
  where a.id = p_assignment
    and not (
      i.done_on is not null
      and coalesce(i.result, 'cleared') = 'cleared'
      and (i.expires_on is null or i.expires_on >= volunteer_today())
    );
$$;

-- Moves any role whose paperwork is now complete to Active and tells its
-- program. Call after any paperwork change or decision.
create or replace function volunteer_recompute(p_partner uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  a record;
  v_name text;
begin
  select name into v_name from partners where id = p_partner;
  for a in
    select va.*, ro.name as role_name, vp.label as program_label
      from volunteer_assignments va
      left join volunteer_roles ro on ro.id = va.role_id
      join volunteer_programs vp on vp.key = va.program_key
     where va.partner_id = p_partner and va.status = 'screening' and va.role_id is not null
  loop
    if cardinality(volunteer_assignment_missing(a.id)) = 0 then
      update volunteer_assignments set status = 'active', active_at = now() where id = a.id;
      perform volunteer_close_tasks('vol:screen:' || a.id::text);
      perform volunteer_emit_to_leads(a.program_key, 'vol:cleared:' || a.id::text,
        v_name || ' is cleared to serve as ' || a.role_name,
        'Partnerships finished the paperwork. ' || v_name || ' is ready for ' || a.program_label || ' to train, schedule and lead.');
      perform volunteer_log(p_partner, 'Cleared to serve as ' || a.role_name || ' (' || a.program_label || ')');
    end if;
  end loop;

  -- Directory sub-categories follow the programs they serve in
  -- (Prayer / LCP / General), so the Prayer roster and Directory filters stay right.
  -- Someone filed as a Donor or Community Partner gains Volunteer as a second category.
  update partners p set
    secondary_types = case
      when p.type = 'volunteer' or 'volunteer' = any(p.secondary_types) then p.secondary_types
      else p.secondary_types || 'volunteer'::partner_type end,
    volunteer_sub_categories = (
    select coalesce(array_agg(distinct s), '{}') from (
      select unnest(p.volunteer_sub_categories) as s
      union
      select case va.program_key when 'partnerships' then 'prayer' when 'lcp' then 'lcp' else 'general' end
        from volunteer_assignments va where va.partner_id = p.id and va.status = 'active'
    ) x
  )
  where p.id = p_partner
    and exists (select 1 from volunteer_assignments va where va.partner_id = p.id and va.status = 'active');
end $$;

grant execute on function volunteer_recompute(uuid) to authenticated;
grant execute on function volunteer_assignment_missing(uuid) to authenticated;

-- ─── Partnerships actions ────────────────────────────────────────────
-- Add a volunteer: an existing Directory record (p_partner) or a new one.
create or replace function volunteer_create(
  p_partner      uuid,
  p_first        text,
  p_last         text,
  p_email        text,
  p_phone        text,
  p_source       text,
  p_interests    text,
  p_availability text,
  p_about        text,
  p_status       text default 'inquiry'
) returns uuid
  language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_partner; v_name text;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  if v_id is null then
    v_name := trim(coalesce(p_first, '') || ' ' || coalesce(p_last, ''));
    if v_name = '' then raise exception 'A name is required.'; end if;
    insert into partners (name, first_name, last_name, email, phone, type, sub_category, source)
    values (v_name, nullif(trim(p_first), ''), nullif(trim(p_last), ''), nullif(trim(p_email), ''),
            nullif(trim(p_phone), ''), 'volunteer', 'individual', nullif(trim(p_source), ''))
    returning id into v_id;
  end if;
  insert into volunteers (partner_id, status, source, interests, availability, about, created_by)
  values (v_id, coalesce(p_status, 'inquiry'), nullif(trim(p_source), ''), nullif(trim(p_interests), ''),
          nullif(trim(p_availability), ''), nullif(trim(p_about), ''), auth.uid())
  on conflict (partner_id) do nothing;
  perform volunteer_log(v_id, 'Added to Volunteers' || coalesce(' · ' || nullif(trim(p_source), ''), ''));
  return v_id;
end $$;

-- Record paperwork for a person (or clear it with p_clear). Expiry for
-- things that need redoing is worked out from the requirement's renewal
-- months unless a date is given.
create or replace function volunteer_save_item(
  p_partner    uuid,
  p_key        text,
  p_sent_on    date,
  p_done_on    date,
  p_result     text,
  p_expires_on date,
  p_note       text,
  p_clear      boolean default false
) returns void
  language plpgsql security definer set search_path = public as $$
declare
  q volunteer_requirements; v_exp date := p_expires_on;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  select * into q from volunteer_requirements where key = p_key;
  if not found then raise exception 'Unknown paperwork item.'; end if;
  if p_clear then
    delete from volunteer_items where partner_id = p_partner and requirement_key = p_key;
    perform volunteer_log(p_partner, q.label || ' cleared from the record');
    return;
  end if;
  if v_exp is null and p_done_on is not null and q.renew_months is not null then
    v_exp := (p_done_on + make_interval(months => q.renew_months))::date;
  end if;
  insert into volunteer_items (partner_id, requirement_key, sent_on, done_on, result, expires_on, note, updated_at, updated_by)
  values (p_partner, p_key, p_sent_on, p_done_on, p_result, v_exp, p_note, now(), auth.uid())
  on conflict (partner_id, requirement_key) do update
     set sent_on = excluded.sent_on, done_on = excluded.done_on, result = excluded.result,
         expires_on = excluded.expires_on, note = excluded.note,
         reminder_sent_at = case when excluded.expires_on is distinct from volunteer_items.expires_on
                                 then null else volunteer_items.reminder_sent_at end,
         updated_at = now(), updated_by = auth.uid();
  if v_exp is null or v_exp > volunteer_today() + 60 then
    perform volunteer_close_tasks('vol:exp:' || p_partner::text || ':' || p_key || ':');
  end if;
  perform volunteer_log(p_partner,
    q.label || case
      when p_done_on is not null and p_result = 'not_cleared' then ': not cleared'
      when p_done_on is not null then ' done' || coalesce(' (good until ' || to_char(v_exp, 'Mon FMDD, YYYY') || ')', '')
      when p_sent_on is not null then ' sent'
      else ' updated' end);
  perform volunteer_recompute(p_partner);
end $$;

-- Send reminder: the email itself opens in the staff member's own mail app;
-- this records that it went out (and who sent it).
create or replace function volunteer_mark_reminder_sent(p_partner uuid, p_key text) returns void
  language plpgsql security definer set search_path = public as $$
declare v_label text;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  update volunteer_items set reminder_sent_at = now(), reminder_sent_by = auth.uid()
   where partner_id = p_partner and requirement_key = p_key;
  select label into v_label from volunteer_requirements where key = p_key;
  perform volunteer_log(p_partner, 'Reminder sent about ' || v_label);
end $$;

grant execute on function volunteer_create(uuid, text, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function volunteer_save_item(uuid, text, date, date, text, date, text, boolean) to authenticated;
grant execute on function volunteer_mark_reminder_sent(uuid, text) to authenticated;

-- Introduce a volunteer to a program (Full path): the program's leads get
-- "New volunteer to meet".
create or replace function volunteer_send_to_program(p_partner uuid, p_program text) returns uuid
  language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_name text; v_label text;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  select name into v_name from partners where id = p_partner;
  select label into v_label from volunteer_programs where key = p_program;
  select id into v_id from volunteer_assignments
   where partner_id = p_partner and program_key = p_program and status = 'meeting';
  if v_id is null then
    insert into volunteer_assignments (partner_id, program_key, status, sent_at, sent_by)
    values (p_partner, p_program, 'meeting', now(), auth.uid()) returning id into v_id;
  end if;
  update volunteers set status = 'placed', status_changed_at = now()
   where partner_id = p_partner and status in ('inquiry', 'paperwork');
  perform volunteer_emit_to_leads(p_program, 'vol:meet:' || v_id::text,
    'New volunteer to meet: ' || v_name,
    'Partnerships finished ' || v_name || '''s general paperwork. Meet them however ' || v_label
      || ' usually does, then open the Volunteers tab and choose Yes (with the role) or Not right now.');
  perform volunteer_log(p_partner, 'Sent to ' || v_label || ' to meet');
  return v_id;
end $$;

-- Add a role directly (Light / One-time paths, or Partnerships' own Prayer
-- team): no meeting step.
create or replace function volunteer_add_role_direct(p_partner uuid, p_role uuid, p_drives boolean default false) returns uuid
  language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_role volunteer_roles;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  select * into v_role from volunteer_roles where id = p_role;
  if not found then raise exception 'That role no longer exists.'; end if;
  select id into v_id from volunteer_assignments
   where partner_id = p_partner and role_id = p_role and status in ('screening', 'active');
  if v_id is null then
    insert into volunteer_assignments (partner_id, program_key, role_id, status, drives, decided_at, decided_by)
    values (p_partner, v_role.program_key, p_role, 'screening', p_drives, now(), auth.uid())
    returning id into v_id;
  end if;
  update volunteers set status = 'placed', status_changed_at = now()
   where partner_id = p_partner and status in ('inquiry', 'paperwork');
  perform volunteer_log(p_partner, 'Added as ' || v_role.name);
  perform volunteer_recompute(p_partner);
  return v_id;
end $$;

-- Partnerships nudges a program about someone still waiting to be met.
create or replace function volunteer_nudge_program(p_assignment uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  a volunteer_assignments; v_name text;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  select * into a from volunteer_assignments where id = p_assignment and status = 'meeting';
  if not found then return; end if;
  select name into v_name from partners where id = a.partner_id;
  perform volunteer_emit_to_leads(a.program_key,
    'vol:meetnudge:' || a.id::text || ':' || to_char(now(), 'YYYYMMDDHH24MI'),
    'Reminder: ' || v_name || ' is still waiting to meet you',
    'Partnerships sent ' || v_name || ' over on ' || to_char(a.sent_at at time zone 'America/Los_Angeles', 'Mon DD')
      || '. Open the Volunteers tab to say Yes or Not right now.', 'p2');
  perform volunteer_log(a.partner_id, 'Nudged the program to meet them');
end $$;

-- Partnerships closes out a declined or stepping-back role.
create or replace function volunteer_close_out(p_assignment uuid, p_note text default null) returns void
  language plpgsql security definer set search_path = public as $$
declare
  a volunteer_assignments; v_role text;
begin
  if not partnerships_has_access() then raise exception 'Only Partnerships can do this.'; end if;
  select * into a from volunteer_assignments where id = p_assignment;
  if not found then return; end if;
  select name into v_role from volunteer_roles where id = a.role_id;
  update volunteer_assignments
     set status = case when status = 'declined' then 'declined' else 'ended' end,
         ended_at = coalesce(ended_at, now()),
         closed_out_at = now(),
         end_note = coalesce(p_note, end_note)
   where id = p_assignment;
  perform volunteer_close_tasks('vol:end:' || a.id::text);
  perform volunteer_close_tasks('vol:declined:' || a.id::text);
  perform volunteer_close_tasks('vol:screen:' || a.id::text);
  perform volunteer_close_tasks('vol:meet:' || a.id::text);
  perform volunteer_log(a.partner_id, 'Closed out' || coalesce(' ' || v_role, '') || coalesce(': ' || p_note, ''));
  -- Nothing open left → the person is stepped back (door stays open).
  if not exists (select 1 from volunteer_assignments
                  where partner_id = a.partner_id and status in ('meeting', 'screening', 'active')) then
    update volunteers set status = 'stepped_back', status_changed_at = now() where partner_id = a.partner_id;
  end if;
end $$;

-- ─── Program actions (LCP, Twin Oaks, General, Prayer) ───────────────
-- The program's view of its own volunteers. Only what the program needs:
-- contact info, what they said on their application, role, Cleared or Being
-- screened, the program's own steps. Never check details.
create or replace function volunteer_program_list(p_program text) returns jsonb
  language plpgsql security definer set search_path = public stable as $$
begin
  if not volunteer_program_access(p_program) then
    raise exception 'You don''t have access to these volunteers.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'assignment_id',    a.id,
      'partner_id',       a.partner_id,
      'name',             p.name,
      'email',            p.email,
      'phone',            p.phone,
      'status',           a.status,
      'role_id',          a.role_id,
      'role_name',        ro.name,
      'drives',           a.drives,
      'sent_at',          a.sent_at,
      'active_at',        a.active_at,
      'decision_note',    a.decision_note,
      'end_requested_at', a.end_requested_at,
      'interests',        v.interests,
      'availability',     v.availability,
      'about',            v.about,
      'best_contact',     v.best_contact,
      'missing_count',    cardinality(volunteer_assignment_missing(a.id)),
      'next_expiry',      (select min(i.expires_on) from volunteer_items i
                            where i.partner_id = a.partner_id and i.expires_on is not null
                              and i.expires_on >= volunteer_today()),
      'steps',            coalesce((select jsonb_agg(jsonb_build_object(
                              'key', r.key, 'label', r.label,
                              'done_on', sc.done_on) order by r.sort)
                            from volunteer_requirements r
                            left join volunteer_step_checks sc on sc.assignment_id = a.id and sc.requirement_key = r.key
                            where r.handled_by = 'program' and r.active
                              and r.key = any(coalesce(ro.requirement_keys, '{}'))), '[]'::jsonb)
    ) order by a.status, p.name)
    from volunteer_assignments a
    join partners p on p.id = a.partner_id
    join volunteers v on v.partner_id = a.partner_id
    left join volunteer_roles ro on ro.id = a.role_id
    where a.program_key = p_program
      and a.status in ('meeting', 'screening', 'active')
  ), '[]'::jsonb);
end $$;

-- Yes (with one or more roles) or Not right now.
create or replace function volunteer_program_decide(
  p_assignment uuid,
  p_yes        boolean,
  p_role_ids   uuid[],
  p_drives     boolean default false,
  p_note       text default null
) returns void
  language plpgsql security definer set search_path = public as $$
declare
  a volunteer_assignments; v_name text; v_label text; v_role uuid; v_first boolean := true;
  v_roles text; v_new uuid;
begin
  select * into a from volunteer_assignments where id = p_assignment;
  if not found then raise exception 'That volunteer is no longer waiting on a decision.'; end if;
  if not volunteer_program_access(a.program_key) then raise exception 'You don''t have access to these volunteers.'; end if;
  if a.status <> 'meeting' then raise exception 'A decision was already made for this volunteer.'; end if;
  select name into v_name from partners where id = a.partner_id;
  select label into v_label from volunteer_programs where key = a.program_key;
  perform volunteer_close_tasks('vol:meet:' || a.id::text);
  perform volunteer_close_tasks('vol:meetnudge:' || a.id::text);
  perform volunteer_close_tasks('vol:wait:' || a.id::text);

  if not p_yes then
    update volunteer_assignments
       set status = 'declined', decided_at = now(), decided_by = auth.uid(), decision_note = p_note
     where id = a.id;
    perform volunteer_emit_to_leads('partnerships', 'vol:declined:' || a.id::text,
      v_label || ' said not right now: ' || v_name || '. Send a kind close-out.',
      coalesce(v_label || '''s note: ' || p_note, null));
    perform volunteer_log(a.partner_id, v_label || ' said not right now' || coalesce(': ' || p_note, ''));
    return;
  end if;

  if p_role_ids is null or cardinality(p_role_ids) = 0 then
    raise exception 'Pick at least one role.';
  end if;
  if exists (select 1 from unnest(p_role_ids) rid
              where not exists (select 1 from volunteer_roles r where r.id = rid and r.program_key = a.program_key)) then
    raise exception 'One of those roles belongs to a different program.';
  end if;

  foreach v_role in array p_role_ids loop
    if v_first then
      update volunteer_assignments
         set role_id = v_role, status = 'screening', drives = coalesce(p_drives, false),
             decided_at = now(), decided_by = auth.uid(), decision_note = p_note
       where id = a.id;
      v_new := a.id;
      v_first := false;
    else
      insert into volunteer_assignments (partner_id, program_key, role_id, status, drives, sent_at, sent_by,
                                         decided_at, decided_by, decision_note)
      values (a.partner_id, a.program_key, v_role, 'screening', coalesce(p_drives, false), a.sent_at, a.sent_by,
              now(), auth.uid(), p_note)
      returning id into v_new;
    end if;
    -- One Partnerships task per role, so it can close when that role is cleared.
    if cardinality(volunteer_assignment_missing(v_new)) > 0 then
      perform volunteer_emit_to_leads('partnerships', 'vol:screen:' || v_new::text,
        v_label || ' said yes: ' || v_name || ' as ' || (select name from volunteer_roles where id = v_role)
          || '. Send what''s still needed.',
        'Still needed: ' || array_to_string(volunteer_assignment_missing(v_new), ', ')
          || coalesce(E'\n\n' || v_label || '''s note: ' || p_note, ''));
    end if;
  end loop;

  select string_agg(name, ', ' order by name) into v_roles from volunteer_roles where id = any(p_role_ids);
  perform volunteer_log(a.partner_id, v_label || ' said yes, as ' || v_roles || case when p_drives then ' (drives participants)' else '' end);
  perform volunteer_recompute(a.partner_id);
end $$;

create or replace function volunteer_program_set_step(p_assignment uuid, p_key text, p_done boolean) returns void
  language plpgsql security definer set search_path = public as $$
declare a volunteer_assignments; v_label text;
begin
  select * into a from volunteer_assignments where id = p_assignment;
  if not found or not volunteer_program_access(a.program_key) then
    raise exception 'You don''t have access to these volunteers.';
  end if;
  select label into v_label from volunteer_requirements where key = p_key;
  if p_done then
    insert into volunteer_step_checks (assignment_id, requirement_key, done_on, done_by)
    values (p_assignment, p_key, volunteer_today(), auth.uid())
    on conflict (assignment_id, requirement_key) do nothing;
    perform volunteer_log(a.partner_id, v_label || ' done');
  else
    delete from volunteer_step_checks where assignment_id = p_assignment and requirement_key = p_key;
    perform volunteer_log(a.partner_id, v_label || ' unchecked');
  end if;
end $$;

-- The program says someone is done with a role → Partnerships closes it out.
create or replace function volunteer_program_mark_done(p_assignment uuid, p_note text default null) returns void
  language plpgsql security definer set search_path = public as $$
declare a volunteer_assignments; v_name text; v_role text; v_label text;
begin
  select * into a from volunteer_assignments where id = p_assignment;
  if not found or not volunteer_program_access(a.program_key) then
    raise exception 'You don''t have access to these volunteers.';
  end if;
  if a.end_requested_at is not null then return; end if;
  select name into v_name from partners where id = a.partner_id;
  select name into v_role from volunteer_roles where id = a.role_id;
  select label into v_label from volunteer_programs where key = a.program_key;
  update volunteer_assignments
     set end_requested_at = now(), end_requested_by = auth.uid(), end_note = p_note
   where id = p_assignment;
  perform volunteer_emit_to_leads('partnerships', 'vol:end:' || a.id::text,
    v_name || ' is stepping back from ' || coalesce(v_role, v_label) || '. Close out the record and say thank you.',
    coalesce(v_label || '''s note: ' || p_note, null));
  perform volunteer_log(a.partner_id, v_label || ' marked them done with ' || coalesce(v_role, 'their role') || coalesce(': ' || p_note, ''));
end $$;

grant execute on function volunteer_program_list(text) to authenticated;
grant execute on function volunteer_program_decide(uuid, boolean, uuid[], boolean, text) to authenticated;
grant execute on function volunteer_program_set_step(uuid, text, boolean) to authenticated;
grant execute on function volunteer_program_mark_done(uuid, text) to authenticated;
grant execute on function volunteer_send_to_program(uuid, text) to authenticated;
grant execute on function volunteer_add_role_direct(uuid, uuid, boolean) to authenticated;
grant execute on function volunteer_nudge_program(uuid) to authenticated;
grant execute on function volunteer_close_out(uuid, text) to authenticated;

-- ─── Daily reminders ─────────────────────────────────────────────────
-- 1. Someone has waited 7+ days to be met → Partnerships gets a task (with a
--    Nudge button on the Volunteers tab).
-- 2. Paperwork expiring: warnings 60, 30 and 14 days ahead → Partnerships only.
--    Each step is its own task so each one rings the bell; the earlier one closes.
--    Nothing is emailed to the volunteer automatically.
create or replace function emit_volunteer_reminders() returns void
  language plpgsql security definer set search_path = public as $$
declare
  r record; v_bucket int; v_days int; v_title text;
begin
  for r in
    select a.id, a.partner_id, p.name, vp.label
      from volunteer_assignments a
      join partners p on p.id = a.partner_id
      join volunteer_programs vp on vp.key = a.program_key
     where a.status = 'meeting' and a.sent_at <= now() - interval '7 days'
  loop
    perform volunteer_emit_to_leads('partnerships', 'vol:wait:' || r.id::text,
      r.name || ' is still waiting to meet ' || r.label,
      'Use Nudge on the Volunteers tab to remind ' || r.label || '.');
  end loop;

  for r in
    select i.partner_id, i.requirement_key, i.expires_on, p.name, q.label
      from volunteer_items i
      join volunteers v on v.partner_id = i.partner_id and v.status <> 'stepped_back'
      join partners p on p.id = i.partner_id
      join volunteer_requirements q on q.key = i.requirement_key
     where i.expires_on is not null
       and exists (select 1 from volunteer_assignments a
                    where a.partner_id = i.partner_id and a.status in ('screening', 'active'))
  loop
    v_days := r.expires_on - volunteer_today();
    if v_days > 60 then
      perform volunteer_close_tasks('vol:exp:' || r.partner_id::text || ':' || r.requirement_key || ':');
      continue;
    end if;
    v_bucket := case when v_days <= 14 then 14 when v_days <= 30 then 30 else 60 end;
    v_title := r.name || ': ' || r.label || ' expires ' || to_char(r.expires_on, 'Mon FMDD')
      || case when v_days < 0 then ' (already expired)' else ' (in ' || v_days || ' days)' end;
    -- close the earlier warning, open this one
    update tasks set status = 'done', updated_at = now()
     where source_system = 'volunteer'
       and source_ref like 'vol:exp:' || r.partner_id::text || ':' || r.requirement_key || ':%'
       and source_ref not like 'vol:exp:' || r.partner_id::text || ':' || r.requirement_key || ':' || v_bucket || ':%'
       and status <> 'done';
    perform volunteer_emit_to_leads('partnerships',
      'vol:exp:' || r.partner_id::text || ':' || r.requirement_key || ':' || v_bucket,
      v_title,
      'Use Send reminder on the Volunteers tab to email them, then record the new one when it comes in.',
      case v_bucket when 14 then 'p1'::priority when 30 then 'p2'::priority else 'p3'::priority end,
      r.expires_on);
  end loop;
end $$;

grant execute on function emit_volunteer_reminders() to authenticated;

do $$ begin
  perform cron.schedule('volunteer-reminders-daily', '5 13 * * *', 'SELECT emit_volunteer_reminders();');
exception when others then null;
end $$;

-- ─── Lock down internal helpers ──────────────────────────────────────
-- These are only ever called from inside the functions above (which check
-- access first). Nobody should call them straight from the app.
revoke execute on function volunteer_emit_to_leads(text, text, text, text, priority, date) from public, anon, authenticated;
revoke execute on function volunteer_close_tasks(text) from public, anon, authenticated;
revoke execute on function volunteer_log(uuid, text) from public, anon, authenticated;
revoke execute on function emit_volunteer_reminders() from public, anon;
revoke execute on function volunteer_recompute(uuid) from public, anon;
