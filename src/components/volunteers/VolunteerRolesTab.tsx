// Roles & paperwork: who leads each program's volunteers (they get the bell),
// each program's roles and what each one needs, and the paperwork list itself.
import { useState } from 'react';
import { MultiSelectDropdown } from '@/components/MultiSelectDropdown';
import type { Profile } from '@/lib/types';
import {
  saveRequirement,
  saveRole,
  setProgramContact,
  setProgramCover,
  setProgramLeads,
  type RequirementApplies,
  type RequirementKind,
  type RolePath,
  type VolunteerData,
  type VolunteerProgram,
  type VolunteerRequirement,
  type VolunteerRole,
} from '@/lib/volunteers';

const PATH_LABEL: Record<RolePath, string> = {
  full: 'Full (program meets them)',
  light: 'Light (paperwork only)',
  one_time: 'One-time (waiver only)',
};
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
  role: 'Only roles that list it',
};

export function VolunteerRolesTab({ data, profiles, onChanged }: { data: VolunteerData; profiles: Profile[]; onChanged: () => Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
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
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        Each role's list builds a volunteer's checklist. Partnerships sets the paperwork; each program sets its own steps and can add roles.
        Background checks are redone every 2 years.
      </p>
      {err && <p className="text-sm text-priority-p1">{err}</p>}
      {data.programs.map((p) => (
        <ProgramCard key={p.key} program={p} data={data} profiles={profiles} busy={busy} run={run} />
      ))}
      <RequirementsCard data={data} busy={busy} run={run} />
    </div>
  );
}

function ProgramCard({
  program, data, profiles, busy, run,
}: {
  program: VolunteerProgram;
  data: VolunteerData;
  profiles: Profile[];
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
}) {
  const roles = data.roles.filter((r) => r.program_key === program.key);
  const [adding, setAdding] = useState(false);
  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-serif text-lg font-semibold">{program.label}</h2>
        <div className="min-w-[220px] flex-1">
          <MultiSelectDropdown
            options={profiles.map((pr) => ({ value: pr.id, label: pr.full_name }))}
            selected={program.lead_ids}
            onChange={(next) => void run(() => setProgramLeads(program.key, next))}
            placeholder="No volunteer lead set (nobody gets the bell)"
            disabled={busy}
          />
        </div>
        <button type="button" className="btn-secondary" onClick={() => setAdding(true)}>+ New role</button>
      </div>
      <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        {program.key === 'partnerships'
          ? 'Volunteer lead for Partnerships: gets the paperwork handoffs, expiring paperwork warnings, and Prayer team decisions.'
          : `Volunteer lead(s) for ${program.label}: they get the bell for new volunteers to meet and people cleared to serve.`}
      </p>
      {'cover_ids' in program && <CoverEditor program={program} profiles={profiles} busy={busy} run={run} />}
      {'contact_phone' in program && <ContactEditor program={program} busy={busy} run={run} />}
      <div className="mt-3 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
        {roles.length === 0 && !adding && <p className="py-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">No roles yet.</p>}
        {roles.map((r) => (
          <RoleRow key={r.id} role={r} data={data} busy={busy} run={run} />
        ))}
        {adding && (
          <RoleEditor
            data={data}
            initial={{ program_key: program.key, name: '', path: 'full', needs_bg_check: false, requirement_keys: [], active: true }}
            onCancel={() => setAdding(false)}
            onSave={(role) => run(async () => { await saveRole(role); setAdding(false); })}
            busy={busy}
          />
        )}
      </div>
    </section>
  );
}

function CoverEditor({ program, profiles, busy, run }: { program: VolunteerProgram; profiles: Profile[]; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const activeCover = (program.cover_ids ?? []).length > 0 && !!program.cover_until && program.cover_until >= todayIso;
  const [ids, setIds] = useState<string[]>(activeCover ? program.cover_ids ?? [] : []);
  const [until, setUntil] = useState(activeCover ? program.cover_until ?? '' : '');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-sparrow-gold/50 p-3 text-sm">
      <div className="min-w-[220px] flex-[1_1_240px]">
        <span className="field-label">Fill-in while the lead is away</span>
        <MultiSelectDropdown options={profiles.map((pr) => ({ value: pr.id, label: pr.full_name }))} selected={ids} onChange={setIds} placeholder="Nobody covering" disabled={busy} />
      </div>
      <div>
        <label className="field-label" htmlFor={`cu-${program.key}`}>Covering until</label>
        <input id={`cu-${program.key}`} type="date" min={todayIso} className="field-input" value={until} onChange={(e) => setUntil(e.target.value)} />
      </div>
      <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => {
          if (ids.length && !until) return setErr('Pick the date the fill-in ends.');
          setErr(null);
          void run(() => setProgramCover(program.key, ids, until || null));
        }}>
        {ids.length ? 'Save fill-in' : 'Clear fill-in'}
      </button>
      <p className="w-full text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        {activeCover ? `Covering until ${new Date(`${program.cover_until}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. ` : ''}
        The fill-in gets everything the lead gets (bells and volunteer chats in Messages, with history) until that date, then it switches back on its own.
      </p>
      {err && <p className="w-full text-priority-p1">{err}</p>}
    </div>
  );
}

