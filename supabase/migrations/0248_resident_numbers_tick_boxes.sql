-- 0248: Essential Phone Numbers — a tick box on each number, so a full check can be spread
-- over several days without losing your place. Run AFTER 0226 (any time after it). Idempotent.
--
-- Decided with the product owner 2026-12-03 (Audrey checks ~25 numbers; she may start one day
-- and finish the next week). "✓ All checked" stays:
--   * Ticking a number saves who ticked it and when (checked_on / checked_by).
--   * Adding a number, or editing its name, phone, note or group, ticks it too -- you just
--     checked it.
--   * "✓ All checked" (or finishing the check task from a task list) finishes the round and
--     clears every tick, ready for the next check. The app warns first if some aren't ticked.

ALTER TABLE resident_numbers ADD COLUMN IF NOT EXISTS checked_on date;
ALTER TABLE resident_numbers ADD COLUMN IF NOT EXISTS checked_by uuid REFERENCES profiles(id) ON DELETE SET NULL;

COMMENT ON COLUMN resident_numbers.checked_on IS
  'Ticked as checked in the current round of checking the whole list. Cleared when the list is marked "All checked".';

-- ─── 1. Adding or editing a number ticks it ─────────────────────────────
CREATE OR REPLACE FUNCTION resident_numbers_auto_tick() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.checked_on IS NULL THEN
      NEW.checked_on := current_date;
      NEW.checked_by := auth.uid();
    END IF;
  ELSIF (NEW.name, NEW.phone, NEW.note, NEW.group_key)
        IS DISTINCT FROM (OLD.name, OLD.phone, OLD.note, OLD.group_key)
        AND NEW.checked_on IS NOT DISTINCT FROM OLD.checked_on THEN
    NEW.checked_on := current_date;
    NEW.checked_by := auth.uid();
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS resident_numbers_auto_tick ON resident_numbers;
CREATE TRIGGER resident_numbers_auto_tick BEFORE INSERT OR UPDATE ON resident_numbers
  FOR EACH ROW EXECUTE FUNCTION resident_numbers_auto_tick();

-- ─── 2. "✓ All checked" clears the ticks (same rules as 0226 otherwise) ────
CREATE OR REPLACE FUNCTION on_resident_numbers_checked() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.next_check_on IS DISTINCT FROM OLD.next_check_on THEN
    IF NEW.last_checked_on IS DISTINCT FROM current_date THEN
      RAISE EXCEPTION 'The next check date can only be set when the whole list is checked.';
    END IF;
    IF NEW.next_check_on IS NULL OR NEW.next_check_on <= current_date
       OR NEW.next_check_on > (current_date + interval '2 years')::date THEN
      RAISE EXCEPTION 'The next check must be after today and no more than 2 years away.';
    END IF;
  END IF;
  -- Checked: the open tasks are done.
  IF NEW.last_checked_on IS DISTINCT FROM OLD.last_checked_on AND NEW.last_checked_on IS NOT NULL THEN
    UPDATE tasks SET status = 'done', updated_at = now()
     WHERE source_system = 'resident_services' AND source_ref LIKE 'numbers_check:%' AND status <> 'done';
  END IF;
  -- The round is finished (including a second "All checked" the same day): clear every tick.
  IF NEW.last_checked_on = current_date THEN
    UPDATE resident_numbers SET checked_on = NULL, checked_by = NULL WHERE checked_on IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;
