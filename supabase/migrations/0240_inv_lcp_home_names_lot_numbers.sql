-- 0240: Name the LCP home inventory locations by home + Twin Oaks lot number.
--
--   Goshen House     ->  Goshen House — Lot 31
--   Shiloh House     ->  Shiloh House — Lot 37
--   LCP Home (RV)    ->  Rest Haven (RV) — Lot 49
--
-- The LCP RV has a name: Rest Haven. Naming the location after the specific
-- RV (like the two houses) means a second RV later gets its own location
-- instead of sharing a generic "LCP Home (RV)" bucket. Lot numbers match the
-- Twin Oaks room (spaces.label 31 / 37 / 49). Lot 49's Twin Oaks label was
-- already changed to "Rest Haven (RV)" in the app on 2026-12-02.
--
-- Items, sub-locations, monthly sheets and staff assignments all point at
-- the location's id, not its name, so everything moves with it. No app code
-- references these names.
--
-- Idempotent: safe to run more than once (second run matches nothing).

UPDATE inv_locations SET name = 'Goshen House — Lot 31'    WHERE name = 'Goshen House';
UPDATE inv_locations SET name = 'Shiloh House — Lot 37'    WHERE name = 'Shiloh House';
UPDATE inv_locations SET name = 'Rest Haven (RV) — Lot 49' WHERE name = 'LCP Home (RV)';
