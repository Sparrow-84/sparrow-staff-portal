-- ============================================================
-- 0244_inv_quick_house_flip.sql
-- Quick Flip + follow-ups for LCP house flips (Susanna, 2026-12-02).
--
-- Why: the first real flip (Rest Haven RV, 12-01) was done on a phone hours
-- before move-in. The guided flow forced answers nobody on site could know
-- ("was this taken or moved?", cost, new/used), so it got bypassed.
--
-- What changes:
--   1. inv_house_flips.mode — 'guided' (existing step-by-step flow) or
--      'quick' (one phone screen: tap Here / Not here, add what's there).
--   2. New flip status 'follow_up' — done on site, open questions remain.
--   3. inv_flip_item_checks — "not here" becomes an open question for LCP
--      staff instead of a forced "missing" answer. Answers: it's there after
--      all / moved to another location / gone. Records who answered + when.
--   4. inv_flip_new_items — only the name is required now. Condition,
--      purchased/donated and cost can be filled in later.
--   5. inv_submit_house_flip — finishes from 'new_items' or 'follow_up';
--      refuses while questions or missing details remain; moves "moved"
--      items to their new location in the register.
--
-- Safe to re-run. NOTE: run as-is in one go — step 1's new enum value is only
-- referenced inside the function body, which is fine within one transaction.
-- ============================================================


-- ── 1. New status ─────────────────────────────────────────────────────────

ALTER TYPE inv_flip_status ADD VALUE IF NOT EXISTS 'follow_up' BEFORE 'submitted';


-- ── 2. Flip mode ──────────────────────────────────────────────────────────

ALTER TABLE inv_house_flips
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'guided';

DO $$ BEGIN
  ALTER TABLE inv_house_flips
    ADD CONSTRAINT inv_house_flips_mode_check CHECK (mode IN ('guided', 'quick'));
EXCEPTION WHEN duplicate_object THEN null;
END $$;


-- ── 3. Item checks: open questions instead of forced answers ──────────────
-- An open question = not_here AND not checked_present AND not
-- confirmed_missing AND moved_to_location_id IS NULL.

ALTER TABLE inv_flip_item_checks
  ADD COLUMN IF NOT EXISTS not_here             boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS moved_to_location_id uuid        REFERENCES inv_locations(id),
  ADD COLUMN IF NOT EXISTS resolved_by          uuid        REFERENCES profiles(id),
  ADD COLUMN IF NOT EXISTS resolved_at          timestamptz;


-- ── 4. New items: only the name is required ───────────────────────────────

ALTER TABLE inv_flip_new_items
  ALTER COLUMN condition  DROP NOT NULL,
  ALTER COLUMN condition  DROP DEFAULT,
  ALTER COLUMN is_donated DROP NOT NULL,
  ALTER COLUMN is_donated DROP DEFAULT,
  ALTER COLUMN cost       DROP NOT NULL,
  ALTER COLUMN cost       DROP DEFAULT;


-- ── 5. Submit ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION inv_submit_house_flip(p_flip_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_flip       inv_house_flips%ROWTYPE;
  v_lb         inv_flip_leave_behinds%ROWTYPE;
  v_ni         inv_flip_new_items%ROWTYPE;
  v_sched      inv_benton_schedule;
  v_item_id    uuid;
  v_open       int;
  v_incomplete int;
BEGIN
  SELECT * INTO v_flip FROM inv_house_flips WHERE id = p_flip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'House flip % not found', p_flip_id;
  END IF;
  IF v_flip.status::text NOT IN ('new_items', 'follow_up') THEN
    RAISE EXCEPTION 'This house flip isn''t ready to finish yet (currently: %)', v_flip.status;
  END IF;

  SELECT count(*) INTO v_open
  FROM inv_flip_item_checks
  WHERE flip_id = p_flip_id
    AND not_here AND NOT checked_present AND NOT confirmed_missing
    AND moved_to_location_id IS NULL;
  IF v_open > 0 THEN
    RAISE EXCEPTION '% item(s) still need an answer: moved or gone?', v_open;
  END IF;

  SELECT count(*) INTO v_incomplete
  FROM inv_flip_new_items
  WHERE flip_id = p_flip_id
    AND (condition IS NULL OR is_donated IS NULL OR cost IS NULL);
  IF v_incomplete > 0 THEN
    RAISE EXCEPTION '% new item(s) still need details (new/used, purchased/donated, cost)', v_incomplete;
  END IF;

  -- 1a. Mark confirmed-missing register items as removed
  UPDATE inv_items SET
    status           = 'removed',
    removed_date     = CURRENT_DATE,
    updated_at       = now(),
    last_modified_by = auth.uid()
  WHERE id IN (
    SELECT item_id FROM inv_flip_item_checks
    WHERE flip_id = p_flip_id AND confirmed_missing = true
  );

  -- 1b. Move items that were moved to another location on site
  UPDATE inv_items i SET
    location_id      = c.moved_to_location_id,
    sub_location_id  = NULL,
    updated_at       = now(),
    last_modified_by = auth.uid()
  FROM inv_flip_item_checks c
  WHERE c.flip_id = p_flip_id
    AND c.item_id = i.id
    AND c.moved_to_location_id IS NOT NULL
    AND NOT c.confirmed_missing
    AND NOT c.checked_present;

  -- 2. Create register entries for kept leave-behinds
  FOR v_lb IN
    SELECT * FROM inv_flip_leave_behinds WHERE flip_id = p_flip_id AND keeping = true
  LOOP
    INSERT INTO inv_items (
      location_id, sub_location_id, description,
      condition, is_donated, quantity,
      unit_cost, cost_source, status,
      benton_schedule, filing_status,
      created_by, last_modified_by
    ) VALUES (
      v_flip.location_id, v_lb.sub_location_id, v_lb.description,
      v_lb.condition::inv_item_condition, true, 1,
      COALESCE(v_lb.estimated_value, 0), 'estimated', 'active',
      'schedule_5a', 'added',
      auth.uid(), auth.uid()
    );
  END LOOP;

  -- 3. Create register entries for new items
  FOR v_ni IN
    SELECT * FROM inv_flip_new_items WHERE flip_id = p_flip_id
  LOOP
    v_sched := CASE v_ni.batch_category
      WHEN 'Misc small hand tools' THEN 'schedule_5b'::inv_benton_schedule
      ELSE                              'schedule_5a'::inv_benton_schedule
    END;

    INSERT INTO inv_items (
      location_id, sub_location_id, description, serial_number,
      is_batch, batch_category, condition, is_donated, quantity,
      unit_cost, cost_source, status,
      benton_schedule, filing_status,
      created_by, last_modified_by
    ) VALUES (
      v_flip.location_id, v_ni.sub_location_id, v_ni.description, v_ni.serial_number,
      v_ni.is_batch, v_ni.batch_category, v_ni.condition::inv_item_condition,
      v_ni.is_donated, v_ni.quantity,
      CASE v_ni.cost_basis
        WHEN 'per_item' THEN v_ni.cost
        ELSE ROUND(v_ni.cost / GREATEST(v_ni.quantity, 1), 2)
      END,
      v_ni.cost_source::inv_cost_source, 'active',
      v_sched, 'added',
      auth.uid(), auth.uid()
    ) RETURNING id INTO v_item_id;

    UPDATE inv_flip_new_items SET inv_item_id = v_item_id WHERE id = v_ni.id;
  END LOOP;

  -- 4. Mark flip submitted
  UPDATE inv_house_flips SET
    status       = 'submitted',
    submitted_by = auth.uid(),
    submitted_at = now(),
    updated_at   = now()
  WHERE id = p_flip_id;
END;
$$;
