-- ============================================================
-- 0268_inventory_reviewer_and_photos.sql
-- Two small things. Safe to run more than once.
--
-- 1. Inventory reviewer (Operations → Inventory → Submissions → Settings).
--    One staff member is picked as the person who reviews monthly inventory
--    sheets. Only they see a red count in the sidebar of sheets waiting for
--    review. Stored on the existing single-row inv_settings table (0245),
--    next to the House flip lead. Only people with Operations access can
--    change it.
--    Nothing here creates a bell notification. (Checked 2026-12-18: no
--    trigger or function puts a bell entry in when inventory is submitted,
--    so there was nothing to turn off.)
--
-- 2. Staff photos in the volunteer app. Staff profile pictures now come
--    from their Google sign-in (saved to profiles.photo_url by the staff
--    portal; staff can already update their own row, so no change needed for
--    that). The volunteer app's chat list (volunteer_app_threads) now also
--    returns the coordinator's photo_url. No other new staff fields are
--    exposed. Body is otherwise identical to the live version from 0264.
-- ============================================================


-- ── 1. Inventory reviewer ────────────────────────────────────────────────

ALTER TABLE inv_settings
  ADD COLUMN IF NOT EXISTS inventory_reviewer_id uuid REFERENCES profiles(id) ON DELETE SET NULL;

INSERT INTO inv_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Set (or clear, with null) the inventory reviewer. Ops access only.
CREATE OR REPLACE FUNCTION inv_set_inventory_reviewer(p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT inv_has_ops_access() THEN
    RAISE EXCEPTION 'Only people with Operations access can change the inventory reviewer.';
  END IF;
  UPDATE inv_settings SET inventory_reviewer_id = p_profile_id, updated_at = now() WHERE id;
END $$;

-- How many sheets are waiting for review, for the sidebar badge.
-- Returns 0 for everyone except the chosen reviewer.
CREATE OR REPLACE FUNCTION inv_my_review_count()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM inv_settings WHERE id AND inventory_reviewer_id = auth.uid())
    THEN (SELECT count(*)::int FROM inv_monthly_submissions WHERE status = 'submitted')
    ELSE 0
  END;
$$;

REVOKE EXECUTE ON FUNCTION inv_set_inventory_reviewer(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION inv_my_review_count() FROM public, anon;
GRANT  EXECUTE ON FUNCTION inv_set_inventory_reviewer(uuid) TO authenticated;
GRANT  EXECUTE ON FUNCTION inv_my_review_count() TO authenticated;


-- ── 2. Coordinator photo in the volunteer app's chat list ────────────────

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
      'photo_url', (select pr.photo_url from profiles pr where pr.id = vp.lead_ids[1]),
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

revoke execute on function volunteer_app_threads() from public, anon;
grant execute on function volunteer_app_threads() to authenticated;
