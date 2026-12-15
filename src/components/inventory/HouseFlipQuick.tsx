// Quick Flip + follow-ups for LCP house flips (migration 0244, 2026-12-02).
//
// Built after the first real flip (Rest Haven RV) was done on a phone, hours
// before move-in, and the guided flow got bypassed: it forced answers nobody
// on site could know. Rules here:
//   - Nothing on site blocks the next thing. Unknowns become follow-ups.
//   - Only an item's name is required; everything else can be filled in later.
//   - Every tap saves immediately (spotty cell signal at the houses).

import { useEffect, useRef, useState } from 'react';
import {
  setCheckAnswer,
  resolveCheck,
  addFlipNewItem,
  updateFlipNewItem,
  deleteFlipNewItem,
  type FlipNewItemFields,
} from '@/lib/inventory';
import {
  BATCH_CATEGORIES,
  isOpenQuestion,
  missingNewItemDetails,
  type InvFlipItemCheck, type InvFlipNewItem, type InvSubLocation, type InvLocation,
} from '@/lib/inventory-types';
import { useRequiredFields } from '@/hooks/useRequiredFields';

const inputCls =
  'w-full rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface px-3 py-2.5 text-sm focus:outline-none focus:border-sparrow-green dark:focus:border-sparrow-dark-green';
const inputErrCls =
  'w-full rounded-lg border border-priority-p1 bg-white dark:bg-sparrow-dark-surface px-3 py-2.5 text-sm focus:outline-none focus:border-priority-p1';
const cardCls =
  'rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface';
const sectionHeadCls =
  'border-b border-sparrow-rule dark:border-sparrow-dark-border px-4 py-2 bg-sparrow-mist dark:bg-sparrow-dark-surface2';
const primaryBtn =
  'w-full rounded-lg bg-sparrow-green px-4 py-3 text-sm font-medium text-white hover:bg-sparrow-green/90 transition disabled:opacity-50';

// ── Item form (add + edit) ────────────────────────────────────────────────

/**
 * Add or edit one item. Only the name is required — anything you don't know
 * yet stays blank and shows up later as "needs details". In add mode the form
 * stays open after Add (cleared, cursor back in the name box) so you can log
 * a room's worth of things quickly.
 */
