import { useCallback, useEffect, useState } from 'react';
import type { Family } from '@/lib/lcp-types';
import {
  DONE_STATUSES,
  LIVE_STATUSES,
  currentIntakeDoc,
  fetchFamilyIntakeDocuments,
  fetchIntakePackets,
  markIntakeSignedWithBackup,
  openSigningPage,
  sendIntakeForms,
  type IntakeDocument,
  type IntakePacket,
} from '@/lib/lcpIntake';

// "Intake forms" at the top of a family's Forms & Consent tab.
// Flow (design 2026-11-30, mockup artifact AGRMYifEPcWWm9ysR4iTNu):
//   Send intake forms… -> confirm name/email -> SignWell creates the packets
//   -> participant signs (her email, her portal Home, or "Sign in person" here)
//   -> countersigner signs from the role inbox -> SignWell's webhook marks it done.
// Nothing here marks a packet signed except the explicit backup-link button.

// The Drive folder where signed LCP participant files are filed by name
// (the Operations Manager moves them there from the SignWell inbox). One link for every
// family -- nothing to set per document. Access is granted in Drive itself.
// Empty = button hidden.
const SIGNED_FORMS_FOLDER_URL = 'https://drive.google.com/drive/folders/1DCzsxFoqtjujqaN5uPF_Y8H6okkDjTIz';

