// Partnerships › Volunteers › Setup. Only Partnerships changes these (0265):
//   Volunteer Roles  — one grid: each role, its background check, forms and program steps
//   Volunteer Forms  — the paperwork list, with Remove / Put back
//   Staff in Charge  — who gets each program's volunteer bells, who's away, the contact volunteers see
import { useState } from 'react';
import { MultiSelectDropdown } from '@/components/MultiSelectDropdown';
import { localDate } from '@/lib/date';
import type { Profile } from '@/lib/types';
import {
  saveRequirement,
  saveRole,
  setProgramContact,
  setProgramLeads,
  type RequirementApplies,
  type RequirementKind,
  type VolunteerData,
  type VolunteerProgram,
  type VolunteerRequirement,
  type VolunteerRole,
} from '@/lib/volunteers';

type Inner = 'roles' | 'forms' | 'staff';

const KIND_LABEL: Record<RequirementKind, string> = {
  form: 'Form to sign',
  check: 'Check (cleared / not)',
  upload: 'Card or document',
  step: 'Program step',
};
const APPLIES_LABEL: Record<RequirementApplies, string> = {
  everyone: 'Every volunteer',
  bg_check: 'Roles needing a background check',
  driving: 'People who drive participants',
  role: 'Roles that list it',
};

type Run = (fn: () => Promise<void>) => Promise<void>;

export function VolunteerSetupTab({ data, profiles, onChanged }: { data: VolunteerData; profiles: Profile[]; onChanged: () => Promise<void> }) {
  const [inner, setInner] = useState<Inner>('roles');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run: Run = async (fn) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn\'t save.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="inline-flex flex-wrap rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-1 text-sm">
        {([['roles', 'Volunteer Roles'], ['forms', 'Volunteer Forms'], ['staff', 'Staff in Charge']] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setInner(k)}
            className={`rounded-md px-3 py-1 font-medium ${inner === k ? 'bg-sparrow-sage text-sparrow-green dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-green' : 'text-sparrow-gray dark:text-sparrow-dark-gray'}`}>
            {label}
          </button>
        ))}
      </div>
      {err && <p className="text-sm text-priority-p1">{err}</p>}
      {inner === 'roles' && <RolesGrid data={data} busy={busy} run={run} />}
      {inner === 'forms' && <FormsList data={data} busy={busy} run={run} />}
      {inner === 'staff' && <StaffInCharge data={data} profiles={profiles} busy={busy} run={run} />}
    </div>
  );
}

// ─── Volunteer Roles: one grid ───────────────────────────────────────

