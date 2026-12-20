-- ============================================================
-- 0270_tasks_from_notes.sql
-- Meeting notes → tasks.
--
-- While taking notes (meeting Prep / Live / Shared notes, or a Notepad note),
-- staff can highlight a line or type /task to drop it into a "Tasks from this
-- meeting" tray, then add them all to Tasks at once.
--
-- 1. task_drafts: the tray. Private to the person who made each draft, so a
--    tray survives closing the notes or switching devices ("Keep them for later").
-- 2. tasks.origin_*: where a task came from, so the task can link back to the
--    notes ("From: Ops meeting · Dec 22 — Open notes") and the notes can link to
--    the task (the "✓ Task" tag carries origin_key).
-- ============================================================

CREATE TABLE IF NOT EXISTS task_drafts (
  id           uuid PRIMARY KEY,                       -- also the task's origin_key once added
  owner_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  origin_kind  text NOT NULL CHECK (origin_kind IN ('meeting', 'notepad')),
  origin_id    uuid NOT NULL,                          -- calendar_events.id or notepad entry id
  origin_label text,                                   -- e.g. "Ops meeting · Dec 22"
  origin_field text NOT NULL DEFAULT 'live',           -- 'prep' | 'live' | 'shared' | 'notepad'
  title        text NOT NULL,
  assignee_id  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  due_date     date,
  plan_date    date,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_drafts_owner_origin_idx ON task_drafts(owner_id, origin_kind, origin_id);

ALTER TABLE task_drafts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS task_drafts_own ON task_drafts;
CREATE POLICY task_drafts_own ON task_drafts
  FOR ALL TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS origin_key   uuid;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS origin_kind  text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS origin_id    uuid;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS origin_label text;
-- true = the line came from notes only its writer can see (Prep, Live, Notepad),
-- so other people get the line copied into the task instead of a link.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS origin_private boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS tasks_origin_key_idx ON tasks(origin_key) WHERE origin_key IS NOT NULL;

NOTIFY pgrst, 'reload schema';
