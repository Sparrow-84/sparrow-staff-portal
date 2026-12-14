import { useEffect, useMemo, useState } from 'react';
import type { SopRoom } from '@/lib/documents-types';
import { sopRoomLabel } from '@/lib/documents-types';
import {
  fetchAllShowingForms,
  fetchRoomForms,
  groupForms,
  type FormDepartment,
  type FormGroup,
  type PlacedForm,
  type SignwellForm,
} from '@/lib/signwell-forms';

/** Event that switches the app to Documents → SignWell forms (AppShell listens). */
export const OPEN_FORMS_LIBRARY_EVENT = 'sparrow:openFormsLibrary';

function ExternalIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M7 17L17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}

/** One form: the name is the link, with the signers underneath. */
function FormRow({ form }: { form: SignwellForm }) {
  const signers = form.signers ?? '';
  if (form.sent_from_portal) {
    return (
      <div className="px-4 py-3">
        <p className="text-[15px] font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{form.name}</p>
        <p className="mt-0.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
          {signers ? `${signers} · ` : ''}Sent from the family’s Forms &amp; Consent tab
        </p>
      </div>
    );
  }
  return (
    <a
      href={form.template_url ?? '#'}
      target="_blank"
      rel="noreferrer"
      className="block px-4 py-3 transition hover:bg-sparrow-sage/60 dark:hover:bg-sparrow-dark-surface2"
    >
      <span className="flex items-center gap-1.5 text-[15px] font-semibold text-sparrow-green dark:text-sparrow-dark-green">
        {form.name}
        <ExternalIcon />
      </span>
      {signers && <span className="mt-0.5 block text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{signers}</span>}
    </a>
  );
}

function GroupList({ groups }: { groups: FormGroup[] }) {
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.name || '_'}>
          {g.name && (
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">
              {g.name}
            </h3>
          )}
          <div className="divide-y divide-sparrow-rule/70 overflow-hidden rounded-xl border border-sparrow-rule dark:divide-sparrow-dark-border dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface">
            {g.forms.map((f) => <FormRow key={f.id} form={f} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

/**
 * "Forms" button for a room header + the slide-over it opens.
 * Shows nothing at all when the room has no Showing forms (or before migration 0255).
 */
export function RoomFormsButton({ room }: { room: SopRoom }) {
  const [rows, setRows] = useState<PlacedForm[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    fetchRoomForms(room)
      .then((r) => { if (live) setRows(r); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [room]);

  const groups = useMemo(() => (rows ? groupForms(rows)[0]?.groups ?? [] : []), [rows]);

  if (!rows || rows.length === 0) return null;

  function seeAll() {
    setOpen(false);
    window.dispatchEvent(new CustomEvent(OPEN_FORMS_LIBRARY_EVENT));
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="SignWell forms for this room"
        className="btn-ghost shrink-0 border border-sparrow-rule dark:border-sparrow-dark-border"
      >
        Forms
      </button>

      <div
        onClick={() => setOpen(false)}
        className={`fixed inset-0 z-40 bg-sparrow-ink/30 transition-opacity ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${sopRoomLabel(room)} forms`}
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-white dark:bg-sparrow-dark-surface shadow-xl transition-transform ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-5 py-4">
          <h2 className="font-serif text-lg font-semibold">{sopRoomLabel(room)} forms</h2>
          <button onClick={() => setOpen(false)} className="btn-ghost" aria-label="Close">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <p className="mb-4 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Click a form to start it in SignWell.</p>
          <GroupList groups={groups} />
          <button onClick={seeAll} className="mt-6 text-sm text-sparrow-green dark:text-sparrow-dark-green hover:underline">
            See every Sparrow form
          </button>
        </div>
      </aside>
    </>
  );
}

/** Documents → SignWell forms: every Showing form, by department, with filter chips. */
export function FormsLibrary() {
  const [depts, setDepts] = useState<FormDepartment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');

  useEffect(() => {
    fetchAllShowingForms()
      .then((r) => setDepts(groupForms(r)))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load forms.'));
  }, []);

  if (error) return <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{error}</p>;
  if (!depts) return <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading forms…</p>;
  if (depts.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-8 py-12 text-center">
        <p className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">No forms yet</p>
      </div>
    );
  }

  const shown = filter === 'all' ? depts : depts.filter((d) => d.place === filter);
  const chip = (active: boolean) =>
    `min-h-[40px] rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
      active
        ? 'border-sparrow-green bg-sparrow-green text-white dark:border-sparrow-dark-green dark:bg-sparrow-dark-green'
        : 'border-sparrow-rule bg-white text-sparrow-ink hover:bg-sparrow-mist dark:border-sparrow-dark-border dark:bg-sparrow-dark-surface dark:text-sparrow-dark-ink'
    }`;

  return (
    <div>
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Click a form to start it in SignWell.</p>
      {depts.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => setFilter('all')} className={chip(filter === 'all')}>All</button>
          {depts.map((d) => (
            <button key={d.place} onClick={() => setFilter(d.place)} className={chip(filter === d.place)}>{d.label}</button>
          ))}
        </div>
      )}
      <div className="mt-6 space-y-8">
        {shown.map((d) => (
          <section key={d.place}>
            <h2 className="mb-2 font-serif text-xl font-semibold text-sparrow-green dark:text-sparrow-dark-green">{d.label}</h2>
            <GroupList groups={d.groups} />
          </section>
        ))}
      </div>
    </div>
  );
}
