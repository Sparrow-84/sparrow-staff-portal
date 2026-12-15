-- ============================================================
-- 0258 — Volunteer needs & schedule (staff side)
-- Run AFTER 0257.
--
-- A program posts a need: one time, or repeating (every week, every other
-- week, every month). Each date has a number of spots.
--   • A REGULAR is put on every date of a repeating need (e.g. Miranda on
--     every Monday grocery run). If they can't make one date, that date gets
--     a "can't make it" row and the spot opens for someone else.
--   • Other volunteers take single dates. Each need either needs the lead's
--     OK for each person ("approve", the default) or lets anyone cleared for
--     the role take a spot ("open").
--   • Dates are worked out from the pattern; only exceptions are stored
--     (sign-ups, can't-make-its, skipped dates).
-- Every date also shows on the program's department calendar (LCP Team Cal,
-- Twin Oaks calendar, Partnerships calendar) as a "Volunteers:" event, kept in
-- step automatically for the next ~4 months.
-- Daily: any date in the next 7 days that still has an open spot → a task for
-- the program's volunteer lead(s).
-- Idempotent.
-- ============================================================

-- New calendar event type for volunteer needs (own color on the calendars).
alter type calendar_kind add value if not exists 'volunteer';

create table if not exists volunteer_needs (
  id           uuid primary key default gen_random_uuid(),
  program_key  text not null references volunteer_programs(key) on update cascade,
  title        text not null,
  role_ids     uuid[] not null default '{}',
  location     text,
  notes        text,
  start_date   date not null,
  start_time   time,
  end_time     time,
  repeat       text not null default 'none' check (repeat in ('none', 'weekly', 'biweekly', 'monthly')),
  end_date     date,
  spots        int not null default 1 check (spots between 1 and 50),
  approval     text not null default 'approve' check (approval in ('approve', 'open')),
  active       boolean not null default true,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists volunteer_needs_program_idx on volunteer_needs (program_key, active);

create table if not exists volunteer_need_regulars (
  need_id     uuid not null references volunteer_needs(id) on delete cascade,
  partner_id  uuid not null references volunteers(partner_id) on delete cascade,
  since       date not null,
  until       date,
  primary key (need_id, partner_id)
);

-- One row per person per date. status:
--   confirmed     on for that date (a fill-in or one-off sign-up)
--   requested     asked to take the spot; waiting for the lead's OK
--   declined      the lead said no to that request
--   cant_make_it  a regular who is off that date (their spot opens)
create table if not exists volunteer_need_signups (
  need_id     uuid not null references volunteer_needs(id) on delete cascade,
  occurs_on   date not null,
  partner_id  uuid not null references volunteers(partner_id) on delete cascade,
  status      text not null check (status in ('confirmed', 'requested', 'declined', 'cant_make_it')),
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid references profiles(id) on delete set null,
  decided_at  timestamptz,
  decided_by  uuid references profiles(id) on delete set null,
  primary key (need_id, occurs_on, partner_id)
);

create table if not exists volunteer_need_skips (
  need_id    uuid not null references volunteer_needs(id) on delete cascade,
  occurs_on  date not null,
  primary key (need_id, occurs_on)
);

-- ─── Access: the program that owns the need (plus Partnerships) ──────
create or replace function volunteer_need_access(p_need uuid) returns boolean
  language sql security definer set search_path = public stable as $$
  select exists (select 1 from volunteer_needs n where n.id = p_need and volunteer_program_access(n.program_key));
$$;

alter table volunteer_needs         enable row level security;
alter table volunteer_need_regulars enable row level security;
alter table volunteer_need_signups  enable row level security;
alter table volunteer_need_skips    enable row level security;

do $$ begin
  create policy volunteer_needs_all on volunteer_needs for all to authenticated
    using (volunteer_program_access(program_key)) with check (volunteer_program_access(program_key));
  create policy volunteer_need_regulars_all on volunteer_need_regulars for all to authenticated
    using (volunteer_need_access(need_id)) with check (volunteer_need_access(need_id));
  create policy volunteer_need_signups_all on volunteer_need_signups for all to authenticated
    using (volunteer_need_access(need_id)) with check (volunteer_need_access(need_id));
  create policy volunteer_need_skips_all on volunteer_need_skips for all to authenticated
    using (volunteer_need_access(need_id)) with check (volunteer_need_access(need_id));
exception when duplicate_object then null;
end $$;

-- ─── Dates of a need between two days ────────────────────────────────
create or replace function volunteer_need_dates(p_need uuid, p_from date, p_to date) returns setof date
  language plpgsql security definer set search_path = public stable as $$
declare
  n volunteer_needs; d date; i int := 0; v_last date;
begin
  select * into n from volunteer_needs where id = p_need and active;
  if not found then return; end if;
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

-- How many people are on a date (regulars not off that day + confirmed sign-ups).
create or replace function volunteer_need_filled(p_need uuid, p_date date) returns int
  language sql security definer set search_path = public stable as $$
  select
    (select count(*) from volunteer_need_regulars r
      where r.need_id = p_need and r.since <= p_date and (r.until is null or r.until >= p_date)
        and not exists (select 1 from volunteer_need_signups s
                         where s.need_id = p_need and s.occurs_on = p_date and s.partner_id = r.partner_id
                           and s.status = 'cant_make_it'))::int
  + (select count(*) from volunteer_need_signups s
      where s.need_id = p_need and s.occurs_on = p_date and s.status = 'confirmed')::int;
$$;

-- ─── Staff actions with a bell for the program ───────────────────────
-- Staff records a regular can't make a date (the volunteer app will call
-- the same thing later): the spot opens and the program's lead(s) hear.
create or replace function volunteer_need_cant_make_it(p_need uuid, p_date date, p_partner uuid, p_note text default null) returns void
  language plpgsql security definer set search_path = public as $$
