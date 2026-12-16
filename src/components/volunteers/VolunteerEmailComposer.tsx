// Edit-then-send for the four volunteer emails. Every line can be changed;
// the right side shows roughly how it will look. Sending also does the matching
// step (start paperwork / mark "You're all set" sent / close out the role).
import { useMemo, useState } from 'react';
import { localDate } from '@/lib/date';
import {
  closeoutDraft,
  clearedDraft,
  programEmailName,
  sendVolunteerDraft,
  thanksDraft,
  welcomeDraft,
  type EmailDraft,
  type VolunteerEmailKind,
} from '@/lib/volunteer-emails';
import {
  closeOut,
  isItemDone,
  programLabel,
  saveItem,
  setVolunteerStatus,
  type VolunteerAssignment,
  type VolunteerData,
} from '@/lib/volunteers';
import { supabase } from '@/lib/supabase';

const TITLE: Record<VolunteerEmailKind, string> = {
  welcome: 'Email welcome + forms',
  cleared: 'Email "You\'re all set"',
  closeout: 'Email kind close-out',
  thanks: 'Email thank-you',
};

const AFTER: Record<VolunteerEmailKind, string> = {
  welcome: 'Sending also moves them to General paperwork on the Coming in board and marks these forms as sent.',
  cleared: 'Sending marks the "You\'re all set" email as done for this role.',
  closeout: 'Sending also closes out this request on their record.',
  thanks: 'Sending also closes out this role on their record.',
};

