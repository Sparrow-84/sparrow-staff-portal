// Settings › I'm away (0265). Anyone on staff sets the dates they're away and who
// covers. Today it moves their volunteer bells and volunteer chats to that person;
// it switches back on its own after the "back on" date. Other parts of the job
// can follow the same setting later.
import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { fetchProfiles } from '@/lib/data';
import { localDate } from '@/lib/date';
import { updateMyProfile } from '@/lib/team';
import type { Profile } from '@/lib/types';

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
}

function fmt(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function AwaySettings() {
  const { profile, patchProfile } = useAuth();
  const [people, setPeople] = useState<Profile[]>([]);
  const [from, setFrom] = useState('');
  const [back, setBack] = useState('');
  const [cover, setCover] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const today = localDate();

  useEffect(() => {
    void fetchProfiles().then(setPeople).catch(() => undefined);
  }, []);

  // "Back on" is the first day back; the system stores the last day away.
  useEffect(() => {
    if (!profile) return;
    setFrom(profile.away_from ?? '');
    setBack(profile.away_until ? addDays(profile.away_until, 1) : '');
    setCover(profile.away_cover_id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  if (!profile) return null;
  // Before the database update (0265) runs, the profile has no away fields yet.
  if (!('away_until' in profile)) return null;

  const isSet = !!profile.away_until && profile.away_until >= today;
  const awayNow = isSet && today >= (profile.away_from ?? today);
  const coverName = people.find((p) => p.id === profile.away_cover_id)?.full_name;

  async function save(clear = false) {
    if (!profile) return;
    if (!clear) {
      if (!from || !back) return setStatus('Add the first day you\'re away and the day you\'re back.');
      if (back <= from) return setStatus('The day you\'re back has to be after the first day away.');
      if (!cover) return setStatus('Pick who covers for you.');
    }
    setBusy(true);
    setStatus(null);
    try {
      const patch = clear
        ? { away_from: null, away_until: null, away_cover_id: null }
        : { away_from: from, away_until: addDays(back, -1), away_cover_id: cover };
      await updateMyProfile(profile.id, patch);
      patchProfile(patch);
      if (clear) { setFrom(''); setBack(''); setCover(''); }
      setStatus(clear ? 'Cleared. You\'re not marked away.' : 'Saved.');
    } catch {
      setStatus('Could not save — try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
      <h2 className="text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">I'm away</h2>
      <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
        Going on vacation or out for a while? Pick who covers for you. While you're away they get your volunteer bells and volunteer chats, then it switches back to you on its own.
      </p>
      {isSet && (
        <p className="mt-2 rounded-lg bg-sparrow-cream px-3 py-2 text-sm text-[#8A5E00] dark:bg-sparrow-dark-surface2 dark:text-sparrow-gold">
          {awayNow ? 'You\'re away' : 'You\'re set to be away'} {profile.away_from ? `${fmt(profile.away_from)} – ` : 'until '}{fmt(profile.away_until!)}{coverName ? `. ${coverName} is covering.` : '.'}
        </p>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="field-label" htmlFor="away-from">First day away</label>
          <input id="away-from" type="date" className="field-input" value={from} min={today} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="away-back">Back on</label>
          <input id="away-back" type="date" className="field-input" value={back} min={from || today} onChange={(e) => setBack(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="field-label" htmlFor="away-cover">Who covers for you?</label>
          <select id="away-cover" className="field-input" value={cover} onChange={(e) => setCover(e.target.value)}>
            <option value="">Pick someone…</option>
            {people.filter((p) => p.id !== profile.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </div>
      </div>
      <p className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Don't forget to set your Gmail auto-reply too.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
        {isSet && <button type="button" className="btn-ghost" disabled={busy} onClick={() => void save(true)}>I'm not away after all</button>}
        {status && <span className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{status}</span>}
      </div>
    </section>
  );
}