declare n volunteer_needs; v_name text;
begin
  select * into n from volunteer_needs where id = p_need;
  if not found or not volunteer_program_access(n.program_key) then raise exception 'You don''t have access to this need.'; end if;
  select name into v_name from partners where id = p_partner;
  insert into volunteer_need_signups (need_id, occurs_on, partner_id, status, note, created_by)
  values (p_need, p_date, p_partner, 'cant_make_it', p_note, auth.uid())
  on conflict (need_id, occurs_on, partner_id) do update set status = 'cant_make_it', note = excluded.note;
  perform volunteer_emit_to_leads(n.program_key, 'vol:off:' || p_need::text || ':' || p_date::text || ':' || p_partner::text,
    v_name || ' can''t make ' || n.title || ' on ' || to_char(p_date, 'Dy Mon FMDD') || '. The spot is open.',
    coalesce('Their note: ' || p_note, null), 'p2', p_date);
end $$;

-- Approve or decline someone who asked to take a spot.
create or replace function volunteer_need_decide(p_need uuid, p_date date, p_partner uuid, p_yes boolean) returns void
  language plpgsql security definer set search_path = public as $$
declare n volunteer_needs;
begin
  select * into n from volunteer_needs where id = p_need;
  if not found or not volunteer_program_access(n.program_key) then raise exception 'You don''t have access to this need.'; end if;
  if p_yes and volunteer_need_filled(p_need, p_date) >= n.spots then
    raise exception 'That date is already full.';
  end if;
  update volunteer_need_signups
     set status = case when p_yes then 'confirmed' else 'declined' end, decided_at = now(), decided_by = auth.uid()
   where need_id = p_need and occurs_on = p_date and partner_id = p_partner and status = 'requested';
  perform volunteer_close_tasks('vol:req:' || p_need::text || ':' || p_date::text || ':' || p_partner::text);
  if volunteer_need_filled(p_need, p_date) >= n.spots then
    perform volunteer_close_tasks('vol:open:' || p_need::text || ':' || p_date::text);
    perform volunteer_close_tasks('vol:off:' || p_need::text || ':' || p_date::text);
  end if;
end $$;

grant execute on function volunteer_need_dates(uuid, date, date) to authenticated;
grant execute on function volunteer_need_filled(uuid, date) to authenticated;
grant execute on function volunteer_need_cant_make_it(uuid, date, uuid, text) to authenticated;
grant execute on function volunteer_need_decide(uuid, date, uuid, boolean) to authenticated;