function RolesGrid({ data, busy, run }: { data: VolunteerData; busy: boolean; run: Run }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const forms = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'role');
  const steps = data.requirements.filter((r) => r.active && r.handled_by === 'program');
  const everyone = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'everyone');
  const inactiveCount = data.roles.filter((r) => !r.active).length;
  const cols = 4 + steps.length;

  const toggleKey = (role: VolunteerRole, key: string) =>
    run(() => saveRole({
      ...role,
      requirement_keys: role.requirement_keys.includes(key) ? role.requirement_keys.filter((k) => k !== key) : [...role.requirement_keys, key],
    }));

  return (
    <div className="space-y-3">
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        Click a box to switch it on or off for that role. Each role belongs to one program and is always shown with it, so "Gopher" at LCP and "Gopher" at Twin Oaks stay clearly separate.
      </p>
      <div className="rounded-xl bg-sparrow-sage/70 dark:bg-sparrow-dark-surface2 px-4 py-2.5 text-sm">
        <b>Everyone signs</b> (not repeated below): {everyone.map((r) => r.label).join(' · ') || '—'}
      </div>
      <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-1.5 shadow-card">
        {/* The header row stays pinned while the grid scrolls. */}
        <div className="max-h-[70vh] overflow-auto rounded-xl">
          <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray">
                <th className="sticky top-0 z-10 border-b border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-3 py-2 font-medium">Role</th>
                <th className="sticky top-0 z-10 border-b border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-2 text-center font-medium">Background check</th>
                <th className="sticky top-0 z-10 border-b border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-2 font-medium">Forms for this role</th>
                {steps.map((s) => (
                  <th key={s.key} className="sticky top-0 z-10 border-b border-sparrow-rule dark:border-sparrow-dark-border bg-[#F7F4EC] dark:bg-sparrow-dark-surface2 px-2 py-2 text-center font-medium">
                    {s.label}<div className="normal-case tracking-normal">program does</div>
                  </th>
                ))}
                <th className="sticky top-0 z-10 border-b border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.programs.map((p) => {
                const roles = data.roles.filter((r) => r.program_key === p.key && (r.active || showInactive));
                return [
                  <tr key={`g-${p.key}`}>
                    <td colSpan={cols} className="bg-sparrow-sage/60 dark:bg-sparrow-dark-surface2 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-sparrow-green dark:text-sparrow-dark-green">
                      <span>{p.label}</span>
                      <button type="button" className="float-right normal-case tracking-normal text-sparrow-green hover:underline dark:text-sparrow-dark-green" onClick={() => setAdding(p.key)}>
                        + New {p.label} role
                      </button>
                    </td>
                  </tr>,
                  adding === p.key && (
                    <tr key={`a-${p.key}`}>
                      <td colSpan={cols} className="p-2">
                        <RoleEditor
                          initial={{ program_key: p.key, name: '', needs_bg_check: false, requirement_keys: [], active: true, full_description_url: '' }}
                          busy={busy}
                          onCancel={() => setAdding(null)}
                          onSave={(r) => run(async () => { await saveRole(r); setAdding(null); })}
                        />
                      </td>
                    </tr>
                  ),
                  roles.length === 0 && adding !== p.key && (
                    <tr key={`e-${p.key}`}><td colSpan={cols} className="px-3 py-2 text-sparrow-gray dark:text-sparrow-dark-gray">No roles yet.</td></tr>
                  ),
                  ...roles.map((role) =>
                    editing === role.id ? (
                      <tr key={role.id}>
                        <td colSpan={cols} className="p-2">
                          <RoleEditor initial={role} busy={busy} onCancel={() => setEditing(null)}
                            onSave={(r) => run(async () => { await saveRole(r); setEditing(null); })} />
                        </td>
                      </tr>
                    ) : (
                      <tr key={role.id} className={role.active ? '' : 'opacity-50'}>
                        <td className="border-b border-sparrow-rule/70 dark:border-sparrow-dark-border px-3 py-2.5 align-top">
                          <div className="font-semibold">
                            {role.name}{!role.active && ' (not in use)'}
                            {role.looking_for_more && <span className="ml-2 rounded-full bg-sparrow-cream px-2 py-0.5 text-[11px] font-medium text-[#8A5E00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold">Looking for more</span>}
                          </div>
                          {role.description && <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{role.description}</div>}
                          {role.full_description_url && (
                            <a href={role.full_description_url} target="_blank" rel="noreferrer" className="text-xs text-sparrow-green hover:underline dark:text-sparrow-dark-green">Full description</a>
                          )}
                        </td>
                        <td className="border-b border-sparrow-rule/70 dark:border-sparrow-dark-border px-2 py-2.5 text-center align-top">
                          <Box on={role.needs_bg_check} disabled={busy} label={`Background check for ${role.name}`}
                            onClick={() => void run(() => saveRole({ ...role, needs_bg_check: !role.needs_bg_check }))} />
                        </td>
                        <td className="border-b border-sparrow-rule/70 dark:border-sparrow-dark-border px-2 py-2.5 align-top">
                          <FormChips role={role} forms={forms} busy={busy} onToggle={(k) => void toggleKey(role, k)} />
                        </td>
                        {steps.map((s) => (
                          <td key={s.key} className="border-b border-sparrow-rule/70 dark:border-sparrow-dark-border px-2 py-2.5 text-center align-top">
                            <Box on={role.requirement_keys.includes(s.key)} disabled={busy} label={`${s.label} for ${role.name}`}
                              onClick={() => void toggleKey(role, s.key)} />
                          </td>
                        ))}
                        <td className="border-b border-sparrow-rule/70 dark:border-sparrow-dark-border px-2 py-2.5 text-right align-top">
                          <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setEditing(role.id)}>Edit</button>
                        </td>
                      </tr>
                    ),
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
      </section>
      {inactiveCount > 0 && (
        <button type="button" className="text-xs text-sparrow-gray hover:underline dark:text-sparrow-dark-gray" onClick={() => setShowInactive((v) => !v)}>
          {showInactive ? 'Hide' : 'Show'} roles not in use ({inactiveCount})
        </button>
      )}
    </div>
  );
}

function Box({ on, disabled, label, onClick }: { on: boolean; disabled: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      className={`inline-flex h-6 w-6 items-center justify-center rounded-md text-sm ${on ? 'bg-sparrow-green text-white dark:bg-sparrow-dark-green' : 'border-[1.5px] border-[#CFCFCF] dark:border-sparrow-dark-border'}`}>
      {on ? '✓' : ''}
    </button>
  );
}

