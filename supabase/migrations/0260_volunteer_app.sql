-- ============================================================
-- 0260 — Volunteer app (the volunteers' own sign-in)
-- Run AFTER 0257, 0258.
--
-- • Sign-in: same as the LCP portal (email + a password they create the first
--   time). Only emails on the volunteer list can create an account: the
--   existing sign-up check (handle_new_user) gains a third allowlist after
--   staff and LifeChange families. Stepped-back volunteers can't sign up.
-- • Volunteers never read tables directly. Everything they see or do goes
--   through the volunteer_app_* functions below, which only ever return the
--   signed-in volunteer's own information.
-- • Each program gets a contact phone + email for volunteers ("Your people":
--   the first name comes from the program's volunteer lead, never typed in).
-- • Hours: volunteers confirm hours for dates they were on, or log other time.
-- • Paperwork uploads (license, insurance card) go to a private storage
--   bucket; Partnerships gets a task to check them.
-- • "Every Thursday" requests: a volunteer can ask to become a need's regular.
-- Idempotent.
-- ============================================================

-- ─── Accounts ────────────────────────────────────────────────────────
alter table volunteers add column if not exists auth_id uuid unique references auth.users(id) on delete set null;

create or replace function handle_new_user() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if new.email is null then
    raise exception 'No email on account';
  end if;

  -- Staff (Google sign-in, allowlisted by profiles)
  if exists (
    select 1 from profiles
    where lower(trim(email)) = lower(trim(new.email)) and active = false
  ) then
    raise exception 'This Sparrow staff account (%) has been deactivated', new.email;
  end if;

  update profiles set id = new.id
  where lower(trim(email)) = lower(trim(new.email)) and active = true;
  if found then
    return new;
  end if;

  -- LifeChange family (email + password, allowlisted by families.login_email)
  update families set auth_id = new.id
  where lower(trim(login_email)) = lower(trim(new.email)) and active = true;
  if found then
    return new;
  end if;

  -- Volunteer (email + password, allowlisted by their Directory email; 0260)
  update volunteers v set auth_id = new.id
    from partners p
   where p.id = v.partner_id
     and lower(trim(p.email)) = lower(trim(new.email))
     and v.status <> 'stepped_back';
  if found then
    return new;
  end if;

  raise exception 'Email % is not on the Sparrow roster (staff, LifeChange family or volunteer)', new.email;
end $$;

-- The signed-in volunteer's Directory id (null for staff / families).
create or replace function current_volunteer() returns uuid
  language sql security definer set search_path = public stable as $$
  select partner_id from volunteers where auth_id = auth.uid() and status <> 'stepped_back' limit 1;
$$;

-- ─── Program contacts ────────────────────────────────────────────────
alter table volunteer_programs add column if not exists contact_phone text;
alter table volunteer_programs add column if not exists contact_email text;

-- ─── Hours ───────────────────────────────────────────────────────────
create table if not exists volunteer_hours (
  id          uuid primary key default gen_random_uuid(),
  partner_id  uuid not null references volunteers(partner_id) on delete cascade,
  need_id     uuid references volunteer_needs(id) on delete set null,
  occurs_on   date not null,
  hours       numeric(5,2) not null check (hours >= 0 and hours <= 24),
  what        text,
  entered_by  text not null default 'volunteer' check (entered_by in ('volunteer', 'staff')),
  created_at  timestamptz not null default now()
);
create index if not exists volunteer_hours_partner_idx on volunteer_hours (partner_id, occurs_on desc);

alter table volunteer_hours enable row level security;
do $$ begin
  create policy volunteer_hours_all on volunteer_hours for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
exception when duplicate_object then null;
end $$;

-- ─── Paperwork uploads + "be the regular" requests ───────────────────
alter table volunteer_items add column if not exists file_path text;
alter table volunteer_need_signups add column if not exists wants_regular boolean not null default false;

insert into storage.buckets (id, name, public, file_size_limit)
values ('volunteer-docs', 'volunteer-docs', false, 10485760)  -- 10 MB
on conflict (id) do nothing;

do $$ begin
  create policy "Partnerships can read volunteer documents"
    on storage.objects for select to authenticated
    using (bucket_id = 'volunteer-docs' and partnerships_has_access());
exception when duplicate_object then null;
end $$;
do $$ begin
  -- A volunteer may only upload into their own folder: <their partner id>/...
  create policy "Volunteers upload their own documents"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'volunteer-docs' and (storage.foldername(name))[1] = current_volunteer()::text);
exception when duplicate_object then null;
end $$;

-- ─── Approving "be the regular" requests ─────────────────────────────
-- Same as 0258's volunteer_need_decide, plus: approving a request that asked
-- for every date makes them the need's regular from that date on.
create or replace function volunteer_need_decide(p_need uuid, p_date date, p_partner uuid, p_yes boolean) returns void
  language plpgsql security definer set search_path = public as $$
declare n volunteer_needs; s volunteer_need_signups;
begin
  select * into n from volunteer_needs where id = p_need;
  if not found or not volunteer_program_access(n.program_key) then raise exception 'You don''t have access to this need.'; end if;
  select * into s from volunteer_need_signups
   where need_id = p_need and occurs_on = p_date and partner_id = p_partner and status = 'requested';
  if not found then return; end if;
  if p_yes and volunteer_need_filled(p_need, p_date) >= n.spots then
    raise exception 'That date is already full.';
  end if;
  if p_yes and s.wants_regular then
    delete from volunteer_need_signups where need_id = p_need and occurs_on = p_date and partner_id = p_partner;
    insert into volunteer_need_regulars (need_id, partner_id, since)
    values (p_need, p_partner, p_date)
    on conflict (need_id, partner_id) do update set since = least(volunteer_need_regulars.since, excluded.since), until = null;
  else
    update volunteer_need_signups
       set status = case when p_yes then 'confirmed' else 'declined' end, decided_at = now(), decided_by = auth.uid()
     where need_id = p_need and occurs_on = p_date and partner_id = p_partner;
  end if;
  perform volunteer_close_tasks('vol:req:' || p_need::text || ':' || p_date::text || ':' || p_partner::text);
  if volunteer_need_filled(p_need, p_date) >= n.spots then
    perform volunteer_close_tasks('vol:open:' || p_need::text || ':' || p_date::text);
    perform volunteer_close_tasks('vol:off:' || p_need::text || ':' || p_date::text);
  end if;
end $$;

-- ─── What a volunteer can take ───────────────────────────────────────
-- Active in the need's program, and (if the need names roles) active in one of them.
create or replace function volunteer_can_take(p_partner uuid, p_need uuid) returns boolean
  language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from volunteer_needs n
      join volunteer_assignments a on a.partner_id = p_partner and a.program_key = n.program_key and a.status = 'active'
     where n.id = p_need and n.active
       and (cardinality(n.role_ids) = 0 or a.role_id = any(n.role_ids))
  );
