-- 0239: Staff (non-ops) can submit their monthly inventory sheet.
--
-- Bug (2026-11-30): Teresa filled out her November sheet correctly, clicked
-- Submit, and got "new row violates row-level security policy for table
-- inv_monthly_submissions". Submitting changes the sheet's status from
-- 'draft' to 'submitted'. The staff UPDATE policy had only a USING clause:
-- (inv_can_submit(location_id) AND status = 'draft'). With no WITH CHECK,
-- Postgres checks the updated row against USING too, and the updated row has
-- status = 'submitted', so every non-ops Submit was refused. Only ops users
-- (who have a separate unrestricted UPDATE policy) have ever submitted.
--
-- Fix: keep USING as is (staff can only change a sheet while it's a draft)
-- and add a WITH CHECK that allows the result to be either still a draft
-- (saving "nothing came in" etc.) or submitted. Staff still can't approve,
-- and can't touch a sheet once it's submitted.
--
-- Idempotent: safe to run more than once.

DROP POLICY IF EXISTS "inv: staff updates own draft submissions" ON inv_monthly_submissions;

CREATE POLICY "inv: staff updates own draft submissions"
  ON inv_monthly_submissions FOR UPDATE
  USING (inv_can_submit(location_id) AND status = 'draft')
  WITH CHECK (inv_can_submit(location_id) AND status IN ('draft', 'submitted'));
