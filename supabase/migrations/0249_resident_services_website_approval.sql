-- 0249: The website shows the version the Resident Services Coordinator approved.
-- Run AFTER 0224 (needs organization_addresses / resident_service_locations). Idempotent.
--
-- Decided with the product owner 2026-12-03. Before this, any edit to a published program --
-- or to its organization's name, website or addresses, which Partnerships can change in the
-- Directory -- showed on sparrowinc.org the moment it was saved. Partnerships will grow, and a
-- slip in a record could reach residents unnoticed. Now:
--   * Publishing saves a copy of exactly what the website shows (resident_service_published).
--     The website (get_public_resources) reads only that copy.
--   * A change by anyone other than the room admin (resident_services_room_admins(), today the
--     Resident Services Coordinator) to a published program's public details waits: the room
--     shows "Website changes waiting" with old → new, and the room admin gets a task.
--     "Publish this change" updates the copy; "Undo this change" puts the published values
--     back on the live records (program, Directory name/website, addresses) too.
--   * The room admin's own edits publish straight away -- unless someone else's change to that
--     program is already waiting, in which case hers waits with it (so nobody else's change
--     slips out unreviewed).
--   * Only the fields the website shows count. Phone/email/notes/check-ins etc. never wait.

-- ─── 1. Tables ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS resident_service_published (
  service_id   uuid PRIMARY KEY REFERENCES resident_services(id) ON DELETE CASCADE,
  data         jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid REFERENCES profiles(id) ON DELETE SET NULL
);
COMMENT ON TABLE resident_service_published IS
  'The approved copy of each published program: exactly what sparrowinc.org shows. Changed only by publishing, the room admin''s own edits, or "Publish this change".';

CREATE TABLE IF NOT EXISTS resident_service_web_changes (
  id         bigserial PRIMARY KEY,
  service_id uuid NOT NULL REFERENCES resident_services(id) ON DELETE CASCADE,
  changed_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  what       text NOT NULL
);
CREATE INDEX IF NOT EXISTS resident_service_web_changes_service ON resident_service_web_changes(service_id);
COMMENT ON TABLE resident_service_web_changes IS
  'Who changed a published program''s public details, waiting for the room admin. Cleared on publish/undo.';

ALTER TABLE resident_service_published ENABLE ROW LEVEL SECURITY;
ALTER TABLE resident_service_web_changes ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY resident_service_published_read ON resident_service_published
    FOR SELECT TO authenticated USING (resident_services_has_access());
EXCEPTION WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN
  CREATE POLICY resident_service_web_changes_read ON resident_service_web_changes
    FOR SELECT TO authenticated USING (resident_services_has_access());
EXCEPTION WHEN duplicate_object THEN null;
END $$;
GRANT SELECT ON resident_service_published, resident_service_web_changes TO authenticated;
-- Writes happen only through the functions below (SECURITY DEFINER).

-- ─── 2. A program's public details, live ──────────────────────────────
-- Raw values (not the website's combined ones) so "Undo" can put each one back.
CREATE OR REPLACE FUNCTION rs_service_snapshot(p_service uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'name', s.name, 'service_type', s.service_type, 'serves', to_jsonb(s.serves),
    'help_phone', s.help_phone, 'hours', s.hours, 'how_to_access', s.how_to_access,
    'website', s.website, 'location_remote', s.location_remote, 'location_unknown', s.location_unknown,
    'provider_name', s.provider_name, 'partner_id', s.partner_id,
    'partner_name', p.name, 'partner_website', p.website,
    'locations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('address_id', o.id, 'label', o.label, 'street', o.street,
                                          'city', o.city, 'is_private', o.is_private)
                       ORDER BY o.label, o.id)
      FROM resident_service_locations l
      JOIN organization_addresses o ON o.id = l.address_id
      WHERE l.service_id = s.id), '[]'::jsonb))
  FROM resident_services s
  LEFT JOIN partners p ON p.id = s.partner_id
  WHERE s.id = p_service;
$$;

CREATE OR REPLACE FUNCTION rs_is_room_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM resident_services_room_admins() a WHERE a.id = auth.uid());
$$;

-- Close the room admin's open "website change" tasks for a program.
CREATE OR REPLACE FUNCTION rs_resolve_web_change_tasks(p_service uuid) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE tasks SET status = 'done', updated_at = now()
   WHERE source_system = 'resident_services'
     AND source_ref LIKE 'web_change:' || p_service || ':%'
     AND status <> 'done';
$$;

