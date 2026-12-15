import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addPartnerContact,
  deletePartnerContact,
  fetchPartnerContacts,
  setPrimaryContact,
  updatePartnerContactRow,
  type PartnerContact,
} from '@/lib/partner-contacts';
import { addOrgAddress, addressLine, deleteOrgAddress, fetchOrgAddresses, updateOrgAddress, type OrgAddress } from '@/lib/locations';
import { fetchServicesForPartner, updateDirectoryFields } from '@/lib/resident-services';
import { saveNotesIfUnchanged } from '@/lib/partner-notes';
import { NotesConflict } from '../partnerships/NotesConflict';

/**
 * "Organization info": the organization's Directory record as Resident Services sees it --
 * phone, email, website, addresses, contacts and notes -- with ONE Edit button and ONE Save
 * for all of it (decided 2026-12-08: the Resident Services Coordinator couldn't tell where editing lived, and a single
 * Save means nothing is left half-saved). Removing an address or contact also waits for Save;
 * Cancel undoes everything. Notes are shared with Partnerships, so their save checks nobody
 * else changed them meanwhile (saveNotesIfUnchanged).
 *
 * The parts are stored separately, so Save writes them one after another. If one fails, the
 * box stays open, says what didn't save, and what did save is remembered, so clicking Save
 * again just finishes the rest (nothing is added twice).
 */

export interface OrgInfoPartner {
  id: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  notes: string | null;
  /** "Where it came from": shown (read-only) only when `showSource`. */
  source?: string | null;
}

interface AddressDraft {
  key: string;
  id: string | null;            // null = new, not saved yet
  label: string;
  street: string;
  city: string;
  is_private: boolean;
  removed: boolean;
  orig: string | null;          // what was saved, to tell if it changed
}

interface ContactDraft {
  key: string;
  id: string | null;
  name: string;
  role: string;
  phone: string;
  email: string;
  notes: string;
  removed: boolean;
  orig: string | null;
}

let keySeq = 0;
const newKey = () => `k${++keySeq}`;
const t = (v: string) => v.trim() || null;
const addrSig = (a: Pick<AddressDraft, 'label' | 'street' | 'city' | 'is_private'>) =>
  JSON.stringify([a.label.trim(), a.is_private ? '' : a.street.trim(), a.city.trim(), a.is_private]);
const contactSig = (c: Pick<ContactDraft, 'name' | 'role' | 'phone' | 'email' | 'notes'>) =>
  JSON.stringify([c.name.trim(), c.role.trim(), c.phone.trim(), c.email.trim(), c.notes.trim()]);

function toAddressDraft(a: OrgAddress): AddressDraft {
  const d = { key: newKey(), id: a.id, label: a.label, street: a.street ?? '', city: a.city ?? '', is_private: a.is_private, removed: false, orig: null };
  return { ...d, orig: addrSig(d) };
}
function toContactDraft(c: PartnerContact): ContactDraft {
  const d = { key: newKey(), id: c.id, name: c.name, role: c.role ?? '', phone: c.phone ?? '', email: c.email ?? '', notes: c.notes ?? '', removed: false, orig: null };
  return { ...d, orig: contactSig(d) };
}