$$;

-- The volunteer's schedule between two dates: their own dates plus open
-- spots they can take. my_status: regular | confirmed | off | requested | open
create or replace function volunteer_app_schedule(p_from date, p_to date) returns jsonb
  language plpgsql security definer set search_path = public stable as $$
declare
  v_me uuid := current_volunteer(); n volunteer_needs; d date; v_out jsonb := '[]'::jsonb;
  v_status text; v_open int; v_is_regular boolean; v_sign volunteer_need_signups; v_prog text;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  if p_to - p_from > 62 then p_to := p_from + 62; end if;
  for n in
    select nd.* from volunteer_needs nd
     where nd.active
       and (volunteer_can_take(v_me, nd.id)
            or exists (select 1 from volunteer_need_regulars r where r.need_id = nd.id and r.partner_id = v_me)
            or exists (select 1 from volunteer_need_signups s where s.need_id = nd.id and s.partner_id = v_me))
  loop
    select label into v_prog from volunteer_programs where key = n.program_key;
    for d in select * from volunteer_need_dates(n.id, p_from, p_to) loop
      v_is_regular := exists (select 1 from volunteer_need_regulars r
                               where r.need_id = n.id and r.partner_id = v_me and r.since <= d and (r.until is null or r.until >= d));
      select * into v_sign from volunteer_need_signups s where s.need_id = n.id and s.occurs_on = d and s.partner_id = v_me;
      v_open := n.spots - volunteer_need_filled(n.id, d);
      v_status := case
        when v_is_regular and v_sign.status = 'cant_make_it' then 'off'
        when v_is_regular then 'regular'
        when v_sign.status = 'confirmed' then 'confirmed'
        when v_sign.status = 'requested' then 'requested'
        when v_open > 0 and volunteer_can_take(v_me, n.id) and coalesce(v_sign.status, '') <> 'declined' then 'open'
        else null end;
      if v_status is not null then
        v_out := v_out || jsonb_build_object(
          'need_id', n.id, 'date', d, 'title', n.title, 'program', v_prog, 'program_key', n.program_key,
          'start_time', n.start_time, 'end_time', n.end_time, 'location', n.location, 'notes', n.notes,
          'repeat', n.repeat, 'approval', n.approval, 'open', greatest(v_open, 0), 'spots', n.spots,
          'my_status', v_status, 'wants_regular', coalesce(v_sign.wants_regular, false),
          'filled_by_other', case when v_status = 'off' then (
              select p.name from volunteer_need_signups s join partners p on p.id = s.partner_id
               where s.need_id = n.id and s.occurs_on = d and s.status = 'confirmed' limit 1) end
        );
      end if;
      v_sign := null;
    end loop;
  end loop;
  return (select coalesce(jsonb_agg(x order by x->>'date', x->>'start_time'), '[]'::jsonb) from jsonb_array_elements(v_out) x);