-- Programs whose live details match the approved copy again need nothing: clear them.
CREATE OR REPLACE FUNCTION rs_cleanup_web_changes() RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT c.service_id FROM resident_service_web_changes c
    JOIN resident_service_published pub ON pub.service_id = c.service_id
    WHERE pub.data = rs_service_snapshot(c.service_id)
  LOOP
    DELETE FROM resident_service_web_changes WHERE service_id = r.service_id;
    PERFORM rs_resolve_web_change_tasks(r.service_id);
  END LOOP;
  -- Logs for programs no longer published.
  DELETE FROM resident_service_web_changes c
   WHERE NOT EXISTS (SELECT 1 FROM resident_service_published pub WHERE pub.service_id = c.service_id);
END $$;

-- ─── 3. Something a published program shows has changed ────────────────
CREATE OR REPLACE FUNCTION rs_note_web_change(p_service uuid, p_what text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pub jsonb;
  v_live jsonb;
  v_first bigint;
  v_title text;
  a record;
BEGIN
  IF current_setting('rs.web_sync', true) = 'off' THEN RETURN; END IF;   -- publish/undo in progress
  SELECT data INTO v_pub FROM resident_service_published WHERE service_id = p_service;
  IF v_pub IS NULL THEN RETURN; END IF;                                   -- not on the website
  IF NOT EXISTS (SELECT 1 FROM resident_services WHERE id = p_service) THEN RETURN; END IF;
  v_live := rs_service_snapshot(p_service);

  IF v_live = v_pub THEN
    -- Changed back to what's published: nothing waiting any more.
    DELETE FROM resident_service_web_changes WHERE service_id = p_service;
    PERFORM rs_resolve_web_change_tasks(p_service);
    RETURN;
  END IF;

  -- The room admin's own edit publishes straight away, unless someone else's change waits.
  IF rs_is_room_admin() AND NOT EXISTS (SELECT 1 FROM resident_service_web_changes WHERE service_id = p_service) THEN
    UPDATE resident_service_published
       SET data = v_live, published_at = now(), published_by = auth.uid()
     WHERE service_id = p_service;
    RETURN;
  END IF;

  INSERT INTO resident_service_web_changes (service_id, changed_by, what) VALUES (p_service, auth.uid(), p_what);

  SELECT min(id) INTO v_first FROM resident_service_web_changes WHERE service_id = p_service;
  v_title := 'Website change to review — '
    || COALESCE(v_live->>'partner_name', v_live->>'provider_name', 'Program') || ': ' || COALESCE(v_live->>'name', '');
  FOR a IN SELECT * FROM resident_services_room_admins() LOOP
    PERFORM emit_system_task(
      'resident_services', 'web_change:' || p_service || ':' || v_first || ':' || a.id, a.id,
      v_title, a.dept, 'p3'::priority, current_date,
      'Someone changed details of a program that''s on sparrowinc.org. The website still shows the old version. '
        || 'Open "Website changes waiting" in the Resident Services room, then click Publish this change or Undo this change.'
    );
  END LOOP;
END $$;

-- ─── 4. Triggers on everything the website shows ──────────────────────
CREATE OR REPLACE FUNCTION rs_web_watch_service() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Published: save the approved copy. Unpublished: drop it.
  IF NEW.published_at IS NOT NULL AND OLD.published_at IS NULL THEN
    INSERT INTO resident_service_published (service_id, data, published_at, published_by)
    VALUES (NEW.id, rs_service_snapshot(NEW.id), now(), auth.uid())
    ON CONFLICT (service_id) DO UPDATE
      SET data = EXCLUDED.data, published_at = EXCLUDED.published_at, published_by = EXCLUDED.published_by;
    DELETE FROM resident_service_web_changes WHERE service_id = NEW.id;
    PERFORM rs_resolve_web_change_tasks(NEW.id);
    RETURN NEW;
  END IF;
  IF NEW.published_at IS NULL AND OLD.published_at IS NOT NULL THEN
    DELETE FROM resident_service_published WHERE service_id = NEW.id;
    DELETE FROM resident_service_web_changes WHERE service_id = NEW.id;
    PERFORM rs_resolve_web_change_tasks(NEW.id);
    RETURN NEW;
  END IF;
  IF (NEW.name, NEW.service_type, NEW.serves, NEW.help_phone, NEW.hours, NEW.how_to_access, NEW.website,
      NEW.location_remote, NEW.location_unknown, NEW.provider_name, NEW.partner_id)
     IS DISTINCT FROM
     (OLD.name, OLD.service_type, OLD.serves, OLD.help_phone, OLD.hours, OLD.how_to_access, OLD.website,
      OLD.location_remote, OLD.location_unknown, OLD.provider_name, OLD.partner_id) THEN
    PERFORM rs_note_web_change(NEW.id, 'program');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rs_web_watch_service ON resident_services;
CREATE TRIGGER rs_web_watch_service AFTER UPDATE ON resident_services
  FOR EACH ROW EXECUTE FUNCTION rs_web_watch_service();

CREATE OR REPLACE FUNCTION rs_web_watch_partner() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT s.id FROM resident_services s JOIN resident_service_published pub ON pub.service_id = s.id
           WHERE s.partner_id = NEW.id LOOP
    PERFORM rs_note_web_change(r.id, 'organization');
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rs_web_watch_partner ON partners;
CREATE TRIGGER rs_web_watch_partner AFTER UPDATE OF name, website ON partners
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.website IS DISTINCT FROM NEW.website)
  EXECUTE FUNCTION rs_web_watch_partner();

