// "Send reminder" and "Send app invite": the email goes out from the staff
// member's own Sparrow Gmail (send-volunteer-email). If that can't send, it
// says why and offers to open the same reminder in their own mail app instead.
import { useState } from 'react';
import { emailVolunteer, markReminderSent, reminderMailto, VOLUNTEER_APP_URL } from '@/lib/volunteers';

export function ReminderButton({
  partnerId, requirementKey, email, firstName, label, expiresOn, onSent, className = 'btn-secondary !py-1 text-xs',
}: {
  partnerId: string;
  requirementKey: string;
  email: string | null;
  firstName: string;
  label: string;
  expiresOn: string;
  onSent: () => void;
  className?: string;
}) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [reason, setReason] = useState('');
  if (state === 'sent') return <span className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">Reminder sent ✓</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" className={className} disabled={state === 'sending' || !email}
        title={email ? undefined : 'No email address in the Directory'}
        onClick={() => {
          setState('sending');
          emailVolunteer(partnerId, 'reminder', requirementKey)
            .then(() => { setState('sent'); onSent(); })
            .catch((e: unknown) => { setReason(e instanceof Error ? e.message : 'It didn\'t send.'); setState('failed'); });
        }}>
        {state === 'sending' ? 'Sending…' : 'Send reminder'}
      </button>
      {state === 'failed' && (
        <span className="text-xs text-priority-p1">
          Didn't send ({reason}).{' '}
          <a className="underline" href={reminderMailto(email, firstName, label, expiresOn)}
            onClick={() => { void markReminderSent(partnerId, requirementKey).then(onSent); }}>
            Open it in my email instead
          </a>
        </span>
      )}
    </span>
  );
}

export function AppInviteButton({ partnerId, email, onSent }: { partnerId: string; email: string | null; onSent: () => void }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [reason, setReason] = useState('');
  if (!VOLUNTEER_APP_URL) return null;
  if (state === 'sent') return <span className="text-xs font-medium text-sparrow-green dark:text-sparrow-dark-green">App invite sent ✓</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" className="btn-secondary !py-1 text-xs" disabled={state === 'sending' || !email}
        title={email ? undefined : 'Add their email in the Directory first'}
        onClick={() => {
          setState('sending');
          emailVolunteer(partnerId, 'app_invite')
            .then(() => { setState('sent'); onSent(); })
            .catch((e: unknown) => { setReason(e instanceof Error ? e.message : 'It didn\'t send.'); setState('failed'); });
        }}>
        {state === 'sending' ? 'Sending…' : 'Send app invite'}
      </button>
      {state === 'failed' && <span className="text-xs text-priority-p1">Didn't send ({reason}).</span>}
    </span>
  );
}