function ContactEditor({ program, busy, run }: { program: VolunteerProgram; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const [phone, setPhone] = useState(program.contact_phone ?? '');
  const [email, setEmail] = useState(program.contact_email ?? '');
  const dirty = phone !== (program.contact_phone ?? '') || email !== (program.contact_email ?? '');
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3 text-sm">
      <div className="min-w-0 flex-[1_1_160px]">
        <label className="field-label" htmlFor={`cp-${program.key}`}>Phone volunteers can call or text</label>
        <input id={`cp-${program.key}`} type="tel" className="field-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="min-w-0 flex-[1_1_200px]">
        <label className="field-label" htmlFor={`ce-${program.key}`}>Email volunteers can use</label>
        <input id={`ce-${program.key}`} type="email" className="field-input" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <button type="button" className="btn-primary" disabled={busy || !dirty} onClick={() => void run(() => setProgramContact(program.key, phone, email))}>Save contact</button>
      <p className="w-full text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Shown in the volunteer app under "Your people", with the first volunteer lead's first name. Use a work number or department email, not a personal one, unless that person is OK sharing it.
      </p>
    </div>
  );
}

function RoleRow({ role, data, busy, run }: { role: VolunteerRole; data: VolunteerData; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <RoleEditor data={data} initial={role} busy={busy} onCancel={() => setEditing(false)}
        onSave={(r) => run(async () => { await saveRole(r); setEditing(false); })} />
    );
  }
  const reqLabel = (k: string) => data.requirements.find((q) => q.key === k);
  const paperwork = role.requirement_keys.map(reqLabel).filter((q): q is VolunteerRequirement => !!q && q.handled_by === 'partnerships');
  const steps = role.requirement_keys.map(reqLabel).filter((q): q is VolunteerRequirement => !!q && q.handled_by === 'program');
  return (
    <div className={`flex flex-wrap items-start gap-x-4 gap-y-1 py-3 text-sm ${role.active ? '' : 'opacity-50'}`}>
      <div className="min-w-0 flex-[1_1_180px]">
        <div className="font-semibold">{role.name}{!role.active && ' (not in use)'}</div>
        {role.description && <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{role.description}</div>}
      </div>
      <div className="flex-[1_1_140px] text-xs">{PATH_LABEL[role.path]}</div>
      <div className="flex-[1_1_120px] text-xs">{role.needs_bg_check ? 'Background check' : 'No background check'}</div>
      <div className="flex-[2_1_200px] text-xs">
        <div><span className="text-sparrow-gray dark:text-sparrow-dark-gray">Paperwork:</span> {paperwork.map((q) => q.label).join(', ') || '—'}</div>
        <div><span className="text-sparrow-gray dark:text-sparrow-dark-gray">Program steps:</span> {steps.map((q) => q.label).join(', ') || '—'}</div>
      </div>
      <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setEditing(true)}>Edit</button>
    </div>
  );
}

