-- 0256_signwell_forms_ops_access.sql
-- The SignWell Forms editor now lives in the Operations room, and everything in that
-- room is for people with Operations access. So whoever has Operations access (not
-- just admins) can add and edit forms and see Hidden ones. Everyone else still sees
-- only Showing forms. Matches the Documents and Onboarding Checklist editors, which
-- were already Operations-access.
--
-- Runs after 0255. Safe to re-run.

DROP POLICY IF EXISTS signwell_forms_select ON signwell_forms;
DROP POLICY IF EXISTS signwell_forms_write  ON signwell_forms;
DROP POLICY IF EXISTS signwell_form_places_select ON signwell_form_places;
DROP POLICY IF EXISTS signwell_form_places_write  ON signwell_form_places;

CREATE POLICY signwell_forms_select ON signwell_forms FOR SELECT TO authenticated
  USING (showing OR has_ops_access());
CREATE POLICY signwell_forms_write ON signwell_forms FOR ALL TO authenticated
  USING (has_ops_access()) WITH CHECK (has_ops_access());

CREATE POLICY signwell_form_places_select ON signwell_form_places FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM signwell_forms f WHERE f.id = form_id AND (f.showing OR has_ops_access())));
CREATE POLICY signwell_form_places_write ON signwell_form_places FOR ALL TO authenticated
  USING (has_ops_access()) WITH CHECK (has_ops_access());
