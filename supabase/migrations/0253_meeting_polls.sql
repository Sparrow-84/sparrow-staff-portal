-- 0253_meeting_polls.sql
-- Meeting polls: a staff member offers 2-5 times, each invitee marks every time
-- Works / Possible, not ideal / Can't, and the organizer books the best one as a
-- normal calendar event.
--
-- Privacy: invitees see only the poll, its times and their OWN answers. Only the
-- organizer sees everyone's answers and who's invited.
--
-- Staff-only for now. Invitees carry a `portal` column so the LCP participant,
-- volunteer and board portals can join later; those will need user_id's profiles
-- foreign key relaxed when they arrive.
--
-- Also: 4 notification types, and a daily job that reminds anyone who hasn't
-- answered the day before a poll's answer-by date (if the organizer left
-- "remind" ticked).
--
-- Safe to re-run.

-- 1. Notification types (used only inside function bodies below, so adding them
--    in the same run is fine).
ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'poll_invited';
ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'poll_nudge';
ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'poll_answered';
ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'poll_cancelled';

-- 2. Tables
CREATE TABLE IF NOT EXISTS meeting_polls (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title            text        NOT NULL CHECK (length(trim(title)) > 0),
  created_by       uuid        NOT NULL REFERENCES profiles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  duration_minutes int         NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
  location         text,
  room_id          uuid        REFERENCES office_rooms(id) ON DELETE SET NULL,
  department       department,                      -- where the booked event is posted
  label_id         uuid        REFERENCES calendar_labels(id) ON DELETE SET NULL,
  answer_by        date,
  auto_remind      boolean     NOT NULL DEFAULT true,
  reminded_at      timestamptz,
  status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'booked', 'cancelled')),
  booked_option_id uuid,
  booked_event_id  uuid        REFERENCES calendar_events(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS meeting_poll_options (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id    uuid        NOT NULL REFERENCES meeting_polls(id) ON DELETE CASCADE,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  sort_order int         NOT NULL DEFAULT 0,
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS meeting_poll_options_poll_idx ON meeting_poll_options(poll_id);

CREATE TABLE IF NOT EXISTS meeting_poll_invitees (
  poll_id      uuid        NOT NULL REFERENCES meeting_polls(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES profiles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  portal       text        NOT NULL DEFAULT 'staff' CHECK (portal IN ('staff', 'lcp', 'volunteer', 'board')),
  note         text,
  responded_at timestamptz,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id)
);
CREATE INDEX IF NOT EXISTS meeting_poll_invitees_user_idx ON meeting_poll_invitees(user_id);

CREATE TABLE IF NOT EXISTS meeting_poll_responses (
  option_id  uuid        NOT NULL REFERENCES meeting_poll_options(id) ON DELETE CASCADE,
  poll_id    uuid        NOT NULL REFERENCES meeting_polls(id) ON DELETE CASCADE,
  user_id    uuid        NOT NULL REFERENCES profiles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  answer     text        NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (option_id, user_id)
);
CREATE INDEX IF NOT EXISTS meeting_poll_responses_poll_idx ON meeting_poll_responses(poll_id);

-- 3. RLS helpers (SECURITY DEFINER so the policies below don't recurse into each other)
CREATE OR REPLACE FUNCTION meeting_poll_is_mine(p_poll_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM meeting_polls WHERE id = p_poll_id AND created_by = auth.uid());
$$;

CREATE OR REPLACE FUNCTION meeting_poll_is_invited(p_poll_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM meeting_poll_invitees WHERE poll_id = p_poll_id AND user_id = auth.uid());
$$;

GRANT EXECUTE ON FUNCTION meeting_poll_is_mine(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION meeting_poll_is_invited(uuid) TO authenticated;

-- 4. RLS
ALTER TABLE meeting_polls          ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_poll_options   ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_poll_invitees  ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_poll_responses ENABLE ROW LEVEL SECURITY;

-- Polls: organizer does everything; invitees can read.
DROP POLICY IF EXISTS meeting_polls_select ON meeting_polls;
CREATE POLICY meeting_polls_select ON meeting_polls FOR SELECT TO authenticated
  USING (created_by = auth.uid() OR meeting_poll_is_invited(id));
DROP POLICY IF EXISTS meeting_polls_insert ON meeting_polls;
CREATE POLICY meeting_polls_insert ON meeting_polls FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid());
DROP POLICY IF EXISTS meeting_polls_update ON meeting_polls;
CREATE POLICY meeting_polls_update ON meeting_polls FOR UPDATE TO authenticated
  USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
DROP POLICY IF EXISTS meeting_polls_delete ON meeting_polls;
CREATE POLICY meeting_polls_delete ON meeting_polls FOR DELETE TO authenticated
  USING (created_by = auth.uid());

-- Times: organizer writes; organizer + invitees read.
DROP POLICY IF EXISTS meeting_poll_options_select ON meeting_poll_options;
CREATE POLICY meeting_poll_options_select ON meeting_poll_options FOR SELECT TO authenticated
  USING (meeting_poll_is_mine(poll_id) OR meeting_poll_is_invited(poll_id));
DROP POLICY IF EXISTS meeting_poll_options_write ON meeting_poll_options;
CREATE POLICY meeting_poll_options_write ON meeting_poll_options FOR ALL TO authenticated
  USING (meeting_poll_is_mine(poll_id)) WITH CHECK (meeting_poll_is_mine(poll_id));

-- Invitees: organizer sees + manages the list; each invitee sees only their own row.
DROP POLICY IF EXISTS meeting_poll_invitees_select ON meeting_poll_invitees;
CREATE POLICY meeting_poll_invitees_select ON meeting_poll_invitees FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR meeting_poll_is_mine(poll_id));
DROP POLICY IF EXISTS meeting_poll_invitees_insert ON meeting_poll_invitees;
CREATE POLICY meeting_poll_invitees_insert ON meeting_poll_invitees FOR INSERT TO authenticated
  WITH CHECK (meeting_poll_is_mine(poll_id));
DROP POLICY IF EXISTS meeting_poll_invitees_delete ON meeting_poll_invitees;
CREATE POLICY meeting_poll_invitees_delete ON meeting_poll_invitees FOR DELETE TO authenticated
  USING (meeting_poll_is_mine(poll_id));

-- Answers: read your own, organizer reads all. Written only through submit_meeting_poll_answers().
DROP POLICY IF EXISTS meeting_poll_responses_select ON meeting_poll_responses;
CREATE POLICY meeting_poll_responses_select ON meeting_poll_responses FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR meeting_poll_is_mine(poll_id));

-- 5. Answer a poll (all times at once). Tells the organizer when the last person answers.
CREATE OR REPLACE FUNCTION submit_meeting_poll_answers(
  p_poll_id uuid,
  p_answers jsonb,   -- [{"option_id": "...", "answer": "yes" | "maybe" | "no"}, ...]
  p_note    text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_poll      meeting_polls%ROWTYPE;
  v_uid       uuid := auth.uid();
  v_was_done  boolean;
  v_now_done  boolean;
  v_item      jsonb;
BEGIN
  SELECT * INTO v_poll FROM meeting_polls WHERE id = p_poll_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Poll not found'; END IF;
  IF v_poll.status <> 'open' THEN RAISE EXCEPTION 'This poll is closed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM meeting_poll_invitees WHERE poll_id = p_poll_id AND user_id = v_uid) THEN
    RAISE EXCEPTION 'You are not invited to this poll';
  END IF;

  SELECT NOT EXISTS (SELECT 1 FROM meeting_poll_invitees WHERE poll_id = p_poll_id AND responded_at IS NULL)
    INTO v_was_done;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_answers) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM meeting_poll_options
      WHERE id = (v_item->>'option_id')::uuid AND poll_id = p_poll_id
    ) THEN
      RAISE EXCEPTION 'That time is not part of this poll';
    END IF;
    INSERT INTO meeting_poll_responses (option_id, poll_id, user_id, answer, updated_at)
    VALUES ((v_item->>'option_id')::uuid, p_poll_id, v_uid, v_item->>'answer', now())
    ON CONFLICT (option_id, user_id) DO UPDATE SET answer = EXCLUDED.answer, updated_at = now();
  END LOOP;

  UPDATE meeting_poll_invitees
     SET responded_at = now(), note = nullif(trim(coalesce(p_note, '')), '')
   WHERE poll_id = p_poll_id AND user_id = v_uid;

  SELECT NOT EXISTS (SELECT 1 FROM meeting_poll_invitees WHERE poll_id = p_poll_id AND responded_at IS NULL)
    INTO v_now_done;

  IF v_now_done AND NOT v_was_done AND v_poll.created_by <> v_uid THEN
    INSERT INTO notifications (user_id, actor_id, type, entity, entity_id, body)
    VALUES (v_poll.created_by, v_uid, 'poll_answered', 'meeting_poll', p_poll_id, v_poll.title);
  END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION submit_meeting_poll_answers(uuid, jsonb, text) TO authenticated;

