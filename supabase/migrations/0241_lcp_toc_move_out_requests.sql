-- 0241: LCP -> Twin Oaks "Family moved out" requests (+ lot 13 cleanup).
--
-- Gap (found 2026-12-02): graduating or exiting a family in LCP never touched
-- their Twin Oaks resident record. A family that graduated Oct 29 still showed
-- as the current resident of lot 49 until ops moved them out by hand.
--
-- This mirrors the existing move-in queue (0089 lcp_toc_move_in_requests):
--   * LCP staff click "Family moved out" (with the move-out date) on the family
--     -> creates a pending move-out request.
--   * Twin Oaks staff see it as a banner in the Twin Oaks room and click
--     Approve -> does exactly what the lot panel's "Moved out" button does
--     (moveOutTenant() in src/lib/housing.ts): resident -> moved_out with the
--     date (shows in Archive), lot -> vacant, household members archived.
--   * LCP staff can cancel a request that's still pending.
--
-- Also: once a family's Twin Oaks record is moved out, request_or_sync_lcp_toc()
-- stops pushing LCP edits into it (otherwise a later LCP edit, e.g. adding an
-- adult, could put a person back on the now-empty lot).
--
-- Also: removes 5 accidental resident records on lot 13 (4 created 2026-11-23, 1 on 12-02)
-- (each Save on a lot marked vacant created a new "moved out" record — bug
-- fixed in the app in the same commit). James and Joy Reid's household-member
-- rows on lot 13 are NOT touched.
--
-- Depends on: 0089, 0183. Idempotent: safe to run more than once.

