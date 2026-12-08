-- 0252: Resident Services -- a TDD line on Essential Phone Numbers, and a short description on
-- each program. Run AFTER 0248 and 0249. Idempotent.
--
-- Asked for by the Resident Services Coordinator 2026-12-08:
--   * Essential Phone Numbers: a second number per record, the TDD line (the number a Deaf
--     caller uses with a Telecommunications Device for the Deaf). Shown right under the main
--     number. Editing it ticks the number as checked, like editing the main phone.
--   * Assistance Programs: a 1-2 line description of what the program is, for the website and
--     the printed list. Editing it does NOT stamp the program "checked" (writing descriptions
--     isn't re-checking the program's details).
--
-- Safe while staff keep editing: this only ADDS two empty columns. No existing program or
-- number is changed. The one UPDATE adds an empty "description" to the website's approved
-- copies, so programs already on the website don't all show up as "changed, not reviewed".

-- ─── 1. Essential Phone Numbers: TDD line ──────────────────────────────
ALTER TABLE resident_numbers ADD COLUMN IF NOT EXISTS tdd_phone text;
COMMENT ON COLUMN resident_numbers.tdd_phone IS
  'Optional TDD (Telecommunications Device for the Deaf) number for the same line. Shown under the main phone.';

-- Same as 0248, with the TDD number counted as an edit.
CREATE OR REPLACE FUNCTION resident_numbers_auto_tick() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.checked_on IS NULL THEN
      NEW.checked_on := current_date;
      NEW.checked_by := auth.uid();
    END IF;
  ELSIF (NEW.name, NEW.phone, NEW.tdd_phone, NEW.note, NEW.group_key)
        IS DISTINCT FROM (OLD.name, OLD.phone, OLD.tdd_phone, OLD.note, OLD.group_key)
        AND NEW.checked_on IS NOT DISTINCT FROM OLD.checked_on THEN
    NEW.checked_on := current_date;
    NEW.checked_by := auth.uid();
  END IF;
  RETURN NEW;
END $$;

-- ─── 2. Assistance Programs: short description ─────────────────────────
ALTER TABLE resident_services ADD COLUMN IF NOT EXISTS description text;
COMMENT ON COLUMN resident_services.description IS
  'One or two lines on what the program is. Public: shown on the website and the printed list.';

-- ─── 3. Website approval (0249) covers the description ─────────────────
-- Same as 0249, plus 'description'.
CREATE OR REPLACE FUNCTION rs_service_snapshot(p_service uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'name', s.name, 'description', s.description, 'service_type', s.service_type, 'serves', to_jsonb(s.serves),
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

-- Approved copies made before this have no description; give them an empty one so they still
-- match the live record (every description is empty right after step 2).
UPDATE resident_service_published
   SET data = data || jsonb_build_object('description', NULL::text)
 WHERE NOT (data ? 'description');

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
  IF (NEW.name, NEW.description, NEW.service_type, NEW.serves, NEW.help_phone, NEW.hours, NEW.how_to_access, NEW.website,
      NEW.location_remote, NEW.location_unknown, NEW.provider_name, NEW.partner_id)
     IS DISTINCT FROM
     (OLD.name, OLD.description, OLD.service_type, OLD.serves, OLD.help_phone, OLD.hours, OLD.how_to_access, OLD.website,
      OLD.location_remote, OLD.location_unknown, OLD.provider_name, OLD.partner_id) THEN
    PERFORM rs_note_web_change(NEW.id, 'program');
  END IF;
  RETURN NEW;
END $$;

-- Same as 0249, plus putting the published description back.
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
    description = d->>'description',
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

-- ─── 4. The website's list includes the description ────────────────────
-- Its columns change, so it's dropped and re-created (same as 0249 otherwise).
DROP FUNCTION IF EXISTS get_public_resources();
CREATE FUNCTION get_public_resources()
RETURNS TABLE (id uuid, provider text, service text, description text, service_type text, serves text[],
               help_phone text, hours text, how_to_access text, website text, last_checked_at timestamptz,
               remote boolean, locations jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id,
         COALESCE(pub.data->>'partner_name', pub.data->>'provider_name'),
         pub.data->>'name',
         pub.data->>'description',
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
  ORDER BY 5, 3, 2;
$$;
REVOKE EXECUTE ON FUNCTION get_public_resources() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_resources() TO anon, authenticated;
