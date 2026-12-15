import { useState, useEffect, useCallback } from 'react';
import {
  fetchOrCreateSubmission, fetchSubLocations, fetchActiveItems,
  patchSubmission, submitForReview, fetchSubmitRole,
  addAddition, deleteAddition, addRemoval, deleteRemoval,
  updateAddition, updateRemoval,
  type NewAddition, type NewRemoval,
} from '@/lib/inventory';
import {
  BATCH_CATEGORIES, BATCH_CATEGORY_HINTS, EXIT_METHOD_LABELS,
  monthName, formatCost, displayAdditionCost, canSubmitForReview, addedByLabel,
  isSectionAResolved, isSectionBResolved,
  type InvMonthlySubmission, type InvSubLocation, type InvItem,
  type InvAddition, type InvRemoval,
} from '@/lib/inventory-types';
import { useRequiredFields } from '@/hooks/useRequiredFields';
import { useAuth } from '@/auth/AuthContext';

// ── Addition entry form ───────────────────────────────────────────────────

const EMPTY_ADD: Omit<NewAddition, 'is_donated'> = {
  is_batch: false, batch_category: null, description: '',
  serial_number: null, condition: 'used',
  quantity: 1, cost: 0, cost_basis: 'per_item', cost_source: 'known',
  sub_location_id: null, notes: null,
};

