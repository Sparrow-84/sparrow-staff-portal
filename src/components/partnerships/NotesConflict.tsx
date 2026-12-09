/**
 * Shown when a Notes save was stopped because someone else changed the notes after this
 * person opened the record (see saveNotesIfUnchanged). Nothing has been saved yet; the
 * person picks what happens. Shared by Partnerships and Resident Services.
 */
export function NotesConflict({
  theirs,
  mine,
  busy = false,
  onKeepTheirs,
  onUseMine,
  onCombine,
}: {
  theirs: string | null;
  mine: string;
  busy?: boolean;
  /** Throw away this person's edit. */
  onKeepTheirs: () => void;
  /** Save this person's text over theirs, on purpose. */
  onUseMine: () => void;
  /** Put both into the box to merge by hand. */
  onCombine: () => void;
}) {
  const box = 'max-h-40 select-text overflow-y-auto whitespace-pre-line [overflow-wrap:anywhere] rounded bg-white dark:bg-sparrow-dark-surface px-2 py-1.5 text-xs';
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10 p-2.5 text-sm text-amber-900 dark:text-amber-200">
      <p className="font-medium">Someone else changed these notes after you opened this record. Nothing has been saved yet.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <p className="mb-0.5 text-xs font-semibold">Their version (saved now)</p>
          <p className={box}>{theirs?.trim() || '(empty)'}</p>
        </div>
        <div>
          <p className="mb-0.5 text-xs font-semibold">What you typed</p>
          <p className={box}>{mine.trim() || '(empty)'}</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onKeepTheirs} disabled={busy} className="btn-secondary px-2.5 py-1 text-xs">Keep theirs</button>
        <button type="button" onClick={onCombine} disabled={busy} className="btn-secondary px-2.5 py-1 text-xs">Combine them</button>
        <button type="button" onClick={onUseMine} disabled={busy} className="btn-primary px-2.5 py-1 text-xs">{busy ? 'Saving…' : 'Use mine'}</button>
      </div>
    </div>
  );
}