function RoleEditor({
  data, initial, busy, onSave, onCancel,
}: {
  data: VolunteerData;
  initial: Partial<VolunteerRole> & { program_key: string };
  busy: boolean;
  onSave: (r: Partial<VolunteerRole> & { program_key: string; name: string }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name ?? '');
  const [description, setDescription] = useState(initial.description ?? '');
  const [path, setPath] = useState<RolePath>(initial.path ?? 'full');
  const [bg, setBg] = useState(initial.needs_bg_check ?? false);
  const [keys, setKeys] = useState<string[]>(initial.requirement_keys ?? []);
  const [active, setActive] = useState(initial.active ?? true);
  const [err, setErr] = useState<string | null>(null);
  const paperworkOpts = data.requirements.filter((q) => q.active && q.handled_by === 'partnerships' && q.applies === 'role');
  const stepOpts = data.requirements.filter((q) => q.active && q.handled_by === 'program');
  const paperKeys = keys.filter((k) => paperworkOpts.some((q) => q.key === k));
  const stepKeys = keys.filter((k) => stepOpts.some((q) => q.key === k));

  return (
    <div className="space-y-3 rounded-xl bg-sparrow-mist/70 dark:bg-sparrow-dark-surface2 p-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="field-label field-label-required" htmlFor="re-name">Role name</label>
          <input id="re-name" className={`field-input ${err ? 'field-input-error' : ''}`} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="re-desc">Short description</label>
          <input id="re-desc" className="field-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="re-path">Path</label>
          <select id="re-path" className="field-input" value={path} onChange={(e) => setPath(e.target.value as RolePath)}>
            {(Object.keys(PATH_LABEL) as RolePath[]).map((p) => <option key={p} value={p}>{PATH_LABEL[p]}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 pt-5">
          <input type="checkbox" checked={bg} onChange={(e) => setBg(e.target.checked)} /> Needs a background check (adds consent + check)
        </label>
        <div>
          <span className="field-label">Partnerships paperwork</span>
          <MultiSelectDropdown
            options={paperworkOpts.map((q) => ({ value: q.key, label: q.label }))}
            selected={paperKeys}
            onChange={(next) => setKeys([...next, ...stepKeys])}
            placeholder="None"
          />
        </div>
        <div>
          <span className="field-label">Program's own steps</span>
          <MultiSelectDropdown
            options={stepOpts.map((q) => ({ value: q.key, label: q.label }))}
            selected={stepKeys}
            onChange={(next) => setKeys([...paperKeys, ...next])}
            placeholder="None"
          />
        </div>
      </div>
      {initial.id && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use (uncheck to retire the role; people already in it keep it)
        </label>
      )}
      {err && <p className="text-priority-p1">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy}
          onClick={() => {
            if (!name.trim()) return setErr('A role name is required.');
            onSave({ ...initial, name, description, path, needs_bg_check: bg, requirement_keys: keys, active });
          }}>
          Save role
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function RequirementsCard({ data, busy, run }: { data: VolunteerData; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-serif text-lg font-semibold">Paperwork and steps</h2>
        <button type="button" className="btn-secondary ml-auto" onClick={() => setAdding(true)}>+ New item</button>
      </div>
      <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Add each form's SignWell signing link here so it shows on every volunteer's checklist.
      </p>
      <div className="mt-3 divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
        {adding && (
          <RequirementEditor busy={busy} onCancel={() => setAdding(false)}
            onSave={(r) => run(async () => { await saveRequirement(r); setAdding(false); })} />
        )}
        {data.requirements.map((q) =>
          editingKey === q.key ? (
            <RequirementEditor key={q.key} initial={q} busy={busy} onCancel={() => setEditingKey(null)}
              onSave={(r) => run(async () => { await saveRequirement(r); setEditingKey(null); })} />
          ) : (
            <div key={q.key} className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm ${q.active ? '' : 'opacity-50'}`}>
              <div className="min-w-0 flex-[1_1_200px]">
                <div className="font-medium">{q.label}</div>
                {q.note && <div className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{q.note}</div>}
              </div>
              <div className="flex-[1_1_120px] text-xs">{KIND_LABEL[q.kind]}</div>
              <div className="flex-[1_1_160px] text-xs">{q.kind === 'step' ? 'Program handles' : APPLIES_LABEL[q.applies]}</div>
              <div className="flex-[1_1_120px] text-xs">
                {q.renew_months ? `Redo every ${q.renew_months} months` : q.asks_expiration ? 'Has its own end date' : '—'}
              </div>
              <div className="flex-[0_1_90px] text-xs">{q.link_url ? <a href={q.link_url} target="_blank" rel="noreferrer" className="text-sparrow-green hover:underline">Signing link</a> : ''}</div>
              <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setEditingKey(q.key)}>Edit</button>
            </div>
          ),
        )}
      </div>
    </section>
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
  const [active, setActive] = useState(initial?.active ?? true);
  const [err, setErr] = useState<string | null>(null);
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
              {(Object.keys(APPLIES_LABEL) as RequirementApplies[]).map((k) => <option key={k} value={k}>{APPLIES_LABEL[k]}</option>)}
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
      {initial && (
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use</label>
      )}
      {err && <p className="text-priority-p1">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy}
          onClick={() => {
            if (!label.trim()) return setErr('A name is required.');
            onSave({ ...initial, label, kind, applies, renew_months: renew ? Number(renew) : null, asks_expiration: asksExp, link_url: link, note, active, ...(templateId || (initial && 'signwell_template_id' in initial) ? { signwell_template_id: templateId } : {}) });
          }}>
          Save
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
