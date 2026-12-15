-- ============================================================
-- 0263 — Volunteer forms check themselves off when signed in SignWell
-- Run AFTER 0257.
--
-- The existing SignWell webhook (signwell-intake-webhook) already hears about
-- every finished document in Sparrow's SignWell account. For documents that
-- aren't LCP intake forms it now calls volunteer_signwell_signed(), which:
--   • finds the volunteer paperwork item whose SignWell template matches
--     (template ID pasted on Roles & paperwork), or failing that, whose name
--     matches the document's name;
--   • finds the volunteer by the email they signed with;
--   • marks that item done today ("Signed in SignWell") and moves the role
--     along if that was the last thing needed.
-- If the template ID says it's a volunteer form but the email doesn't match
-- anyone on the volunteer list, Partnerships gets a task to check it off by hand, so a
-- signature is never silently lost. Documents that aren't volunteer forms
-- are ignored.
-- Only the webhook (service role) can call this.
-- Idempotent.
-- ============================================================

alter table volunteer_requirements add column if not exists signwell_template_id text;

create or replace function volunteer_signwell_signed(
  p_document_id   text,
  p_document_name text,
  p_template_ids  text[],
  p_emails        text[]
) returns text
  language plpgsql security definer set search_path = public as $$
declare
  q volunteer_requirements; v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_partner uuid; v_matched int := 0; v_email text; v_name text; v_by_template boolean := true;
begin
  -- 1. Which volunteer form is this?
  select * into q from volunteer_requirements r
   where r.active and r.kind = 'form'
     and r.signwell_template_id is not null
     and r.signwell_template_id = any(coalesce(p_template_ids, '{}'))
   limit 1;
  if not found and coalesce(trim(p_document_name), '') <> '' then
    v_by_template := false;
    select * into q from volunteer_requirements r
     where r.active and r.kind = 'form'
       and (lower(trim(p_document_name)) = lower(r.label)
            or lower(p_document_name) like '%' || lower(r.label) || '%')
     order by length(r.label) desc
     limit 1;
  end if;
  if not found then return 'not_a_volunteer_form'; end if;

  -- 2. Who signed it?
  foreach v_email in array coalesce(p_emails, '{}') loop
    for v_partner, v_name in
      select v.partner_id, p.name from volunteers v join partners p on p.id = v.partner_id
       where p.active and lower(trim(p.email)) = lower(trim(v_email))
    loop
      if not exists (select 1 from volunteer_items i
                      where i.partner_id = v_partner and i.requirement_key = q.key and i.done_on = v_today) then
        insert into volunteer_items (partner_id, requirement_key, done_on, expires_on, note, updated_at)
        values (v_partner, q.key, v_today,
                case when q.renew_months is not null then (v_today + make_interval(months => q.renew_months))::date end,
                'Signed in SignWell', now())
        on conflict (partner_id, requirement_key) do update
           set done_on = excluded.done_on, expires_on = excluded.expires_on, note = excluded.note,
               result = null, reminder_sent_at = null, updated_at = now();
        insert into volunteer_events (partner_id, text) values (v_partner, 'Signed ' || q.label || ' in SignWell (checked off automatically)');
        perform volunteer_close_tasks('vol:exp:' || v_partner::text || ':' || q.key || ':');
        perform volunteer_recompute(v_partner);
      end if;
      v_matched := v_matched + 1;
    end loop;
  end loop;

  -- A name-only match (no template ID) could be a staff form with the same
  -- name (e.g. a new hire's Confidentiality Agreement): only flag it when the
  -- template ID says it's definitely the volunteer form.
  if v_matched = 0 and not v_by_template then
    return 'no_volunteer_match';
  end if;
  if v_matched = 0 then
    perform volunteer_emit_to_leads('partnerships', 'vol:swnomatch:' || coalesce(p_document_id, md5(coalesce(p_document_name, ''))),
      'Someone signed ' || q.label || ' in SignWell, but their email isn''t on a volunteer record',
      'Signed with: ' || coalesce(nullif(array_to_string(p_emails, ', '), ''), 'no email') || E'\n'
        || 'Find them in Partnerships › Volunteers and mark it done (or fix their email in the Directory).', 'p2');
    return 'no_volunteer_match';
  end if;
  return 'matched';
end $$;

revoke execute on function volunteer_signwell_signed(text, text, text[], text[]) from public, anon, authenticated;
