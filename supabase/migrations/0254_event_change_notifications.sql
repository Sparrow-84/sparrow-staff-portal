-- 0254_event_change_notifications.sql
-- Part 1: when a calendar event is edited or deleted, its attendees get a bell notification
-- (and the app sends the same people a phone push). Before this, an edit only sent a
-- phone push to ALL staff that never showed in the bell, and a delete told nobody.
--
-- Attendees = for an All Staff event, every active staff member who hasn't said No;
-- for a dept event, everyone marked attending; plus the event's creator. Never the
-- person making the change. Personal events notify nobody.
--
-- The notifications themselves are inserted by the existing notify_event_attendees()
-- (0057); this adds the two types and the recipient lookup.
--
-- Safe to re-run.

ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'event_updated';
ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'event_deleted';

CREATE OR REPLACE FUNCTION event_notify_recipients(p_event_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH ev AS (
    SELECT * FROM calendar_events WHERE id = p_event_id AND NOT coalesce(is_personal, false)
  ),
  people AS (
    -- All Staff: everyone active, minus anyone who said No
    SELECT p.id AS uid
      FROM ev
      JOIN profiles p ON p.active AND NOT coalesce(p.hidden_from_lists, false)
     WHERE ev.department IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM event_attendees a
          WHERE a.event_id = ev.id AND a.staff_id = p.id AND a.status = 'opted_out'
       )
    UNION
    -- Dept: everyone attending
    SELECT a.staff_id
      FROM ev
      JOIN event_attendees a ON a.event_id = ev.id AND a.status = 'attending'
     WHERE ev.department IS NOT NULL
    UNION
    -- The creator always hears about changes someone else made
    SELECT ev.created_by FROM ev WHERE ev.created_by IS NOT NULL
  )
  SELECT coalesce(array_agg(uid), '{}') FROM people WHERE uid IS DISTINCT FROM auth.uid();
$$;
GRANT EXECUTE ON FUNCTION event_notify_recipients(uuid) TO authenticated;

-- ── LCP room events (lcp_events) ─────────────────────────────────────
-- Editing an LCP event already sent all staff a phone push ("LCP schedule update")
-- that never showed in the bell, and deleting one told nobody. Now both put a bell
-- notification in front of the same people (all active staff except whoever made the
-- change); the app keeps sending the phone push alongside. Families' own LCP-portal
-- push is unchanged.

ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'lcp_event_updated';
ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'lcp_event_deleted';

CREATE OR REPLACE FUNCTION notify_lcp_event_change(p_event_id uuid, p_title text, p_type text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_type NOT IN ('lcp_event_updated', 'lcp_event_deleted') THEN
    RAISE EXCEPTION 'Unknown LCP event notification type';
  END IF;
  IF NOT lcp_has_access() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  INSERT INTO notifications (user_id, actor_id, type, entity, entity_id, body)
  SELECT p.id, auth.uid(), p_type::notification_type, 'lcp_event', p_event_id, p_title
    FROM profiles p
   WHERE p.active
     AND NOT coalesce(p.hidden_from_lists, false)
     AND p.id IS DISTINCT FROM auth.uid();
END;
$$;
GRANT EXECUTE ON FUNCTION notify_lcp_event_change(uuid, text, text) TO authenticated;