export function FlipItemForm({
  flipId,
  subLocs,
  initial,
  onSaved,
  onClose,
}: {
  flipId: string;
  subLocs: InvSubLocation[];
  /** Present = editing this item. */
  initial?: InvFlipNewItem;
  onSaved: (item: InvFlipNewItem, wasEdit: boolean) => void;
  onClose: () => void;
}) {
  const editing = !!initial;
  const [isBatch,   setIsBatch]   = useState(initial?.is_batch ?? false);
  const [batchCat,  setBatchCat]  = useState(initial?.batch_category ?? BATCH_CATEGORIES[0]);
  const [desc,      setDesc]      = useState(initial?.description ?? '');
  const [serial,    setSerial]    = useState(initial?.serial_number ?? '');
  const [condition, setCondition] = useState(initial?.condition ?? '');
  const [donated,   setDonated]   = useState(initial?.is_donated == null ? '' : String(initial.is_donated));
  const [qty,       setQty]       = useState(String(initial?.quantity ?? 1));
  const [cost,      setCost]      = useState(initial?.cost == null ? '' : String(initial.cost));
  const [costBasis, setCostBasis] = useState<string>(initial?.cost_basis ?? 'per_item');
  const [costSrc,   setCostSrc]   = useState<string>(initial?.cost_source ?? 'known');
  const [room,      setRoom]      = useState(initial?.sub_location_id ?? '');
  const [notes,     setNotes]     = useState(initial?.notes ?? '');
  const [saving,    setSaving]    = useState(false);
  const [err,       setErr]       = useState('');
  const [justAdded, setJustAdded] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  const parsedCost = cost.trim() === '' ? null : Number(cost);
  const costBad = parsedCost != null && (isNaN(parsedCost) || parsedCost < 0);

  const { missingMessage, validate, fieldError, clear, reset: resetValidation } = useRequiredFields([
    { key: 'fi-desc', label: 'Name', valid: desc.trim().length > 0 },
  ]);

  useEffect(() => { nameRef.current?.focus(); }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    if (costBad) { setErr('Cost needs to be a number (or leave it blank).'); return; }
    const fields: FlipNewItemFields = {
      description:     desc.trim(),
      serial_number:   !isBatch && serial.trim() ? serial.trim() : null,
      is_batch:        isBatch,
      batch_category:  isBatch ? batchCat : null,
      condition:       condition || null,
      is_donated:      donated === '' ? null : donated === 'true',
      quantity:        Math.max(1, Number(qty) || 1),
      cost:            parsedCost,
      cost_basis:      costBasis,
      cost_source:     costSrc,
      sub_location_id: room || null,
      notes:           notes.trim() || null,
    };
    setSaving(true);
    setErr('');
    try {
      const saved = editing
        ? await updateFlipNewItem(initial!.id, fields)
        : await addFlipNewItem(flipId, fields);
      onSaved(saved, editing);
      if (editing) {
        onClose();
      } else {
        // Clear for the next item; keep the room + individual/batch choice.
        setDesc(''); setSerial(''); setCondition(''); setDonated('');
        setQty('1'); setCost(''); setNotes('');
        resetValidation();
        setJustAdded(saved.description);
        nameRef.current?.focus();
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className={`${cardCls} p-4 space-y-3`}>
      <div>
        <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
          {editing ? 'Edit item' : 'Add item'}
        </p>
        <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
          Only the name is required. Fill in what you know — the rest can wait.
        </p>
      </div>
      {justAdded && !editing && (
        <p className="text-xs text-sparrow-green dark:text-sparrow-dark-green">✓ Added “{justAdded}”. Next item:</p>
      )}
      {(err || missingMessage) && <p className="text-xs text-priority-p1">{err || missingMessage}</p>}

      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="radio" checked={!isBatch} onChange={() => setIsBatch(false)} className="accent-sparrow-green" />
          Individual item
        </label>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="radio" checked={isBatch} onChange={() => setIsBatch(true)} className="accent-sparrow-green" />
          Batch (all under $50)
        </label>
      </div>

      {isBatch && (
        <select value={batchCat} onChange={(e) => setBatchCat(e.target.value)} className={inputCls}>
          {BATCH_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      )}

      <div>
        <input
          id="fi-desc"
          ref={nameRef}
          value={desc}
          onChange={(e) => { setDesc(e.target.value); clear('fi-desc'); setJustAdded(''); }}
          placeholder={isBatch ? "Name (e.g. 'assorted kitchen supplies')" : 'Name (required)'}
          className={fieldError('fi-desc') ? inputErrCls : inputCls}
        />
        {fieldError('fi-desc') && <p className="mt-1 text-xs text-priority-p1">{fieldError('fi-desc')}</p>}
      </div>

      {!isBatch && (
        <input
          value={serial}
          onChange={(e) => setSerial(e.target.value)}
          placeholder="Serial number (electronics, tools, appliances)"
          className={inputCls}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <select value={condition} onChange={(e) => setCondition(e.target.value)} className={inputCls}>
          <option value="">New or used?</option>
          <option value="new">New</option>
          <option value="used">Used</option>
        </select>
        <select value={donated} onChange={(e) => setDonated(e.target.value)} className={inputCls}>
          <option value="">Purchased or donated?</option>
          <option value="false">Purchased</option>
          <option value="true">Donated / left behind</option>
        </select>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <input
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          type="number"
          inputMode="numeric"
          min="1"
          placeholder="Qty"
          aria-label="Quantity"
          className={inputCls}
        />
        <input
          value={cost}
          onChange={(e) => setCost(e.target.value)}
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          placeholder="Cost $"
          aria-label="Cost"
          className={costBad ? inputErrCls : inputCls}
        />
        <select value={costBasis} onChange={(e) => setCostBasis(e.target.value)} className={inputCls} aria-label="Cost is per item or total">
          <option value="per_item">Each</option>
          <option value="total">Total</option>
        </select>
      </div>

      {cost.trim() !== '' && (
        <select value={costSrc} onChange={(e) => setCostSrc(e.target.value)} className={inputCls}>
          <option value="known">Cost is known (receipt or handoff)</option>
          <option value="estimated">Cost is a best guess</option>
        </select>
      )}

      {subLocs.length > 0 && (
        <select value={room} onChange={(e) => setRoom(e.target.value)} className={inputCls}>
          <option value="">No specific room</option>
          {subLocs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}

      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        placeholder="Notes — anything else (e.g. “came with the RV”, “the LCP Director thinks it’s worth ~$400”)"
        className={`${inputCls} resize-none`}
      />

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2.5 text-sm text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition"
        >
          {editing ? 'Cancel' : justAdded ? 'Done adding' : 'Cancel'}
        </button>
        <button
          type="submit"
          disabled={saving}
          className="flex-1 rounded-lg bg-sparrow-green px-3 py-2.5 text-sm font-medium text-white hover:bg-sparrow-green/90 transition disabled:opacity-50"
        >
          {saving ? 'Saving…' : editing ? 'Save' : 'Add'}
        </button>
      </div>
    </form>
  );
}

// ── Item list with inline add/edit ────────────────────────────────────────

function costLine(ni: InvFlipNewItem): string {
  const parts: string[] = [];
  if (ni.cost != null) parts.push(`$${ni.cost}${ni.cost_basis === 'total' ? ' total' : ' each'}`);
  if (ni.condition) parts.push(ni.condition === 'new' ? 'New' : 'Used');
  if (ni.is_donated != null) parts.push(ni.is_donated ? 'Donated' : 'Purchased');
  if (ni.sub_location) parts.push(ni.sub_location.name);
  return parts.join(' · ');
}

/** The list of items logged on a flip. Tap an item to edit it in place. */
export function FlipItemsSection({
  flipId,
  items,
  setItems,
  subLocs,
  title,
  hint,
  onlyIncomplete = false,
}: {
  flipId: string;
  items: InvFlipNewItem[];
  setItems: React.Dispatch<React.SetStateAction<InvFlipNewItem[]>>;
  subLocs: InvSubLocation[];
  title: string;
  hint?: string;
  /** Show only items still missing details (follow-up view). */
  onlyIncomplete?: boolean;
}) {
  const [adding,  setAdding]  = useState(false);
  const [editId,  setEditId]  = useState<string | null>(null);

  const shown = onlyIncomplete ? items.filter((ni) => missingNewItemDetails(ni).length > 0) : items;

  function handleSaved(item: InvFlipNewItem, wasEdit: boolean) {
    setItems((prev) => wasEdit ? prev.map((p) => p.id === item.id ? item : p) : [...prev, item]);
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Remove this item from the flip?')) return;
    try {
      await deleteFlipNewItem(id);
      setItems((prev) => prev.filter((p) => p.id !== id));
      if (editId === id) setEditId(null);
    } catch {
      // item stays in the list
    }
  }

  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{title}</p>
        {hint && <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">{hint}</p>}
      </div>

      {shown.length > 0 && (
        <ul className={`${cardCls} divide-y divide-sparrow-rule dark:divide-sparrow-dark-border overflow-hidden`}>
          {shown.map((ni) => {
            const needs = missingNewItemDetails(ni);
            if (editId === ni.id) {
              return (
                <li key={ni.id} className="p-2">
                  <FlipItemForm
                    flipId={flipId}
                    subLocs={subLocs}
                    initial={ni}
                    onSaved={handleSaved}
                    onClose={() => setEditId(null)}
                  />
                </li>
              );
            }
            return (
              <li key={ni.id} className="flex items-start gap-2">
                <button
                  onClick={() => { setEditId(ni.id); setAdding(false); }}
                  className="flex-1 min-w-0 px-4 py-3 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2 transition"
                >
                  <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink break-words">
                    {ni.description}{ni.quantity > 1 && ` ×${ni.quantity}`}
                  </p>
                  {costLine(ni) && (
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">{costLine(ni)}</p>
                  )}
                  {ni.notes && (
                    <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5 italic break-words">{ni.notes}</p>
                  )}
                  {needs.length > 0 && (
                    <p className="mt-1 inline-block rounded-full bg-sparrow-gold/20 px-2 py-0.5 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">
                      Needs: {needs.join(', ')}
                    </p>
                  )}
                </button>
                <button
                  onClick={() => handleDelete(ni.id)}
                  className="shrink-0 px-3 py-3 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1 transition"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {adding ? (
        <FlipItemForm
          flipId={flipId}
          subLocs={subLocs}
          onSaved={handleSaved}
          onClose={() => setAdding(false)}
        />
      ) : !onlyIncomplete && (
        <button
          onClick={() => { setAdding(true); setEditId(null); }}
          className="w-full rounded-lg border border-dashed border-sparrow-rule dark:border-sparrow-dark-border px-4 py-3 text-sm text-sparrow-gray dark:text-sparrow-dark-gray hover:border-sparrow-green/50 hover:text-sparrow-green dark:hover:text-sparrow-dark-green transition"
        >
          + Add item
        </button>
      )}
    </div>
  );
}

// ── Quick Flip (on site) ──────────────────────────────────────────────────

type Answer = 'here' | 'not_here' | 'unanswered';

function answerOf(c: InvFlipItemCheck): Answer {
  if (c.checked_present) return 'here';
  if (c.not_here) return 'not_here';
  return 'unanswered';
}

export function QuickFlipScreen({
  flipId,
  checks,
  setChecks,
  newItems,
  setNewItems,
  subLocs,
  onDoneOnSite,
  saving,
}: {
  flipId: string;
  checks: InvFlipItemCheck[];
  setChecks: React.Dispatch<React.SetStateAction<InvFlipItemCheck[]>>;
  newItems: InvFlipNewItem[];
  setNewItems: React.Dispatch<React.SetStateAction<InvFlipNewItem[]>>;
  subLocs: InvSubLocation[];
  onDoneOnSite: () => void;
  saving: boolean;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err,    setErr]    = useState('');

  async function tap(c: InvFlipItemCheck, pressed: 'here' | 'not_here') {
    // Tapping the selected answer again clears it.
    const next: Answer = answerOf(c) === pressed ? 'unanswered' : pressed;
    setBusyId(c.id);
    setErr('');
    try {
      await setCheckAnswer(c.id, next);
      setChecks((prev) => prev.map((p) => p.id === c.id
        ? { ...p, checked_present: next === 'here', not_here: next === 'not_here' }
        : p));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save — check your signal and tap again.');
    } finally {
      setBusyId(null);
    }
  }

  const grouped = checks.reduce<Record<string, InvFlipItemCheck[]>>((acc, c) => {
    const key = c.item?.sub_location?.name ?? 'No specific room';
    (acc[key] = acc[key] ?? []).push(c);
    return acc;
  }, {});

  const hereCount    = checks.filter((c) => answerOf(c) === 'here').length;
  const notHereCount = checks.filter((c) => answerOf(c) === 'not_here').length;
  const skipped      = checks.length - hereCount - notHereCount;
  const toFollowUp   = notHereCount + skipped;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-serif text-xl font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Quick Flip</h2>
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray mt-1">
          Everything saves as you go. Anything you’re not sure about goes on a list to check with LCP staff later — it won’t hold you up.
        </p>
      </div>

      {err && <p className="text-sm text-priority-p1">{err}</p>}

      {/* 1. What's on file */}
      <div className="space-y-2">
        <div>
          <p className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">1. What’s on file for this house</p>
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
            {checks.length === 0
              ? 'Nothing on file for this house yet — skip to step 2.'
              : `Tap Here or Not here. Skip anything you can’t find or aren’t sure of. ${hereCount} here · ${notHereCount} not here · ${skipped} not checked`}
          </p>
        </div>
        {Object.entries(grouped).map(([groupName, groupChecks]) => (
          <div key={groupName} className={`${cardCls} overflow-hidden`}>
            <div className={sectionHeadCls}>
              <p className="text-xs font-semibold text-sparrow-gray dark:text-sparrow-dark-gray uppercase tracking-wide">{groupName}</p>
            </div>
            <ul className="divide-y divide-sparrow-rule dark:divide-sparrow-dark-border">
              {groupChecks.map((c) => {
                const a = answerOf(c);
                return (
                  <li key={c.id} className="px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <p className={`flex-1 min-w-0 text-sm break-words ${a === 'here' ? 'text-sparrow-gray dark:text-sparrow-dark-gray' : 'text-sparrow-ink dark:text-sparrow-dark-ink'}`}>
                      {c.item?.description ?? 'Unknown item'}
                      {c.item?.quantity && c.item.quantity > 1 ? ` ×${c.item.quantity}` : ''}
                    </p>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => tap(c, 'here')}
                        disabled={busyId === c.id}
                        className={`flex-1 sm:flex-none rounded-lg border px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${
                          a === 'here'
                            ? 'bg-sparrow-green text-white border-sparrow-green'
                            : 'border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray'
                        }`}
                      >
                        {a === 'here' ? '✓ Here' : 'Here'}
                      </button>
                      <button
                        onClick={() => tap(c, 'not_here')}
                        disabled={busyId === c.id}
                        className={`flex-1 sm:flex-none rounded-lg border px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${
                          a === 'not_here'
                            ? 'bg-sparrow-gold text-sparrow-ink border-sparrow-gold'
                            : 'border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray'
                        }`}
                      >
                        Not here
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* 2. What's here that isn't on file */}
      <FlipItemsSection
        flipId={flipId}
        items={newItems}
        setItems={setNewItems}
        subLocs={subLocs}
        title="2. What’s here that isn’t on file"
        hint="New things brought in, and anything the last family left that Sparrow is keeping. Tap an item to edit it."
      />

      {/* 3. Done */}
      <div className="space-y-2 pt-2">
        {toFollowUp > 0 && (
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            {toFollowUp} item{toFollowUp === 1 ? '' : 's'} not marked “Here” will go on the follow-up list to check with LCP staff (moved or gone?).
          </p>
        )}
        <button onClick={onDoneOnSite} disabled={saving} className={primaryBtn}>
          {saving ? 'Saving…' : 'Done on site →'}
        </button>
        <p className="text-xs text-center text-sparrow-gray dark:text-sparrow-dark-gray">
          You can leave and come back to this page any time before you tap Done.
        </p>
      </div>
    </div>
  );
}

// ── Follow-ups ────────────────────────────────────────────────────────────

function answerText(c: InvFlipItemCheck, locations: InvLocation[]): string {
  if (c.checked_present) return 'It’s there';
  if (c.confirmed_missing) return 'Gone';
  if (c.moved_to_location_id) {
    const loc = locations.find((l) => l.id === c.moved_to_location_id);
    return `Moved to ${loc?.name ?? 'another location'}`;
  }
  return '';
}

function QuestionRow({
  check,
  locations,
  currentLocationId,
  onChange,
}: {
  check: InvFlipItemCheck;
  locations: InvLocation[];
  currentLocationId: string;
  onChange: (updated: InvFlipItemCheck) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [moveTo,  setMoveTo]  = useState('');
  const [busy,    setBusy]    = useState(false);
  const [err,     setErr]     = useState('');
  const open = isOpenQuestion(check);

  async function answer(res: Parameters<typeof resolveCheck>[1]) {
    setBusy(true);
    setErr('');
    try {
      await resolveCheck(check.id, res);
      const reopen = res.kind === 'reopen';
      onChange({
        ...check,
        not_here:             true,
        checked_present:      res.kind === 'here',
        confirmed_missing:    res.kind === 'gone',
        moved_to_location_id: res.kind === 'moved' ? res.locationId : null,
        resolved_at:          reopen ? null : new Date().toISOString(),
      });
      setPicking(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  const btn = 'flex-1 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-sm text-sparrow-ink dark:text-sparrow-dark-ink hover:border-sparrow-green dark:hover:border-sparrow-dark-green transition disabled:opacity-50';

  return (
    <li className="px-4 py-3 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink break-words">{check.item?.description ?? 'Unknown item'}</p>
          {check.item?.sub_location && (
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{check.item.sub_location.name}</p>
          )}
        </div>
        {!open && (
          <div className="shrink-0 text-right">
            <p className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">{answerText(check, locations)}</p>
            <button onClick={() => answer({ kind: 'reopen' })} disabled={busy} className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray underline">
              Change
            </button>
          </div>
        )}
      </div>
      {err && <p className="text-xs text-priority-p1">{err}</p>}
      {open && !picking && (
        <div className="flex gap-2">
          <button onClick={() => answer({ kind: 'here' })} disabled={busy} className={btn}>It’s there</button>
          <button onClick={() => setPicking(true)} disabled={busy} className={btn}>Moved…</button>
          <button onClick={() => answer({ kind: 'gone' })} disabled={busy} className={btn}>Gone</button>
        </div>
      )}
      {open && picking && (
        <div className="space-y-2">
          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} className={inputCls}>
            <option value="">Moved to where?</option>
            {locations.filter((l) => l.id !== currentLocationId).map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <button onClick={() => setPicking(false)} className={btn}>Cancel</button>
            <button
              onClick={() => moveTo && answer({ kind: 'moved', locationId: moveTo })}
              disabled={!moveTo || busy}
              className="flex-1 rounded-lg bg-sparrow-green px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export function FollowUpScreen({
  flipId,
  locationId,
  checks,
  setChecks,
  newItems,
  setNewItems,
  subLocs,
  locations,
  onFinish,
  saving,
}: {
  flipId: string;
  locationId: string;
  checks: InvFlipItemCheck[];
  setChecks: React.Dispatch<React.SetStateAction<InvFlipItemCheck[]>>;
  newItems: InvFlipNewItem[];
  setNewItems: React.Dispatch<React.SetStateAction<InvFlipNewItem[]>>;
  subLocs: InvSubLocation[];
  locations: InvLocation[];
  onFinish: () => void;
  saving: boolean;
}) {
  const [showAllItems, setShowAllItems] = useState(false);
  const questions  = checks.filter((c) => c.not_here);
  const openCount  = questions.filter(isOpenQuestion).length;
  const incomplete = newItems.filter((ni) => missingNewItemDetails(ni).length > 0).length;
  const allClear   = openCount === 0 && incomplete === 0;

  function updateCheck(updated: InvFlipItemCheck) {
    setChecks((prev) => prev.map((c) => c.id === updated.id ? updated : c));
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-serif text-xl font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">Follow-ups</h2>
        <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray mt-1">
          The on-site part is done. Answer these whenever you can — the register updates once the list is clear.
        </p>
      </div>

      {/* Questions for LCP staff */}
      {questions.length > 0 && (
        <div className="space-y-2">
          <div>
            <p className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">
              Ask LCP staff: moved or gone? {openCount > 0 && <span className="font-normal text-sparrow-gray dark:text-sparrow-dark-gray">({openCount} left)</span>}
            </p>
            <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
              On file for this house, but not marked “Here” during the flip.
            </p>
          </div>
          <ul className={`${cardCls} divide-y divide-sparrow-rule dark:divide-sparrow-dark-border overflow-hidden`}>
            {[...questions].sort((a, b) => Number(isOpenQuestion(b)) - Number(isOpenQuestion(a))).map((c) => (
              <QuestionRow
                key={c.id}
                check={c}
                locations={locations}
                currentLocationId={locationId}
                onChange={updateCheck}
              />
            ))}
          </ul>
        </div>
      )}

      {/* Items still needing details */}
      {incomplete > 0 && (
        <FlipItemsSection
          flipId={flipId}
          items={newItems}
          setItems={setNewItems}
          subLocs={subLocs}
          title={`Needs details (${incomplete} left)`}
          hint="Tap an item to fill in what’s missing. You can fix the name too."
          onlyIncomplete
        />
      )}

      {/* Everything logged — edit or add more */}
      <div>
        <button
          onClick={() => setShowAllItems((v) => !v)}
          className="text-sm text-sparrow-green dark:text-sparrow-dark-green underline"
        >
          {showAllItems ? 'Hide' : 'See'} all {newItems.length} item{newItems.length === 1 ? '' : 's'} logged on this flip
        </button>
        {showAllItems && (
          <div className="mt-3">
            <FlipItemsSection
              flipId={flipId}
              items={newItems}
              setItems={setNewItems}
              subLocs={subLocs}
              title="All items logged"
              hint="Tap to edit, or add something you forgot."
            />
          </div>
        )}
      </div>

      <div className="space-y-2">
        {allClear ? (
          <p className="text-sm text-sparrow-green dark:text-sparrow-dark-green">All clear — ready to update the register.</p>
        ) : (
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            {[openCount > 0 && `${openCount} question${openCount === 1 ? '' : 's'}`, incomplete > 0 && `${incomplete} item${incomplete === 1 ? '' : 's'} needing details`].filter(Boolean).join(' and ')} left before the register can be updated.
          </p>
        )}
        <button onClick={onFinish} disabled={!allClear || saving} className={primaryBtn}>
          {saving ? 'Updating…' : 'Finish — update the register'}
        </button>
      </div>
    </div>
  );
}
