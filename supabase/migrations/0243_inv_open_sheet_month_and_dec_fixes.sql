-- 0243: Inventory sheets stay on the unsubmitted month, plus two data fixes
-- for sheets logged on December by mistake.
--
-- Background (2026-12-02): the portal used to treat "this month" as today's
-- month. On Dec 1 everyone's sheet flipped to December, so November sheets
-- that weren't submitted yet dropped out of sight, Susanna's review screen
-- only showed December, and two people logged November on December's sheet.
--
-- New rule (Susanna, 2026-12-02, in the app code): each location has one
-- open sheet, the oldest month not yet submitted. The next month doesn't
-- open until that one is submitted. Ops can submit any sheet.
--
-- 1. inv_locations.sheets_start: the first month a location owes a sheet.
--    Existing locations start November 2026 (the staff rollout). A location
--    added later starts in the month it's created, so it doesn't owe sheets
--    for months before it existed.
--
-- 2. Bethany (Bethany — Remote): she filled out November ("nothing came in /
--    nothing left") but the Submit bug (fixed in 0239) blocked it. On Dec 1
--    the portal showed her December, and she submitted the same answers
--    there. That December sheet is really her November one. Fix: delete the
--    empty November draft and relabel the submitted December sheet as
--    November. If she has already re-submitted November by the time this
--    runs, the empty December copy is deleted instead.
--
-- 3. Office Building: Audrey meant to log November, but the portal opened
--    December, so the Christmas tree went on December's sheet. Fix: move
--    every line on that December draft onto the November sheet (alongside
--    Shelly's and Andrew's items), then delete the December draft. Audrey
--    submits November with everything on it.
--
-- Rows are matched by id, and each step checks the sheet is still in the
-- state seen on 2026-12-02 (status, month, no lines on a sheet being
-- deleted). If someone already changed it, that step does nothing.
--
-- Idempotent: safe to run more than once.

-- ── 1. sheets_start ────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'inv_locations' AND column_name = 'sheets_start'
  ) THEN
    ALTER TABLE inv_locations ADD COLUMN sheets_start date;
    UPDATE inv_locations SET sheets_start = DATE '2026-11-01';
    ALTER TABLE inv_locations
      ALTER COLUMN sheets_start SET DEFAULT (date_trunc('month', now() AT TIME ZONE 'America/Los_Angeles'))::date,
      ALTER COLUMN sheets_start SET NOT NULL;
  END IF;
END $$;

-- ── 2. Bethany — Remote: December sheet is really November ─────────────────
DO $$
DECLARE
  v_nov uuid := '70b51995-4235-4cc0-aba5-cb1a0611ea10';  -- Nov 2026, empty draft
  v_dec uuid := '950a54e5-125f-4eba-bcf3-f143f870f997';  -- Dec 2026, submitted Dec 1
BEGIN
  IF EXISTS (SELECT 1 FROM inv_monthly_submissions
             WHERE id = v_dec AND period_month = 12 AND period_year = 2026 AND status = 'submitted')
     AND EXISTS (SELECT 1 FROM inv_monthly_submissions WHERE id = v_nov AND status = 'draft')
     AND NOT EXISTS (SELECT 1 FROM inv_additions WHERE submission_id = v_nov)
     AND NOT EXISTS (SELECT 1 FROM inv_removals  WHERE submission_id = v_nov)
     AND NOT EXISTS (SELECT 1 FROM inv_comments  WHERE submission_id = v_nov)
  THEN
    DELETE FROM inv_monthly_submissions WHERE id = v_nov;
    UPDATE inv_monthly_submissions SET period_month = 11 WHERE id = v_dec;

  -- She already re-submitted November: the December copy is a duplicate.
  ELSIF EXISTS (SELECT 1 FROM inv_monthly_submissions WHERE id = v_nov AND status IN ('submitted', 'approved'))
     AND EXISTS (SELECT 1 FROM inv_monthly_submissions
                 WHERE id = v_dec AND period_month = 12 AND period_year = 2026 AND status = 'submitted')
     AND NOT EXISTS (SELECT 1 FROM inv_additions WHERE submission_id = v_dec)
     AND NOT EXISTS (SELECT 1 FROM inv_removals  WHERE submission_id = v_dec)
  THEN
    DELETE FROM inv_monthly_submissions WHERE id = v_dec;
  END IF;
END $$;

-- ── 3. Office Building: move December's lines onto November ────────────────
DO $$
DECLARE
  v_nov uuid := '30a48785-5c57-4a0b-a6b8-5afe7861584c';  -- Nov 2026 (Shelly + Andrew items)
  v_dec uuid := '08588a47-9945-486e-90c4-75bbc6e13fad';  -- Dec 2026 draft (Audrey's tree)
BEGIN
  IF EXISTS (SELECT 1 FROM inv_monthly_submissions WHERE id = v_nov AND status IN ('draft', 'submitted'))
     AND EXISTS (SELECT 1 FROM inv_monthly_submissions
                 WHERE id = v_dec AND period_month = 12 AND period_year = 2026 AND status = 'draft')
  THEN
    UPDATE inv_additions SET submission_id = v_nov WHERE submission_id = v_dec;
    UPDATE inv_removals  SET submission_id = v_nov WHERE submission_id = v_dec;
    UPDATE inv_comments  SET submission_id = v_nov WHERE submission_id = v_dec;

    -- Keep November's "Nothing came in / Nothing left" boxes consistent with
    -- the lines it now has.
    UPDATE inv_monthly_submissions SET nothing_came_in = false
      WHERE id = v_nov AND EXISTS (SELECT 1 FROM inv_additions WHERE submission_id = v_nov);
    UPDATE inv_monthly_submissions SET nothing_left = false
      WHERE id = v_nov AND EXISTS (SELECT 1 FROM inv_removals WHERE submission_id = v_nov);

    DELETE FROM inv_monthly_submissions WHERE id = v_dec;
  END IF;
END $$;
