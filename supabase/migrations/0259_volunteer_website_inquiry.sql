-- ============================================================
-- 0259 — Website volunteer form → New inquiry
-- Run AFTER 0257.
--
-- The public "Volunteer with Sparrow" form on sparrowinc.org calls this
-- (signed-out visitors, so it's callable by anon). It:
--   • finds the person in the Directory by email, or adds them as a Volunteer
--   • creates/updates their volunteer record as a New inquiry with what they
--     wrote (interests, availability, references, how they heard, church…)
--   • checks off "Volunteer application" (the form IS the application)
--   • gives Partnerships' volunteer lead a task (bell): "New volunteer inquiry"
-- The website keeps emailing the form too, so nothing is lost if this fails.
-- Guard rails: required fields, length limits, and at most 30 website
-- inquiries an hour (stops a flood of spam).
-- Also: the inquiry task closes itself when Partnerships starts the paperwork.
-- Idempotent.
-- ============================================================

create or replace function volunteer_website_inquiry(
  p_name          text,
  p_email         text,
  p_phone         text,
  p_interests     text,
  p_availability  text,
  p_about         text,
  p_references    text,
  p_how_heard     text,
  p_church        text,
  p_best_contact  text,
  p_is_adult      boolean
) returns void
  language plpgsql security definer set search_path = public as $$
declare
  v_name text := left(trim(coalesce(p_name, '')), 120);
  v_email text := lower(left(trim(coalesce(p_email, '')), 200));
  v_first text; v_last text; v_id uuid; v_existing text;
begin
  if v_name = '' or v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Name and a valid email are required.';
  end if;
  if (select count(*) from volunteers where source = 'Website' and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many submissions right now. Please try again later.';
  end if;

  v_first := split_part(v_name, ' ', 1);
  v_last := nullif(trim(substr(v_name, length(v_first) + 1)), '');

  select id into v_id from partners where active and lower(email) = v_email order by created_at limit 1;
  if v_id is null then
    insert into partners (name, first_name, last_name, email, phone, type, sub_category, source)
    values (v_name, v_first, v_last, v_email, nullif(left(trim(coalesce(p_phone, '')), 40), ''), 'volunteer', 'individual', 'Website')
    returning id into v_id;
  end if;

  select status into v_existing from volunteers where partner_id = v_id;
  if v_existing is null then
    insert into volunteers (partner_id, status, source, interests, availability, about, references_text,
                            how_heard, church, best_contact, is_adult)
    values (v_id, 'inquiry', 'Website',
            nullif(left(trim(coalesce(p_interests, '')), 1000), ''),
            nullif(left(trim(coalesce(p_availability, '')), 500), ''),
            nullif(left(trim(coalesce(p_about, '')), 3000), ''),
            nullif(left(trim(coalesce(p_references, '')), 1000), ''),
            nullif(left(trim(coalesce(p_how_heard, '')), 200), ''),
            nullif(left(trim(coalesce(p_church, '')), 200), ''),
            nullif(left(trim(coalesce(p_best_contact, '')), 50), ''),
            p_is_adult);
  else
    -- Someone already known applied (again): refresh what they told us.
    update volunteers set
      interests       = coalesce(nullif(left(trim(coalesce(p_interests, '')), 1000), ''), interests),
      availability    = coalesce(nullif(left(trim(coalesce(p_availability, '')), 500), ''), availability),
      about           = coalesce(nullif(left(trim(coalesce(p_about, '')), 3000), ''), about),
      references_text = coalesce(nullif(left(trim(coalesce(p_references, '')), 1000), ''), references_text),
      how_heard       = coalesce(nullif(left(trim(coalesce(p_how_heard, '')), 200), ''), how_heard),
      church          = coalesce(nullif(left(trim(coalesce(p_church, '')), 200), ''), church),
      best_contact    = coalesce(nullif(left(trim(coalesce(p_best_contact, '')), 50), ''), best_contact),
      is_adult        = coalesce(p_is_adult, is_adult),
      status          = case when status = 'stepped_back' then 'inquiry' else status end,
      status_changed_at = case when status = 'stepped_back' then now() else status_changed_at end
    where partner_id = v_id;
  end if;

  insert into volunteer_items (partner_id, requirement_key, done_on, note, updated_at)
  values (v_id, 'application', (now() at time zone 'America/Los_Angeles')::date, 'Website form', now())
  on conflict (partner_id, requirement_key) do update
     set done_on = excluded.done_on, note = excluded.note, updated_at = now();

  insert into volunteer_events (partner_id, text)
  values (v_id, 'Applied on the website' || coalesce(' · interested in ' || nullif(trim(coalesce(p_interests, '')), ''), ''));

  perform volunteer_emit_to_leads('partnerships', 'vol:inquiry:' || v_id::text,
    'New volunteer inquiry: ' || v_name,
    coalesce('Interested in: ' || nullif(trim(coalesce(p_interests, '')), '') || E'\n', '')
      || 'Open Partnerships › Volunteers to reach out and start the general paperwork.'
      || case when p_is_adult = false then E'\nThey said they are under 18.' else '' end);
end $$;

grant execute on function volunteer_website_inquiry(text, text, text, text, text, text, text, text, text, text, boolean) to anon, authenticated;

-- The "New volunteer inquiry" task closes once Partnerships moves them past
-- New inquiry (however that happens).
create or replace function volunteer_status_closes_inquiry() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'inquiry' and new.status <> 'inquiry' then
    perform volunteer_close_tasks('vol:inquiry:' || new.partner_id::text);
  end if;
  return new;
end $$;

drop trigger if exists volunteer_status_closes_inquiry on volunteers;
create trigger volunteer_status_closes_inquiry
  after update of status on volunteers
  for each row execute function volunteer_status_closes_inquiry();
