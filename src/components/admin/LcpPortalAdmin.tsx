import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import {
  fetchIntakePackets,
  fetchPortalSections,
  setPortalSectionVisible,
  updateIntakePacket,
  type IntakePacket,
  type PortalSection,
} from '@/lib/lcpIntake';

// Admin-only settings for the LCP participant portal (migration 0238):
// 1. What participants can see -- one switch per portal section. Turning one
//    on shows it to every participant at once; it never depends on a family's
//    status. Curriculum + weekly encouragement start hidden until an admin
//    decides the content is accurate.
// 2. Intake packets -- which SignWell template each packet sends, its backup
//    Template Link, and the countersigner (a role + role email, never a person).

export function LcpPortalAdmin() {
  const { profile } = useAuth();
  const [sections, setSections] = useState<PortalSection[]>([]);
  const [packets, setPackets] = useState<IntakePacket[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([fetchPortalSections(), fetchIntakePackets()]);
    setSections(s);
    setPackets(p);
    setLoaded(true);
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (!loaded) return <p className="text-sm text-sparrow-gray">Loading…</p>;
  if (sections.length === 0 && packets.length === 0) {
    return (
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
        These settings appear once migration 0238 has been run.
      </p>
    );
  }

  async function toggle(sec: PortalSection) {
    setError(null);
    try {
      await setPortalSectionVisible(sec.key, !sec.visible, profile?.id ?? '');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  return (
    <div className="space-y-8">
      {error && <p className="rounded-lg bg-priority-p1/10 px-3 py-2 text-sm text-priority-p1">{error}</p>}

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">What participants can see</h2>
          <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            Turning a section on shows it to every LifeChange participant at once. Messages and intake forms always show.
          </p>
        </div>
        <div className="space-y-2">
          {sections.map((sec) => (
            <div key={sec.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sparrow-rule bg-white p-3 dark:border-sparrow-dark-border dark:bg-sparrow-dark-surface">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{sec.label}</p>
                {sec.description && <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{sec.description}</p>}
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium" htmlFor={`sec-${sec.key}`}>
                <input
                  id={`sec-${sec.key}`}
                  type="checkbox"
                  className="h-4 w-4 accent-sparrow-green"
                  checked={sec.visible}
                  onChange={() => void toggle(sec)}
                />
                {sec.visible ? 'Shown to participants' : 'Hidden'}
              </label>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Intake packets (SignWell)</h2>
          <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            The template ID is the long code in the SignWell template builder's address
            (signwell.com/app/template_builder/<b>this-part</b>). The backup link is the template's Template Link.
            Signer names in SignWell must be exactly "Participant" and the countersigner role below.
          </p>
        </div>
        {packets.map((p) => (
          <PacketEditor key={p.key} packet={p} userId={profile?.id ?? ''} onSaved={load} />
        ))}
      </section>
    </div>
  );
}

function PacketEditor({ packet, userId, onSaved }: { packet: IntakePacket; userId: string; onSaved: () => Promise<void> }) {
  const [templateId, setTemplateId] = useState(packet.signwell_template_id ?? '');
  const [backup, setBackup] = useState(packet.backup_link_url ?? '');
  const [csLabel, setCsLabel] = useState(packet.countersigner_label ?? '');
  const [csEmail, setCsEmail] = useState(packet.countersigner_email ?? '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const dirty =
    templateId !== (packet.signwell_template_id ?? '') ||
    backup !== (packet.backup_link_url ?? '') ||
    csLabel !== (packet.countersigner_label ?? '') ||
    csEmail !== (packet.countersigner_email ?? '');

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      // Accept a pasted builder URL as well as the bare ID.
      const id = templateId.trim().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? templateId.trim();
      await updateIntakePacket(packet.key, {
        signwell_template_id: id || null,
        backup_link_url: backup.trim() || null,
        countersigner_label: csLabel.trim() || null,
        countersigner_email: csEmail.trim() || null,
      }, userId);
      setTemplateId(id);
      setMsg('Saved.');
      await onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-sparrow-rule bg-white p-4 dark:border-sparrow-dark-border dark:bg-sparrow-dark-surface">
      <div>
        <p className="font-semibold">{packet.label}</p>
        {packet.description && <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{packet.description}</p>}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0" htmlFor={`tpl-${packet.key}`}>
          <span className="field-label">SignWell template ID</span>
          <input id={`tpl-${packet.key}`} className="field-input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="Paste the ID or the builder URL" />
        </label>
        <label className="block min-w-0" htmlFor={`bk-${packet.key}`}>
          <span className="field-label">Backup Template Link</span>
          <input id={`bk-${packet.key}`} className="field-input" value={backup} onChange={(e) => setBackup(e.target.value)} placeholder="https://www.signwell.com/new_doc/…" />
        </label>
        <label className="block min-w-0" htmlFor={`csl-${packet.key}`}>
          <span className="field-label">Countersigner role (blank = participant only)</span>
          <input id={`csl-${packet.key}`} className="field-input" value={csLabel} onChange={(e) => setCsLabel(e.target.value)} placeholder="LifeChange Director" />
        </label>
        <label className="block min-w-0" htmlFor={`cse-${packet.key}`}>
          <span className="field-label">Countersigner role email</span>
          <input id={`cse-${packet.key}`} className="field-input" type="email" value={csEmail} onChange={(e) => setCsEmail(e.target.value)} />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={() => void save()} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save'}</button>
        {msg && <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{msg}</span>}
      </div>
    </div>
  );
}
