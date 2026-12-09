import type { ReactNode } from 'react';
import { Drawer } from '@/components/lcp/Drawer';
import { answerByLabel, type InvitedPoll, type MyPoll } from '@/lib/polls';

// Every poll I'm part of: ones waiting for my answer first, then my own polls, then closed.

function Row({ title, sub, badge, onClick }: { title: string; sub: string; badge?: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-sparrow-mist dark:hover:bg-sparrow-dark-surface2"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">{title}</span>
          <span className="block text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{sub}</span>
        </span>
        {badge && (
          <span className="shrink-0 rounded-full bg-sparrow-gold/20 px-2 py-0.5 text-xs font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">{badge}</span>
        )}
      </button>
    </li>
  );
}

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div>
      <p className="field-label">{heading}</p>
      <ul className="mt-1 -mx-3">{children}</ul>
    </div>
  );
}

export function PollsListPanel({
  open,
  mine,
  invited,
  onClose,
  onOpenPoll,
  onNewPoll,
}: {
  open: boolean;
  mine: MyPoll[];
  invited: InvitedPoll[];
  onClose: () => void;
  onOpenPoll: (pollId: string) => void;
  onNewPoll: () => void;
}) {
  const waiting = invited.filter((p) => p.status === 'open' && !p.answered);
  const answeredOpen = invited.filter((p) => p.status === 'open' && p.answered);
  const myOpen = mine.filter((p) => p.status === 'open');
  const closed = [...mine, ...invited]
    .filter((p) => p.status !== 'open')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 10);
  const statusWord = (s: string) => (s === 'booked' ? 'Booked' : 'Cancelled');
  const by = (p: { answer_by: string | null }) => (p.answer_by ? ` · answer by ${answerByLabel(p.answer_by)}` : '');

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Meeting polls"
      footer={<button type="button" onClick={onNewPoll} className="btn-primary w-full">New poll</button>}
    >
      <div className="space-y-5">
        {waiting.length > 0 && (
          <Section heading="Waiting for your answer">
            {waiting.map((p) => (
              <Row key={p.id} title={p.title} sub={`From ${p.creator?.full_name ?? 'a staff member'}${by(p)}`} badge="Answer" onClick={() => onOpenPoll(p.id)} />
            ))}
          </Section>
        )}
        {myOpen.length > 0 && (
          <Section heading="Your polls">
            {myOpen.map((p) => (
              <Row
                key={p.id}
                title={p.title}
                sub={`${p.answeredCount} of ${p.inviteeCount} answered${by(p)}`}
                badge={p.inviteeCount > 0 && p.answeredCount === p.inviteeCount ? 'Ready to book' : undefined}
                onClick={() => onOpenPoll(p.id)}
              />
            ))}
          </Section>
        )}
        {answeredOpen.length > 0 && (
          <Section heading="You've answered">
            {answeredOpen.map((p) => (
              <Row key={p.id} title={p.title} sub={`From ${p.creator?.full_name ?? 'a staff member'} · waiting for a time to be picked`} onClick={() => onOpenPoll(p.id)} />
            ))}
          </Section>
        )}
        {closed.length > 0 && (
          <Section heading="Closed">
            {closed.map((p) => (
              <Row key={p.id} title={p.title} sub={statusWord(p.status)} onClick={() => onOpenPoll(p.id)} />
            ))}
          </Section>
        )}
        {waiting.length + myOpen.length + answeredOpen.length + closed.length === 0 && (
          <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            No polls yet. Make one to offer a few times and let everyone mark which work for them.
          </p>
        )}
      </div>
    </Drawer>
  );
}
