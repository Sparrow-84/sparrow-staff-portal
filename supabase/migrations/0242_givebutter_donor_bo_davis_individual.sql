-- Data only, no schema change. Safe to run more than once.
--
-- Donors the Givebutter webhook created were left with Sub-category, First name and Last name
-- blank (only `name` was set), so they didn't display "Last, First" like other people in the
-- Directory. The webhook now fills these in for new donors (needs a redeploy of
-- givebutter-webhook). This fixes the one record created before that: Bo Davis (2026-12-01).
-- Checked live 2026-12-02: he is the only Givebutter-created record missing these fields.

UPDATE partners
SET sub_category = 'individual',
    first_name   = 'Bo',
    last_name    = 'Davis'
WHERE name = 'Bo Davis'
  AND source = 'Givebutter'
  AND sub_category IS NULL
  AND first_name IS NULL
  AND last_name IS NULL;