-- ─── Table ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS lcp_toc_move_out_requests (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id           uuid        NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  tenant_id           uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  toc_space_id        uuid        NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  -- Snapshots (families isn't readable by TOC-only staff; same reason as 0089).
  family_display_name text        NOT NULL,
  space_label         text        NOT NULL,
  move_out_date       date        NOT NULL,
  status              text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  requested_by        uuid        REFERENCES profiles(id) ON DELETE SET NULL,
  requested_at        timestamptz NOT NULL DEFAULT now(),
  reviewed_by         uuid        REFERENCES profiles(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Only one pending move-out request per family at a time.
CREATE UNIQUE INDEX IF NOT EXISTS lcp_toc_move_out_requests_open_family_idx
  ON lcp_toc_move_out_requests(family_id) WHERE status = 'pending';

DO $$ BEGIN
  CREATE TRIGGER lcp_toc_move_out_requests_updated_at
    BEFORE UPDATE ON lcp_toc_move_out_requests
    FOR EACH ROW EXECUTE FUNCTION touch_lcp_toc_request_updated_at();
EXCEPTION WHEN duplicate_object THEN null;
END $$;

ALTER TABLE lcp_toc_move_out_requests ENABLE ROW LEVEL SECURITY;

-- Both sides can read. Writes go through the functions below, except LCP
-- staff cancelling (deleting) a request that's still pending.
DO $$ BEGIN
  CREATE POLICY "lcp_toc_move_out_select"
    ON lcp_toc_move_out_requests FOR SELECT
    TO authenticated
    USING (lcp_has_access() OR can_see_residents());
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE POLICY "lcp_toc_move_out_delete_pending"
    ON lcp_toc_move_out_requests FOR DELETE
    TO authenticated
    USING (lcp_has_access() AND status = 'pending');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- ─── Where does this family stand on the Twin Oaks side? (LCP staff) ──────────
-- LCP-only staff can't read tenants directly, so this returns just what the
-- LCP family page needs: is their Twin Oaks record still current, and when did
-- they move out.
CREATE OR REPLACE FUNCTION lcp_family_toc_residency(p_family_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  fam families%ROWTYPE;
  t tenants%ROWTYPE;
BEGIN
  IF NOT (lcp_has_access() OR can_see_residents()) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT * INTO fam FROM families WHERE id = p_family_id;
  IF fam IS NULL OR fam.toc_tenant_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO t FROM tenants WHERE id = fam.toc_tenant_id;
  IF t IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'tenant_status', t.status,
    'move_out_date', t.move_out_date,
    'space_label', (SELECT label FROM spaces WHERE id = t.space_id)
  );
END;
$$;

-- ─── Request (LCP staff) ──────────────────────────────────────────────────────
-- Returns: 'requested' | 'updated' (pending request's date changed) |
--          'not_linked' (no Twin Oaks resident record) | 'already_moved_out'
CREATE OR REPLACE FUNCTION request_lcp_toc_move_out(p_family_id uuid, p_move_out_date date)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  fam families%ROWTYPE;
  t tenants%ROWTYPE;
  existing_id uuid;
BEGIN
  IF NOT lcp_has_access() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_move_out_date IS NULL THEN
    RAISE EXCEPTION 'Move-out date is required';
  END IF;

  SELECT * INTO fam FROM families WHERE id = p_family_id;
  IF fam IS NULL OR fam.toc_tenant_id IS NULL THEN
    RETURN 'not_linked';
  END IF;
  SELECT * INTO t FROM tenants WHERE id = fam.toc_tenant_id;
  IF t IS NULL OR t.space_id IS NULL THEN
    RETURN 'not_linked';
  END IF;
  IF t.status NOT IN ('active', 'applicant') THEN
    RETURN 'already_moved_out';
  END IF;

  SELECT id INTO existing_id FROM lcp_toc_move_out_requests
    WHERE family_id = p_family_id AND status = 'pending';
  IF existing_id IS NOT NULL THEN
    UPDATE lcp_toc_move_out_requests SET move_out_date = p_move_out_date WHERE id = existing_id;
    RETURN 'updated';
  END IF;

  INSERT INTO lcp_toc_move_out_requests
    (family_id, tenant_id, toc_space_id, family_display_name, space_label, move_out_date, requested_by)
  VALUES
    (p_family_id, t.id, t.space_id, fam.display_name,
     (SELECT label FROM spaces WHERE id = t.space_id), p_move_out_date, auth.uid());
  RETURN 'requested';
END;
$$;

-- ─── Approve (Twin Oaks staff) ────────────────────────────────────────────────
-- Same three steps as moveOutTenant() in src/lib/housing.ts. p_move_out_date
-- lets TOC staff correct the date; NULL keeps the date LCP entered.
-- Returns: 'approved' | 'already_moved_out' (record was already moved out by
--          hand -- request closed, nothing changed) | 'already_approved' | 'not_found'
CREATE OR REPLACE FUNCTION approve_lcp_toc_move_out(p_request_id uuid, p_move_out_date date DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  req lcp_toc_move_out_requests%ROWTYPE;
  t tenants%ROWTYPE;
  final_date date;
BEGIN
  IF NOT can_see_residents() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT * INTO req FROM lcp_toc_move_out_requests WHERE id = p_request_id;
  IF req IS NULL THEN
    RETURN 'not_found';
  END IF;
  IF req.status = 'approved' THEN
    RETURN 'already_approved';
  END IF;

  final_date := coalesce(p_move_out_date, req.move_out_date);
  SELECT * INTO t FROM tenants WHERE id = req.tenant_id;

  IF t IS NULL OR t.status NOT IN ('active', 'applicant') THEN
    UPDATE lcp_toc_move_out_requests
      SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
      WHERE id = p_request_id;
    RETURN 'already_moved_out';
  END IF;

  -- 1. Resident -> moved out (keeps space_id so the Archive shows the lot).
  UPDATE tenants SET status = 'moved_out', move_out_date = final_date WHERE id = t.id;
  -- 2. Lot -> vacant.
  UPDATE spaces SET status = 'vacant' WHERE id = t.space_id;
  -- 3. Archive everyone in the household on that lot.
  UPDATE household_members SET is_archived = true, space_id = NULL WHERE space_id = t.space_id;

  UPDATE lcp_toc_move_out_requests
    SET status = 'approved', move_out_date = final_date, reviewed_by = auth.uid(), reviewed_at = now()
    WHERE id = p_request_id;
  RETURN 'approved';
END;
$$;

-- ─── Stop syncing LCP edits into a moved-out Twin Oaks record ─────────────────
-- Same as 0183's version, plus the 'moved_out' early return.
CREATE OR REPLACE FUNCTION request_or_sync_lcp_toc(p_family_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  fam families%ROWTYPE;
  first_adult lcp_household_adults%ROWTYPE;
  adult_count int;
  kids text;
  existing_req lcp_toc_move_in_requests%ROWTYPE;
  linked_status text;
BEGIN
  IF NOT lcp_has_access() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT * INTO fam FROM families WHERE id = p_family_id;
  IF fam IS NULL THEN
    RETURN 'not_found';
  END IF;
  IF fam.toc_space_id IS NULL OR fam.move_in_date IS NULL THEN
    RETURN 'incomplete';
  END IF;

  IF fam.toc_tenant_id IS NOT NULL THEN
    SELECT status INTO linked_status FROM tenants WHERE id = fam.toc_tenant_id;
    IF linked_status IS NOT NULL AND linked_status NOT IN ('active', 'applicant') THEN
      RETURN 'moved_out';
    END IF;

    SELECT * INTO first_adult FROM lcp_household_adults WHERE family_id = p_family_id ORDER BY created_at LIMIT 1;
    SELECT count(*) INTO adult_count FROM lcp_household_adults WHERE family_id = p_family_id;
    SELECT string_agg(DISTINCT children_names, '; ') INTO kids FROM lcp_household_adults WHERE family_id = p_family_id;

    UPDATE tenants SET
      phone = first_adult.phone,
      email = first_adult.email,
      children_names = kids,
      move_in_date = fam.move_in_date,
      emergency_contact_notes = fam.emergency_contact_notes,
      household_size = GREATEST(adult_count, 1)
    WHERE id = fam.toc_tenant_id;

    INSERT INTO household_members (space_id, tenant_id, name, phone, email, lcp_household_adult_id)
    SELECT fam.toc_space_id, fam.toc_tenant_id, full_name, phone, email, id
    FROM lcp_household_adults WHERE family_id = p_family_id
    ON CONFLICT (lcp_household_adult_id) WHERE lcp_household_adult_id IS NOT NULL
    DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, email = EXCLUDED.email;

    DELETE FROM household_members
    WHERE tenant_id = fam.toc_tenant_id
      AND lcp_household_adult_id IS NOT NULL
      AND lcp_household_adult_id NOT IN (SELECT id FROM lcp_household_adults WHERE family_id = p_family_id);

    RETURN 'synced';
  END IF;

  SELECT * INTO existing_req FROM lcp_toc_move_in_requests
    WHERE family_id = p_family_id AND status != 'approved';
  IF existing_req.id IS NOT NULL THEN
    IF existing_req.toc_space_id IS DISTINCT FROM fam.toc_space_id THEN
      UPDATE lcp_toc_move_in_requests
      SET toc_space_id = fam.toc_space_id,
          space_label = (SELECT label FROM spaces WHERE id = fam.toc_space_id),
          status = 'pending'
      WHERE id = existing_req.id;
      RETURN 'request_updated';
    END IF;
    RETURN 'already_requested';
  END IF;

  INSERT INTO lcp_toc_move_in_requests (family_id, toc_space_id, family_display_name, space_label)
  VALUES (p_family_id, fam.toc_space_id, fam.display_name, (SELECT label FROM spaces WHERE id = fam.toc_space_id));
  RETURN 'request_created';
END;
$$;

-- ─── Lot 13 cleanup ──────────────────────────────────────────────────────────
-- 4 "moved out" records created 2026-11-23 19:56–20:01 UTC by repeated Saves
-- on a vacant lot (names "Reid, James", "Reid", and two blank; no phone/email/
-- dates). Nothing references them (checked lot_notices, household_members,
-- families). Guarded by id + still-moved-out + no move-out date, so a record
-- someone has since edited is left alone.
DELETE FROM tenants
 WHERE id IN (
   '1e953819-5b9a-4c27-b1eb-942b5b60e9fe',
   '01d5e5d4-87b4-4701-afcb-1647e9d8c649',
   '735ecc00-cffa-4909-85bd-cae032bea805',
   '59b3c093-feec-4962-9967-f8a344bb5a20',
   -- 5th one, 2026-12-02 12:49 UTC: a re-save from a browser tab still
   -- running the pre-fix app.
   '97fa8da7-d3ac-41be-9e49-8ee20e95c6df'
 )
   AND status = 'moved_out'
   AND move_out_date IS NULL
   AND phone IS NULL
   AND email IS NULL;
