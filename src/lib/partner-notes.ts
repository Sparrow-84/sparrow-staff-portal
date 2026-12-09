import { supabase } from './supabase';

// A Directory record's Notes are edited by both Partnerships and Resident Services (decided
// 2026-12-08, no version history). So a save never silently overwrites someone else's newer
// edit: before saving, the portal checks the notes are still what they were when this person
// opened the record. If someone changed them in the meantime, nothing is saved and the
// person chooses: keep theirs, use mine, or combine the two by hand.

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim();

export type NotesSaveResult = { saved: true } | { saved: false; theirs: string | null };

/**
 * Saves `next` as the record's Notes, unless they changed since `startedFrom` (the notes as
 * they were when this person began editing). `force` skips the check ("Use mine").
 * Checked by reading the notes first rather than filtering the update on the old text, which
 * could be too long to send in the request.
 */
export async function saveNotesIfUnchanged(
  partnerId: string,
  startedFrom: string | null,
  next: string | null,
  force = false,
): Promise<NotesSaveResult> {
  if (!force) {
    const { data, error } = await supabase.from('partners').select('notes').eq('id', partnerId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Couldn't save: you may not have access to this record.");
    const current = (data as { notes: string | null }).notes;
    // Someone else changed them, to something other than what this person typed.
    if (!same(current, startedFrom) && !same(current, next)) return { saved: false, theirs: current };
  }
  const { data, error } = await supabase.from('partners').update({ notes: next }).eq('id', partnerId).select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("Couldn't save: you may not have access to this record.");
  return { saved: true };
}
