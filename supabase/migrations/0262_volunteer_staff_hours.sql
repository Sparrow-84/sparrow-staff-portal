-- ============================================================
-- 0262 — Staff can enter volunteer hours
-- Run AFTER 0260.
--
-- For volunteers who don't use the app (or a one-time work crew), staff log
-- hours for them. Partnerships can for anyone; a program (LCP, Twin Oaks,
-- General, Prayer) can for anyone serving in that program. Also lets staff
-- see and remove a person's recent hours. Entries are marked entered_by =
-- 'staff' so they're told apart from what volunteers logged themselves.
-- Idempotent.
-- ============================================================

-- Can the signed-in staff member handle this person's hours?
create or replace function volunteer_hours_access(p_partner uuid) returns boolean
  language sql security definer set search_path = public stable as $$
  select partnerships_has_access()
      or exists (select 1 from volunteer_assignments a
                  where a.partner_id = p_partner and volunteer_program_access(a.program_key));
$$;

create or replace function volunteer_staff_log_hours(
  p_partner uuid,
  p_date    date,
  p_hours   numeric,
  p_what    text,
  p_need    uuid default null
) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not volunteer_hours_access(p_partner) then raise exception 'You don''t have access to this volunteer.'; end if;
  if p_hours is null or p_hours <= 0 or p_hours > 24 then raise exception 'Hours must be more than 0 and at most 24.'; end if;
  if p_date is null or p_date > (now() at time zone 'America/Los_Angeles')::date then raise exception 'Pick a date that has already happened.'; end if;
  if p_need is not null then
    delete from volunteer_hours where partner_id = p_partner and need_id = p_need and occurs_on = p_date;
  end if;
  insert into volunteer_hours (partner_id, need_id, occurs_on, hours, what, entered_by)
  values (p_partner, p_need, p_date, p_hours,
          coalesce(nullif(left(trim(coalesce(p_what, '')), 300), ''), (select title from volunteer_needs where id = p_need), 'Volunteering'),
          'staff');
  insert into volunteer_events (partner_id, actor_id, text)
  values (p_partner, auth.uid(), 'Staff logged ' || p_hours || ' hours on ' || to_char(p_date, 'Mon FMDD'));
end $$;

create or replace function volunteer_staff_hours(p_partner uuid) returns jsonb
  language plpgsql security definer set search_path = public stable as $$
begin
  if not volunteer_hours_access(p_partner) then raise exception 'You don''t have access to this volunteer.'; end if;
  return jsonb_build_object(
    'this_year', (select coalesce(sum(hours), 0) from volunteer_hours
                   where partner_id = p_partner
                     and occurs_on >= date_trunc('year', (now() at time zone 'America/Los_Angeles')::date)::date),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', id, 'date', occurs_on, 'hours', hours, 'what', what, 'entered_by', entered_by)
                  order by occurs_on desc, created_at desc), '[]'::jsonb)
                from (select * from volunteer_hours where partner_id = p_partner and hours > 0
                       order by occurs_on desc, created_at desc limit 15) h));
end $$;

create or replace function volunteer_staff_delete_hours(p_id uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare v_partner uuid;
begin
  select partner_id into v_partner from volunteer_hours where id = p_id;
  if v_partner is null then return; end if;
  if not volunteer_hours_access(v_partner) then raise exception 'You don''t have access to this volunteer.'; end if;
  delete from volunteer_hours where id = p_id;
end $$;

revoke execute on function volunteer_staff_log_hours(uuid, date, numeric, text, uuid) from public, anon;
revoke execute on function volunteer_staff_hours(uuid) from public, anon;
revoke execute on function volunteer_staff_delete_hours(uuid) from public, anon;
grant execute on function volunteer_staff_log_hours(uuid, date, numeric, text, uuid) to authenticated;
grant execute on function volunteer_staff_hours(uuid) to authenticated;
grant execute on function volunteer_staff_delete_hours(uuid) to authenticated;
