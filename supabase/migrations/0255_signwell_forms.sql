-- 0255_signwell_forms.sql
-- SignWell forms list: one place for staff to find and start every SignWell form.
--
-- Each form is stored ONCE (signwell_forms) and can show in several places
-- (signwell_form_places): a room's Forms panel, and under that department in
-- Documents → SignWell forms. "board" shows only in Documents (there's no Board room).
-- A form shared by two departments (e.g. Confidentiality) is one row with two places,
-- so changing its link updates everywhere.
--
-- Staff see only forms switched to Showing. Only admins see Hidden forms and add or
-- edit forms (Operations → SignWell Forms). A form can't be Showing without a link.
--
-- Seeds the five forms already on SignWell, all Hidden and WITHOUT links: template
-- links let anyone start a form, so they never go in the repo. An admin pastes each
-- link in Operations → SignWell Forms and switches it to Showing. The two LCP intake
-- packets are marked "sent from the portal" (their links are only backups).
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS signwell_forms (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text        NOT NULL CHECK (btrim(name) <> ''),
  template_url     text,
  signers          text,
  showing          boolean     NOT NULL DEFAULT false,
  sent_from_portal boolean     NOT NULL DEFAULT false,
  created_by       uuid        REFERENCES profiles (id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT signwell_forms_showing_needs_link
    CHECK (NOT showing OR coalesce(btrim(template_url), '') <> '')
);

CREATE TABLE IF NOT EXISTS signwell_form_places (
  form_id    uuid NOT NULL REFERENCES signwell_forms (id) ON DELETE CASCADE,
  place      text NOT NULL CHECK (place IN
               ('twin-oaks', 'lcp', 'partnerships', 'resident-services', 'operations', 'stories', 'board')),
  group_name text NOT NULL DEFAULT '',
  PRIMARY KEY (form_id, place)
);

CREATE INDEX IF NOT EXISTS signwell_form_places_place_idx ON signwell_form_places (place);

-- ─── RLS ─────────────────────────────────────────────────────────────
ALTER TABLE signwell_forms       ENABLE ROW LEVEL SECURITY;
ALTER TABLE signwell_form_places ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS signwell_forms_select ON signwell_forms;
DROP POLICY IF EXISTS signwell_forms_write  ON signwell_forms;
DROP POLICY IF EXISTS signwell_form_places_select ON signwell_form_places;
DROP POLICY IF EXISTS signwell_form_places_write  ON signwell_form_places;

CREATE POLICY signwell_forms_select ON signwell_forms FOR SELECT TO authenticated
  USING (showing OR is_admin());
CREATE POLICY signwell_forms_write ON signwell_forms FOR ALL TO authenticated
  USING (is_admin()) WITH CHECK (is_admin());

CREATE POLICY signwell_form_places_select ON signwell_form_places FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM signwell_forms f WHERE f.id = form_id AND (f.showing OR is_admin())));
CREATE POLICY signwell_form_places_write ON signwell_form_places FOR ALL TO authenticated
  USING (is_admin()) WITH CHECK (is_admin());

-- ─── Seed: the forms already on SignWell ─────────────────────────────
INSERT INTO signwell_forms (name, template_url, signers, showing, sent_from_portal)
SELECT v.name, v.url, v.signers, v.showing, v.portal
FROM (VALUES
  ('Intake Information (Packet 1)',          NULL::text, 'Participant',                            false, true),
  ('Program Agreements (Packet 2)',          NULL,       'Participant → LCP staff',                false, true),
  ('Manufactured Home Sale Approval',        NULL,       'Seller → Buyer → Twin Oaks → Centurion', false, false),
  ('Prayer Volunteer Agreement',             NULL,       'Volunteer',                              false, false),
  ('Work Crew Volunteer Release and Waiver', NULL,       'Volunteer (and a parent, if under 18)',  false, false)
) AS v(name, url, signers, showing, portal)
WHERE NOT EXISTS (SELECT 1 FROM signwell_forms f WHERE f.name = v.name);

INSERT INTO signwell_form_places (form_id, place, group_name)
SELECT f.id, v.place, v.grp
FROM (VALUES
  ('Intake Information (Packet 1)',          'lcp',          'Intake'),
  ('Program Agreements (Packet 2)',          'lcp',          'Intake'),
  ('Manufactured Home Sale Approval',        'twin-oaks',    'Home sales'),
  ('Prayer Volunteer Agreement',             'partnerships', 'Prayer Team'),
  ('Work Crew Volunteer Release and Waiver', 'partnerships', 'Work crews')
) AS v(name, place, grp)
JOIN signwell_forms f ON f.name = v.name
ON CONFLICT (form_id, place) DO NOTHING;
