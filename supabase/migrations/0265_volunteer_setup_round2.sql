-- ============================================================
-- 0265 · Volunteer system, round 2 (decided with the Operations Manager 2026-12-16)
--
--  1. Roles: a link to the full role description (Google Doc), and a
--     "Looking for more people" switch the program's room can flip. Partnerships
--     gets a bell when another room flips it.
--  2. Only Partnerships edits roles, forms and program contacts now (rooms see
--     a read-only list). New roles go through Partnerships because each one
--     needs its description and agreement written first.
--  3. Forms: "Interview" → "Formal Interview"; driving items turned off;
--     House flips use their own House Flip Volunteer form, not the Work Crew Waiver.
--  4. "I'm away" on every staff profile (from / back on / who covers). While
--     a program's staff in charge is away, their fill-in gets the volunteer
--     bells and chats. It switches back on its own after the date.
--  5. Needs can be split into jobs (a house flip: sort, clean, shop, set up).
--     Each job is its own need underneath a group, so sign-ups, calendar
--     and reminders work the same as any other need.
--  6. Volunteer app: "Roles we're looking for" + "I'm interested".
--  7. One-time move-in: everyone marked Volunteer in the Directory becomes a
--     volunteer record, active in the programs their sub-categories say.
--     Prayer team: Prayer Volunteer Agreement + Confidentiality marked on file.
--     Skip Martin (board Secretary): confidentiality covered by his board
--     packet; the volunteer agreements aren't needed for him.
-- Idempotent: safe to run more than once.
-- ============================================================

-- ─── 1. Roles ────────────────────────────────────────────────────────
alter table volunteer_roles add column if not exists full_description_url text;
alter table volunteer_roles add column if not exists looking_for_more boolean not null default false;
alter table volunteer_roles add column if not exists looking_changed_at timestamptz;
alter table volunteer_roles add column if not exists looking_changed_by uuid references profiles(id) on delete set null;

-- ─── 2. Only Partnerships edits the catalog ──────────────────────────
drop policy if exists volunteer_roles_write on volunteer_roles;
create policy volunteer_roles_write on volunteer_roles for all to authenticated
  using (partnerships_has_access()) with check (partnerships_has_access());

drop policy if exists volunteer_requirements_write on volunteer_requirements;
create policy volunteer_requirements_write on volunteer_requirements for all to authenticated
  using (partnerships_has_access()) with check (partnerships_has_access());

drop policy if exists volunteer_programs_update on volunteer_programs;
create policy volunteer_programs_update on volunteer_programs for update to authenticated
  using (partnerships_has_access()) with check (partnerships_has_access());

-- A program's room flips "Looking for more people" for its own roles.
create or replace function volunteer_set_looking(p_role uuid, p_on boolean) returns void
  language plpgsql security definer set search_path = public as $$
declare
  r volunteer_roles; v_prog text;
begin
  select * into r from volunteer_roles where id = p_role;
  if not found then raise exception 'That role no longer exists.'; end if;
  if not volunteer_program_access(r.program_key) then raise exception 'You don''t have access to this program.'; end if;
  if r.looking_for_more = p_on then return; end if;
  update volunteer_roles
     set looking_for_more = p_on, looking_changed_at = now(), looking_changed_by = auth.uid()
   where id = p_role;
  select label into v_prog from volunteer_programs where key = r.program_key;
  -- Partnerships keeps the list of open positions, so they hear when a room changes it.
  if not partnerships_has_access() then
    perform volunteer_emit_to_leads('partnerships',
      'vol:looking:' || p_role::text || ':' || to_char(now(), 'YYYYMMDDHH24MISS'),
      case when p_on then v_prog || ' is looking for more people: ' || r.name
           else v_prog || ' stopped looking for: ' || r.name end,
      'Open volunteer positions are listed on Partnerships › Volunteers › Overview.', 'p4');
  end if;
end $$;
grant execute on function volunteer_set_looking(uuid, boolean) to authenticated;