end $$;

-- Everything the Home screen needs, in one call.
create or replace function volunteer_app_home() returns jsonb
  language plpgsql security definer set search_path = public stable as $$
declare
  v_me uuid := current_volunteer(); v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_person jsonb; v_roles jsonb; v_todo jsonb; v_contacts jsonb; v_hours_due jsonb; v_hours_year numeric;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;

  select jsonb_build_object('name', p.name, 'first_name', coalesce(p.first_name, split_part(p.name, ' ', 1)),
                            'email', p.email, 'phone', p.phone)
    into v_person from partners p where p.id = v_me;

  select coalesce(jsonb_agg(jsonb_build_object(
           'role', coalesce(ro.name, 'Getting to know ' || vp.label), 'program', vp.label,
           'status', a.status, 'drives', a.drives) order by vp.sort, ro.name), '[]'::jsonb)
    into v_roles
    from volunteer_assignments a
    join volunteer_programs vp on vp.key = a.program_key
    left join volunteer_roles ro on ro.id = a.role_id
   where a.partner_id = v_me and a.status in ('meeting', 'screening', 'active');

  -- Paperwork the volunteer can act on: forms to sign (with a link), cards to
  -- upload, and anything expiring within 60 days.
  select coalesce(jsonb_agg(t order by (t->>'sort')::int), '[]'::jsonb) into v_todo from (
    select distinct on (r.key) jsonb_build_object(
      'key', r.key, 'label', r.label, 'kind', r.kind, 'link_url', r.link_url,
      'asks_expiration', r.asks_expiration, 'expires_on', i.expires_on, 'sort', r.sort,
      'reason', case when i.done_on is null then 'needed' else 'expiring' end) as t
    from volunteer_assignments a
    left join volunteer_roles ro on ro.id = a.role_id
    join volunteer_requirements r on r.active and r.handled_by = 'partnerships' and r.kind in ('form', 'upload') and (
          r.applies = 'everyone'
       or (r.applies = 'bg_check' and coalesce(ro.needs_bg_check, false))
       or (r.applies = 'driving' and a.drives)
       or (r.applies = 'role' and r.key = any(coalesce(ro.requirement_keys, '{}'))))
    left join volunteer_items i on i.partner_id = a.partner_id and i.requirement_key = r.key
    where a.partner_id = v_me and a.status in ('meeting', 'screening', 'active')
      and (i.done_on is null or (i.expires_on is not null and i.expires_on <= v_today + 60))
      and (r.link_url is not null or r.kind = 'upload')
    order by r.key
  ) x;

  -- "Your people": each program they serve in, plus Partnerships.
  select coalesce(jsonb_agg(jsonb_build_object(
           'program', vp.label,
           'role', case when vp.key = 'partnerships' then 'Partnerships' else vp.label || ' volunteer coordinator' end,
           'first_name', (select split_part(pr.full_name, ' ', 1) from profiles pr where pr.id = vp.lead_ids[1]),
           'phone', vp.contact_phone, 'email', vp.contact_email,
           'about', case when vp.key = 'partnerships' then 'Paperwork and questions' else 'Your day-to-day contact' end)
           order by (vp.key = 'partnerships'), vp.sort), '[]'::jsonb)
    into v_contacts
    from volunteer_programs vp
   where vp.key = 'partnerships'
      or exists (select 1 from volunteer_assignments a where a.partner_id = v_me and a.program_key = vp.key
                   and a.status in ('meeting', 'screening', 'active'));

  -- Dates in the last 30 days they were on, with no hours entered yet.
  select coalesce(jsonb_agg(x order by x->>'date' desc), '[]'::jsonb) into v_hours_due
    from jsonb_array_elements(volunteer_app_schedule(v_today - 30, v_today - 1)) x
   where x->>'my_status' in ('regular', 'confirmed')
     and not exists (select 1 from volunteer_hours h where h.partner_id = v_me
                      and h.need_id = (x->>'need_id')::uuid and h.occurs_on = (x->>'date')::date);

  select coalesce(sum(hours), 0) into v_hours_year from volunteer_hours
   where partner_id = v_me and occurs_on >= date_trunc('year', v_today)::date;

  return jsonb_build_object(
    'me', v_person, 'roles', v_roles, 'todo', v_todo, 'contacts', v_contacts,
    'upcoming', volunteer_app_schedule(v_today, v_today + 13),
    'hours_due', v_hours_due, 'hours_this_year', v_hours_year, 'today', v_today);
