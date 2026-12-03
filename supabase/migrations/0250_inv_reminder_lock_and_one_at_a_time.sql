-- 0250: Inventory reminders can't be checked off by hand, and each location
-- gets one reminder at a time.
--
-- Susanna, 2026-12-03:
--   * "dont let them click it off their list unless they've done it" — the
--     monthly inventory reminder (from 0162) only clears when the sheet is
--     actually submitted. In November, Teresa and Audrey checked theirs off
--     without submitting.
--   * No second reminder for someone who's behind. Since 0243 a location's
--     open sheet is the oldest month not yet submitted, so a location still
--     on November in late December keeps its November reminder and does NOT
--     also get a December one. December's reminder comes after November is
--     submitted.
--
-- 1. Trigger on tasks: marking an inventory reminder done is refused unless
--    that location's sheet for that month is submitted or approved. The
--    automatic clear on submit (0162 trigger) still works, because the sheet
--    is already submitted when it runs. Direct SQL with no signed-in user
--    (Byron / dashboard) is not blocked, and a reminder for a location that
--    no longer exists can be closed.
--
-- 2. emit_inv_submission_reminders(): for each location with a designated
--    submitter, find its open sheet month (oldest unsubmitted month since
--    inv_locations.sheets_start).
--      - Behind (open month is before this month): make sure the reminder
--        for that open month exists. Nothing for this month.
--      - Up to date: same as before, this month's reminder in the last week
--        of the month, due the last day.
--
-- Idempotent: safe to run more than once.

-- ── 1. Lock: no checking off until the sheet is submitted ──────────────────
CREATE OR REPLACE FUNCTION inv_reminder_done_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_loc   uuid;
  v_ym    text;
  v_year  int;
  v_month int;
BEGIN
  -- Direct SQL (no signed-in user) is never blocked.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- source_ref = 'monthly:<location_id>:<yyyy>-<m>'
  BEGIN
    v_loc   := split_part(NEW.source_ref, ':', 2)::uuid;
    v_ym    := split_part(NEW.source_ref, ':', 3);
    v_year  := split_part(v_ym, '-', 1)::int;
    v_month := split_part(v_ym, '-', 2)::int;
  EXCEPTION WHEN OTHERS THEN
    RETURN NEW;  -- not a reminder ref we recognise; leave it alone
  END;

  IF NOT EXISTS (SELECT 1 FROM inv_locations WHERE id = v_loc) THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM inv_monthly_submissions
    WHERE location_id = v_loc AND period_year = v_year AND period_month = v_month
      AND status IN ('submitted', 'approved')
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'This reminder checks itself off when the inventory sheet is submitted. Go to My Inventory to submit it.'
    USING ERRCODE = 'P0001';
END $$;

DROP TRIGGER IF EXISTS inv_reminder_done_guard ON tasks;
CREATE TRIGGER inv_reminder_done_guard
  BEFORE UPDATE OF status ON tasks
  FOR EACH ROW
  WHEN (NEW.source_system = 'inv'
        AND NEW.source_ref LIKE 'monthly:%'
        AND NEW.status = 'done'
        AND OLD.status IS DISTINCT FROM 'done')
  EXECUTE FUNCTION inv_reminder_done_guard();

-- ── 2. One reminder per location: the open sheet's month ───────────────────
CREATE OR REPLACE FUNCTION emit_inv_submission_reminders() RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r          record;
  n          int  := 0;
  today      date := current_date;
  cur_start  date := date_trunc('month', today)::date;
  month_end  date := (date_trunc('month', today) + interval '1 month - 1 day')::date;
  days_left  int  := month_end - today;
  open_end   date;
BEGIN
  FOR r IN
    SELECT l.id AS location_id, l.name AS location_name, a.user_id AS owner_id,
      (SELECT min(m)::date
         FROM generate_series(l.sheets_start::timestamp, cur_start::timestamp, interval '1 month') m
        WHERE NOT EXISTS (
          SELECT 1 FROM inv_monthly_submissions s
          WHERE s.location_id = l.id
            AND s.period_year  = extract(year  from m)::int
            AND s.period_month = extract(month from m)::int
            AND s.status IN ('submitted', 'approved')
        )) AS open_month
    FROM inv_locations l
    JOIN inv_location_assignments a ON a.location_id = l.id AND a.is_owner = true
  LOOP
    -- Nothing open (this month already submitted, or the location hasn't started yet).
    CONTINUE WHEN r.open_month IS NULL;

    IF r.open_month < cur_start THEN
      -- Behind: keep the one reminder for the open (older) month.
      open_end := (r.open_month + interval '1 month - 1 day')::date;
      PERFORM emit_system_task(
        'inv',
        'monthly:' || r.location_id || ':' || extract(year from r.open_month)::int || '-' || extract(month from r.open_month)::int,
        r.owner_id,
        'Monthly inventory due — ' || r.location_name,
        'ops'::department,
        'p2'::priority,
        open_end
      );
      n := n + 1;
    ELSIF days_left <= 6 THEN
      -- Up to date: this month's reminder, last week of the month.
      PERFORM emit_system_task(
        'inv',
        'monthly:' || r.location_id || ':' || extract(year from cur_start)::int || '-' || extract(month from cur_start)::int,
        r.owner_id,
        'Monthly inventory due — ' || r.location_name,
        'ops'::department,
        'p2'::priority,
        month_end
      );
      n := n + 1;
    END IF;
  END LOOP;

  RETURN n;
END $$;