-- ─── 3. Forms ────────────────────────────────────────────────────────
update volunteer_requirements set label = 'Formal Interview' where key = 'interview' and label = 'Interview';
update volunteer_requirements set active = false where applies = 'driving' and active;

insert into volunteer_requirements (key, label, kind, handled_by, applies, note, sort) values
  ('house_flip_form', 'House Flip Volunteer form', 'form', 'partnerships', 'role', 'To be written.', 95)
on conflict (key) do nothing;

update volunteer_roles
   set requirement_keys = array_append(array_remove(requirement_keys, 'work_crew_waiver'), 'house_flip_form')
 where program_key = 'lcp' and lower(name) = 'house flips'
   and not ('house_flip_form' = any(requirement_keys));

-- ─── 4. I'm away ─────────────────────────────────────────────────────
alter table profiles add column if not exists away_from date;
alter table profiles add column if not exists away_until date;
alter table profiles add column if not exists away_cover_id uuid references profiles(id) on delete set null;

-- The people who get a program's volunteer bells and chats: its staff in
-- charge, plus the fill-in of anyone in charge who is away today (and the
-- older program-level fill-in from 0264, if one is still set).
create or replace function volunteer_program_leads(p_program text) returns uuid[]
  language sql security definer set search_path = public stable as $$
  with today as (select (now() at time zone 'America/Los_Angeles')::date as d),
  vp as (select * from volunteer_programs where key = p_program)
  select coalesce(array(
    select distinct u from (
      select unnest(vp.lead_ids) as u from vp
      union all
      select unnest(case when vp.cover_until >= (select d from today) then vp.cover_ids else '{}'::uuid[] end) from vp
      union all
      select pr.away_cover_id
        from vp join profiles pr on pr.id = any(vp.lead_ids)
       where pr.away_cover_id is not null and pr.away_until is not null
         and (select d from today) between coalesce(pr.away_from, (select d from today)) and pr.away_until
    ) x where u is not null
  ), '{}');
$$;
grant execute on function volunteer_program_leads(text) to authenticated;

-- ─── 5. Needs split into jobs ────────────────────────────────────────
-- The group row holds the shared details (title, where, role) and is never
-- scheduled itself. Each job is a normal one-time need with parent_id set;
-- its title is "<group> · <job>" so bells and the calendar read clearly.
alter table volunteer_needs add column if not exists parent_id uuid references volunteer_needs(id) on delete cascade;
alter table volunteer_needs add column if not exists is_group boolean not null default false;
alter table volunteer_needs add column if not exists job_name text;
alter table volunteer_needs add column if not exists job_sort int not null default 0;
create index if not exists volunteer_needs_parent_idx on volunteer_needs (parent_id);

create or replace function volunteer_need_dates(p_need uuid, p_from date, p_to date) returns setof date
  language plpgsql security definer set search_path = public stable as $$
declare
  n volunteer_needs; d date; i int := 0; v_last date;
begin
  select * into n from volunteer_needs where id = p_need and active;
  if not found or n.is_group then return; end if;
  v_last := least(p_to, coalesce(n.end_date, p_to));
  if n.repeat = 'none' then
    if n.start_date between p_from and v_last then return next n.start_date; end if;
    return;
  end if;
  loop
    d := case n.repeat
           when 'weekly'   then n.start_date + i * 7
           when 'biweekly' then n.start_date + i * 14
           else (n.start_date + make_interval(months => i))::date
         end;
    exit when d > v_last or i > 600;
    if d >= p_from and not exists (select 1 from volunteer_need_skips s where s.need_id = n.id and s.occurs_on = d) then
      return next d;
    end if;
    i := i + 1;
  end loop;
end $$;
grant execute on function volunteer_need_dates(uuid, date, date) to authenticated;

-- The volunteer's schedule (same as 0260, plus the role, and the group a job belongs to).
create or replace function volunteer_app_schedule(p_from date, p_to date) returns jsonb
  language plpgsql security definer set search_path = public stable as $$