function AdditionForm({
  subLocations,
  initial,
  onSave,
  onCancel,
}: {
  subLocations: InvSubLocation[];
  /** When set, the form edits this existing line instead of adding a new one. */
  initial?: InvAddition;
  onSave: (entry: NewAddition) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Omit<NewAddition, 'is_donated'>>(() =>
    initial
      ? {
          is_batch: initial.is_batch,
          batch_category: initial.batch_category,
          description: initial.description,
          serial_number: initial.serial_number,
          condition: initial.condition,
          quantity: initial.quantity,
          cost: initial.cost,
          cost_basis: initial.cost_basis,
          cost_source: initial.cost_source,
          sub_location_id: initial.sub_location_id,
          notes: initial.notes,
        }
      : EMPTY_ADD,
  );
  // Not a plain boolean here on purpose — starts unanswered so staff must
  // explicitly pick Yes or No rather than silently inheriting a default.
  // (This is exactly the gap that left ~150 historical items recorded as
  // "not donated" when nobody had actually ever confirmed that.)
  // When editing, the existing line already has an answer.
  const [donated, setDonated] = useState<boolean | null>(initial ? initial.is_donated : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = (patch: Partial<Omit<NewAddition, 'is_donated'>>) => setForm((f) => ({ ...f, ...patch }));

  const { missingMessage, validate, fieldClass, fieldError, clear } = useRequiredFields([
    {
      key: 'add-desc',
      label: form.is_batch ? 'Batch category' : 'Description',
      valid: form.is_batch ? !!form.batch_category : form.description.trim().length > 0,
    },
    { key: 'add-cost', label: 'Cost', valid: form.cost > 0 },
    { key: 'add-location', label: 'Location', valid: !!form.sub_location_id },
    { key: 'add-donated', label: 'Donated', valid: donated !== null },
  ]);

  async function save() {
    if (!validate() || busy) return;
    setBusy(true);
    setErr('');
    try {
      const entry: NewAddition = {
        ...form,
        is_donated: donated as boolean,
        description: form.is_batch
          ? (form.batch_category ?? '')
          : form.description.trim(),
        batch_category: form.is_batch ? form.batch_category : null,
        serial_number: form.serial_number?.trim() || null,
        notes: form.notes?.trim() || null,
      };
      await onSave(entry);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-sparrow-green/30 bg-sparrow-green/5 p-4 space-y-4">
      {/* Individual / Batch toggle */}
      <div className="flex gap-2">
        <button
          onClick={() => set({ is_batch: false })}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
            !form.is_batch
              ? 'bg-sparrow-green text-white'
              : 'bg-white dark:bg-sparrow-dark-surface border border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
          }`}
        >
          Individual item
        </button>
        <button
          onClick={() => set({ is_batch: true })}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
            form.is_batch
              ? 'bg-sparrow-green text-white'
              : 'bg-white dark:bg-sparrow-dark-surface border border-sparrow-rule dark:border-sparrow-dark-border text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
          }`}
        >
          Batch group
        </button>
      </div>

      {form.is_batch ? (
        <div>
          <label className="field-label field-label-required" htmlFor="add-desc">Batch category</label>
          <select
            id="add-desc"
            value={form.batch_category ?? ''}
            onChange={(e) => { set({ batch_category: e.target.value || null }); clear('add-desc'); }}
            className={fieldClass('add-desc')}
          >
            <option value="">Select category…</option>
            {BATCH_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          {fieldError('add-desc') && <p className="mt-1 text-xs text-priority-p1">{fieldError('add-desc')}</p>}
          {form.batch_category && BATCH_CATEGORY_HINTS[form.batch_category] && (
            <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              {BATCH_CATEGORY_HINTS[form.batch_category]}
            </p>
          )}
        </div>
      ) : (
        <div>
          <label className="field-label field-label-required" htmlFor="add-desc">Description</label>
          <input
            id="add-desc"
            value={form.description}
            onChange={(e) => { set({ description: e.target.value }); clear('add-desc'); }}
            placeholder='e.g. "Ryobi cordless drill, serial #12345" — be specific'
            className={fieldClass('add-desc')}
          />
          {fieldError('add-desc') && <p className="mt-1 text-xs text-priority-p1">{fieldError('add-desc')}</p>}
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Include brand, model, and serial # for electronics, power tools, and appliances.
          </p>
        </div>
      )}

      {form.is_batch && (
        <div>
          <label className="field-label">Notes (optional)</label>
          <input
            value={form.notes ?? ''}
            onChange={(e) => set({ notes: e.target.value || null })}
            placeholder='e.g. "donated box from First Baptist, misc toys"'
            className="field-input"
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="field-label">Condition *</label>
          <div className="flex gap-2 mt-1">
            {(['new', 'used'] as const).map((c) => (
              <button
                key={c}
                onClick={() => set({ condition: c })}
                className={`flex-1 rounded-lg border py-1.5 text-sm font-medium transition capitalize ${
                  form.condition === c
                    ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green'
                    : 'border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="field-label">Quantity *</label>
          <input
            type="number"
            min={1}
            value={form.quantity}
            onChange={(e) => set({ quantity: Math.max(1, parseInt(e.target.value) || 1) })}
            className="field-input"
          />
        </div>
      </div>

      <div>
        <label className="field-label field-label-required" htmlFor="add-cost">Cost</label>
        <div className="flex gap-2 items-center">
          <span className="text-sparrow-gray dark:text-sparrow-dark-gray text-sm">$</span>
          <input
            id="add-cost"
            type="number"
            min={0}
            step={1}
            value={form.cost || ''}
            onChange={(e) => { set({ cost: parseFloat(e.target.value) || 0 }); clear('add-cost'); }}
            placeholder="0"
            className={fieldClass('add-cost', 'field-input flex-1')}
          />
          {form.quantity > 1 && (
            <div className="flex gap-1">
              {(['per_item', 'total'] as const).map((b) => (
                <button
                  key={b}
                  onClick={() => set({ cost_basis: b })}
                  className={`rounded-md border px-2 py-1 text-xs font-medium transition ${
                    form.cost_basis === b
                      ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green'
                      : 'border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
                  }`}
                >
                  {b === 'per_item' ? 'each' : 'total'}
                </button>
              ))}
            </div>
          )}
        </div>
        {fieldError('add-cost') && <p className="mt-1 text-xs text-priority-p1">{fieldError('add-cost')}</p>}
        {form.cost > 0 && form.quantity > 1 && (
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            {form.cost_basis === 'per_item'
              ? `Total: ${formatCost(form.cost * form.quantity)}`
              : `Per item: ${formatCost(Math.round(form.cost / form.quantity))}`}
          </p>
        )}
        <div className="flex gap-2 mt-2">
          {(['known', 'estimated'] as const).map((s) => (
            <button
              key={s}
              onClick={() => set({ cost_source: s })}
              className={`rounded-md border px-2 py-1 text-xs transition ${
                form.cost_source === s
                  ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green font-medium'
                  : 'border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
              }`}
            >
              {s === 'known' ? 'Known (receipt / handoff)' : 'Estimated (best guess)'}
            </button>
          ))}
        </div>
        {form.cost_source === 'estimated' && (
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            For donated items, check Facebook Marketplace for a realistic used price.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="field-label field-label-required" htmlFor="add-location">Location</label>
          <select
            id="add-location"
            value={form.sub_location_id ?? ''}
            onChange={(e) => { set({ sub_location_id: e.target.value || null }); clear('add-location'); }}
            className={fieldClass('add-location')}
          >
            <option value="">Select room / area…</option>
            {subLocations.map((sl) => (
              <option key={sl.id} value={sl.id}>{sl.name}</option>
            ))}
          </select>
          {fieldError('add-location') && <p className="mt-1 text-xs text-priority-p1">{fieldError('add-location')}</p>}
        </div>

        <div>
          <label className="field-label field-label-required">Donated</label>
          <div className="flex gap-2 mt-1">
            {([['Yes', true], ['No', false]] as const).map(([label, value]) => (
              <button
                key={label}
                type="button"
                onClick={() => { setDonated(value); clear('add-donated'); }}
                className={`flex-1 rounded-lg border py-1.5 text-sm font-medium transition ${
                  donated === value
                    ? 'border-sparrow-green dark:border-sparrow-dark-green bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green'
                    : 'border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface text-sparrow-gray dark:text-sparrow-dark-gray hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {fieldError('add-donated') && <p className="mt-1 text-xs text-priority-p1">{fieldError('add-donated')}</p>}
        </div>
      </div>

      {!form.is_batch && (
        <div>
          <label className="field-label">Serial number <span className="normal-case font-normal text-sparrow-gray dark:text-sparrow-dark-gray">(required for electronics, power tools, appliances)</span></label>
          <input
            value={form.serial_number ?? ''}
            onChange={(e) => set({ serial_number: e.target.value || null })}
            placeholder="If visible on the item"
            className="field-input"
          />
        </div>
      )}

      {(err || missingMessage) && <p className="text-sm text-priority-p1">{err || missingMessage}</p>}

      <div className="flex gap-2 justify-end pt-1">
        <button onClick={onCancel} className="btn-ghost text-sm">Cancel</button>
        <button
          onClick={save}
          disabled={busy}
          className="btn-primary text-sm disabled:opacity-40"
        >
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Add item'}
        </button>
      </div>
    </div>
  );
}

// ── Removal entry form ────────────────────────────────────────────────────

function RemovalForm({
  items,
  initial,
  onSave,
  onCancel,
}: {
  items: InvItem[];
  /** When set, the form edits this existing line instead of adding a new one. */
  initial?: InvRemoval;
  onSave: (entry: NewRemoval) => Promise<void>;
  onCancel: () => void;
}) {
  const initialPicked = initial?.inv_item_id && items.some((i) => i.id === initial.inv_item_id)
    ? initial.inv_item_id
    : '';
  const [selectedItemId, setSelectedItemId] = useState(
    initial && !initialPicked && items.length > 0 ? '__freetext__' : initialPicked,
  );
  const [freeText, setFreeText] = useState(initial && !initialPicked ? initial.description : '');
  const [qtyRemoved, setQtyRemoved] = useState(initial?.quantity_removed ?? 1);
  const [howItLeft, setHowItLeft] = useState<NewRemoval['how_it_left'] | ''>(initial?.how_it_left ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const selectedItem = items.find((i) => i.id === selectedItemId);
  const description = selectedItem ? selectedItem.description : freeText;
  const maxQty = selectedItem ? selectedItem.quantity : undefined;

  const { missingMessage, validate, fieldClass, fieldError, clear } = useRequiredFields([
    { key: 'rm-what', label: 'What left', valid: !!(selectedItemId || freeText.trim()) },
    { key: 'rm-how', label: 'How it left', valid: !!howItLeft },
  ]);

  async function save() {
    if (!validate() || busy) return;
    setBusy(true);
    setErr('');
    try {
      await onSave({
        inv_item_id: selectedItem ? selectedItem.id : null,
        description,
        serial_number: selectedItem?.serial_number ?? null,
        quantity_removed: qtyRemoved,
        how_it_left: howItLeft as NewRemoval['how_it_left'],
        notes: notes.trim() || null,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-priority-p1/30 bg-priority-p1/5 p-4 space-y-4">
      {items.length > 0 ? (
        <div>
          <label className="field-label field-label-required" htmlFor="rm-what">What left?</label>
          <select
            id="rm-what"
            value={selectedItemId}
            onChange={(e) => { setSelectedItemId(e.target.value); setFreeText(''); clear('rm-what'); }}
            className={fieldClass('rm-what')}
          >
            <option value="">Select item from register…</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.description}
                {item.quantity > 1 ? ` (qty: ${item.quantity})` : ''}
              </option>
            ))}
            <option value="__freetext__">Not in list — type it in</option>
          </select>
          {selectedItemId === '__freetext__' && (
            <input
              value={freeText}
              onChange={(e) => { setFreeText(e.target.value); clear('rm-what'); }}
              placeholder='e.g. "Large brown leather couch"'
              className="field-input mt-2"
            />
          )}
          {fieldError('rm-what') && <p className="mt-1 text-xs text-priority-p1">{fieldError('rm-what')}</p>}
        </div>
      ) : (
        <div>
          <label className="field-label field-label-required" htmlFor="rm-what">What left?</label>
          <input
            id="rm-what"
            value={freeText}
            onChange={(e) => { setFreeText(e.target.value); clear('rm-what'); }}
            placeholder='e.g. "Large brown leather couch" — be specific'
            className={fieldClass('rm-what')}
          />
          {fieldError('rm-what') && <p className="mt-1 text-xs text-priority-p1">{fieldError('rm-what')}</p>}
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Only list items physically off the property. Broken items still on site are not gone yet.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="field-label">Quantity removed *</label>
          <input
            type="number"
            min={1}
            max={maxQty}
            value={qtyRemoved}
            onChange={(e) => setQtyRemoved(Math.max(1, parseInt(e.target.value) || 1))}
            className="field-input"
          />
          {maxQty && qtyRemoved < maxQty && (
            <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              {maxQty - qtyRemoved} of {maxQty} will remain.
            </p>
          )}
        </div>

        <div>
          <label className="field-label field-label-required" htmlFor="rm-how">How did it leave?</label>
          <select
            id="rm-how"
            value={howItLeft}
            onChange={(e) => { setHowItLeft(e.target.value as NewRemoval['how_it_left']); clear('rm-how'); }}
            className={fieldClass('rm-how')}
          >
            <option value="">Select…</option>
            {(Object.entries(EXIT_METHOD_LABELS) as [NewRemoval['how_it_left'], string][]).map(
              ([k, v]) => <option key={k} value={k}>{v}</option>,
            )}
          </select>
          {fieldError('rm-how') && <p className="mt-1 text-xs text-priority-p1">{fieldError('rm-how')}</p>}
        </div>
      </div>

      <div>
        <label className="field-label">Notes (optional)</label>
        <input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Any additional context"
          className="field-input"
        />
      </div>

      {(err || missingMessage) && <p className="text-sm text-priority-p1">{err || missingMessage}</p>}

      <div className="flex gap-2 justify-end pt-1">
        <button onClick={onCancel} className="btn-ghost text-sm">Cancel</button>
        <button
          onClick={save}
          disabled={busy}
          className="btn-primary text-sm disabled:opacity-40"
        >
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Log removal'}
        </button>
      </div>
    </div>
  );
}

// ── Row actions: Edit + ✕ with an inline "are you sure?" ──────────────────

function RowActions({
  label,
  addedBy,
  onEdit,
  onDelete,
}: {
  label: string;
  addedBy: string | null;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (confirming) {
    return (
      <div className="w-full mt-2 rounded-lg border border-priority-p1/30 bg-white dark:bg-sparrow-dark-surface px-3 py-2 space-y-2">
        <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
          Remove “{label}”?{addedBy ? ` ${addedBy} added this line.` : ''}
        </p>
        {err && <p className="text-xs text-priority-p1">{err}</p>}
        <div className="flex gap-2 justify-end">
          <button onClick={() => { setConfirming(false); setErr(''); }} className="btn-ghost text-sm">Keep it</button>
          <button
            onClick={async () => {
              setBusy(true);
              setErr('');
              try { await onDelete(); } catch (e) {
                setErr(e instanceof Error ? e.message : 'Could not remove that line.');
                setBusy(false);
              }
            }}
            disabled={busy}
            className="rounded-lg border border-priority-p1/40 px-3 py-1.5 text-sm font-medium text-priority-p1 hover:bg-priority-p1/10 transition disabled:opacity-40"
          >
            {busy ? 'Removing…' : 'Remove'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="shrink-0 flex items-center gap-3">
      <button
        onClick={onEdit}
        className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green hover:underline"
      >
        Edit
      </button>
      <button
        onClick={() => setConfirming(true)}
        className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1 transition"
        aria-label="Remove entry"
      >
        ✕
      </button>
    </div>
  );
}

const firstName = (p?: { full_name: string } | null) => p?.full_name?.split(' ')[0] ?? null;

// ── Addition row ──────────────────────────────────────────────────────────

function AdditionRow({
  entry,
  readOnly,
  onEdit,
  onDelete,
}: {
  entry: InvAddition;
  readOnly: boolean;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-xl border border-sparrow-green/25 bg-sparrow-green/5 px-4 py-3">
      <div className="flex-1 min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink truncate">{entry.description}</p>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          <span>{displayAdditionCost(entry)}</span>
          {entry.cost_source === 'estimated' && (
            <span className="text-sparrow-gold">estimated</span>
          )}
          <span className="capitalize">{entry.condition}</span>
          {entry.is_donated && <span>Donated</span>}
          {entry.sub_location && <span>{entry.sub_location.name}</span>}
          {entry.is_batch && <span className="italic">{entry.batch_category}</span>}
          {entry.serial_number && <span>S/N: {entry.serial_number}</span>}
        </div>
        {addedByLabel(entry) && (
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{addedByLabel(entry)}</p>
        )}
      </div>
      {!readOnly && (
        <RowActions label={entry.description} addedBy={firstName(entry.added_by)} onEdit={onEdit} onDelete={onDelete} />
      )}
    </div>
  );
}

// ── Removal row ───────────────────────────────────────────────────────────

function RemovalRow({
  entry,
  readOnly,
  onEdit,
  onDelete,
}: {
  entry: InvRemoval;
  readOnly: boolean;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-xl border border-priority-p1/25 bg-priority-p1/5 px-4 py-3">
      <div className="flex-1 min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink truncate">{entry.description}</p>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          {entry.quantity_removed > 1 && <span>Qty removed: {entry.quantity_removed}</span>}
          <span>{EXIT_METHOD_LABELS[entry.how_it_left]}</span>
        </div>
        {addedByLabel(entry) && (
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{addedByLabel(entry)}</p>
        )}
      </div>
      {!readOnly && (
        <RowActions label={entry.description} addedBy={firstName(entry.added_by)} onEdit={onEdit} onDelete={onDelete} />
      )}
    </div>
  );
}

// ── Main form ─────────────────────────────────────────────────────────────

// ── Already on record (read-only) ─────────────────────────────────────────
// Lets staff check "is this already on the list?" before adding something,
// without the Asset Register (ops only). Collapsed by default so the sheet
// stays as simple as before (the TOC Groundskeeper's request, 2026-11-24). The Log removal
// dropdown still lists the same items; leave it alone, staff were told to use
// it as a workaround before this existed.

function OnRecordList({ items, subLocations }: { items: InvItem[]; subLocations: InvSubLocation[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;

  const groups = [
    ...subLocations.map((sl) => ({ name: sl.name, list: items.filter((i) => i.sub_location_id === sl.id) })),
    {
      name: subLocations.length > 0 ? 'No room set' : '',
      list: items.filter((i) => !i.sub_location_id || !subLocations.some((sl) => sl.id === i.sub_location_id)),
    },
  ].filter((g) => g.list.length > 0);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green transition"
      >
        {open ? '▾' : '▸'} Already on record here ({items.length})
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-sparrow-mist/40 dark:bg-sparrow-dark-surface px-4 py-3 space-y-3">
          <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Items already in the inventory for this area. If something is here, you don't need to add it again.
          </p>
          {groups.map((g) => (
            <div key={g.name || 'all'}>
              {g.name && (
                <p className="text-xs font-semibold uppercase tracking-wide text-sparrow-gray dark:text-sparrow-dark-gray mb-1">
                  {g.name}
                </p>
              )}
              <ul className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink space-y-0.5">
                {g.list.map((i) => (
                  <li key={i.id}>
                    {i.description.trim()}
                    {i.quantity > 1 && <span className="text-sparrow-gray dark:text-sparrow-dark-gray"> ({i.quantity})</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MonthlySubmissionForm({
  locationId,
  locationName,
  month,
  year,
  onSubmitted,
  onBack,
}: {
  locationId: string;
  locationName: string;
  month: number;
  year: number;
  onSubmitted: () => void;
  onBack: () => void;
}) {
  const { profile } = useAuth();
  const isOps = profile?.ops_access ?? false;
  const [sub, setSub] = useState<InvMonthlySubmission | null>(null);
  const [subLocations, setSubLocations] = useState<InvSubLocation[]>([]);
  const [items, setItems] = useState<InvItem[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showRemovalForm, setShowRemovalForm] = useState(false);
  // Only one entry form open at a time (add or edit), so field ids and
  // validation never collide between two open forms.
  const [editingAddId, setEditingAddId] = useState<string | null>(null);
  const [editingRemId, setEditingRemId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  // Set when someone presses Submit with a section still empty. Outlines the
  // empty section's add box in red to point them at it (the Operations Manager, 2026-11-14:
  // no "done/resolved" label once a section has one item, since more may
  // still need adding; only point at what's missing when they try to submit).
  const [triedSubmit, setTriedSubmit] = useState(false);
  const [err, setErr] = useState('');
  const [role, setRole] = useState<{ canSubmit: boolean; submitterName: string | null }>({ canSubmit: false, submitterName: null });

  const load = useCallback(async () => {
    try {
      const [s, sls, its, r] = await Promise.all([
        fetchOrCreateSubmission(locationId, month, year),
        fetchSubLocations(locationId),
        fetchActiveItems(locationId),
        fetchSubmitRole(locationId, isOps),
      ]);
      setSub(s);
      setSubLocations(sls);
      setItems(its);
      setRole(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, [locationId, month, year, isOps]);

  useEffect(() => { void load(); }, [load]);

  const reload = useCallback(async () => {
    if (!sub) return;
    try {
      const s = await fetchOrCreateSubmission(locationId, month, year);
      setSub(s);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not reload.');
    }
  }, [sub, locationId, month, year]);

  async function handleNothingCameIn(checked: boolean) {
    if (!sub) return;
    await patchSubmission(sub.id, { nothing_came_in: checked });
    setSub((s) => s ? { ...s, nothing_came_in: checked } : s);
  }

  async function handleNothingLeft(checked: boolean) {
    if (!sub) return;
    await patchSubmission(sub.id, { nothing_left: checked });
    setSub((s) => s ? { ...s, nothing_left: checked } : s);
  }

  async function handleSaveAddition(entry: NewAddition) {
    if (!sub) return;
    await addAddition(sub.id, entry);
    setShowAddForm(false);
    await reload();
  }

  async function handleDeleteAddition(id: string) {
    await deleteAddition(id);
    await reload();
  }

  async function handleUpdateAddition(id: string, entry: NewAddition) {
    await updateAddition(id, entry);
    setEditingAddId(null);
    await reload();
  }

  async function handleUpdateRemoval(id: string, entry: NewRemoval) {
    await updateRemoval(id, entry);
    setEditingRemId(null);
    await reload();
  }

  function closeEntryForms() {
    setShowAddForm(false);
    setShowRemovalForm(false);
    setEditingAddId(null);
    setEditingRemId(null);
  }

  async function handleSaveRemoval(entry: NewRemoval) {
    if (!sub) return;
    await addRemoval(sub.id, entry);
    setShowRemovalForm(false);
    await reload();
  }

  async function handleDeleteRemoval(id: string) {
    await deleteRemoval(id);
    await reload();
  }

  async function handleSubmit() {
    if (!sub) return;
    if (!canSubmitForReview(sub)) {
      setTriedSubmit(true);
      return;
    }
    setSubmitting(true);
    setErr('');
    try {
      await submitForReview(sub.id);
      onSubmitted();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not submit.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-40 text-sparrow-gray dark:text-sparrow-dark-gray text-sm">
        Loading…
      </div>
    );
  }

  if (!sub) {
    return <p className="p-6 text-sm text-priority-p1">{err || 'Could not load submission.'}</p>;
  }

  const additions = sub.additions ?? [];
  const removals = sub.removals ?? [];
  const sectionAOk = isSectionAResolved(sub);
  const sectionBOk = isSectionBResolved(sub);
  const ready = canSubmitForReview(sub);
  const isReadOnly = sub.status !== 'draft';

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 space-y-6">
      {/* Header */}
      <div>
        <button onClick={onBack} className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-green dark:hover:text-sparrow-dark-green transition mb-3">
          ← Back
        </button>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-serif text-2xl font-semibold">{locationName}</h1>
            <p className="text-sparrow-gray dark:text-sparrow-dark-gray text-sm mt-0.5">{monthName(month)} {year} — Monthly inventory</p>
          </div>
          {isReadOnly && (
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
              sub.status === 'approved'
                ? 'bg-sparrow-green/10 text-sparrow-green dark:text-sparrow-dark-green'
                : 'bg-priority-p3/15 text-priority-p3'
            }`}>
              {sub.status === 'approved' ? 'Approved' : 'Submitted — awaiting review'}
            </span>
          )}
        </div>
        <div className="mt-3">
          <OnRecordList items={items} subLocations={subLocations} />
        </div>
      </div>

      {/* Section A — Additions */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
            Section A — Items that arrived this month
          </h2>
          {!sectionAOk && (
            <span className="text-xs text-priority-p1">Required</span>
          )}
        </div>

        {additions.map((a) =>
          editingAddId === a.id && !isReadOnly ? (
            <AdditionForm
              key={a.id}
              subLocations={subLocations}
              initial={a}
              onSave={(entry) => handleUpdateAddition(a.id, entry)}
              onCancel={() => setEditingAddId(null)}
            />
          ) : (
            <AdditionRow
              key={a.id}
              entry={a}
              readOnly={isReadOnly}
              onEdit={() => { closeEntryForms(); setEditingAddId(a.id); }}
              onDelete={() => handleDeleteAddition(a.id)}
            />
          ),
        )}

        {!isReadOnly && (
          <>
            {showAddForm ? (
              <AdditionForm
                subLocations={subLocations}
                onSave={handleSaveAddition}
                onCancel={() => setShowAddForm(false)}
              />
            ) : (
              <button
                onClick={() => { closeEntryForms(); setShowAddForm(true); handleNothingCameIn(false); }}
                disabled={sub.nothing_came_in}
                className={`w-full rounded-xl border-dashed py-3 text-sm text-sparrow-gray dark:text-sparrow-dark-gray hover:border-sparrow-green/40 hover:text-sparrow-green dark:hover:text-sparrow-dark-green transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  triedSubmit && !sectionAOk
                    ? 'border-2 border-priority-p1'
                    : 'border border-sparrow-rule dark:border-sparrow-dark-border'
                }`}
              >
                + Add item
              </button>
            )}

            <label className={`flex items-center gap-2 cursor-pointer ${additions.length > 0 ? 'opacity-50 pointer-events-none' : ''}`}>
              <input
                type="checkbox"
                checked={sub.nothing_came_in}
                onChange={(e) => {
                  handleNothingCameIn(e.target.checked);
                  if (e.target.checked) setShowAddForm(false);
                }}
                disabled={additions.length > 0}
                className="h-4 w-4 accent-sparrow-green"
              />
              <span className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Nothing came in this month</span>
            </label>
          </>
        )}
      </section>

      <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border" />

      {/* Section B — Removals */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium text-sparrow-ink dark:text-sparrow-dark-ink">
            Section B — Items that left this month
          </h2>
          {!sectionBOk && (
            <span className="text-xs text-priority-p1">Required</span>
          )}
        </div>

        {removals.map((r) =>
          editingRemId === r.id && !isReadOnly ? (
            <RemovalForm
              key={r.id}
              items={items}
              initial={r}
              onSave={(entry) => handleUpdateRemoval(r.id, entry)}
              onCancel={() => setEditingRemId(null)}
            />
          ) : (
            <RemovalRow
              key={r.id}
              entry={r}
              readOnly={isReadOnly}
              onEdit={() => { closeEntryForms(); setEditingRemId(r.id); }}
              onDelete={() => handleDeleteRemoval(r.id)}
            />
          ),
        )}

        {!isReadOnly && (
          <>
            {showRemovalForm ? (
              <RemovalForm
                items={items}
                onSave={handleSaveRemoval}
                onCancel={() => setShowRemovalForm(false)}
              />
            ) : (
              <button
                onClick={() => { closeEntryForms(); setShowRemovalForm(true); handleNothingLeft(false); }}
                disabled={sub.nothing_left}
                className={`w-full rounded-xl border-dashed py-3 text-sm text-sparrow-gray dark:text-sparrow-dark-gray hover:border-priority-p1/40 hover:text-priority-p1 transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  triedSubmit && !sectionBOk
                    ? 'border-2 border-priority-p1'
                    : 'border border-sparrow-rule dark:border-sparrow-dark-border'
                }`}
              >
                + Log removal
              </button>
            )}

            <label className={`flex items-center gap-2 cursor-pointer ${removals.length > 0 ? 'opacity-50 pointer-events-none' : ''}`}>
              <input
                type="checkbox"
                checked={sub.nothing_left}
                onChange={(e) => {
                  handleNothingLeft(e.target.checked);
                  if (e.target.checked) setShowRemovalForm(false);
                }}
                disabled={removals.length > 0}
                className="h-4 w-4 accent-sparrow-green"
              />
              <span className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Nothing left this month</span>
            </label>
          </>
        )}
      </section>

      {/* Submit */}
      {!isReadOnly && !role.canSubmit && (
        <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
          {err && <p className="text-sm text-priority-p1 mb-3">{err}</p>}
          <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            {role.submitterName
              ? `Your changes are saved. ${role.submitterName} submits this sheet at the end of the month.`
              : 'Your changes are saved. This location doesn\'t have a submitter set yet.'}
          </p>
        </div>
      )}

      {!isReadOnly && role.canSubmit && (
        <div className="border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
          {err && <p className="text-sm text-priority-p1 mb-3">{err}</p>}
          <div className="flex items-center gap-4">
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="btn-primary disabled:opacity-40"
            >
              {submitting ? 'Submitting…' : 'Submit for review'}
            </button>
            {triedSubmit && !ready && (
              <p className="text-xs text-priority-p1">
                {!sectionAOk && !sectionBOk
                  ? 'Each section needs an item or its “Nothing…” box checked'
                  : !sectionAOk
                  ? 'Section A needs an item or “Nothing came in this month” checked'
                  : 'Section B needs an item or “Nothing left this month” checked'}
              </p>
            )}
          </div>
          <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            {isOps && role.submitterName
              ? `You're submitting this for ${role.submitterName}. Once submitted, the sheet is locked and goes to the review list.`
              : isOps
              ? 'Once submitted, the sheet is locked and goes to the review list.'
              : 'Once submitted, your sheet is locked and sent to the Operations Manager for review.'}
          </p>
        </div>
      )}
    </div>
  );
}
