-- 0246: LCP "Not counted in impact numbers" checkbox on a family.
--
-- For a staff test pilot (2026-12-03): a Sparrow staff member who is already
-- a Twin Oaks resident is going through LCP so she can answer residents'
-- questions about it. She must not count toward the LCP Impact Report
-- (Charity Navigator Reach / Succeed numbers). Everything else about her
-- record works normally.
--
-- The app reads this column with its own small query, so the app keeps
-- working before this runs (the checkbox just doesn't show yet).
--
-- Idempotent: safe to run more than once.

alter table public.families
  add column if not exists excluded_from_impact boolean not null default false;

comment on column public.families.excluded_from_impact is
  'Staff-set: leave this family out of the LCP Impact Report (e.g. a staff test pilot). Set from the family''s General Info tab.';
