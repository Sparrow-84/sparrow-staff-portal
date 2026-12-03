-- ============================================================
-- 0245_inv_house_flip_needed_flags.sql
-- "House flip needed" flags + a House flip lead (Susanna, 2026-12-02).
--
-- Why: the Rest Haven flip only happened because Susanna was pulled in hours
-- before move-in. Nothing told anyone a flip was due. Now a move-out raises a
-- flag and a task for one named person, the "House flip lead".
--
-- What raises a flag on an LCP home (incl. the Service Volunteer Trailer):
--   1. LCP staff click "Family moved out" (0241 request) for a family on a
--      Twin Oaks lot linked to that home — earliest warning.
--   2. A resident on a linked lot is moved out on the Twin Oaks side (lot
--      panel "Moved out", or approving a move-out request), if no flag was
--      already raised for that resident.
--   3. Manually: "Flag flip needed" in House Flips (any LCP home).
--
-- Each flag creates a task for the House flip lead (if none is set: one task
-- per person with Operations access, so it can't be missed). The task can't
-- be dismissed; it closes by itself when that home's flip is finished.
-- Cancelling the LCP request (or "Remove flag") removes the flag + task.
-- Changing the lead moves open flip tasks to the new lead.
--
-- Home <-> lot links: Goshen = Lot 31, Shiloh = Lot 37, Rest Haven = Lot 49
-- (set below by name). The Service Volunteer Trailer has no lot set; it can be
-- linked in House Flips -> Settings if it sits on a Twin Oaks lot.
--
-- Depends on 0241 (lcp_toc_move_out_requests). Run after 0240-0244.
-- Safe to re-run.
-- ============================================================


-- ── 1. Link LCP homes to their Twin Oaks lot ──────────────────────────────

ALTER TABLE inv_locations
  ADD COLUMN IF NOT EXISTS toc_space_id uuid REFERENCES spaces(id) ON DELETE SET NULL;

-- By name (both pre- and post-0240 names), never by UUID.
UPDATE inv_locations SET toc_space_id = (SELECT id FROM spaces WHERE label = '31')
  WHERE name IN ('Goshen House', 'Goshen House — Lot 31') AND toc_space_id IS NULL;
UPDATE inv_locations SET toc_space_id = (SELECT id FROM spaces WHERE label = '37')
  WHERE name IN ('Shiloh House', 'Shiloh House — Lot 37') AND toc_space_id IS NULL;
UPDATE inv_locations SET toc_space_id = (SELECT id FROM spaces WHERE label IN ('49', 'Rest Haven (RV)') LIMIT 1)
  WHERE name IN ('LCP Home (RV)', 'Rest Haven (RV) — Lot 49') AND toc_space_id IS NULL;


-- ── 2. Settings: House flip lead ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS inv_settings (
  id                 boolean     PRIMARY KEY DEFAULT true CHECK (id),  -- single row
  house_flip_lead_id uuid        REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO inv_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE inv_settings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY "inv_settings: read" ON inv_settings FOR SELECT TO authenticated USING (true);
EXCEPTION WHEN duplicate_object THEN null;
END $$;
-- Writes go through the functions below.


-- ── 3. Flags ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS inv_flip_flags (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id       uuid        NOT NULL REFERENCES inv_locations(id) ON DELETE CASCADE,
  source            text        NOT NULL CHECK (source IN ('lcp_move_out', 'toc_move_out', 'manual')),
  reason            text        NOT NULL,           -- shown on the flag + task title
  move_out_date     date,
  move_out_request_id uuid,                         -- lcp_toc_move_out_requests.id (no FK: request rows can be deleted)
  tenant_id         uuid,                           -- Twin Oaks resident who moved out
  created_by        uuid        REFERENCES profiles(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  closed_at         timestamptz                     -- set when the home's flip is finished
);

-- One open flag per home.
CREATE UNIQUE INDEX IF NOT EXISTS inv_flip_flags_open_location_idx
  ON inv_flip_flags(location_id) WHERE closed_at IS NULL;

ALTER TABLE inv_flip_flags ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY "inv_flip_flags: ops read" ON inv_flip_flags FOR SELECT USING (inv_has_ops_access());
EXCEPTION WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN
  CREATE POLICY "inv_flip_flags: staff assigned read" ON inv_flip_flags FOR SELECT
    USING (EXISTS (SELECT 1 FROM inv_location_assignments la
                   WHERE la.location_id = inv_flip_flags.location_id AND la.user_id = auth.uid()));
EXCEPTION WHEN duplicate_object THEN null;
END $$;
-- Writes go through the functions/triggers below.


-- ── 4. Task helpers ───────────────────────────────────────────────────────
-- Task refs: 'houseflip:<flag id>:<assignee id>' (one task per assignee).

CREATE OR REPLACE FUNCTION inv_emit_flip_flag_tasks(p_flag_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f      inv_flip_flags%ROWTYPE;
  v_loc  text;
  v_lead uuid;
  v_who  uuid;
BEGIN
  SELECT * INTO f FROM inv_flip_flags WHERE id = p_flag_id;
  IF NOT FOUND OR f.closed_at IS NOT NULL THEN RETURN; END IF;
  SELECT name INTO v_loc FROM inv_locations WHERE id = f.location_id;
  SELECT house_flip_lead_id INTO v_lead FROM inv_settings WHERE id;

  FOR v_who IN
    SELECT v_lead WHERE v_lead IS NOT NULL
    UNION
    SELECT p.id FROM profiles p
    WHERE v_lead IS NULL AND p.ops_access AND coalesce(p.active, true)
  LOOP
    PERFORM emit_system_task(
      'inv',
      'houseflip:' || f.id || ':' || v_who,
      v_who,
      'House flip needed — ' || v_loc || ': ' || f.reason,
      'ops'::department,
      'p2'::priority,
      coalesce(f.move_out_date, current_date),
      'Open Operations → Inventory → House Flips and start a Quick or Guided flip for this home. '
        || 'This task closes by itself when the flip is finished.'
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION inv_delete_flip_flag_tasks(p_flag_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM tasks
  WHERE source_system = 'inv' AND source_ref LIKE 'houseflip:' || p_flag_id || ':%' AND status <> 'done';
$$;

-- Raise a flag (no-op if the home already has an open one). Returns the flag id or NULL.
CREATE OR REPLACE FUNCTION inv_raise_flip_flag(
  p_location_id uuid, p_source text, p_reason text, p_move_out_date date,
  p_request_id uuid, p_tenant_id uuid, p_created_by uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM inv_flip_flags WHERE location_id = p_location_id AND closed_at IS NULL) THEN
    RETURN NULL;
  END IF;
  INSERT INTO inv_flip_flags (location_id, source, reason, move_out_date, move_out_request_id, tenant_id, created_by)
  VALUES (p_location_id, p_source, p_reason, p_move_out_date, p_request_id, p_tenant_id, p_created_by)
  RETURNING id INTO v_id;
  PERFORM inv_emit_flip_flag_tasks(v_id);
  RETURN v_id;
END $$;


-- ── 5. Triggers ───────────────────────────────────────────────────────────

-- 5a. LCP "Family moved out" request -> flag (and keep the date in sync).
CREATE OR REPLACE FUNCTION inv_flag_on_lcp_move_out_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_loc uuid; v_flag uuid;
BEGIN
  SELECT id INTO v_loc FROM inv_locations WHERE toc_space_id = NEW.toc_space_id AND is_lcp_house LIMIT 1;
  IF v_loc IS NULL THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM inv_raise_flip_flag(
      v_loc, 'lcp_move_out',
      'family moving out ' || to_char(NEW.move_out_date, 'Mon FMDD'),
      NEW.move_out_date, NEW.id, NEW.tenant_id, NEW.requested_by);
  ELSIF NEW.move_out_date IS DISTINCT FROM OLD.move_out_date THEN
    SELECT id INTO v_flag FROM inv_flip_flags WHERE move_out_request_id = NEW.id AND closed_at IS NULL;
    IF v_flag IS NOT NULL THEN
      UPDATE inv_flip_flags
        SET move_out_date = NEW.move_out_date,
            reason = 'family moving out ' || to_char(NEW.move_out_date, 'Mon FMDD')
        WHERE id = v_flag;
      PERFORM inv_emit_flip_flag_tasks(v_flag);   -- updates title + due date in place
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS inv_flag_on_lcp_move_out_request ON lcp_toc_move_out_requests;
CREATE TRIGGER inv_flag_on_lcp_move_out_request
  AFTER INSERT OR UPDATE OF move_out_date ON lcp_toc_move_out_requests
  FOR EACH ROW EXECUTE FUNCTION inv_flag_on_lcp_move_out_request();

-- 5b. LCP cancels a pending request -> remove its open flag + tasks.
CREATE OR REPLACE FUNCTION inv_unflag_on_lcp_request_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_flag uuid;
BEGIN
  IF OLD.status <> 'pending' THEN RETURN OLD; END IF;
  SELECT id INTO v_flag FROM inv_flip_flags WHERE move_out_request_id = OLD.id AND closed_at IS NULL;
  IF v_flag IS NOT NULL THEN
    PERFORM inv_delete_flip_flag_tasks(v_flag);
    DELETE FROM inv_flip_flags WHERE id = v_flag;
  END IF;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS inv_unflag_on_lcp_request_cancel ON lcp_toc_move_out_requests;
CREATE TRIGGER inv_unflag_on_lcp_request_cancel
  AFTER DELETE ON lcp_toc_move_out_requests
  FOR EACH ROW EXECUTE FUNCTION inv_unflag_on_lcp_request_cancel();

-- 5c. Twin Oaks resident on a linked lot moved out -> flag, unless this
--     resident already raised one (e.g. via the LCP request).
CREATE OR REPLACE FUNCTION inv_flag_on_tenant_move_out() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_loc uuid;
BEGIN
  IF NEW.status NOT IN ('moved_out', 'evicted') OR OLD.status NOT IN ('active', 'applicant') THEN
    RETURN NEW;
  END IF;
  IF NEW.space_id IS NULL THEN RETURN NEW; END IF;
  SELECT id INTO v_loc FROM inv_locations WHERE toc_space_id = NEW.space_id AND is_lcp_house LIMIT 1;
  IF v_loc IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM inv_flip_flags WHERE tenant_id = NEW.id) THEN RETURN NEW; END IF;

  PERFORM inv_raise_flip_flag(
    v_loc, 'toc_move_out',
    'resident moved out' || coalesce(' ' || to_char(NEW.move_out_date, 'Mon FMDD'), ''),
    NEW.move_out_date, NULL, NEW.id, auth.uid());
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS inv_flag_on_tenant_move_out ON tenants;
CREATE TRIGGER inv_flag_on_tenant_move_out
  AFTER UPDATE OF status ON tenants
  FOR EACH ROW EXECUTE FUNCTION inv_flag_on_tenant_move_out();

-- 5d. Flip finished -> close the home's open flag + its tasks.
CREATE OR REPLACE FUNCTION inv_close_flag_on_flip_submit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_flag uuid;
BEGIN
  IF NEW.status = 'submitted' AND OLD.status IS DISTINCT FROM NEW.status THEN
    FOR v_flag IN SELECT id FROM inv_flip_flags WHERE location_id = NEW.location_id AND closed_at IS NULL LOOP
      UPDATE inv_flip_flags SET closed_at = now() WHERE id = v_flag;
      UPDATE tasks SET status = 'done', updated_at = now()
        WHERE source_system = 'inv' AND source_ref LIKE 'houseflip:' || v_flag || ':%' AND status <> 'done';
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS inv_close_flag_on_flip_submit ON inv_house_flips;
CREATE TRIGGER inv_close_flag_on_flip_submit
  AFTER UPDATE OF status ON inv_house_flips
  FOR EACH ROW EXECUTE FUNCTION inv_close_flag_on_flip_submit();


-- ── 6. App functions (Operations access) ──────────────────────────────────

-- Manual flag (e.g. the Service Volunteer Trailer).
CREATE OR REPLACE FUNCTION inv_flag_flip_needed(p_location_id uuid, p_reason text, p_needed_by date DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT inv_has_ops_access() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF NOT EXISTS (SELECT 1 FROM inv_locations WHERE id = p_location_id AND is_lcp_house) THEN
    RAISE EXCEPTION 'House flips are only for LCP homes';
  END IF;
  v_id := inv_raise_flip_flag(p_location_id, 'manual',
            coalesce(nullif(trim(p_reason), ''), 'flip needed'),
            p_needed_by, NULL, NULL, auth.uid());
  IF v_id IS NULL THEN RAISE EXCEPTION 'This home is already flagged'; END IF;
  RETURN v_id;
END $$;

-- Remove a flag raised by mistake (doesn't touch any flip in progress).
CREATE OR REPLACE FUNCTION inv_remove_flip_flag(p_flag_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT inv_has_ops_access() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  PERFORM inv_delete_flip_flag_tasks(p_flag_id);
  DELETE FROM inv_flip_flags WHERE id = p_flag_id AND closed_at IS NULL;
END $$;

-- Set the House flip lead; moves every open flip task to them.
CREATE OR REPLACE FUNCTION inv_set_house_flip_lead(p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_flag uuid;
BEGIN
  IF NOT inv_has_ops_access() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF EXISTS (SELECT 1 FROM inv_settings WHERE id AND house_flip_lead_id IS NOT DISTINCT FROM p_profile_id) THEN
    RETURN;  -- unchanged: don't re-send tasks
  END IF;
  UPDATE inv_settings SET house_flip_lead_id = p_profile_id, updated_at = now() WHERE id;
  FOR v_flag IN SELECT id FROM inv_flip_flags WHERE closed_at IS NULL LOOP
    PERFORM inv_delete_flip_flag_tasks(v_flag);
    PERFORM inv_emit_flip_flag_tasks(v_flag);
  END LOOP;
END $$;

-- Link (or unlink) an LCP home to its Twin Oaks lot.
CREATE OR REPLACE FUNCTION inv_set_location_toc_space(p_location_id uuid, p_space_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT inv_has_ops_access() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  UPDATE inv_locations SET toc_space_id = p_space_id WHERE id = p_location_id AND is_lcp_house;
END $$;

-- Lots for the link picker (ops can't necessarily read `spaces` directly).
CREATE OR REPLACE FUNCTION inv_list_toc_spaces()
RETURNS TABLE (id uuid, label text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT inv_has_ops_access() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  RETURN QUERY
    SELECT s.id, s.label FROM spaces s
    ORDER BY (s.label ~ '^\d+$') DESC,
             CASE WHEN s.label ~ '^\d+$' THEN s.label::int END,
             s.label;
END $$;