end $$;

-- Ask to take a spot (or, with p_every, to be the regular from that date on).
create or replace function volunteer_app_ask(p_need uuid, p_date date, p_every boolean default false) returns text
  language plpgsql security definer set search_path = public as $$
declare v_me uuid := current_volunteer(); n volunteer_needs; v_name text;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  select * into n from volunteer_needs where id = p_need and active;
  if not found or not volunteer_can_take(v_me, p_need) then raise exception 'This spot isn''t open to you.'; end if;
  if not exists (select 1 from volunteer_need_dates(p_need, p_date, p_date)) then raise exception 'That date isn''t on the schedule.'; end if;
  if p_date < (now() at time zone 'America/Los_Angeles')::date then raise exception 'That date has passed.'; end if;
  if volunteer_need_filled(p_need, p_date) >= n.spots and not p_every then raise exception 'Sorry, that spot was just taken.'; end if;
  select name into v_name from partners where id = v_me;

  if n.approval = 'open' and not p_every then
    insert into volunteer_need_signups (need_id, occurs_on, partner_id, status)
    values (p_need, p_date, v_me, 'confirmed')
    on conflict (need_id, occurs_on, partner_id) do update set status = 'confirmed', wants_regular = false;
    perform volunteer_emit_to_leads(n.program_key, 'vol:took:' || p_need::text || ':' || p_date::text || ':' || v_me::text,
      v_name || ' signed up for ' || n.title || ' on ' || to_char(p_date, 'Dy Mon FMDD'), null, 'p4', p_date);
    if volunteer_need_filled(p_need, p_date) >= n.spots then
      perform volunteer_close_tasks('vol:open:' || p_need::text || ':' || p_date::text);
      perform volunteer_close_tasks('vol:off:' || p_need::text || ':' || p_date::text);
    end if;
    return 'confirmed';
  end if;

  insert into volunteer_need_signups (need_id, occurs_on, partner_id, status, wants_regular)
  values (p_need, p_date, v_me, 'requested', coalesce(p_every, false))
  on conflict (need_id, occurs_on, partner_id) do update set status = 'requested', wants_regular = excluded.wants_regular;
  perform volunteer_emit_to_leads(n.program_key, 'vol:req:' || p_need::text || ':' || p_date::text || ':' || v_me::text,
    v_name || case when p_every then ' asked to be the regular for ' else ' asked to take a spot: ' end
      || n.title || case when p_every then ', starting ' else ', ' end || to_char(p_date, 'Dy Mon FMDD'),
    'Open Volunteers › Needs & schedule to approve or decline.', 'p2', p_date);
  return 'requested';
