-- ============================================================
-- 0266_task_plan_date_and_quiet_bell.sql
-- Tasks get two dates instead of one, and tasks leave the bell.
--
-- 1. tasks.plan_date ("Plan to work on it"): the day a task shows up under
--    "Planned for today". tasks.due_date now means only a HARD deadline.
--    Before this, one date did both jobs, so plans that slipped turned into
--    a pile of fake "overdue" items.
-- 2. Existing open tasks that a PERSON made (not system reminders, not
--    repeating tasks): their date was almost always a plan, so it moves to
--    plan_date and due_date is cleared. They show as "Carried over" instead
--    of red. System reminders (grants, inventory, LCP, partnerships…) keep
--    their date as the deadline. Repeating tasks keep theirs (repeats are
--    spaced by that date).
-- 3. emit_system_task gains p_plan (the day a system reminder shows up in
--    someone's list). On re-emit it never overwrites a plan_date the person
--    has since changed.
-- 4. The bell stops getting task notices for "assigned to you", "edited" and
--    "pushed back". New tasks show a NEW badge on the Tasks page instead.
--    Task comments and @mentions still go to the bell.
-- 5. push_back_task becomes "Send back": the task goes back to the person who
--    sent it (NEW on their list) and the note is added as a comment, which
--    rings their bell like any comment.
-- ============================================================

-- 1. The new date column
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plan_date date;
CREATE INDEX IF NOT EXISTS tasks_plan_date_idx ON tasks(assignee_id, plan_date);

-- 2. One-time move of person-made plans. Guarded so re-running does nothing:
--    only rows that still have a due_date and no plan_date are touched, and
--    the marker table records that the move already happened.
CREATE TABLE IF NOT EXISTS app_one_time_steps (
  step       text PRIMARY KEY,
  ran_at     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_one_time_steps ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_one_time_steps WHERE step = '0266_move_plans') THEN
    UPDATE tasks
       SET plan_date = due_date,
           due_date  = NULL
     WHERE source_system IS NULL
       AND recurrence_id IS NULL
       AND status <> 'done'
       AND due_date IS NOT NULL
       AND plan_date IS NULL;
    INSERT INTO app_one_time_steps (step) VALUES ('0266_move_plans');
  END IF;
END $$;

-- 3. emit_system_task with a plan date. Drop the 8-argument version first:
--    CREATE OR REPLACE with a longer parameter list would create a second
--    overload and make every existing call ambiguous (see 0178).
DROP FUNCTION IF EXISTS emit_system_task(text, text, uuid, text, department, priority, date, text);

CREATE OR REPLACE FUNCTION emit_system_task(
  p_system     text,
  p_ref        text,
  p_assignee   uuid,
  p_title      text,
  p_department department DEFAULT 'ops',
  p_priority   priority    DEFAULT 'p3',
  p_due        date        DEFAULT NULL,
  p_notes      text        DEFAULT NULL,
  p_plan       date        DEFAULT NULL
) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE existing uuid;
BEGIN
  UPDATE tasks
     SET title = p_title, due_date = p_due, priority = p_priority,
         department = p_department, notes = coalesce(p_notes, notes),
         plan_date = coalesce(plan_date, p_plan),
         updated_at = now()
   WHERE source_system = p_system AND source_ref = p_ref
   RETURNING id INTO existing;
  IF existing IS NOT NULL THEN
    RETURN existing;                            -- already emitted → updated in place
  END IF;

  INSERT INTO tasks (title, notes, due_date, plan_date, department, priority, assignee_id,
                     created_by, source_system, source_ref)
  VALUES (p_title, p_notes, p_due, p_plan, p_department, p_priority, p_assignee,
          NULL, p_system, p_ref)
  RETURNING id INTO existing;
  RETURN existing;
END $$;

-- 4a. No bell notice when a task is assigned (the NEW badge covers it).
CREATE OR REPLACE FUNCTION notify_task_assignment() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN NEW;
END $$;

-- 4b. No bell notice when someone else edits your task.
DROP TRIGGER IF EXISTS task_edit_notify ON tasks;

-- 4c. Clear out the old task notices still sitting unread in people's bells.
UPDATE notifications
   SET read = true
 WHERE read = false
   AND type::text IN ('assigned', 'edited', 'pushed_back');

-- 5. Send back. Same name as before so the app keeps working; it now
--    reassigns first, then writes the note as a comment, so the normal comment
--    notice rings the sender's bell (no separate 'pushed_back' notice).
CREATE OR REPLACE FUNCTION push_back_task(p_task_id uuid, p_note text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t record;
  actor uuid := auth.uid();
BEGIN
  SELECT assignee_id, created_by, title INTO t FROM tasks WHERE id = p_task_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task not found.';
  END IF;
  IF t.created_by IS NULL THEN
    RAISE EXCEPTION 'This task came from the system, so there is no one to send it back to.';
  END IF;
  IF t.assignee_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'Only the person this task is assigned to can send it back.';
  END IF;

  -- Back on the sender's list as NEW, with no plan date of the old owner's.
  UPDATE tasks
     SET assignee_id = t.created_by,
         triage_status = 'pending',
         plan_date = NULL
   WHERE id = p_task_id;

  INSERT INTO task_comments (task_id, author_id, body)
  VALUES (p_task_id, actor, 'Sent back: ' || coalesce(nullif(trim(p_note), ''), 'No reason given'));
END $$;

GRANT EXECUTE ON FUNCTION push_back_task(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