export function SignedFormsFolderLink() {
  if (!SIGNED_FORMS_FOLDER_URL) return null;
  return (
    <a className="btn-secondary mb-6 inline-flex" href={SIGNED_FORMS_FOLDER_URL} target="_blank" rel="noreferrer">
      Open signed forms in Google Drive
    </a>
  );
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function StatusChip({ doc }: { doc: IntakeDocument | null }) {
  const base = 'inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold';
  if (!doc || !LIVE_STATUSES.includes(doc.status)) {
    return <span className={`${base} bg-sparrow-mist text-sparrow-gray dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-gray`}>Not sent</span>;
  }
  if (doc.status === 'sending') return <span className={`${base} bg-sparrow-mist text-sparrow-gray dark:bg-sparrow-dark-surface2 dark:text-sparrow-dark-gray`}>Sending…</span>;
  if (doc.status === 'waiting_participant') return <span className={`${base} bg-sparrow-cream text-sparrow-ink dark:bg-sparrow-gold/15 dark:text-sparrow-dark-ink`}>Waiting on participant</span>;
  if (doc.status === 'waiting_countersigner') return <span className={`${base} bg-priority-p3/10 text-priority-p3`}>Waiting on LCP staff to sign</span>;
  return (
    <span className={`${base} bg-sparrow-sage text-sparrow-green dark:bg-sparrow-green/15 dark:text-sparrow-dark-green`}>
      Signed ✓ {fmtDate(doc.completed_at)}{doc.status === 'signed_backup' ? ' (backup link)' : ''}
    </span>
  );
}

export function IntakeFormsSection({ family, participantName }: { family: Family; participantName: string }) {
  const [packets, setPackets] = useState<IntakePacket[]>([]);
  const [docs, setDocs] = useState<IntakeDocument[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  // Per packet: the day she signed with the backup link (defaults to today).
  const [signedOn, setSignedOn] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [p, d] = await Promise.all([fetchIntakePackets(), fetchFamilyIntakeDocuments(family.id)]);
    setPackets(p.filter((x) => x.active));
    setDocs(d);
    setLoaded(true);
  }, [family.id]);

  useEffect(() => { void load(); }, [load]);

  // Coming back from a SignWell tab: pick up whatever SignWell has reported since.
  useEffect(() => {
    const onFocus = () => { void load(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  if (!loaded) return null;
  if (packets.length === 0) {
    // 0238 not applied yet, or no packets configured.
    return null;
  }

  const rows = packets.map((p) => ({ packet: p, doc: currentIntakeDoc(docs, p.key) }));
  const unsent = rows.filter((r) => !r.doc || !LIVE_STATUSES.includes(r.doc.status) || r.doc.test_mode);
  const allDone = rows.every((r) => r.doc && DONE_STATUSES.includes(r.doc.status) && !r.doc.test_mode);
  const anyTest = rows.some((r) => r.doc?.test_mode);
  // Who signs for Sparrow isn't named on screen (it varies, and names go
  // stale) -- staff just see "LCP staff".
  const staffSigns = packets.some((p) => p.countersigner_label);
  const email = family.login_email?.trim() ?? '';

  async function doSend() {
    setSending(true);
    setSendError(null);
    setNotice(null);
    try {
      const { results, testMode } = await sendIntakeForms(family.id, unsent.map((r) => r.packet.key));
      const failed = results.filter((r) => !r.ok && !r.alreadySent);
      if (failed.length > 0) {
        setSendError(failed.map((f) => `${f.label}: ${f.error}`).join(' '));
      } else {
        setNotice(`${testMode ? 'TEST MODE: ' : ''}Sent. ${participantName} can sign from her portal or from her email.`);
      }
      setConfirming(false);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Something went wrong.');
      setConfirming(false);
    } finally {
      setSending(false);
      void load();
    }
  }

  async function signInPerson(doc: IntakeDocument) {
    setBusyKey(doc.id);
    setRowError((m) => ({ ...m, [doc.id]: '' }));
    try {
      await openSigningPage(doc.id);
    } catch (e) {
      setRowError((m) => ({ ...m, [doc.id]: e instanceof Error ? e.message : 'Could not open the form.' }));
    } finally {
      setBusyKey(null);
    }
  }

  async function backupSigned(packetKey: string) {
    const date = signedOn[packetKey] ?? localToday();
    if (!date) return;
    setBusyKey(packetKey);
    try {
      await markIntakeSignedWithBackup(family.id, packetKey, date);
      await load();
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Could not save that.');
    } finally {
      setBusyKey(null);
    }
  }

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice('Link copied.'); } catch { setNotice(text); }
  }

  return (
    <section className="mb-6 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-serif text-lg font-semibold">Intake forms</h3>
        {anyTest && (
          <span className="rounded-full bg-sparrow-gold/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-sparrow-gold">Test mode</span>
        )}
      </div>

      {/* Send / confirm */}
      {!allDone && unsent.length > 0 && !confirming && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sparrow-rule p-3 dark:border-sparrow-dark-border">
          <p className="min-w-0 flex-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            {unsent.length === packets.length
              ? `The intake packets go to ${participantName}'s email and the Home screen of her portal.`
              : `${unsent.map((r) => r.packet.label).join(' and ')} still needs to be sent.`}
            {staffSigns && ' LCP staff sign after she does.'}
          </p>
          <button className="btn-primary" onClick={() => { setConfirming(true); setSendError(null); }} disabled={sending}>
            Send intake forms…
          </button>
        </div>
      )}

      {confirming && (
        <div className="space-y-3 rounded-xl border-2 border-sparrow-green bg-sparrow-sage p-4 dark:bg-sparrow-green/10" role="group" aria-label="Confirm sending">
          <p className="font-semibold">Send intake forms to {participantName}?</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-sparrow-gray dark:text-sparrow-dark-gray">Name</dt><dd className="font-semibold">{participantName}</dd>
            <dt className="text-sparrow-gray dark:text-sparrow-dark-gray">Email</dt><dd className="break-all font-semibold">{email || '— none on file —'}</dd>
            {staffSigns && (<><dt className="text-sparrow-gray dark:text-sparrow-dark-gray">Then</dt><dd className="font-semibold">LCP staff sign</dd></>)}
          </dl>
          <ul className="list-disc pl-5 text-sm">{unsent.map((r) => <li key={r.packet.key}>{r.packet.label}</li>)}</ul>
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            This is the email {participantName} logs into the portal with. If it's wrong, cancel and ask an admin to fix it first.
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => void doSend()} disabled={sending || !email}>
              {sending ? 'Sending…' : `Send to ${participantName.split(' ')[0]}`}
            </button>
            <button className="btn-secondary" onClick={() => setConfirming(false)} disabled={sending}>Cancel</button>
          </div>
        </div>
      )}

      {sendError && (
        <div className="rounded-xl bg-priority-p1/10 p-3 text-sm" role="alert">
          <p><b className="text-priority-p1">Not everything was sent.</b> {sendError}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => { setSendError(null); setConfirming(true); }}>Try again</button>
            <button className="btn-secondary" onClick={() => setBackupOpen(true)}>Use the backup links</button>
          </div>
        </div>
      )}
      {notice && <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray" role="status">{notice}</p>}

      {/* One row per packet */}
      {rows.map(({ packet, doc }) => (
        <div key={packet.key} className="space-y-2 rounded-xl border border-sparrow-rule p-3 dark:border-sparrow-dark-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{packet.label}</p>
              {packet.description && <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{packet.description}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip doc={doc} />
              {doc?.status === 'waiting_participant' && (
                <button className="btn-secondary !px-3 !py-1 text-xs" onClick={() => void signInPerson(doc)} disabled={busyKey === doc.id}>
                  {busyKey === doc.id ? 'Opening…' : 'Sign in person'}
                </button>
              )}
            </div>
          </div>
          {doc?.status === 'waiting_participant' && (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Sent {fmtDate(doc.sent_at)}. "Sign in person" opens her SignWell form in a new tab on this computer.
            </p>
          )}
          {doc?.status === 'waiting_countersigner' && (
            <p className="rounded-lg bg-priority-p3/10 px-3 py-2 text-xs">
              {participantName.split(' ')[0]} is done. Waiting on LCP staff to sign. Look for the email from "Sparrow Systems via SignWell."
            </p>
          )}
          {doc && (doc.status === 'failed' || doc.status === 'declined' || doc.status === 'canceled') && doc.last_error && (
            <p className="text-xs text-priority-p1">{doc.last_error}</p>
          )}
          {doc && rowError[doc.id] && <p className="text-xs text-priority-p1">{rowError[doc.id]}</p>}
        </div>
      ))}

      {allDone && (
        <p className="text-sm text-sparrow-green dark:text-sparrow-dark-green">
          <b>Intake complete.</b> Both signed packets are saved to Agreements &amp; Legal.
        </p>
      )}

      {/* Backup: Template Links */}
      {!allDone && (
        <details className="rounded-xl border border-dashed border-sparrow-rule p-3 dark:border-sparrow-dark-border" open={backupOpen} onToggle={(e) => setBackupOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer text-sm font-semibold text-sparrow-gray dark:text-sparrow-dark-gray">Backup: if sending isn't working</summary>
          <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Open these on this computer with {participantName.split(' ')[0]}, or text them to her. She types her own name and email.
            Afterward, set the day she signed and tap "Mark as signed."
          </p>
          <div className="mt-2 space-y-2">
            {rows.map(({ packet, doc }) => {
              const done = doc && DONE_STATUSES.includes(doc.status) && !doc.test_mode;
              return (
                <div key={packet.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sparrow-mist px-3 py-2 dark:bg-sparrow-dark-surface2">
                  <span className="min-w-0 text-sm font-semibold">{packet.label}</span>
                  {packet.backup_link_url ? (
                    <span className="flex flex-wrap gap-2">
                      <a className="btn-secondary !px-3 !py-1 text-xs" href={packet.backup_link_url} target="_blank" rel="noreferrer">Open</a>
                      <button className="btn-secondary !px-3 !py-1 text-xs" onClick={() => void copy(packet.backup_link_url!)}>Copy link</button>
                      {!done && (
                        <span className="flex flex-wrap items-center gap-2">
                          <label className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray" htmlFor={`signed-on-${packet.key}`}>Signed on</label>
                          <input
                            id={`signed-on-${packet.key}`}
                            type="date"
                            max={localToday()}
                            value={signedOn[packet.key] ?? localToday()}
                            onChange={(e) => setSignedOn((m) => ({ ...m, [packet.key]: e.target.value }))}
                            className="rounded-lg border border-sparrow-rule bg-white px-2 py-1 text-xs dark:border-sparrow-dark-border dark:bg-sparrow-dark-surface"
                          />
                          <button
                            className="btn-primary !px-3 !py-1 text-xs"
                            onClick={() => void backupSigned(packet.key)}
                            disabled={busyKey === packet.key || !(signedOn[packet.key] ?? localToday())}
                          >
                            {busyKey === packet.key ? 'Saving…' : 'Mark as signed'}
                          </button>
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">No backup link set. An admin adds it in Staff Admin → LCP Portal.</span>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </section>
  );
}
