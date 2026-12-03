-- 0247: "Signed with the backup link" records the day she actually signed.
--
-- Before: mark_lcp_intake_backup_signed() always stamped now(), so packets
-- signed in person on 12-01 but marked in the portal on 12-03 showed
-- "Signed Dec 3". Now staff pick the signed-on date (defaults to today in
-- the app) and it's stored as noon Pacific that day, so it shows the same
-- calendar date in any time zone the app runs in.
--
-- Also fixes the one family already affected: the Rivas household's two
-- backup-signed packets -> signed 2026-12-01.
--
-- Depends on: 0238. Idempotent: safe to run more than once.

-- Replace the 2-argument version with one that takes the date. The date
-- defaults to today, so an older copy of the app calling with 2 arguments
-- still works.
drop function if exists mark_lcp_intake_backup_signed(uuid, text);

create or replace function mark_lcp_intake_backup_signed(
  p_family_id uuid,
  p_packet_key text,
  p_signed_on date default (now() at time zone 'America/Los_Angeles')::date
)
  returns void
  language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_at timestamptz;
begin
  if not (lcp_has_access() or is_admin()) then
    raise exception 'Only LCP staff can mark intake forms as signed';
  end if;
  if p_signed_on is null then
    raise exception 'Pick the date she signed';
  end if;
  if p_signed_on > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'The signed date can''t be in the future';
  end if;

  v_at := (p_signed_on + time '12:00') at time zone 'America/Los_Angeles';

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
       set status = 'signed_backup', completed_at = v_at, updated_at = now(), last_error = null
     where id = v_id;
  else
    insert into lcp_intake_documents (family_id, packet_key, status, sent_by, completed_at)
    values (p_family_id, p_packet_key, 'signed_backup', auth.uid(), v_at);
  end if;
end;
$$;

grant execute on function mark_lcp_intake_backup_signed(uuid, text, date) to authenticated;

-- One-time fix: the Rivas household signed both packets in person on 2026-12-01
-- (marked in the portal on 12-03).
update lcp_intake_documents d
   set completed_at = (date '2026-12-01' + time '12:00') at time zone 'America/Los_Angeles',
       updated_at = now()
  from families f
 where f.id = d.family_id
   and f.display_name = 'Rivas'
   and d.status = 'signed_backup'
   and d.test_mode = false
   and (d.completed_at at time zone 'America/Los_Angeles')::date <> date '2026-12-01';

notify pgrst, 'reload schema';