-- 6. Organizer notifies invitees: 'poll_invited' (on send), 'poll_nudge' (only those
--    who haven't answered), 'poll_cancelled'.
CREATE OR REPLACE FUNCTION notify_meeting_poll(p_poll_id uuid, p_type text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_poll  meeting_polls%ROWTYPE;
  v_count integer;
BEGIN
  IF p_type NOT IN ('poll_invited', 'poll_nudge', 'poll_cancelled') THEN
    RAISE EXCEPTION 'Unknown poll notification type';
  END IF;
  SELECT * INTO v_poll FROM meeting_polls WHERE id = p_poll_id;
  IF NOT FOUND OR v_poll.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'Only the person who made this poll can do that';
  END IF;

  INSERT INTO notifications (user_id, actor_id, type, entity, entity_id, body)
  SELECT i.user_id, v_poll.created_by, p_type::notification_type, 'meeting_poll', p_poll_id, v_poll.title
    FROM meeting_poll_invitees i
   WHERE i.poll_id = p_poll_id
     AND i.user_id <> v_poll.created_by
     AND (p_type <> 'poll_nudge' OR i.responded_at IS NULL);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
GRANT EXECUTE ON FUNCTION notify_meeting_poll(uuid, text) TO authenticated;

-- 7. Daily reminder: the day before the answer-by date (Pacific), nudge anyone who
--    hasn't answered, once per poll. Scheduler only.
CREATE OR REPLACE FUNCTION emit_meeting_poll_reminders() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_poll meeting_polls%ROWTYPE;
BEGIN
  FOR v_poll IN
    SELECT * FROM meeting_polls
     WHERE status = 'open'
       AND auto_remind
       AND reminded_at IS NULL
       AND answer_by = ((now() AT TIME ZONE 'America/Los_Angeles')::date + 1)
  LOOP
    INSERT INTO notifications (user_id, actor_id, type, entity, entity_id, body)
    SELECT i.user_id, v_poll.created_by, 'poll_nudge', 'meeting_poll', v_poll.id, v_poll.title
      FROM meeting_poll_invitees i
     WHERE i.poll_id = v_poll.id AND i.responded_at IS NULL AND i.user_id <> v_poll.created_by;
    UPDATE meeting_polls SET reminded_at = now() WHERE id = v_poll.id;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION emit_meeting_poll_reminders() FROM PUBLIC, anon, authenticated;

-- Daily at 13:00 UTC (~5-6am Pacific), same slot as the other reminder jobs.
DO $$ BEGIN
  PERFORM cron.schedule(
    'meeting-poll-reminders-daily',
    '0 13 * * *',
    'SELECT emit_meeting_poll_reminders();'
  );
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