-- ─── Show each date on the department calendar ──────────────────────
-- Future dates are rebuilt from the pattern whenever a need (or a skipped
-- date) changes; past dates stay on the calendar as history.
create or replace function volunteer_sync_need_events(p_need uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  n volunteer_needs; v_dept department; d date;
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  delete from calendar_events
   where source_system = 'volunteer_need'
     and source_ref like p_need::text || ':%'
     and starts_at >= (v_today::timestamp at time zone 'America/Los_Angeles');
  select * into n from volunteer_needs where id = p_need;
  if not found or not n.active then return; end if;
  select (case vp.room when 'lcp' then 'lcp' when 'twin-oaks' then 'toc' else 'partnerships' end)::department
    into v_dept from volunteer_programs vp where vp.key = n.program_key;
  for d in select * from volunteer_need_dates(p_need, v_today, v_today + 120) loop
    insert into calendar_events (kind, title, starts_at, ends_at, all_day, location, department,
                                 created_by, source_system, source_ref)
    values (
      'volunteer',
      'Volunteers: ' || n.title,
      case when n.start_time is null then (d::timestamp at time zone 'UTC')
           else ((d + n.start_time) at time zone 'America/Los_Angeles') end,
      case when n.start_time is null or n.end_time is null then null
           else ((d + n.end_time) at time zone 'America/Los_Angeles') end,
      n.start_time is null,
      n.location,
      v_dept,
      n.created_by,
      'volunteer_need',
      p_need::text || ':' || d::text
    )
    on conflict (source_system, source_ref) where source_system is not null do update
       set title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
           all_day = excluded.all_day, location = excluded.location, department = excluded.department;
  end loop;
end $$;

create or replace function volunteer_need_events_trigger() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'volunteer_needs' then
    perform volunteer_sync_need_events(coalesce(new.id, old.id));
  else
    perform volunteer_sync_need_events(coalesce(new.need_id, old.need_id));
  end if;
  return null;
end $$;

drop trigger if exists volunteer_needs_calendar on volunteer_needs;
create trigger volunteer_needs_calendar
  after insert or update or delete on volunteer_needs
  for each row execute function volunteer_need_events_trigger();

drop trigger if exists volunteer_need_skips_calendar on volunteer_need_skips;
create trigger volunteer_need_skips_calendar
  after insert or delete on volunteer_need_skips
  for each row execute function volunteer_need_events_trigger();

revoke execute on function volunteer_sync_need_events(uuid) from public, anon, authenticated;

-- ─── Daily: open spots in the next 7 days ────────────────────────────
create or replace function emit_volunteer_need_reminders() returns void
  language plpgsql security definer set search_path = public as $$
declare
  n volunteer_needs; d date; v_open int; v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  for n in select * from volunteer_needs where active loop
    perform volunteer_sync_need_events(n.id);   -- keeps the calendar window rolling forward
    for d in select * from volunteer_need_dates(n.id, v_today, v_today + 7) loop
      v_open := n.spots - volunteer_need_filled(n.id, d);
      if v_open > 0 then
        perform volunteer_emit_to_leads(n.program_key, 'vol:open:' || n.id::text || ':' || d::text,
          n.title || ' on ' || to_char(d, 'Dy Mon FMDD') || ' still has ' || v_open || ' open spot' || case when v_open = 1 then '' else 's' end,
          'Open the Volunteers tab › Needs & schedule to add someone or let cleared volunteers know.', 'p2', d);
      else
        perform volunteer_close_tasks('vol:open:' || n.id::text || ':' || d::text);
        perform volunteer_close_tasks('vol:off:' || n.id::text || ':' || d::text);
      end if;
    end loop;
  end loop;
end $$;

grant execute on function emit_volunteer_need_reminders() to authenticated;
revoke execute on function emit_volunteer_need_reminders() from public, anon;

do $$ begin
  perform cron.schedule('volunteer-need-reminders-daily', '10 13 * * *', 'SELECT emit_volunteer_need_reminders();');
exception when others then null;
end $$;
