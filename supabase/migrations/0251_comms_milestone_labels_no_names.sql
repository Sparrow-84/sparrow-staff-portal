-- 0251: Comms production milestone labels stop naming a person or role.
--
-- Susanna, 2026-12-03: the Partnerships calendar flipped between "Susanna"
-- (TSM rows, seeded from the older template) and "Partnerships Manager"
-- (Spotlight rows, newer template). Who does each step already lives in the
-- milestone's owner field, so the labels name no one:
--   Draft 1 → Susanna / Partnerships Manager  → Draft 1 submitted to manager
--   Susanna / Partnerships Manager notes back → Draft 1 / Draft 2 feedback provided
--   Draft 2 → Susanna / Partnerships Manager  → Draft 2 submitted to manager
--   Draft → Susanna                           → Draft submitted to manager
--   Final draft → Publish                     → Final draft published
--
-- "Notes back" appeared twice per issue with the same text. The earlier one
-- (by due date) becomes Draft 1 feedback and the later one Draft 2. An issue
-- with only one "notes back" row (old single-draft template) gets plain
-- "Draft feedback provided".
--
-- Only label text changes. Dates, owners and done ticks are untouched.
-- Safe to re-run: every UPDATE matches old wording only.

UPDATE partnership_comms_milestones
SET label = CASE label
  WHEN 'Draft 1 → Susanna' THEN 'Draft 1 submitted to manager'
  WHEN 'Draft 1 → Partnerships Manager' THEN 'Draft 1 submitted to manager'
  WHEN 'Draft 2 → Susanna' THEN 'Draft 2 submitted to manager'
  WHEN 'Draft 2 → Partnerships Manager' THEN 'Draft 2 submitted to manager'
  WHEN 'Draft → Susanna' THEN 'Draft submitted to manager'
  WHEN 'Final draft → Publish' THEN 'Final draft published'
END
WHERE label IN (
  'Draft 1 → Susanna', 'Draft 1 → Partnerships Manager',
  'Draft 2 → Susanna', 'Draft 2 → Partnerships Manager',
  'Draft → Susanna', 'Final draft → Publish'
);

WITH notes AS (
  SELECT id,
         row_number() OVER (PARTITION BY comm_id ORDER BY due_date, sort_order) AS n,
         count(*)     OVER (PARTITION BY comm_id) AS total
  FROM partnership_comms_milestones
  WHERE label IN ('Susanna notes back', 'Partnerships Manager notes back')
)
UPDATE partnership_comms_milestones m
SET label = CASE
  WHEN notes.total = 1 THEN 'Draft feedback provided'
  WHEN notes.n = 1 THEN 'Draft 1 feedback provided'
  ELSE 'Draft 2 feedback provided'
END
FROM notes
WHERE m.id = notes.id;

-- Check (expect 0 rows):
-- SELECT label, count(*) FROM partnership_comms_milestones
-- WHERE label ~ '(Susanna|Partnerships Manager|→)' GROUP BY label;