declare
  v_me uuid := current_volunteer(); n volunteer_needs; d date; v_out jsonb := '[]'::jsonb;
  v_status text; v_open int; v_is_regular boolean; v_sign volunteer_need_signups; v_prog text;
  v_role text; v_group volunteer_needs;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  if p_to - p_from > 62 then p_to := p_from + 62; end if;
  for n in
    select nd.* from volunteer_needs nd
     where nd.active and not nd.is_group
       and (volunteer_can_take(v_me, nd.id)
            or exists (select 1 from volunteer_need_regulars r where r.need_id = nd.id and r.partner_id = v_me)
            or exists (select 1 from volunteer_need_signups s where s.need_id = nd.id and s.partner_id = v_me))
  loop
    select label into v_prog from volunteer_programs where key = n.program_key;
    select ro.name into v_role from volunteer_roles ro where ro.id = n.role_ids[1];
    v_group := null;
    if n.parent_id is not null then select * into v_group from volunteer_needs where id = n.parent_id; end if;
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
        when n.parent_id is not null and volunteer_can_take(v_me, n.id) then 'full'
        else null end;
      if v_status is not null then
        v_out := v_out || jsonb_build_object(
          'need_id', n.id, 'date', d, 'title', n.title, 'program', v_prog, 'program_key', n.program_key,
          'role', v_role,
          'group_id', n.parent_id, 'group_title', v_group.title, 'job_name', n.job_name, 'job_sort', n.job_sort,
          'start_time', n.start_time, 'end_time', n.end_time, 'location', coalesce(n.location, v_group.location),
          'notes', coalesce(n.notes, v_group.notes),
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

-- ─── 6. Roles we're looking for (volunteer app) ──────────────────────
create table if not exists volunteer_role_interest (
  partner_id  uuid not null references volunteers(partner_id) on delete cascade,
  role_id     uuid not null references volunteer_roles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  handled_at  timestamptz,
  handled_by  uuid references profiles(id) on delete set null,
  primary key (partner_id, role_id)
);
alter table volunteer_role_interest enable row level security;
do $$ begin
  create policy volunteer_role_interest_all on volunteer_role_interest for all to authenticated
    using (partnerships_has_access()) with check (partnerships_has_access());
exception when duplicate_object then null;
end $$;

create or replace function volunteer_app_open_roles() returns jsonb
  language sql security definer set search_path = public stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'name', r.name, 'program', vp.label, 'program_key', vp.key,
           'description', r.description, 'full_description_url', r.full_description_url,
           'mine', exists (select 1 from volunteer_assignments a where a.partner_id = current_volunteer()
                            and a.role_id = r.id and a.status in ('meeting', 'screening', 'active')),
           'interested', exists (select 1 from volunteer_role_interest i
                                  where i.partner_id = current_volunteer() and i.role_id = r.id))
           order by vp.sort, r.sort, r.name), '[]'::jsonb)
    from volunteer_roles r join volunteer_programs vp on vp.key = r.program_key
   where current_volunteer() is not null and r.active and r.looking_for_more;
$$;
grant execute on function volunteer_app_open_roles() to authenticated;

