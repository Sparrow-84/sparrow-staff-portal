// SignWell forms list (migration 0255).
// Each form is stored once and can show in several places: a room's Forms panel,
// and under that department in Documents → SignWell forms. "board" is Documents-only.
import { supabase } from './supabase';

export type FormPlace =
  | 'lcp' | 'twin-oaks' | 'partnerships' | 'resident-services' | 'operations' | 'stories' | 'board';

/** Display order everywhere forms are grouped by department. */
export const FORM_PLACES: { value: FormPlace; label: string }[] = [
  { value: 'lcp', label: 'LifeChange' },
  { value: 'twin-oaks', label: 'Twin Oaks' },
  { value: 'partnerships', label: 'Partnerships' },
  { value: 'resident-services', label: 'Resident Services' },
  { value: 'operations', label: 'Operations' },
  { value: 'stories', label: 'Stories & Media' },
  { value: 'board', label: 'Board (Documents only)' },
];

export function formPlaceLabel(p: FormPlace): string {
  const label = FORM_PLACES.find((x) => x.value === p)?.label ?? p;
  return p === 'board' ? 'Board' : label;
}

export interface SignwellForm {
  id: string;
  name: string;
  template_url: string | null;
  signers: string | null;
  showing: boolean;
  sent_from_portal: boolean;
}

export interface FormPlacement {
  place: FormPlace;
  group_name: string;
}

export interface SignwellFormWithPlaces extends SignwellForm {
  places: FormPlacement[];
}

/** A form as shown in one place. */
export interface PlacedForm {
  place: FormPlace;
  group_name: string;
  form: SignwellForm;
}

export interface FormGroup {
  name: string;
  forms: SignwellForm[];
}

export interface FormDepartment {
  place: FormPlace;
  label: string;
  groups: FormGroup[];
}

const NOT_READY = 'Forms aren’t available yet — the database update for this feature hasn’t been run.';

async function fetchPlaced(place?: FormPlace): Promise<PlacedForm[]> {
  let q = supabase.from('signwell_form_places').select('place, group_name, form:signwell_forms(*)');
  if (place) q = q.eq('place', place);
  const { data, error } = await q;
  if (error) throw new Error(NOT_READY);
  // Staff views list Showing forms only (admins can read Hidden ones too, so filter here).
  return ((data ?? []) as unknown as PlacedForm[]).filter((r) => r.form && r.form.showing);
}

/** Showing forms for one room's Forms panel. */
export const fetchRoomForms = (place: FormPlace) => fetchPlaced(place);

/** Every Showing form, for Documents → SignWell forms. */
export const fetchAllShowingForms = () => fetchPlaced();

/** Groups placed forms by department (FORM_PLACES order), then group, then name. */
export function groupForms(rows: PlacedForm[]): FormDepartment[] {
  return FORM_PLACES.map(({ value }) => {
    const mine = rows.filter((r) => r.place === value);
    const byGroup = new Map<string, SignwellForm[]>();
    for (const r of mine) {
      const list = byGroup.get(r.group_name) ?? [];
      list.push(r.form);
      byGroup.set(r.group_name, list);
    }
    const groups = [...byGroup.entries()]
      .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
      .map(([name, forms]) => ({ name, forms: forms.sort((x, y) => x.name.localeCompare(y.name)) }));
    return { place: value, label: formPlaceLabel(value), groups };
  }).filter((d) => d.groups.length > 0);
}

// ─── Admin (Operations → SignWell Forms) ─────────────────────────────

export async function fetchAllFormsForAdmin(): Promise<SignwellFormWithPlaces[]> {
  const { data, error } = await supabase
    .from('signwell_forms')
    .select('*, places:signwell_form_places(place, group_name)')
    .order('name');
  if (error) throw new Error(NOT_READY);
  return (data ?? []) as unknown as SignwellFormWithPlaces[];
}

export type FormInput = Omit<SignwellForm, 'id'> & { places: FormPlacement[] };

/** Creates or updates a form and replaces its places. */
export async function saveForm(id: string | null, input: FormInput): Promise<void> {
  const row = {
    name: input.name.trim(),
    template_url: input.template_url?.trim() || null,
    signers: input.signers?.trim() || null,
    showing: input.showing,
    sent_from_portal: input.sent_from_portal,
  };
  let formId = id;
  if (formId) {
    const { error } = await supabase.from('signwell_forms').update(row).eq('id', formId);
    if (error) throw new Error(error.message);
    const del = await supabase.from('signwell_form_places').delete().eq('form_id', formId);
    if (del.error) throw new Error(del.error.message);
  } else {
    const { data, error } = await supabase.from('signwell_forms').insert(row).select('id').single();
    if (error) throw new Error(error.message);
    formId = data.id as string;
  }
  const places = input.places.map((p) => ({ form_id: formId, place: p.place, group_name: p.group_name.trim() }));
  if (places.length > 0) {
    const { error } = await supabase.from('signwell_form_places').insert(places);
    if (error) throw new Error(error.message);
  }
}

export async function deleteForm(id: string): Promise<void> {
  const { error } = await supabase.from('signwell_forms').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