function FormChips({ role, forms, busy, onToggle }: { role: VolunteerRole; forms: VolunteerRequirement[]; busy: boolean; onToggle: (key: string) => void }) {
  const [picking, setPicking] = useState(false);
  const mine = forms.filter((f) => role.requirement_keys.includes(f.key));
  const others = forms.filter((f) => !role.requirement_keys.includes(f.key));
  return (
    <div className="flex flex-wrap items-center gap-1">
      {mine.map((f) => (
        <span key={f.key} className="inline-flex items-center gap-1 rounded-full bg-[#EEF0FA] px-2 py-0.5 text-xs font-medium text-[#3B3F8C] dark:bg-[#1d2142] dark:text-[#A9B0F0]">
          {f.label}
          <button type="button" aria-label={`Take ${f.label} off ${role.name}`} disabled={busy} onClick={() => onToggle(f.key)} className="opacity-70 hover:opacity-100">×</button>
        </span>
      ))}
      {picking ? (
        <select className="field-input !mt-0 !w-auto !py-0.5 text-xs" autoFocus defaultValue=""
          onChange={(e) => { if (e.target.value) onToggle(e.target.value); setPicking(false); }} onBlur={() => setPicking(false)}>
          <option value="" disabled>Pick a form…</option>
          {others.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
      ) : (
        others.length > 0 && (
          <button type="button" disabled={busy} onClick={() => setPicking(true)}
            className="rounded-full border border-dashed border-[#BDBDBD] px-2 py-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">+ form</button>
        )
      )}
    </div>
  );
}

function RoleEditor({
  initial, busy, onSave, onCancel,
}: {
  initial: Partial<VolunteerRole> & { program_key: string };
  busy: boolean;
  onSave: (r: Partial<VolunteerRole> & { program_key: string; name: string }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name ?? '');
  const [description, setDescription] = useState(initial.description ?? '');
  const [url, setUrl] = useState(initial.full_description_url ?? '');
  const [active, setActive] = useState(initial.active ?? true);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-3 rounded-xl bg-sparrow-mist/70 p-3 text-sm dark:bg-sparrow-dark-surface2">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="field-label field-label-required" htmlFor="ro-name">Role name</label>
          <input id="ro-name" className="field-input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="field-label" htmlFor="ro-desc">Short description (1–2 lines, for the website, newsletters and the volunteer app)</label>
          <input id="ro-desc" className="field-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="field-label" htmlFor="ro-url">Full role description (Google Doc link)</label>
          <input id="ro-url" className="field-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/…" />
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">The same text is used for advertising and inside Sparrow, and it's attached to the agreement for this role.</p>
        </div>
      </div>
      {initial.id && (
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use</label>
      )}
      {err && <p className="text-priority-p1">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy}
          onClick={() => {
            if (!name.trim()) return setErr('A role name is required.');
            onSave({ ...initial, name, description, full_description_url: url, active });
          }}>Save</button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Volunteer Forms ─────────────────────────────────────────────────

function FormsList({ data, busy, run }: { data: VolunteerData; busy: boolean; run: Run }) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const inUse = data.requirements.filter((r) => r.active && r.handled_by === 'partnerships');
  const steps = data.requirements.filter((r) => r.handled_by === 'program');
  const removed = data.requirements.filter((r) => !r.active && r.handled_by === 'partnerships');

  const row = (q: VolunteerRequirement, inactive = false) =>
    editingKey === q.key ? (
      <RequirementEditor key={q.key} initial={q} busy={busy} onCancel={() => setEditingKey(null)}
        onSave={(r) => run(async () => { await saveRequirement(r); setEditingKey(null); })} />
    ) : (
      <div key={q.key} className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm ${inactive ? 'opacity-60' : ''}`}>
        <div className="min-w-0 flex-[1_1_220px]">
          <div className="font-medium">{q.label}</div>
          {q.note && <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{q.note}</div>}
        </div>
        <div className="flex-[1_1_120px] text-xs">{KIND_LABEL[q.kind]}</div>
        <div className="flex-[1_1_160px] text-xs">{q.kind === 'step' ? 'Set per role on Volunteer Roles' : APPLIES_LABEL[q.applies]}</div>
        <div className="flex-[1_1_120px] text-xs">
          {q.renew_months ? `Redo every ${q.renew_months} months` : q.asks_expiration ? 'Has its own end date' : '—'}
        </div>
        <div className="flex-[0_1_90px] text-xs">{q.link_url ? <a href={q.link_url} target="_blank" rel="noreferrer" className="text-sparrow-green hover:underline">Signing link</a> : ''}</div>
        <div className="flex gap-1">
          {inactive ? (
            <button type="button" className="btn-secondary !py-1 text-xs" disabled={busy} onClick={() => void run(() => saveRequirement({ ...q, active: true }))}>Put back</button>
          ) : (
            <>
              <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setEditingKey(q.key)}>Edit</button>
              {q.handled_by === 'partnerships' && (
                <button type="button" className="btn-ghost !py-1 text-xs text-priority-p1" disabled={busy}
                  onClick={() => void run(() => saveRequirement({ ...q, active: false }))}>Remove</button>
              )}
            </>
          )}
        </div>
      </div>
    );

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-serif text-lg font-semibold">In use</h2>
          <button type="button" className="btn-secondary ml-auto" onClick={() => setAdding(true)}>+ New item</button>
        </div>
        <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          Remove takes an item off every checklist. It never deletes anyone's history, and you can put it back. Edit holds the SignWell link and template ID.
        </p>
        <div className="mt-3 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
          {adding && (
            <RequirementEditor busy={busy} onCancel={() => setAdding(false)}
              onSave={(r) => run(async () => { await saveRequirement(r); setAdding(false); })} />
          )}
          {inUse.map((q) => row(q))}
        </div>
      </section>
      {steps.length > 0 && (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
          <h2 className="font-serif text-lg font-semibold">Program steps</h2>
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">The department does these; which roles need them is set on Volunteer Roles.</p>
          <div className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">{steps.map((q) => row(q))}</div>
        </section>
      )}
      {removed.length > 0 && (
        <details className="rounded-2xl border border-dashed border-sparrow-rule dark:border-sparrow-dark-border p-4">
          <summary className="cursor-pointer text-sm font-semibold">Not in use ({removed.length})</summary>
          <div className="mt-2 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">{removed.map((q) => row(q, true))}</div>
        </details>
      )}
    </div>
  );
}

function RequirementEditor({
  initial, busy, onSave, onCancel,
}: {
  initial?: VolunteerRequirement;
  busy: boolean;
  onSave: (r: Partial<VolunteerRequirement> & { label: string; kind: RequirementKind }) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? '');
  const [kind, setKind] = useState<RequirementKind>(initial?.kind ?? 'form');
  const [applies, setApplies] = useState<RequirementApplies>(initial?.applies ?? 'role');
  const [renew, setRenew] = useState(initial?.renew_months?.toString() ?? '');
  const [asksExp, setAsksExp] = useState(initial?.asks_expiration ?? false);
  const [link, setLink] = useState(initial?.link_url ?? '');
  const [templateId, setTemplateId] = useState(initial?.signwell_template_id ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [err, setErr] = useState<string | null>(null);
  // Driving items are off for now; only offered if this item already uses it.
  const appliesOptions = (Object.keys(APPLIES_LABEL) as RequirementApplies[]).filter((k) => k !== 'driving' || initial?.applies === 'driving');
  return (
    <div className="space-y-3 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="field-label field-label-required" htmlFor="rq-label">Name</label>
          <input id="rq-label" className="field-input" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="rq-kind">Kind</label>
          <select id="rq-kind" className="field-input" value={kind} disabled={!!initial} onChange={(e) => setKind(e.target.value as RequirementKind)}>
            {(Object.keys(KIND_LABEL) as RequirementKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        {kind !== 'step' && (
          <div>
            <label className="field-label" htmlFor="rq-applies">Who needs it</label>
            <select id="rq-applies" className="field-input" value={applies} onChange={(e) => setApplies(e.target.value as RequirementApplies)}>
              {appliesOptions.map((k) => <option key={k} value={k}>{APPLIES_LABEL[k]}</option>)}
            </select>
          </div>
        )}
        {kind !== 'step' && (
          <div>
            <label className="field-label" htmlFor="rq-renew">Redo every (months, blank = never)</label>
            <input id="rq-renew" className="field-input" inputMode="numeric" value={renew} onChange={(e) => setRenew(e.target.value.replace(/\D/g, ''))} />
          </div>
        )}
        {kind !== 'step' && (
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="rq-link">SignWell signing link</label>
            <input id="rq-link" className="field-input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.signwell.com/…" />
          </div>
        )}
        {kind === 'form' && (
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="rq-tpl">SignWell template ID</label>
            <input id="rq-tpl" className="field-input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="From the template's page in SignWell" />
            <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">When a volunteer signs this form in SignWell, it checks itself off on their record, matched by the email they sign with.</p>
          </div>
        )}
        <div className="sm:col-span-2">
          <label className="field-label" htmlFor="rq-note">Note</label>
          <input id="rq-note" className="field-input" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      {kind === 'upload' && (
        <label className="flex items-center gap-2"><input type="checkbox" checked={asksExp} onChange={(e) => setAsksExp(e.target.checked)} /> Has its own expiration date (like a license)</label>
      )}
      {err && <p className="text-priority-p1">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy}
          onClick={() => {
            if (!label.trim()) return setErr('A name is required.');
            onSave({ ...initial, label, kind, applies, renew_months: renew ? Number(renew) : null, asks_expiration: asksExp, link_url: link, note, active: initial?.active ?? true, ...(templateId || (initial && 'signwell_template_id' in initial) ? { signwell_template_id: templateId } : {}) });
          }}>
          Save
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Staff in Charge ─────────────────────────────────────────────────

function awayToday(p: Profile | undefined, today: string): boolean {
  return !!p?.away_until && today >= (p.away_from ?? today) && today <= p.away_until;
}

function fmtDay(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function StaffInCharge({ data, profiles, busy, run }: { data: VolunteerData; profiles: Profile[]; busy: boolean; run: Run }) {
  const today = localDate();
  return (
    <div className="space-y-3">
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        The staff in charge of each program's volunteers get its bells and volunteer chats. When one of them is away (set in their own Settings → I'm away), their fill-in gets these instead until they're back.
      </p>
      {data.programs.map((p) => (
        <ProgramRow key={p.key} program={p} profiles={profiles} busy={busy} run={run} today={today} />
      ))}
    </div>
  );
}

function ProgramRow({ program, profiles, busy, run, today }: { program: VolunteerProgram; profiles: Profile[]; busy: boolean; run: Run; today: string }) {
  const [phone, setPhone] = useState(program.contact_phone ?? '');
  const [email, setEmail] = useState(program.contact_email ?? '');
  const dirty = phone !== (program.contact_phone ?? '') || email !== (program.contact_email ?? '');
  const away = program.lead_ids
    .map((id) => profiles.find((pr) => pr.id === id))
    // Away now, or going away soon (their dates haven't ended yet).
    .filter((pr): pr is Profile => !!pr?.away_until && pr.away_until >= today);
  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
      <div className="grid gap-4 lg:grid-cols-[160px_1fr_1fr]">
        <h2 className="font-serif text-lg font-semibold">{program.label}</h2>
        <div>
          <span className="field-label">Staff in charge (get the bell)</span>
          <MultiSelectDropdown
            options={profiles.map((pr) => ({ value: pr.id, label: pr.full_name }))}
            selected={program.lead_ids}
            onChange={(next) => void run(() => setProgramLeads(program.key, next))}
            placeholder="Nobody set (Partnerships gets these)"
            disabled={busy}
          />
          {away.map((pr) => {
            const cover = profiles.find((c) => c.id === pr.away_cover_id);
            const now = awayToday(pr, today);
            return (
              <p key={pr.id} className="mt-1.5 text-xs">
                <span className="rounded-full bg-[#FFF3E0] px-2 py-0.5 font-medium text-[#A85A00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold">
                  {now ? 'Away' : 'Going away'} {pr.away_from ? `${fmtDay(pr.away_from)} – ` : 'until '}{fmtDay(pr.away_until!)}
                </span>{' '}
                <span className="text-sparrow-gray dark:text-sparrow-dark-gray">{pr.full_name.split(' ')[0]}{cover ? ` · ${cover.full_name} covering` : ' · nobody covering'}</span>
              </p>
            );
          })}
        </div>
        <div>
          <span className="field-label">Contact volunteers see</span>
          <div className="grid gap-2 sm:grid-cols-2">
            <input className="field-input !mt-0" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone they can call or text" aria-label={`${program.label} phone for volunteers`} />
            <input className="field-input !mt-0" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email they can use" aria-label={`${program.label} email for volunteers`} />
          </div>
          {dirty && (
            <button type="button" className="btn-secondary mt-2 !py-1 text-xs" disabled={busy}
              onClick={() => void run(() => setProgramContact(program.key, phone, email))}>Save contact</button>
          )}
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Use a work number or department email, not a personal one.</p>
        </div>
      </div>
    </section>
  );
}