export function VolunteerEmailComposer({
  kind,
  partnerId,
  assignment,
  data,
  currentUserId,
  onClose,
  onSent,
}: {
  kind: VolunteerEmailKind;
  partnerId: string;
  assignment?: VolunteerAssignment | null;
  data: VolunteerData;
  currentUserId: string;
  onClose: () => void;
  onSent: () => Promise<void> | void;
}) {
  const person = data.people.find((p) => p.partner_id === partnerId);
  const name = person?.partner?.name ?? 'Volunteer';
  const firstName = name.split(' ')[0];
  const role = data.roles.find((r) => r.id === assignment?.role_id);
  const progKey = assignment?.program_key ?? '';
  const progLabel = programLabel(data.programs, progKey);

  // Forms still to sign (for the welcome email).
  const forms = useMemo(() => data.requirements
    .filter((r) => r.active && r.handled_by === 'partnerships' && r.applies === 'everyone' && r.kind === 'form')
    .filter((r) => !isItemDone(data.items.find((i) => i.partner_id === partnerId && i.requirement_key === r.key)))
    .map((r) => ({ key: r.key, label: r.label, url: r.link_url })), [data, partnerId]);

  // Other open roles (for the close-out email).
  const roleChoices = useMemo(() => data.roles
    .filter((r) => r.active && r.id !== assignment?.role_id)
    .map((r) => ({ id: r.id, text: `${r.name} with ${programEmailName(r.program_key, programLabel(data.programs, r.program_key))}` })),
  [data, assignment]);
  const [pickedRoles, setPickedRoles] = useState<string[]>([]);

  const [draft, setDraft] = useState<EmailDraft>(() => {
    if (kind === 'welcome') return welcomeDraft(firstName, forms.map(({ label, url }) => ({ label, url })));
    if (kind === 'cleared') return clearedDraft(firstName, role?.name ?? 'volunteer', progKey, progLabel, person?.partner?.email);
    if (kind === 'closeout') return closeoutDraft(firstName, []);
    return thanksDraft(firstName, role?.name ?? 'volunteer', progKey, progLabel);
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function togglePickedRole(id: string, on: boolean) {
    const next = on ? [...pickedRoles, id] : pickedRoles.filter((x) => x !== id);
    setPickedRoles(next);
    const texts = roleChoices.filter((r) => next.includes(r.id)).map((r) => r.text);
    const fresh = closeoutDraft(firstName, texts);
    // Keep anything they already typed in the main paragraphs; refresh only the roles parts.
    setDraft((d) => ({ ...d, box: fresh.box, outro: fresh.outro }));
  }

  const setPara = (part: 'intro' | 'outro', i: number, v: string) =>
    setDraft((d) => ({ ...d, [part]: d[part].map((p, j) => (j === i ? v : p)) }));
  const setBoxLine = (field: 'lines' | 'bullets', i: number, v: string) =>
    setDraft((d) => (d.box ? { ...d, box: { ...d.box, [field]: (d.box[field] ?? []).map((p, j) => (j === i ? v : p)) } } : d));

  const missingLinks = kind === 'welcome' ? forms.filter((f) => !f.url) : [];

  async function send() {
    if (!person?.partner?.email) return setErr('Add their email address in the Directory first.');
    if (!draft.subject.trim()) return setErr('The email needs a subject.');
    setBusy(true);
    setErr(null);
    try {
      await sendVolunteerDraft(partnerId, draft);
      // The matching step. A failure here doesn't undo the email; say so.
      try {
        if (kind === 'welcome') {
          if (person.status === 'inquiry') await setVolunteerStatus(partnerId, 'paperwork', 'Started the general paperwork (welcome email)', currentUserId);
          for (const f of forms) {
            const item = data.items.find((i) => i.partner_id === partnerId && i.requirement_key === f.key);
            if (!item?.sent_on && f.url) await saveItem({ partnerId, key: f.key, sentOn: localDate(), note: item?.note ?? null });
          }
        } else if (kind === 'cleared' && assignment) {
          await supabase.from('volunteer_assignments').update({ cleared_emailed_at: new Date().toISOString() }).eq('id', assignment.id);
        } else if ((kind === 'closeout' || kind === 'thanks') && assignment) {
          await closeOut(assignment.id, kind === 'closeout' ? 'Kind close-out emailed' : 'Thank-you emailed');
        }
      } catch (e) {
        setErr(`The email was sent, but the next step didn't save (${e instanceof Error ? e.message : 'unknown'}). Do it by hand on their record.`);
        setBusy(false);
        await onSent();
        return;
      }
      await onSent();
      onClose();
    } catch (e) {
      setErr(`It didn't send: ${e instanceof Error ? e.message : 'something went wrong'}.`);
      setBusy(false);
    }
  }

  const area = 'field-input !mt-0 resize-y leading-relaxed';

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-sparrow-ink/40 px-3 py-8" onClick={onClose}>
      <div className="w-full max-w-5xl rounded-2xl bg-white dark:bg-sparrow-dark-surface shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={TITLE[kind]}>
        <div className="flex items-center justify-between border-b border-sparrow-rule dark:border-sparrow-dark-border px-5 py-3.5">
          <h2 className="font-serif text-lg font-semibold">{TITLE[kind]}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full text-xl text-sparrow-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2">×</button>
        </div>
        <div className="grid gap-5 p-5 lg:grid-cols-2">
          {/* Edit */}
          <div className="space-y-3 text-sm">
            <div><span className="text-sparrow-gray dark:text-sparrow-dark-gray">To:</span> {name} {person?.partner?.email ? `<${person.partner.email}>` : <span className="text-priority-p1">(no email on file)</span>}</div>
            <div>
              <label className="field-label" htmlFor="ve-subject">Subject</label>
              <input id="ve-subject" className="field-input" value={draft.subject} onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))} />
            </div>
            <div>
              <label className="field-label" htmlFor="ve-heading">Big heading</label>
              <input id="ve-heading" className="field-input" value={draft.heading} onChange={(e) => setDraft((d) => ({ ...d, heading: e.target.value }))} />
            </div>
            <div>
              <label className="field-label" htmlFor="ve-note">Personal note (optional, shows right after the greeting)</label>
              <textarea id="ve-note" rows={2} className="field-input" value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <span className="field-label">Message</span>
              <input aria-label="Greeting" className="field-input !mt-0" value={draft.greeting} onChange={(e) => setDraft((d) => ({ ...d, greeting: e.target.value }))} />
              {draft.intro.map((p, i) => (
                <textarea key={`i${i}`} aria-label={`Paragraph ${i + 1}`} rows={Math.max(2, Math.ceil(p.length / 70))} className={area} value={p} onChange={(e) => setPara('intro', i, e.target.value)} />
              ))}
              {draft.box && (
                <div className="space-y-2 rounded-xl bg-sparrow-sage/70 dark:bg-sparrow-dark-surface2 p-3">
                  {draft.box.label && <span className="field-label">{draft.box.label}</span>}
                  {(draft.box.lines ?? []).map((l, i) => (
                    <textarea key={`l${i}`} aria-label={`Box line ${i + 1}`} rows={Math.max(2, Math.ceil(l.length / 70))} className={area} value={l} onChange={(e) => setBoxLine('lines', i, e.target.value)} />
                  ))}
                  {(draft.box.bullets ?? []).map((l, i) => (
                    <input key={`b${i}`} aria-label={`Role ${i + 1}`} className="field-input !mt-0" value={l} onChange={(e) => setBoxLine('bullets', i, e.target.value)} />
                  ))}
                  {(draft.box.items ?? []).map((it) => (
                    <div key={it.label} className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-sparrow-dark-surface px-3 py-2">
                      <span>{it.label}</span>
                      <span className={`text-xs ${it.url ? 'text-sparrow-green' : 'text-priority-p1'}`}>{it.url ? 'Sign button' : 'No signing link yet'}</span>
                    </div>
                  ))}
                </div>
              )}
              {draft.outro.map((p, i) => (
                <textarea key={`o${i}`} aria-label={`Closing paragraph ${i + 1}`} rows={Math.max(2, Math.ceil(p.length / 70))} className={area} value={p} onChange={(e) => setPara('outro', i, e.target.value)} />
              ))}
            </div>
            {kind === 'closeout' && roleChoices.length > 0 && (
              <fieldset className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
                <legend className="field-label px-1">Suggest other open roles (optional)</legend>
                <div className="grid gap-x-3 sm:grid-cols-2">
                  {roleChoices.map((r) => (
                    <label key={r.id} className="flex min-h-[32px] items-center gap-2">
                      <input type="checkbox" checked={pickedRoles.includes(r.id)} onChange={(e) => togglePickedRole(r.id, e.target.checked)} />
                      {r.text}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {missingLinks.length > 0 && (
              <p className="rounded-lg bg-sparrow-cream dark:bg-sparrow-dark-surface2 p-2 text-xs">
                {missingLinks.map((m) => m.label).join(', ')} {missingLinks.length === 1 ? "doesn't" : "don't"} have a SignWell link yet. Add it on Setup › Volunteer Forms, or the email will say "Link coming."
              </p>
            )}
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              "The Sparrow Monthly" becomes a link to the newsletter sign-up. Your Gmail signature is added at the end. {AFTER[kind]}
            </p>
            {err && <p className="rounded-lg bg-red-50 dark:bg-red-950/30 p-2 text-priority-p1">{err}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary flex-1" disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Send from my Gmail'}</button>
              <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            </div>
          </div>
          {/* Preview */}
          <div className="rounded-xl bg-[#F5F5F5] p-3">
            <div className="rounded-lg bg-white px-6 py-7 text-[14px] leading-relaxed text-[#1A1A1A]" style={{ fontFamily: "-apple-system, 'Segoe UI', Arial, sans-serif" }}>
              <div className="mb-5 flex items-center gap-2">
                <img src="/brand/logo-primary-circle-green.png" alt="" className="h-7 w-7" />
                <span className="font-semibold text-[#1E4D30]" style={{ fontFamily: 'Georgia, serif' }}>Sparrow</span>
              </div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#767676]">{draft.eyebrow}</p>
              <p className="mb-4 text-[22px] font-semibold leading-tight text-[#1E4D30]" style={{ fontFamily: 'Georgia, serif' }}>{draft.heading}</p>
              <p className="mb-3">{draft.greeting}</p>
              {draft.note.trim() && (
                <div className="mb-4 border-l-[3px] border-[#F0A500] pl-3 italic">“{draft.note.trim()}”</div>
              )}
              {draft.intro.filter((p) => p.trim()).map((p, i) => <p key={i} className="mb-3 whitespace-pre-line">{p}</p>)}
              {draft.box && (
                <div className="mb-4 rounded-xl bg-[#E8F2EC] px-4 py-3.5">
                  {draft.box.label && <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#767676]">{draft.box.label}</p>}
                  {(draft.box.lines ?? []).filter((l) => l.trim()).map((l, i) => <p key={i} className="mb-2 whitespace-pre-line">{l}</p>)}
                  {(draft.box.bullets ?? []).length > 0 && (
                    <ul className="mb-2 list-disc pl-5">{(draft.box.bullets ?? []).map((b, i) => <li key={i}>{b}</li>)}</ul>
                  )}
                  {(draft.box.items ?? []).map((it) => (
                    <div key={it.label} className="flex items-center justify-between border-b border-[#CFE0D5] py-2 last:border-0">
                      <span>{it.label}</span>
                      {it.url ? <span className="rounded-md bg-[#1E4D30] px-3 py-1.5 text-xs font-semibold text-white">Sign</span> : <span className="text-xs text-[#767676]">Link coming</span>}
                    </div>
                  ))}
                  {draft.box.button && <span className="mt-1 inline-block rounded-md bg-[#1E4D30] px-3.5 py-2 text-xs font-semibold text-white">{draft.box.button.label}</span>}
                </div>
              )}
              {draft.outro.filter((p) => p.trim()).map((p, i) => <p key={i} className="mb-3 whitespace-pre-line">{p}</p>)}
              <hr className="my-4 border-[#D8D8D8]" />
              <p className="text-xs text-[#767676]">Your Gmail signature</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