create or replace function volunteer_app_interested(p_role uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_volunteer(); r volunteer_roles; v_name text; v_prog text;
begin
  if v_me is null then raise exception 'Please sign in.'; end if;
  select * into r from volunteer_roles where id = p_role and active;
  if not found then raise exception 'That role isn''t open right now.'; end if;
  insert into volunteer_role_interest (partner_id, role_id) values (v_me, p_role)
  on conflict (partner_id, role_id) do nothing;
  if not found then return; end if;
  select name into v_name from partners where id = v_me;
  select label into v_prog from volunteer_programs where key = r.program_key;
  perform volunteer_log(v_me, 'Said they''re interested in ' || v_prog || ' · ' || r.name || ' (volunteer app)');
  perform volunteer_emit_to_leads('partnerships', 'vol:interest:' || v_me::text || ':' || p_role::text,
    v_name || ' is interested in ' || v_prog || ' · ' || r.name,
    'They tapped "I''m interested" in the volunteer app. Open their record in Partnerships › Volunteers to talk next steps.', 'p3');
end $$;
grant execute on function volunteer_app_interested(uuid) to authenticated;

-- ─── 7. Move-in: Directory volunteers become volunteer records ───────
do $$
declare
  p record; v_prayer_role uuid; v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_is_skip boolean; v_kind text; v_prog text;
begin
  select id into v_prayer_role from volunteer_roles where program_key = 'partnerships' and lower(name) = 'prayer';

  for p in
    select pa.* from partners pa
     where pa.active
       and (pa.type = 'volunteer' or 'volunteer' = any(pa.secondary_types))
       and not exists (select 1 from volunteers v where v.partner_id = pa.id)
  loop
    insert into volunteers (partner_id, status, source, status_changed_at)
    values (p.id, case when cardinality(p.volunteer_sub_categories) > 0 then 'placed' else 'paperwork' end,
            'Directory (before the volunteer system)', now())
    on conflict (partner_id) do nothing;

    foreach v_kind in array p.volunteer_sub_categories loop
      v_prog := case v_kind when 'prayer' then 'partnerships' when 'lcp' then 'lcp' else 'general' end;
      if not exists (select 1 from volunteer_assignments a
                      where a.partner_id = p.id and a.program_key = v_prog and a.status in ('meeting', 'screening', 'active')) then
        insert into volunteer_assignments (partner_id, program_key, role_id, status, decided_at, active_at, decision_note)
        values (p.id, v_prog, case when v_kind = 'prayer' then v_prayer_role end, 'active', now(), now(),
                'Moved in from the Directory (Dec 2026)');
      end if;
    end loop;

    insert into volunteer_events (partner_id, text)
    values (p.id, 'Moved in from the Directory when the volunteer system started (Dec 2026)');

    -- Prayer team paperwork that was already required before they joined.
    if 'prayer' = any(p.volunteer_sub_categories) then
      v_is_skip := p.name ~* '\mskip\M' and p.name ~* '\mmartin\M';
      insert into volunteer_items (partner_id, requirement_key, done_on, note)
      values (p.id, 'confidentiality', v_today,
              case when v_is_skip then 'Covered by his board packet (board member)'
                   else 'On file before the volunteer system (Dec 2026)' end)
      on conflict (partner_id, requirement_key) do nothing;
      insert into volunteer_items (partner_id, requirement_key, done_on, note)
      values (p.id, 'prayer_agreement', v_today,
              case when v_is_skip then 'Not needed (board member)'
                   else 'On file before the volunteer system (Dec 2026)' end)
      on conflict (partner_id, requirement_key) do nothing;
      if v_is_skip then
        insert into volunteer_items (partner_id, requirement_key, done_on, note)
        values (p.id, 'general_agreement', v_today, 'Not needed (board member)')
        on conflict (partner_id, requirement_key) do nothing;
      end if;
    end if;
  end loop;
end $$;

-- ─── 8. Closing out a role keeps the prayer roster in step ───────────
-- The prayer roster still follows the record's volunteer sub-categories
-- (Prayer / LCP / General). Closing out someone's last role in a program now
-- takes that sub-category off, so ending a Prayer role takes them off the roster.
create or replace function volunteer_close_out(p_assignment uuid, p_note text default null) returns void
  language plpgsql security definer set search_path = public as $$
declare
  a volunteer_assignments; v_role text; v_kind text;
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
  -- Same mapping as volunteer_recompute: partnerships → prayer, lcp → lcp, everything else → general.
  v_kind := case a.program_key when 'partnerships' then 'prayer' when 'lcp' then 'lcp' else 'general' end;
  if not exists (
    select 1 from volunteer_assignments x
     where x.partner_id = a.partner_id and x.status = 'active'
       and (case x.program_key when 'partnerships' then 'prayer' when 'lcp' then 'lcp' else 'general' end) = v_kind
  ) then
    update partners set volunteer_sub_categories = array_remove(volunteer_sub_categories, v_kind)
     where id = a.partner_id;
  end if;
end $$;
