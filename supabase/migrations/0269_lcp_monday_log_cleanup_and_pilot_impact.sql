-- ============================================================
-- 0269 — LCP: remove empty extra Monday Mentoring logs; leave the staff
-- test pilot out of impact numbers
--
-- 1. Opening Monday Mentoring on a day other than Monday used to create a
--    new, empty log dated that day, so the week's real Monday notes looked
--    lost (the app now always opens that week's Monday log). This deletes
--    the empty leftovers: Monday Mentoring logs dated on a non-Monday with
--    no notes, no attendance and no "done" marks. A non-Monday log that
--    holds anything (e.g. 2026-11-17) is kept.
-- 2. Ticks "Not counted in impact numbers" (migration 0246) for the LCP
--    staff test pilot family, so it never enters the Impact Report. Staff
--    keep tracking her notes, goals and attendance as usual.
-- Idempotent: safe to run more than once.
-- ============================================================

delete from public.lcp_session_logs l
where l.session_type = 'monday_mentoring'
  and extract(isodow from l.session_date) <> 1
  and not exists (select 1 from public.lcp_staff_notes n where n.session_log_id = l.id)
  and not exists (select 1 from public.lcp_session_attendance a where a.session_log_id = l.id)
  and not exists (select 1 from public.lcp_monday_bucket_status b where b.session_log_id = l.id);

update public.families
set excluded_from_impact = true
where id = '74dfc4a6-36f6-4516-9bae-b0d09bc5d849'
  and excluded_from_impact is distinct from true;