export function OrgInfoBox({
  partner,
  title = 'Organization info',
  showSource = false,
  readOnly = false,
  onChanged,
}: {
  partner: OrgInfoPartner;
  title?: string;
  showSource?: boolean;
  /** No Edit button (an archived program). */
  readOnly?: boolean;
  /** After a save, so the panel reloads the record. */
  onChanged: () => void;
}) {
  const [contacts, setContacts] = useState<PartnerContact[]>([]);
  const [addresses, setAddresses] = useState<OrgAddress[]>([]);
  const [addressesOn, setAddressesOn] = useState(true);
  const [contactsOn, setContactsOn] = useState(true);
  const [goToFor, setGoToFor] = useState<Map<string, string[]>>(new Map());

  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [notes, setNotes] = useState('');
  // The notes as they were when Edit was clicked (the conflict check compares against this).
  const [notesFrom, setNotesFrom] = useState<string | null>(null);
  const [fieldsFrom, setFieldsFrom] = useState({ phone: '', email: '', website: '' });
  const [addrDrafts, setAddrDrafts] = useState<AddressDraft[]>([]);
  const [contactDrafts, setContactDrafts] = useState<ContactDraft[]>([]);
  // Which contact gets the star (a draft key).
  const [primaryKey, setPrimaryKey] = useState<string | null>(null);
  const [primaryFrom, setPrimaryFrom] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ theirs: string | null } | null>(null);

  const load = useCallback(async () => {
    const [c, a, services] = await Promise.all([
      fetchPartnerContacts(partner.id),
      fetchOrgAddresses(partner.id),
      fetchServicesForPartner(partner.id),
    ]);
    setContacts(c.contacts);
    setContactsOn(c.available);
    setAddresses(a.addresses);
    setAddressesOn(a.available);
    const map = new Map<string, string[]>();
    for (const s of services) {
      if (s.go_to_contact_id) map.set(s.go_to_contact_id, [...(map.get(s.go_to_contact_id) ?? []), s.name]);
    }
    setGoToFor(map);
  }, [partner.id]);

  // A different organization: leave edit mode and load its lists.
  useEffect(() => { setEditing(false); setConflict(null); setError(null); void load(); }, [load]);

  const startEdit = () => {
    setPhone(partner.phone ?? '');
    setEmail(partner.email ?? '');
    setWebsite(partner.website ?? '');
    setFieldsFrom({ phone: partner.phone ?? '', email: partner.email ?? '', website: partner.website ?? '' });
    setNotes(partner.notes ?? '');
    setNotesFrom(partner.notes);
    setAddrDrafts(addresses.map(toAddressDraft));
    const cds = contacts.map(toContactDraft);
    setContactDrafts(cds);
    const star = cds.find((d) => contacts.find((c) => c.id === d.id)?.is_primary)?.key ?? null;
    setPrimaryKey(star);
    setPrimaryFrom(star);
    setTried(false);
    setError(null);
    setConflict(null);
    setEditing(true);
  };

  const cancel = () => { setEditing(false); setConflict(null); setError(null); void load(); onChanged(); };

  // The star always sits on someone still on the list (the first one, if theirs was removed).
  const liveContacts = contactDrafts.filter((c) => !c.removed);
  const effectivePrimary = liveContacts.some((c) => c.key === primaryKey) ? primaryKey : (liveContacts[0]?.key ?? null);

  const addrProblem = (a: AddressDraft): string | null => {
    if (a.removed) return null;
    if (!a.label.trim()) return 'Say what this address is.';
    if (a.is_private ? !a.city.trim() : !(a.street.trim() || a.city.trim())) return a.is_private ? 'Add the city.' : 'Add the street or the city.';
    return null;
  };
  const contactProblem = (c: ContactDraft): string | null => (!c.removed && !c.name.trim() ? 'Add their name.' : null);
  const problems = useMemo(
    () => addrDrafts.some((a) => addrProblem(a)) || contactDrafts.some((c) => contactProblem(c)),
    [addrDrafts, contactDrafts], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const save = async (forceNotes = false) => {
    setTried(true);
    if (problems) { setError('Fix the highlighted boxes, then click Save.'); return; }
    setBusy(true);
    setError(null);
    // Work on copies; each step that succeeds updates them, so a retry only does what's left.
    let addrs = addrDrafts.map((a) => ({ ...a }));
    let people = contactDrafts.map((c) => ({ ...c }));
    let step = 'notes';
    try {
      // 1. Notes first: if someone else changed them, stop before anything is saved.
      const nextNotes = t(notes);
      if (forceNotes || nextNotes !== (notesFrom?.trim() || null)) {
        const res = await saveNotesIfUnchanged(partner.id, notesFrom, nextNotes, forceNotes);
        if (!res.saved) { setConflict({ theirs: res.theirs }); return; }
        setNotesFrom(nextNotes);
      }
      setConflict(null);

      // 2. Phone, email, website.
      step = 'phone, email and website';
      const patch: Record<string, string | null> = {};
      if (phone.trim() !== fieldsFrom.phone.trim()) patch.phone = t(phone);
      if (email.trim() !== fieldsFrom.email.trim()) patch.email = t(email);
      if (website.trim() !== fieldsFrom.website.trim()) patch.website = t(website);
      await updateDirectoryFields(partner.id, patch);
      setFieldsFrom({ phone, email, website });

      // 3. Addresses.
      step = 'addresses';
      for (const a of addrs) {
        const input = { label: a.label.trim(), street: a.is_private ? '' : a.street.trim(), city: a.city.trim(), is_private: a.is_private };
        if (a.removed) {
          if (a.id) await deleteOrgAddress(a.id);
          a.id = null; a.orig = 'gone';
        } else if (!a.id) {
          const added = await addOrgAddress(partner.id, input);
          a.id = added.id; a.orig = addrSig(a);
        } else if (addrSig(a) !== a.orig) {
          await updateOrgAddress(a.id, input);
          a.orig = addrSig(a);
        }
      }
      addrs = addrs.filter((a) => !(a.removed && a.orig === 'gone'));

      // 4. Contacts, then the star.
      step = 'contacts';
      for (const c of people) {
        const input = { name: c.name.trim(), role: t(c.role), phone: t(c.phone), email: t(c.email), notes: t(c.notes) };
        if (c.removed) {
          if (c.id) await deletePartnerContact(c.id);
          c.id = null; c.orig = 'gone';
        } else if (!c.id) {
          c.id = await addPartnerContact(partner.id, input, false);
          c.orig = contactSig(c);
        } else if (contactSig(c) !== c.orig) {
          await updatePartnerContactRow(c.id, input);
          c.orig = contactSig(c);
        }
      }
      people = people.filter((c) => !(c.removed && c.orig === 'gone'));
      const star = people.find((c) => c.key === effectivePrimary);
      if (star?.id && effectivePrimary !== primaryFrom) {
        await setPrimaryContact(partner.id, star.id);
        setPrimaryFrom(effectivePrimary);
      }

      setEditing(false);
      await load();
      onChanged();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Something went wrong.';
      setError(`Couldn't save the ${step}: ${msg} Anything before that is saved. Click Save to try the rest again.`);
    } finally {
      setAddrDrafts(addrs);
      setContactDrafts(people);
      setBusy(false);
    }
  };

  const label = 'text-xs text-sparrow-gray dark:text-sparrow-dark-gray';
  const valueCls = (v: string | null | undefined) => (v?.trim()
    ? 'min-w-0 select-text whitespace-pre-line [overflow-wrap:anywhere] text-sparrow-ink dark:text-sparrow-dark-ink'
    : 'text-sparrow-gray/60 dark:text-sparrow-dark-gray/60');
  const row = (name: string, v: string | null | undefined) => (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-2 text-sm">
      <span className={label}>{name}</span>
      <span className={valueCls(v)}>{v?.trim() || '—'}</span>
    </div>
  );
  const err = (bad: boolean) => (tried && bad ? ' field-input-error' : '');

  // ── View ──────────────────────────────────────────────────────────
  if (!editing) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-green dark:text-sparrow-dark-green">{title}</p>
          {!readOnly && <button type="button" onClick={startEdit} className="btn-secondary shrink-0 px-3 py-1 text-xs">Edit</button>}
        </div>
        {showSource && row('Where it came from', partner.source)}
        {row('Phone', partner.phone)}
        {row('Email', partner.email)}
        {row('Website', partner.website)}
        {addressesOn && (
          <div className="space-y-1.5">
            <span className={label}>Addresses</span>
            {addresses.length === 0 && <p className="text-sm text-sparrow-gray/60 dark:text-sparrow-dark-gray/60">—</p>}
            {addresses.map((a) => (
              <div key={a.id} className={`rounded-lg px-3 py-2 text-sm ${a.is_private ? 'bg-purple-50 dark:bg-purple-500/10' : 'border border-sparrow-rule dark:border-sparrow-dark-border'}`}>
                <span className="block font-medium">{a.label}</span>
                <span className="block select-text [overflow-wrap:anywhere] text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{addressLine(a)}</span>
              </div>
            ))}
          </div>
        )}
        {contactsOn && (
          <div className="space-y-1.5">
            <span className={label}>Contacts</span>
            {contacts.length === 0 && <p className="text-sm text-sparrow-gray/60 dark:text-sparrow-dark-gray/60">—</p>}
            {contacts.map((c) => (
              <div key={c.id} className="flex items-start gap-2 rounded-xl border border-sparrow-rule/70 dark:border-sparrow-dark-border px-3 py-2 text-sm">
                <span className={`mt-0.5 text-base leading-none ${c.is_primary ? 'text-sparrow-gold' : 'text-sparrow-gray/30'}`} title={c.is_primary ? 'Primary contact' : undefined}>
                  {c.is_primary ? '★' : '☆'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{c.name}{c.role && <span className="font-normal text-sparrow-gray dark:text-sparrow-dark-gray">, {c.role}</span>}</p>
                  <p className="select-text [overflow-wrap:anywhere] text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                    {[c.phone, c.email].filter(Boolean).join(' · ') || 'No phone or email yet'}
                  </p>
                  {c.notes && <p className="[overflow-wrap:anywhere] text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{c.notes}</p>}
                  {goToFor.get(c.id) && <p className="text-xs text-sparrow-green dark:text-sparrow-dark-green">Go-to for: {goToFor.get(c.id)!.join(', ')}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-1">
          <span className={label}>Notes</span>
          <p className={partner.notes?.trim()
            ? 'select-text whitespace-pre-line [overflow-wrap:anywhere] rounded-lg bg-white dark:bg-sparrow-dark-surface px-3 py-2 text-sm'
            : 'text-sm text-sparrow-gray/60 dark:text-sparrow-dark-gray/60'}
          >
            {partner.notes?.trim() || '—'}
          </p>
        </div>
      </div>
    );
  }

  // ── Edit ──────────────────────────────────────────────────────────
  const setAddr = (key: string, patch: Partial<AddressDraft>) => setAddrDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const setContact = (key: string, patch: Partial<ContactDraft>) => setContactDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-green dark:text-sparrow-dark-green">{title} · editing</p>
      {showSource && row('Where it came from', partner.source)}
      <label className="block">
        <span className="field-label">Phone</span>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} className="field-input" placeholder="The organization's main number" />
      </label>
      <label className="block">
        <span className="field-label">Email</span>
        <input value={email} onChange={(e) => setEmail(e.target.value)} className="field-input" />
      </label>
      <label className="block">
        <span className="field-label">Website</span>
        <input value={website} onChange={(e) => setWebsite(e.target.value)} className="field-input" placeholder="e.g. https://…" />
      </label>

      {addressesOn && (
        <div className="space-y-2">
          <span className="field-label">Addresses</span>
          {addrDrafts.map((a) => a.removed ? (
            <div key={a.key} className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-xs">
              <span className="min-w-0 text-sparrow-gray line-through">{a.label || 'Address'}{a.id ? ' · programs that use it lose it' : ''}</span>
              <button type="button" onClick={() => setAddr(a.key, { removed: false })} className="shrink-0 font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline">Undo</button>
            </div>
          ) : (
            <div key={a.key} className="space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-2.5">
              <input value={a.label} onChange={(e) => setAddr(a.key, { label: e.target.value })} className={`field-input mt-0${err(!a.label.trim())}`} placeholder="What is this address? e.g. Corvallis Office" aria-label="What is this address?" />
              {!a.is_private && (
                <input value={a.street} onChange={(e) => setAddr(a.key, { street: e.target.value })} className={`field-input mt-0${err(!!addrProblem(a) && !!a.label.trim())}`} placeholder="Street address" aria-label="Street address" />
              )}
              <input value={a.city} onChange={(e) => setAddr(a.key, { city: e.target.value })} className={`field-input mt-0${err(!!addrProblem(a) && !!a.label.trim())}`} placeholder="City, state and zip code, e.g. Corvallis, OR 97330" aria-label="City, state and zip code" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={a.is_private} onChange={(e) => setAddr(a.key, { is_private: e.target.checked })} className="h-3.5 w-3.5 accent-sparrow-green" />
                  Private location (a shelter): only the city is saved
                </label>
                <button type="button" onClick={() => setAddr(a.key, { removed: true })} className="text-xs text-sparrow-gray hover:text-priority-p1">Remove</button>
              </div>
              {tried && addrProblem(a) && <p className="text-xs text-priority-p1">{addrProblem(a)}</p>}
            </div>
          ))}
          <button
            type="button"
            onClick={() => setAddrDrafts((ds) => [...ds, { key: newKey(), id: null, label: '', street: '', city: '', is_private: false, removed: false, orig: null }])}
            className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline"
          >
            + Add an address
          </button>
        </div>
      )}

      {contactsOn && (
        <div className="space-y-2">
          <span className="field-label">Contacts</span>
          {contactDrafts.map((c) => c.removed ? (
            <div key={c.key} className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-xs">
              <span className="min-w-0 text-sparrow-gray">
                <span className="line-through">{c.name || 'Contact'}</span>
                {c.id && goToFor.get(c.id) && <span className="text-priority-p1"> · clears them as go-to for {goToFor.get(c.id)!.join(', ')}</span>}
              </span>
              <button type="button" onClick={() => setContact(c.key, { removed: false })} className="shrink-0 font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline">Undo</button>
            </div>
          ) : (
            <div key={c.key} className="space-y-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-2.5">
              <div className="grid grid-cols-2 gap-2">
                <input value={c.name} onChange={(e) => setContact(c.key, { name: e.target.value })} className={`field-input mt-0${err(!c.name.trim())}`} placeholder="Name" aria-label="Name" />
                <input value={c.role} onChange={(e) => setContact(c.key, { role: e.target.value })} className="field-input mt-0" placeholder="Role, e.g. Executive Director" aria-label="Role" />
                <input value={c.phone} onChange={(e) => setContact(c.key, { phone: e.target.value })} className="field-input mt-0" placeholder="Their phone" aria-label="Their phone" />
                <input type="email" value={c.email} onChange={(e) => setContact(c.key, { email: e.target.value })} className="field-input mt-0" placeholder="Their email" aria-label="Their email" />
              </div>
              <input value={c.notes} onChange={(e) => setContact(c.key, { notes: e.target.value })} className="field-input mt-0" placeholder="Notes (optional), e.g. best for referral questions" aria-label="Contact notes" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs">
                  <input type="radio" name={`primary-${partner.id}`} checked={effectivePrimary === c.key} onChange={() => setPrimaryKey(c.key)} className="h-3.5 w-3.5 accent-sparrow-green" />
                  ★ Primary contact (the one shown in the Directory)
                </label>
                <button type="button" onClick={() => setContact(c.key, { removed: true })} className="text-xs text-sparrow-gray hover:text-priority-p1">Remove</button>
              </div>
              {tried && contactProblem(c) && <p className="text-xs text-priority-p1">{contactProblem(c)}</p>}
            </div>
          ))}
          <button
            type="button"
            onClick={() => setContactDrafts((ds) => [...ds, { key: newKey(), id: null, name: '', role: '', phone: '', email: '', notes: '', removed: false, orig: null }])}
            className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline"
          >
            + Add a contact
          </button>
        </div>
      )}

      <label className="block">
        <span className="field-label">Notes</span>
        <textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!!conflict} className="field-input" />
        <span className="mt-0.5 block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Shared with Partnerships: this is the Directory record's notes.</span>
      </label>
      {conflict && (
        <NotesConflict
          theirs={conflict.theirs}
          mine={notes}
          busy={busy}
          onKeepTheirs={() => { setNotes(conflict.theirs ?? ''); setNotesFrom(conflict.theirs); setConflict(null); }}
          onUseMine={() => void save(true)}
          onCombine={() => {
            setNotes([conflict.theirs?.trim(), notes.trim()].filter(Boolean).join('\n\n'));
            setNotesFrom(conflict.theirs);
            setConflict(null);
          }}
        />
      )}

      {error && <p className="text-xs text-priority-p1">{error}</p>}
      {!conflict && (
        <div className="flex justify-end gap-2 border-t border-sparrow-rule/70 dark:border-sparrow-dark-border pt-3">
          <button type="button" onClick={cancel} disabled={busy} className="btn-secondary px-3 py-1.5 text-sm">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={busy} className="btn-primary px-4 py-1.5 text-sm">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    </div>
  );
}
