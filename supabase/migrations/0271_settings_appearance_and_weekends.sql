-- ============================================================
-- 0271_settings_appearance_and_weekends.sql
-- Settings → General.
--
-- 1. Appearance: Light / Dark / Match my device / Set times.
--    theme_mode = 'light' | 'dark' | 'system' | 'scheduled' (null = use the old
--    dark_mode on/off switch, so nobody's look changes until they pick).
--    theme_dark_from / theme_dark_until = when "Set times" turns dark and back
--    to light (defaults 7:00 PM and 7:00 AM).
-- 2. hide_weekends_phone: the phone calendar shows Mon–Fri only.
-- Staff already update their own profile row, so no new policies are needed.
-- ============================================================

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS theme_mode text;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS theme_dark_from time NOT NULL DEFAULT '19:00';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS theme_dark_until time NOT NULL DEFAULT '07:00';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS hide_weekends_phone boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  ALTER TABLE profiles ADD CONSTRAINT profiles_theme_mode_check
    CHECK (theme_mode IS NULL OR theme_mode IN ('light', 'dark', 'system', 'scheduled'));
EXCEPTION WHEN duplicate_object THEN null;
END $$;

NOTIFY pgrst, 'reload schema';