CREATE OR REPLACE FUNCTION rs_web_watch_address() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT l.service_id FROM resident_service_locations l
           JOIN resident_service_published pub ON pub.service_id = l.service_id
           WHERE l.address_id = NEW.id LOOP
    PERFORM rs_note_web_change(r.service_id, 'address');
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rs_web_watch_address ON organization_addresses;
CREATE TRIGGER rs_web_watch_address AFTER UPDATE ON organization_addresses
  FOR EACH ROW EXECUTE FUNCTION rs_web_watch_address();

-- Ticking/unticking an address on a program, or deleting an address (its links go with it).
CREATE OR REPLACE FUNCTION rs_web_watch_location() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM rs_note_web_change(COALESCE(NEW.service_id, OLD.service_id), 'location');
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS rs_web_watch_location ON resident_service_locations;
CREATE TRIGGER rs_web_watch_location AFTER INSERT OR DELETE ON resident_service_locations
  FOR EACH ROW EXECUTE FUNCTION rs_web_watch_location();

-- ─── 5. The room: what's waiting, publish, undo ───────────────────────
CREATE OR REPLACE FUNCTION rs_pending_web_changes()
RETURNS TABLE (service_id uuid, published jsonb, live jsonb, changed_by uuid[], changed_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- changed_by: everyone whose change is waiting (null = a system change, e.g. a migration).
  SELECT pub.service_id, pub.data, rs_service_snapshot(pub.service_id),
         who.changed_by, who.changed_at
  FROM resident_service_published pub
  JOIN resident_services s ON s.id = pub.service_id
  LEFT JOIN LATERAL (
    SELECT array_agg(DISTINCT c.changed_by) AS changed_by, max(c.changed_at) AS changed_at
    FROM resident_service_web_changes c WHERE c.service_id = pub.service_id
  ) who ON true
  WHERE resident_services_has_access()
    AND s.archived_at IS NULL
    AND pub.data IS DISTINCT FROM rs_service_snapshot(pub.service_id)
  ORDER BY who.changed_at NULLS LAST;
$$;

CREATE OR REPLACE FUNCTION rs_publish_web_change(p_service uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (rs_is_room_admin() OR is_admin()) THEN
    RAISE EXCEPTION 'Only the Resident Services room admin can publish website changes.';
  END IF;
  UPDATE resident_service_published
     SET data = rs_service_snapshot(p_service), published_at = now(), published_by = auth.uid()
   WHERE service_id = p_service;
  DELETE FROM resident_service_web_changes WHERE service_id = p_service;
  PERFORM rs_resolve_web_change_tasks(p_service);
  PERFORM rs_cleanup_web_changes();
END $$;

-- Puts the published values back on the live records: the program, the organization's name
-- and website in the Directory, and the program's addresses (re-creating one that was deleted).
CREATE OR REPLACE FUNCTION rs_undo_web_change(p_service uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d jsonb;
  v_partner uuid;
  x jsonb;
  v_addr uuid;
BEGIN
  IF NOT (rs_is_room_admin() OR is_admin()) THEN
    RAISE EXCEPTION 'Only the Resident Services room admin can undo website changes.';
  END IF;
  SELECT data INTO d FROM resident_service_published WHERE service_id = p_service;
  IF d IS NULL THEN RETURN; END IF;
  PERFORM set_config('rs.web_sync', 'off', true);

  v_partner := NULLIF(d->>'partner_id', '')::uuid;
  UPDATE resident_services SET
    name = d->>'name',
    service_type = d->>'service_type',
    serves = ARRAY(SELECT jsonb_array_elements_text(d->'serves')),
    help_phone = d->>'help_phone',
    hours = d->>'hours',
    how_to_access = d->>'how_to_access',
    website = d->>'website',
    location_remote = (d->>'location_remote')::boolean,
    location_unknown = (d->>'location_unknown')::boolean,
    provider_name = d->>'provider_name',
    partner_id = v_partner
  WHERE id = p_service;

  IF v_partner IS NOT NULL THEN
    UPDATE partners SET name = d->>'partner_name', website = d->>'partner_website'
     WHERE id = v_partner
       AND (name, website) IS DISTINCT FROM (d->>'partner_name', d->>'partner_website');
  END IF;

  DELETE FROM resident_service_locations WHERE service_id = p_service;
  FOR x IN SELECT * FROM jsonb_array_elements(d->'locations') LOOP
    v_addr := (x->>'address_id')::uuid;
    IF EXISTS (SELECT 1 FROM organization_addresses WHERE id = v_addr) THEN
      UPDATE organization_addresses
         SET label = x->>'label', street = x->>'street', city = x->>'city', is_private = (x->>'is_private')::boolean
       WHERE id = v_addr
         AND (label, street, city, is_private) IS DISTINCT FROM
             (x->>'label', x->>'street', x->>'city', (x->>'is_private')::boolean);
    ELSIF v_partner IS NOT NULL THEN
      INSERT INTO organization_addresses (partner_id, label, street, city, is_private, created_by)
      VALUES (v_partner, x->>'label', x->>'street', x->>'city', (x->>'is_private')::boolean, auth.uid())
      RETURNING id INTO v_addr;
    ELSE
      CONTINUE;
    END IF;
    INSERT INTO resident_service_locations (service_id, address_id) VALUES (p_service, v_addr)
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- Same content as before; refreshed only because a re-created address has a new id.
  UPDATE resident_service_published SET data = rs_service_snapshot(p_service) WHERE service_id = p_service;
  DELETE FROM resident_service_web_changes WHERE service_id = p_service;
  PERFORM rs_resolve_web_change_tasks(p_service);
  PERFORM set_config('rs.web_sync', 'on', true);
  PERFORM rs_cleanup_web_changes();
END $$;

REVOKE EXECUTE ON FUNCTION rs_service_snapshot(uuid), rs_note_web_change(uuid, text),
  rs_resolve_web_change_tasks(uuid), rs_cleanup_web_changes() FROM PUBLIC;
DO $$ BEGIN
  REVOKE EXECUTE ON FUNCTION rs_service_snapshot(uuid), rs_note_web_change(uuid, text),
    rs_resolve_web_change_tasks(uuid), rs_cleanup_web_changes() FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN null;
END $$;
GRANT EXECUTE ON FUNCTION rs_pending_web_changes(), rs_publish_web_change(uuid), rs_undo_web_change(uuid), rs_is_room_admin() TO authenticated;

-- ─── 6. The website reads the approved copy ───────────────────────────
CREATE OR REPLACE FUNCTION get_public_resources()
RETURNS TABLE (id uuid, provider text, service text, service_type text, serves text[], help_phone text,
               hours text, how_to_access text, website text, last_checked_at timestamptz,
               remote boolean, locations jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id,
         COALESCE(pub.data->>'partner_name', pub.data->>'provider_name'),
         pub.data->>'name',
         pub.data->>'service_type',
         ARRAY(SELECT jsonb_array_elements_text(pub.data->'serves')),
         pub.data->>'help_phone',
         pub.data->>'hours',
         pub.data->>'how_to_access',
         COALESCE(pub.data->>'website', pub.data->>'partner_website'),
         s.last_checked_at,
         (pub.data->>'location_remote')::boolean,
         CASE WHEN (pub.data->>'location_unknown')::boolean THEN '[]'::jsonb ELSE COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                    'label', x->>'label',
                    'street', CASE WHEN (x->>'is_private')::boolean THEN NULL ELSE x->>'street' END,
                    'city', x->>'city',
                    'private', (x->>'is_private')::boolean) ORDER BY x->>'label')
           FROM jsonb_array_elements(pub.data->'locations') x
         ), '[]'::jsonb) END
  FROM resident_services s
  JOIN resident_service_published pub ON pub.service_id = s.id
  WHERE s.published_at IS NOT NULL
    AND s.archived_at IS NULL
    AND NOT s.needs_review
    AND s.last_checked_at >= now() - interval '2 years'
  ORDER BY 4, 2, 3;
$$;
GRANT EXECUTE ON FUNCTION get_public_resources() TO anon, authenticated;

-- ─── 7. Programs already on the website get their approved copy now ──────
INSERT INTO resident_service_published (service_id, data, published_at, published_by)
SELECT s.id, rs_service_snapshot(s.id), COALESCE(s.published_at, now()), s.published_by
FROM resident_services s
WHERE s.published_at IS NOT NULL
ON CONFLICT (service_id) DO NOTHING;
