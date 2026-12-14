import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  FORM_PLACES,
  deleteForm,
  fetchAllFormsForAdmin,
  formPlaceLabel,
  saveForm,
  type FormInput,
  type FormPlace,
  type FormPlacement,
  type SignwellFormWithPlaces,
} from '@/lib/signwell-forms';

const EMPTY: FormInput = {
  name: '',
  template_url: '',
  signers: '',
  showing: false,
  sent_from_portal: false,
  places: [{ place: 'operations', group_name: '' }],
};

/**
 * Operations → SignWell Forms (anyone with Operations access). List of every form (Showing and Hidden)
 * with add / edit / delete. Staff see Showing forms in each room's Forms panel and
 * in Documents → SignWell forms.
 */
export function SignwellFormsEditor() {
  const [forms, setForms] = useState<SignwellFormWithPlaces[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // 'new' | form id | null
  const [draft, setDraft] = useState<FormInput>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setForms(await fetchAllFormsForAdmin());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load forms.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Group names already used in each place, offered as suggestions.
  const groupSuggestions = useMemo(() => {
    const map = new Map<FormPlace, Set<string>>();
    for (const f of forms) for (const p of f.places) {
      if (!p.group_name) continue;
      if (!map.has(p.place)) map.set(p.place, new Set());
      map.get(p.place)!.add(p.group_name);
    }
    return map;
  }, [forms]);

  function startAdd() {
    setDraft(EMPTY);
    setEditing('new');
    setActionError(null);
  }
  function startEdit(f: SignwellFormWithPlaces) {
    setDraft({
      name: f.name,
      template_url: f.template_url ?? '',
      signers: f.signers ?? '',
      showing: f.showing,
      sent_from_portal: f.sent_from_portal,
      places: f.places.length ? f.places.map((p) => ({ ...p })) : [{ place: 'operations', group_name: '' }],
    });
    setEditing(f.id);
    setActionError(null);
  }

  const hasLink = !!draft.template_url?.trim();
  const usedPlaces = draft.places.map((p) => p.place);
  const duplicatePlace = new Set(usedPlaces).size !== usedPlaces.length;
  const problems: string[] = [];
  if (!draft.name.trim()) problems.push('Give the form a name.');
  if (draft.places.length === 0) problems.push('Pick at least one place for it to show.');
  if (duplicatePlace) problems.push('Each place can only be picked once.');
  if (draft.showing && !hasLink) problems.push('Paste the SignWell template link before switching it to Showing.');

  async function save() {
    if (problems.length) return;
    setBusy(true);
    setActionError(null);
    try {
      await saveForm(editing === 'new' ? null : editing, draft);
      setEditing(null);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(f: SignwellFormWithPlaces) {
    if (!window.confirm(`Delete "${f.name}" from the portal?\n\nIt disappears from every room and from Documents. The SignWell template itself isn't touched.`)) return;
    setBusy(true);
    try {
      await deleteForm(f.id);
      if (editing === f.id) setEditing(null);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }

  function setPlace(i: number, patch: Partial<FormPlacement>) {
    setDraft((d) => ({ ...d, places: d.places.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  }
  function addPlace() {
    const free = FORM_PLACES.find((p) => !usedPlaces.includes(p.value));
    if (!free) return;
    setDraft((d) => ({ ...d, places: [...d.places, { place: free.value, group_name: '' }] }));
  }
  function removePlace(i: number) {
    setDraft((d) => ({ ...d, places: d.places.filter((_, j) => j !== i) }));
  }

  if (loading) return <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading forms…</p>;
  if (error) return <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{error}</p>;

  const editor = (
    <div className="space-y-4 rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-5">
      <h2 className="font-serif text-lg font-semibold">{editing === 'new' ? 'Add form' : 'Edit form'}</h2>

      <div>
        <label htmlFor="swf-name" className="field-label field-label-required">Form name</label>
        <input id="swf-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className={`field-input ${!draft.name.trim() ? 'field-input-error' : ''}`} />
      </div>

      <div>
        <label htmlFor="swf-link" className="field-label">SignWell template link</label>
        <input id="swf-link" value={draft.template_url ?? ''} onChange={(e) => setDraft({ ...draft, template_url: e.target.value })}
          placeholder="https://www.signwell.com/new_doc/…" className="field-input" />
      </div>

      <div>
        <label htmlFor="swf-signers" className="field-label">Signers, in order</label>
        <input id="swf-signers" value={draft.signers ?? ''} onChange={(e) => setDraft({ ...draft, signers: e.target.value })}
          placeholder="Seller → Buyer → Twin Oaks → Centurion" className="field-input" />
      </div>

      <fieldset>
        <legend className="field-label field-label-required">Shows in</legend>
        <div className="space-y-2">
          {draft.places.map((p, i) => (
            <div key={i} className="flex gap-2">
              <select
                aria-label="Place"
                value={p.place}
                onChange={(e) => setPlace(i, { place: e.target.value as FormPlace })}
                className="field-input mt-0 w-44 shrink-0"
              >
                {FORM_PLACES.map((o) => (
                  <option key={o.value} value={o.value} disabled={o.value !== p.place && usedPlaces.includes(o.value)}>
                    {o.label}
                  </option>
                ))}
              </select>
              <input
                aria-label="Group (optional)"
                list={`swf-groups-${p.place}`}
                value={p.group_name}
                onChange={(e) => setPlace(i, { group_name: e.target.value })}
                placeholder="Group, e.g. Home sales"
                className="field-input mt-0 min-w-0 flex-1"
              />
              <datalist id={`swf-groups-${p.place}`}>
                {[...(groupSuggestions.get(p.place) ?? [])].map((g) => <option key={g} value={g} />)}
              </datalist>
              {draft.places.length > 1 && (
                <button type="button" onClick={() => removePlace(i)} className="btn-ghost shrink-0" aria-label="Remove this place">✕</button>
              )}
            </div>
          ))}
        </div>
        {usedPlaces.length < FORM_PLACES.length && (
          <button type="button" onClick={addPlace} className="mt-2 text-sm text-sparrow-green dark:text-sparrow-dark-green hover:underline">
            + Show in another place too
          </button>
        )}
      </fieldset>

      <fieldset>
        <legend className="field-label">Status</legend>
        <div className="space-y-1.5 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="swf-status" checked={draft.showing} onChange={() => setDraft({ ...draft, showing: true })} />
            Showing to staff
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="swf-status" checked={!draft.showing} onChange={() => setDraft({ ...draft, showing: false })} />
            Hidden (not on SignWell yet)
          </label>
        </div>
      </fieldset>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={draft.sent_from_portal}
          onChange={(e) => setDraft({ ...draft, sent_from_portal: e.target.checked })} />
        <span>
          Sent by the LCP portal (Forms &amp; Consent tab)
          <span className="block text-sparrow-gray dark:text-sparrow-dark-gray">Staff see the name without a link, so the family’s status updates on its own.</span>
        </span>
      </label>

      {problems.length > 0 && (
        <ul className="space-y-0.5 text-sm text-priority-p1">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      {actionError && <p className="text-sm text-priority-p1">{actionError}</p>}

      <div className="flex gap-2">
        <button onClick={() => void save()} disabled={busy || problems.length > 0} className="btn-primary">
          {editing === 'new' ? 'Add form' : 'Save'}
        </button>
        <button onClick={() => setEditing(null)} disabled={busy} className="btn-ghost">Cancel</button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          Staff see Showing forms in each room’s Forms panel and in Documents → SignWell forms.
        </p>
        {editing === null && <button onClick={startAdd} className="btn-primary">+ Add form</button>}
      </div>

      {editing === 'new' && editor}

      <div className="overflow-x-auto rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface">
        <table className="w-full text-left text-sm">
          <thead className="bg-sparrow-green dark:bg-sparrow-dark-green text-xs uppercase tracking-wide text-white/90">
            <tr>
              <th className="px-4 py-2 font-semibold">Form</th>
              <th className="px-4 py-2 font-semibold">Shows in</th>
              <th className="px-4 py-2 font-semibold">Signers</th>
              <th className="px-4 py-2 font-semibold">Status</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
            {forms.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-sparrow-gray dark:text-sparrow-dark-gray">No forms yet.</td></tr>
            )}
            {forms.map((f) => (
              <Fragment key={f.id}>
              <tr className={editing === f.id ? 'bg-sparrow-sage/50 dark:bg-sparrow-dark-surface2' : ''}>
                <td className="px-4 py-2.5 font-medium">{f.name}</td>
                <td className="px-4 py-2.5">
                  {f.places.map((p) => (
                    <span key={p.place} className="block">
                      {formPlaceLabel(p.place)}{p.group_name ? ` · ${p.group_name}` : ''}
                    </span>
                  ))}
                </td>
                <td className="px-4 py-2.5 text-sparrow-gray dark:text-sparrow-dark-gray">{f.signers}</td>
                <td className="px-4 py-2.5">
                  {f.showing ? (
                    <span className="rounded-full bg-sparrow-sage px-2.5 py-0.5 text-xs font-medium text-sparrow-green dark:bg-sparrow-green/20 dark:text-sparrow-dark-green">
                      {f.sent_from_portal ? 'Showing · portal sends' : 'Showing'}
                    </span>
                  ) : (
                    <span className="rounded-full bg-sparrow-rule/60 px-2.5 py-0.5 text-xs font-medium text-sparrow-gray dark:text-sparrow-dark-gray">Hidden</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                  <button onClick={() => startEdit(f)} disabled={busy} className="text-sm text-sparrow-green dark:text-sparrow-dark-green hover:underline">Edit</button>
                  <button onClick={() => void remove(f)} disabled={busy} className="ml-3 text-sm text-priority-p1 hover:underline">Delete</button>
                </td>
              </tr>
              {editing === f.id && (
                <tr><td colSpan={5} className="bg-sparrow-mist/60 p-3 dark:bg-sparrow-dark-surface2">{editor}</td></tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

    </div>
  );
}
