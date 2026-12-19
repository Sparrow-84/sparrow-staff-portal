-- ============================================================
-- 0267_grants_calendar_and_statuses.sql  (Susanna, 2026-12-18)
--
-- Fixes how Grants-room dates behave on the calendar, and adds a
-- "Not this cycle" status. In plain English:
--
-- 1. Changing a date in the Grants room now removes the old date from
--    the calendar (and closes the old reminder task). Before, the old
--    date stayed on the calendar forever next to the new one.
-- 2. When a prospect leaves the "still in motion" statuses (e.g. it's
--    marked Not a fit, Not this cycle, or Awarded), its dates come off
--    the calendar and its deadline reminder closes. Same for a grant
--    that is moved to Past. Moving between in-motion statuses changes
--    nothing.
-- 3. Deleting a grant date on the calendar now sticks. Before, it was
--    put right back the next time anyone opened the calendar. A new
--    table (calendar_dismissed_sources) remembers what was removed, and
--    emit_grant_calendar_events() skips those.
-- 4. New prospect status "Not this cycle" (the old "Decided — No" is
--    now labelled "Not a fit" in the app; its stored value is unchanged),
--    plus an optional "Revisit on" date (grant_prospects.revisit_on).
-- 5. On the revisit date, the owner gets a "Take another look at ..."
--    task. It closes by itself if the status changes.
-- 6. Grant reminder tasks now carry a plan date (the day they show up
--    in someone's list = deadline minus the reminder lead time) as well
--    as the due date (the hard deadline). Needs 0266 to have run first
--    (it adds p_plan to emit_system_task).
-- 7. One-time cleanup: removes grant dates already sitting on the
--    calendar for old dates or for grants/prospects no longer in motion,
--    and closes their leftover reminder tasks.
--
-- Status values are compared as text, so this file can run in one go
-- (Postgres won't let a brand-new enum value be used as an enum in the
-- same transaction). Safe to run twice. Touches no grant data.
-- ============================================================

-- ─── 4. New status + revisit date ──────────────────────────────────────────────
ALTER TYPE grant_prospect_status ADD VALUE IF NOT EXISTS 'not_this_cycle' AFTER 'decided_no';

ALTER TABLE grant_prospects ADD COLUMN IF NOT EXISTS revisit_on date;

-- ─── 3. Remembered calendar deletions ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS calendar_dismissed_sources (
  source_ref    text        PRIMARY KEY,
  source_system text        NOT NULL,
  dismissed_by  uuid        REFERENCES profiles(id) ON DELETE SET NULL,
  dismissed_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE calendar_dismissed_sources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS calendar_dismissed_sources_select ON calendar_dismissed_sources;
CREATE POLICY calendar_dismissed_sources_select ON calendar_dismissed_sources
  FOR SELECT TO authenticated USING (has_ops_access() OR is_admin());

DROP POLICY IF EXISTS calendar_dismissed_sources_insert ON calendar_dismissed_sources;
CREATE POLICY calendar_dismissed_sources_insert ON calendar_dismissed_sources
  FOR INSERT TO authenticated WITH CHECK (has_ops_access() OR is_admin());

-- ─── Calendar emitter: same as 0235, but skips anything removed on the calendar ──
CREATE OR REPLACE FUNCTION public.emit_grant_calendar_events()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  n int := 0;
  v_event_id uuid;
  v_ref text;
BEGIN
  FOR r IN SELECT id, funder_name, certification_due_date, owner_id FROM grants
    WHERE status = 'active' AND certification_due_date IS NOT NULL
  LOOP
    v_ref := 'grant_certification:' || r.id || ':' || r.certification_due_date::text;
    IF NOT EXISTS (SELECT 1 FROM calendar_dismissed_sources d WHERE d.source_ref = v_ref) THEN
      INSERT INTO calendar_events (kind, title, starts_at, all_day, department, source_system, source_ref)
      VALUES ('grant', 'Certification due — ' || r.funder_name, r.certification_due_date::timestamptz, true, 'ops',
              'grant_certification', v_ref)
      ON CONFLICT (source_system, source_ref) WHERE source_system IS NOT NULL
      DO UPDATE SET title = excluded.title
      RETURNING id INTO v_event_id;
      n := n + 1;

      IF r.owner_id IS NOT NULL THEN
        INSERT INTO event_attendees (event_id, staff_id, status, added_by)
        VALUES (v_event_id, r.owner_id, 'attending', NULL)
        ON CONFLICT (event_id, staff_id) DO NOTHING;
      END IF;
    END IF;
  END LOOP;

  FOR r IN SELECT id, name, application_opens, application_deadline, owner_id FROM grant_prospects
    WHERE status::text IN ('not_researched', 'researching', 'decided_pursue', 'waiting_to_open', 'applied')
  LOOP
    IF r.application_opens IS NOT NULL THEN
      v_ref := 'grant_prospect_opens:' || r.id || ':' || r.application_opens::text;
      IF NOT EXISTS (SELECT 1 FROM calendar_dismissed_sources d WHERE d.source_ref = v_ref) THEN
        INSERT INTO calendar_events (kind, title, starts_at, all_day, department, source_system, source_ref)
        VALUES ('grant', 'Application opens — ' || r.name, r.application_opens::timestamptz, true, 'ops',
                'grant_prospect_opens', v_ref)
        ON CONFLICT (source_system, source_ref) WHERE source_system IS NOT NULL
        DO UPDATE SET title = excluded.title
        RETURNING id INTO v_event_id;
        n := n + 1;
        IF r.owner_id IS NOT NULL THEN
          INSERT INTO event_attendees (event_id, staff_id, status, added_by)
          VALUES (v_event_id, r.owner_id, 'attending', NULL)
          ON CONFLICT (event_id, staff_id) DO NOTHING;
        END IF;
      END IF;
    END IF;
    IF r.application_deadline IS NOT NULL THEN
      v_ref := 'grant_prospect_deadline:' || r.id || ':' || r.application_deadline::text;
      IF NOT EXISTS (SELECT 1 FROM calendar_dismissed_sources d WHERE d.source_ref = v_ref) THEN
        INSERT INTO calendar_events (kind, title, starts_at, all_day, department, source_system, source_ref)
        VALUES ('grant', 'Application deadline — ' || r.name, r.application_deadline::timestamptz, true, 'ops',
                'grant_prospect_deadline', v_ref)
        ON CONFLICT (source_system, source_ref) WHERE source_system IS NOT NULL
        DO UPDATE SET title = excluded.title
        RETURNING id INTO v_event_id;
        n := n + 1;
        IF r.owner_id IS NOT NULL THEN
          INSERT INTO event_attendees (event_id, staff_id, status, added_by)
          VALUES (v_event_id, r.owner_id, 'attending', NULL)
          ON CONFLICT (event_id, staff_id) DO NOTHING;
        END IF;
      END IF;
    END IF;
  END LOOP;

  RETURN n;
END $function$;

-- ─── 5 + 6. Reminder tasks: plan dates + the new revisit reminder ───────────────
-- Same as 0235's, except: the plan date (deadline minus lead time) is passed by name,
-- and "Not this cycle" prospects with a revisit date that has arrived get a task.
CREATE OR REPLACE FUNCTION public.emit_grant_reminder_tasks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  n int := 0;
BEGIN
  IF NOT has_ops_access() THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT id, funder_name, owner_id, certification_due_date, lead_time_days
    FROM grants
    WHERE status = 'active' AND owner_id IS NOT NULL AND certification_due_date IS NOT NULL
      AND certification_due_date - lead_time_days <= current_date
  LOOP
    PERFORM emit_system_task(
      'grant_certification', 'grant_certification:' || r.id || ':' || r.certification_due_date::text,
      r.owner_id, 'OHCS certification due ' || to_char(r.certification_due_date, 'Mon DD, YYYY') || ' — ' || r.funder_name,
      'ops', 'p2', r.certification_due_date,
      p_plan => r.certification_due_date - r.lead_time_days
    );
    n := n + 1;
  END LOOP;

  FOR r IN
    SELECT id, name, owner_id, application_deadline, lead_time_days
    FROM grant_prospects
    WHERE status::text IN ('not_researched', 'researching', 'decided_pursue', 'waiting_to_open', 'applied')
      AND owner_id IS NOT NULL AND application_deadline IS NOT NULL
      AND application_deadline - lead_time_days <= current_date
  LOOP
    PERFORM emit_system_task(
      'grant_prospect_deadline', 'grant_prospect_deadline:' || r.id || ':' || r.application_deadline::text,
      r.owner_id, 'Grant application due ' || to_char(r.application_deadline, 'Mon DD, YYYY') || ' — ' || r.name,
      'ops', 'p2', r.application_deadline,
      p_plan => r.application_deadline - r.lead_time_days
    );
    n := n + 1;
  END LOOP;

  FOR r IN
    SELECT id, name, owner_id, revisit_on
    FROM grant_prospects
    WHERE status::text = 'not_this_cycle'
      AND owner_id IS NOT NULL AND revisit_on IS NOT NULL
      AND revisit_on <= current_date
  LOOP
    PERFORM emit_system_task(
      'grant_prospect_revisit', 'grant_prospect_revisit:' || r.id || ':' || r.revisit_on::text,
      r.owner_id, 'Take another look at ' || r.name,
      'ops', 'p3', NULL,
      p_plan => r.revisit_on
    );
    n := n + 1;
  END LOOP;

  RETURN n;
END $function$;

-- ─── Small helper: close every open reminder task for one record ────────────────
-- (resolve_system_task needs the exact ref, which includes a date; this finds them all.)
CREATE OR REPLACE FUNCTION public.resolve_system_tasks_like(p_system text, p_ref_prefix text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT source_ref FROM tasks
    WHERE source_system = p_system AND source_ref LIKE p_ref_prefix || '%' AND status <> 'done'
  LOOP
    PERFORM resolve_system_task(p_system, t.source_ref);
  END LOOP;
END $$;

-- ─── 1 + 2. Grants: date change / leaving Active ────────────────────────────────
CREATE OR REPLACE FUNCTION public.grant_calendar_cleanup_on_update() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Left Active (e.g. moved to Past): take every certification date off the calendar.
  IF OLD.status = 'active' AND NEW.status IS DISTINCT FROM 'active' THEN
    DELETE FROM calendar_events
      WHERE source_system = 'grant_certification'
        AND source_ref LIKE 'grant_certification:' || NEW.id || ':%';
    PERFORM resolve_system_tasks_like('grant_certification', 'grant_certification:' || NEW.id || ':');
    RETURN NEW;
  END IF;

  -- Certification date changed: remove the old date's event and reminder.
  IF OLD.certification_due_date IS NOT NULL
     AND OLD.certification_due_date IS DISTINCT FROM NEW.certification_due_date THEN
    DELETE FROM calendar_events
      WHERE source_system = 'grant_certification'
        AND source_ref = 'grant_certification:' || OLD.id || ':' || OLD.certification_due_date::text;
    PERFORM resolve_system_task('grant_certification', 'grant_certification:' || OLD.id || ':' || OLD.certification_due_date::text);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS grants_calendar_cleanup_on_update ON grants;
CREATE TRIGGER grants_calendar_cleanup_on_update
  AFTER UPDATE OF status, certification_due_date ON grants
  FOR EACH ROW EXECUTE FUNCTION grant_calendar_cleanup_on_update();

-- ─── 1 + 2 + 5. Prospects: date change / leaving in-motion / leaving Not this cycle ──
CREATE OR REPLACE FUNCTION public.grant_prospect_calendar_cleanup_on_update() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  in_motion text[] := ARRAY['not_researched', 'researching', 'decided_pursue', 'waiting_to_open', 'applied'];
BEGIN
  -- Left "Not this cycle": close any revisit reminder.
  IF OLD.status::text = 'not_this_cycle' AND NEW.status::text <> 'not_this_cycle' THEN
    PERFORM resolve_system_tasks_like('grant_prospect_revisit', 'grant_prospect_revisit:' || NEW.id || ':');
  ELSIF NEW.status::text = 'not_this_cycle'
        AND OLD.revisit_on IS NOT NULL AND OLD.revisit_on IS DISTINCT FROM NEW.revisit_on THEN
    -- Revisit date changed: close the old date's reminder (the new one comes on its day).
    PERFORM resolve_system_task('grant_prospect_revisit', 'grant_prospect_revisit:' || OLD.id || ':' || OLD.revisit_on::text);
  END IF;

  -- Left the in-motion statuses: every date comes off the calendar, deadline reminder closes.
  IF OLD.status::text = ANY (in_motion) AND NOT (NEW.status::text = ANY (in_motion)) THEN
    DELETE FROM calendar_events
      WHERE (source_system = 'grant_prospect_opens' AND source_ref LIKE 'grant_prospect_opens:' || NEW.id || ':%')
         OR (source_system = 'grant_prospect_deadline' AND source_ref LIKE 'grant_prospect_deadline:' || NEW.id || ':%');
    PERFORM resolve_system_tasks_like('grant_prospect_deadline', 'grant_prospect_deadline:' || NEW.id || ':');
    RETURN NEW;
  END IF;

  -- Dates changed: remove the old date's event (and the old deadline's reminder).
  IF OLD.application_opens IS NOT NULL
     AND OLD.application_opens IS DISTINCT FROM NEW.application_opens THEN
    DELETE FROM calendar_events
      WHERE source_system = 'grant_prospect_opens'
        AND source_ref = 'grant_prospect_opens:' || OLD.id || ':' || OLD.application_opens::text;
  END IF;
  IF OLD.application_deadline IS NOT NULL
     AND OLD.application_deadline IS DISTINCT FROM NEW.application_deadline THEN
    DELETE FROM calendar_events
      WHERE source_system = 'grant_prospect_deadline'
        AND source_ref = 'grant_prospect_deadline:' || OLD.id || ':' || OLD.application_deadline::text;
    PERFORM resolve_system_task('grant_prospect_deadline', 'grant_prospect_deadline:' || OLD.id || ':' || OLD.application_deadline::text);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS grant_prospects_calendar_cleanup_on_update ON grant_prospects;
CREATE TRIGGER grant_prospects_calendar_cleanup_on_update
  AFTER UPDATE OF status, application_opens, application_deadline, revisit_on ON grant_prospects
  FOR EACH ROW EXECUTE FUNCTION grant_prospect_calendar_cleanup_on_update();

-- ─── 7. One-time cleanup of what's already lingering ────────────────────────────
-- Generic checks, no hardcoded IDs — only removes calendar entries whose date no longer
-- matches the record, or whose record is no longer in motion / active. Safe to re-run.
DELETE FROM calendar_events ce
WHERE ce.source_system = 'grant_certification'
  AND NOT EXISTS (
    SELECT 1 FROM grants g
    WHERE g.status = 'active'
      AND ce.source_ref = 'grant_certification:' || g.id || ':' || g.certification_due_date::text
  );

DELETE FROM calendar_events ce
WHERE ce.source_system = 'grant_prospect_opens'
  AND NOT EXISTS (
    SELECT 1 FROM grant_prospects p
    WHERE p.status::text IN ('not_researched', 'researching', 'decided_pursue', 'waiting_to_open', 'applied')
      AND ce.source_ref = 'grant_prospect_opens:' || p.id || ':' || p.application_opens::text
  );

DELETE FROM calendar_events ce
WHERE ce.source_system = 'grant_prospect_deadline'
  AND NOT EXISTS (
    SELECT 1 FROM grant_prospects p
    WHERE p.status::text IN ('not_researched', 'researching', 'decided_pursue', 'waiting_to_open', 'applied')
      AND ce.source_ref = 'grant_prospect_deadline:' || p.id || ':' || p.application_deadline::text
  );

-- Open reminder tasks left over from an old date (the current date's reminder is untouched).
UPDATE tasks t SET status = 'done', updated_at = now()
WHERE t.source_system = 'grant_certification' AND t.status <> 'done'
  AND NOT EXISTS (
    SELECT 1 FROM grants g
    WHERE g.status = 'active'
      AND t.source_ref = 'grant_certification:' || g.id || ':' || g.certification_due_date::text
  );

UPDATE tasks t SET status = 'done', updated_at = now()
WHERE t.source_system = 'grant_prospect_deadline' AND t.status <> 'done'
  AND NOT EXISTS (
    SELECT 1 FROM grant_prospects p
    WHERE p.status::text IN ('not_researched', 'researching', 'decided_pursue', 'waiting_to_open', 'applied')
      AND t.source_ref = 'grant_prospect_deadline:' || p.id || ':' || p.application_deadline::text
  );

NOTIFY pgrst, 'reload schema';
