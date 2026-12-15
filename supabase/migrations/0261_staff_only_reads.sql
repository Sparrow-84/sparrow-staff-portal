-- ============================================================
-- 0261 — Staff-only access on tables that any signed-in account could read
--
-- Found 2026-12-15 while building the volunteer app: these rules said
-- "anyone signed in", which includes LifeChange families (LCP portal) and,
-- soon, volunteers. Families could (outside the LCP app, through the
-- database's public interface) read and edit staff meeting notes, read the
-- staff list including private calendar links, outside guests' emails, etc.
--
-- Now:
--   • staff-only (is_staff()) for everything staff-facing;
--   • staff OR a signed-in LifeChange family for the five tables the LCP
--     portal actually reads (curriculum phases/units/sessions, portal
--     sections, intake packet list) — checked against the LCP portal code.
-- Same policy names, only the rule changes, so nothing else needs updating.
-- The read-only QA login and service role policies are untouched.
-- Idempotent: each change is skipped if that policy doesn't exist.
-- ============================================================

do $$
declare
  r record;
begin
  for r in
    select * from (values
      -- table,                         policy,                                              kind
      ('announcements',                'announcements_select',                               'staff_read'),
      ('event_attendees',              'attendees_select',                                   'staff_read'),
      ('event_comments',               'event_comments_select',                              'staff_read'),
      ('event_external_invites',       'event_external_invites_select',                      'staff_read'),
      ('event_shared_notes',           'Authenticated users can view shared notes',          'staff_read'),
      ('event_shared_notes',           'Authenticated users can update shared notes',        'staff_update'),
      ('event_shared_notes',           'Authenticated users can insert shared notes',        'staff_insert'),
      ('event_shared_notes_versions',  'Authenticated users can view shared note versions',  'staff_read'),
      ('inv_location_assignments',     'inv: all staff read assignments',                    'staff_read'),
      ('inv_locations',                'inv: all staff read locations',                      'staff_read'),
      ('inv_settings',                 'inv_settings: read',                                 'staff_read'),
      ('inv_sub_locations',            'inv: all staff read sub_locations',                  'staff_read'),
      ('office_rooms',                 'office_rooms_read',                                  'staff_read'),
      ('ops_checklist_templates',      'ops_tmpl_read',                                      'staff_read'),
      ('profiles',                     'profiles_select',                                    'staff_read'),
      ('quick_wins',                   'quick_wins_select',                                  'staff_read'),
      ('quick_wins',                   'quick_wins_note',                                    'staff_update'),
      ('spaces',                       'spaces_select',                                      'staff_read'),
      ('lcp_phases',                   'curric_phases_read',                                 'family_read'),
      ('lcp_units',                    'curric_units_read',                                  'family_read'),
      ('lcp_sessions',                 'curric_sess_read',                                   'family_read'),
      ('lcp_portal_sections',          'lcp_portal_sections_read',                           'family_read'),
      ('lcp_intake_packets',           'lcp_intake_packets_read',                            'family_read')
    ) as t(tbl, pol, kind)
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tbl and policyname = r.pol) then
      raise notice 'Skipped (no such policy): %.%', r.tbl, r.pol;
      continue;
    end if;
    if r.kind = 'staff_read' then
      execute format('alter policy %I on public.%I using (is_staff())', r.pol, r.tbl);
    elsif r.kind = 'staff_update' then
      execute format('alter policy %I on public.%I using (is_staff()) with check (is_staff())', r.pol, r.tbl);
    elsif r.kind = 'staff_insert' then
      execute format('alter policy %I on public.%I with check (is_staff())', r.pol, r.tbl);
    elsif r.kind = 'family_read' then
      execute format('alter policy %I on public.%I using (is_staff() or current_family() is not null)', r.pol, r.tbl);
    end if;
  end loop;
end $$;
