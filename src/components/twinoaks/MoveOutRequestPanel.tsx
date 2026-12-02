import { useEffect, useState } from 'react';
import { approveLcpMoveOutRequest } from '@/lib/lcp';
import type { LcpMoveOutRequest } from '@/lib/lcp-types';
import { dayLabel } from '@/lib/lcp-format';
import { Drawer } from '@/components/lcp/Drawer';

const APPROVE_MESSAGE: Record<string, string> = {
  already_approved: 'Already approved.',
  not_found: 'Could not find this request.',
};

/**
 * Review drawer for an LCP "Family moved out" request (migration 0241).
 * Approving does exactly what the lot panel's "Moved out" button does: the
 * resident record + household move to the Archive with this move-out date,
 * and the lot shows as vacant.
 */
export function MoveOutRequestPanel({
  open,
  request,
  onClose,
  onChanged,
}: {
  open: boolean;
  request: LcpMoveOutRequest | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open && request) {
      setDate(request.move_out_date);
      setMessage(null);
    }
  }, [open, request]);

  if (!request) return null;

  async function approve() {
    if (!date) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await approveLcpMoveOutRequest(request!.id, date);
      if (result === 'approved' || result === 'already_moved_out') {
        onChanged();
        onClose();
      } else {
        setMessage(APPROVE_MESSAGE[result] ?? result);
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not approve.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={request.family_display_name}
      subtitle={`Moved out of lot ${request.space_label}`}
      footer={
        <div className="flex gap-2">
          <button onClick={approve} disabled={busy || !date} className="btn-primary flex-1">
            {busy ? 'Working…' : 'Approve — mark moved out'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-sparrow-ink dark:text-sparrow-dark-ink">
          LCP staff say {request.family_display_name} has moved out of lot {request.space_label}.
        </p>
        <p className="rounded-lg bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-2 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">
          Approving does the same thing as the "Moved out" button on the lot: the household moves to
          the Archive tab with this date, and lot {request.space_label} shows as vacant. This can't be undone.
        </p>

        <div>
          <label className="field-label field-label-required" htmlFor={`moveout-req-${request.id}`}>Move-out date</label>
          <input
            id={`moveout-req-${request.id}`}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="field-input"
          />
          <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Entered by LCP staff on {dayLabel(request.requested_at)}. Change it if you know a different date.
          </p>
        </div>

        <p className="text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
          If they haven't actually left, don't approve. Message the LCP staff instead; they can cancel the request.
        </p>

        {message && <p className="text-sm text-priority-p1">{message}</p>}
      </div>
    </Drawer>
  );
}