end $$;

-- A volunteer can't make a date they're on: the spot opens and the lead hears.
create or replace function volunteer_app_cant_make_it(p_need uuid, p_date date, p_note text default null) returns void
  language plpgsql security definer set search_path = public as $$
declare v_me uuid := current_volunteer(); n volunteer_needs; v_name text; v_regular boolean;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  select * into n from volunteer_needs where id = p_need;
  if not found then raise exception 'That need no longer exists.'; end if;
  select name into v_name from partners where id = v_me;
  v_regular := exists (select 1 from volunteer_need_regulars r where r.need_id = p_need and r.partner_id = v_me
                        and r.since <= p_date and (r.until is null or r.until >= p_date));
  if v_regular then
    insert into volunteer_need_signups (need_id, occurs_on, partner_id, status, note)
    values (p_need, p_date, v_me, 'cant_make_it', left(p_note, 500))
    on conflict (need_id, occurs_on, partner_id) do update set status = 'cant_make_it', note = excluded.note;
  else
    delete from volunteer_need_signups
     where need_id = p_need and occurs_on = p_date and partner_id = v_me and status in ('confirmed', 'requested');
    if not found then raise exception 'You weren''t on that date.'; end if;
  end if;
  perform volunteer_emit_to_leads(n.program_key, 'vol:off:' || p_need::text || ':' || p_date::text || ':' || v_me::text,
    v_name || ' can''t make ' || n.title || ' on ' || to_char(p_date, 'Dy Mon FMDD') || '. The spot is open.',
    coalesce('Their note: ' || nullif(trim(coalesce(p_note, '')), ''), null), 'p2', p_date);
end $$;

-- Hours: confirm a date they were on, or log other time.
create or replace function volunteer_app_log_hours(p_date date, p_hours numeric, p_what text default null, p_need uuid default null) returns void
  language plpgsql security definer set search_path = public as $$
declare v_me uuid := current_volunteer();
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  if p_hours is null or p_hours < 0 or p_hours > 24 then raise exception 'Hours must be between 0 and 24.'; end if;
  if p_date > (now() at time zone 'America/Los_Angeles')::date then raise exception 'That date hasn''t happened yet.'; end if;
  if p_need is not null then
    delete from volunteer_hours where partner_id = v_me and need_id = p_need and occurs_on = p_date;
  end if;
  insert into volunteer_hours (partner_id, need_id, occurs_on, hours, what)
  values (v_me, p_need, p_date, p_hours,
          coalesce(nullif(left(trim(coalesce(p_what, '')), 300), ''), (select title from volunteer_needs where id = p_need)));
end $$;

create or replace function volunteer_app_hours() returns jsonb
  language plpgsql security definer set search_path = public stable as $$
declare v_me uuid := current_volunteer(); v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  return jsonb_build_object(
    'this_year', (select coalesce(sum(hours), 0) from volunteer_hours where partner_id = v_me and occurs_on >= date_trunc('year', v_today)::date),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('date', occurs_on, 'hours', hours, 'what', what) order by occurs_on desc, created_at desc), '[]'::jsonb)
                 from (select * from volunteer_hours where partner_id = v_me and hours > 0 order by occurs_on desc limit 40) h));
end $$;

-- Paperwork: their own list (status only) and uploading a new card.
create or replace function volunteer_app_paperwork() returns jsonb
  language plpgsql security definer set search_path = public stable as $$
declare v_me uuid := current_volunteer(); v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  return coalesce((
    select jsonb_agg(t order by (t->>'sort')::int) from (
      select distinct on (r.key) jsonb_build_object(
        'key', r.key, 'label', r.label, 'kind', r.kind, 'link_url', r.link_url, 'asks_expiration', r.asks_expiration,
        'sort', r.sort, 'done_on', i.done_on, 'expires_on', i.expires_on,
        'status', case
          when i.done_on is null then 'needed'
          when i.result = 'not_cleared' then 'talk_to_us'
          when i.expires_on is not null and i.expires_on < v_today then 'expired'
          when i.expires_on is not null and i.expires_on <= v_today + 60 then 'expiring'
          else 'done' end) as t
      from volunteer_assignments a
      left join volunteer_roles ro on ro.id = a.role_id
      join volunteer_requirements r on r.active and r.handled_by = 'partnerships' and (
            r.applies = 'everyone'
         or (r.applies = 'bg_check' and coalesce(ro.needs_bg_check, false))
         or (r.applies = 'driving' and a.drives)
         or (r.applies = 'role' and r.key = any(coalesce(ro.requirement_keys, '{}'))))
      left join volunteer_items i on i.partner_id = a.partner_id and i.requirement_key = r.key
      where a.partner_id = v_me and a.status in ('meeting', 'screening', 'active')
      order by r.key
    ) x
  ), '[]'::jsonb);
end $$;

-- After uploading the file to volunteer-docs/<their id>/..., record it.
-- Partnerships gets a task to look it over (it counts right away).
create or replace function volunteer_app_uploaded(p_key text, p_path text, p_expires_on date) returns void
  language plpgsql security definer set search_path = public as $$
declare v_me uuid := current_volunteer(); q volunteer_requirements; v_name text;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  select * into q from volunteer_requirements where key = p_key and kind = 'upload' and active;
  if not found then raise exception 'That item can''t be uploaded here.'; end if;
  if split_part(p_path, '/', 1) <> v_me::text then raise exception 'Upload went to the wrong place.'; end if;
  if q.asks_expiration and p_expires_on is null then raise exception 'Please add the expiration date.'; end if;
  select name into v_name from partners where id = v_me;
  insert into volunteer_items (partner_id, requirement_key, done_on, expires_on, file_path, note, updated_at)
  values (v_me, p_key, (now() at time zone 'America/Los_Angeles')::date, p_expires_on, p_path, 'Uploaded in the volunteer app', now())
  on conflict (partner_id, requirement_key) do update
     set done_on = excluded.done_on, expires_on = excluded.expires_on, file_path = excluded.file_path,
         note = excluded.note, result = null, reminder_sent_at = null, updated_at = now();
  perform volunteer_close_tasks('vol:exp:' || v_me::text || ':' || p_key || ':');
  insert into volunteer_events (partner_id, text) values (v_me, 'Uploaded ' || q.label || ' in the volunteer app');
  perform volunteer_emit_to_leads('partnerships', 'vol:upload:' || v_me::text || ':' || p_key || ':' || to_char(now(), 'YYYYMMDDHH24MI'),
    v_name || ' uploaded their ' || lower(q.label) || '. Take a quick look.',
    'Open their record in Partnerships › Volunteers to view it.', 'p3');
  perform volunteer_recompute(v_me);
end $$;

grant execute on function current_volunteer() to authenticated;
grant execute on function volunteer_app_schedule(date, date) to authenticated;
grant execute on function volunteer_app_home() to authenticated;
grant execute on function volunteer_app_ask(uuid, date, boolean) to authenticated;
grant execute on function volunteer_app_cant_make_it(uuid, date, text) to authenticated;
grant execute on function volunteer_app_log_hours(date, numeric, text, uuid) to authenticated;
grant execute on function volunteer_app_hours() to authenticated;
grant execute on function volunteer_app_paperwork() to authenticated;
grant execute on function volunteer_app_uploaded(text, text, date) to authenticated;
revoke execute on function volunteer_app_schedule(date, date) from public, anon;
revoke execute on function volunteer_app_home() from public, anon;
revoke execute on function volunteer_app_ask(uuid, date, boolean) from public, anon;
revoke execute on function volunteer_app_cant_make_it(uuid, date, text) from public, anon;
revoke execute on function volunteer_app_log_hours(date, numeric, text, uuid) from public, anon;
revoke execute on function volunteer_app_hours() from public, anon;
revoke execute on function volunteer_app_paperwork() from public, anon;
revoke execute on function volunteer_app_uploaded(text, text, date) from public, anon;
