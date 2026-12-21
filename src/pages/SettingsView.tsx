import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { updateMyProfile, normalizeSchedule } from '@/lib/team';
import { checkPushSubscription, getPushPermission, pushDiagnostics, requestPushPermissionTimed } from '@/lib/push';
import type { ScheduleBlock } from '@/lib/types';
import { AwaySettings } from '@/components/AwaySettings';
import { AppearanceSettings, PhoneCalendarSettings } from '@/components/settings/GeneralSettings';

type SettingsTab = 'profile' | 'general' | 'timeoff';
const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'profile', label: 'My profile' },
  { id: 'general', label: 'General' },
  { id: 'timeoff', label: 'Time off' },
];
import {
  fetchGoogleCalendarSyncStatus, regenerateExportToken, setGoogleImportUrl, exportFeedUrl, syncGoogleCalendarImportNow,
} from '@/lib/googleCalendarSync';

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const BLANK_BLOCK: ScheduleBlock = { days: [], start: '09:00', end: '17:00' };

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // Feb padded to 29 — year is a fixed placeholder, never stored/shown
// Placeholder year for month/day-only birthdays — 2000 is a leap year, so Feb 29 always round-trips.
const BIRTHDAY_YEAR = 2000;

function splitBirthday(value: string | null): { month: string; day: string } {
  if (!value) return { month: '', day: '' };
  const [, m, d] = value.split('-');
  return { month: m ?? '', day: d ?? '' };
}

function joinBirthday(month: string, day: string): string | null {
  if (!month || !day) return null;
  return `${BIRTHDAY_YEAR}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function GcalStepHeading({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sparrow-green text-xs font-bold text-white">
        {n}
      </span>
      <p className="text-sm font-semibold text-sparrow-green dark:text-sparrow-dark-green">{children}</p>
    </div>
  );
}

// Show which Google account is linked without displaying the whole secret address.
function maskGcalUrl(url: string): string {
  const m = url.match(/\/calendar\/ical\/([^/]+)\//);
  return m ? `Linked: ${decodeURIComponent(m[1])}` : 'Linked: Google Calendar secret address';
}

export function SettingsView() {
  const { profile, patchProfile } = useAuth();
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('sparrow.settingsTab') : null;
    return saved === 'general' || saved === 'timeoff' ? saved : 'profile';
  });
  function pickTab(t: SettingsTab) {
    setSettingsTab(t);
    window.localStorage.setItem('sparrow.settingsTab', t);
  }

  // Profile fields
  const [blurb, setBlurb] = useState('');
  const [birthMonth, setBirthMonth] = useState('');
  const [birthDay, setBirthDay] = useState('');
  const [scheduleBlocks, setScheduleBlocks] = useState<ScheduleBlock[]>([{ ...BLANK_BLOCK, days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] }]);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState(true);
  const [pushBlocked, setPushBlocked] = useState(false);
  const [pushJustReset, setPushJustReset] = useState(false);
  const [pushHint, setPushHint] = useState<string | null>(null);
  const [pushAsking, setPushAsking] = useState(false);
  const [pushDetails, setPushDetails] = useState<string | null>(null);

  // Google Calendar sync (Design Session E)
  const [gcalExportToken, setGcalExportToken] = useState<string | null>(null);
  const [gcalImportUrl, setGcalImportUrl] = useState('');
  const [gcalLastSynced, setGcalLastSynced] = useState<string | null>(null);
  const [gcalCopied, setGcalCopied] = useState(false);
  const [gcalResetting, setGcalResetting] = useState(false);
  const [gcalSaving, setGcalSaving] = useState(false);
  const [gcalStatus, setGcalStatus] = useState<string | null>(null);
  const [gcalSavedUrl, setGcalSavedUrl] = useState<string | null>(null);
  const [gcalEditing, setGcalEditing] = useState(false);

  // Only re-sync from the loaded profile when it's actually a different user's data
  // (profile.id changes) — not on every incidental refetch of the same profile
  // (e.g. Supabase's background session/token refresh), which would otherwise
  // silently overwrite whatever the user just toggled/typed here.
  useEffect(() => {
    if (!profile) return;
    setPushEnabled(profile.push_enabled ?? true);
    setPushBlocked(getPushPermission() === 'denied');
    setBlurb(profile.blurb ?? '');
    const { month, day } = splitBirthday(profile.birthday);
    setBirthMonth(month);
    setBirthDay(day);
    const blocks = normalizeSchedule(profile.work_schedule);
    if (blocks.length > 0) setScheduleBlocks(blocks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  useEffect(() => {
    if (!profile) return;
    void fetchGoogleCalendarSyncStatus(profile.id).then((s) => {
      setGcalExportToken(s.exportToken);
      setGcalImportUrl(s.importUrl ?? '');
      setGcalSavedUrl(s.importUrl);
      setGcalLastSynced(s.lastSyncedAt);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  async function handleGetExportLink() {
    if (!profile) return;
    setGcalResetting(true);
    try {
      const token = await regenerateExportToken(profile.id);
      setGcalExportToken(token);
    } finally {
      setGcalResetting(false);
    }
  }

  async function handleCopyExportLink() {
    if (!gcalExportToken) return;
    await navigator.clipboard.writeText(exportFeedUrl(gcalExportToken));
    setGcalCopied(true);
    setTimeout(() => setGcalCopied(false), 2000);
  }

  async function saveImportUrl(url: string | null) {
    if (!profile) return;
    setGcalSaving(true);
    setGcalStatus(null);
    try {
      await setGoogleImportUrl(profile.id, url);
      setGcalSavedUrl(url);
      setGcalEditing(false);
      setGcalStatus(url ? 'Saved. Importing…' : 'Disconnecting…');
      setGcalStatus(await syncGoogleCalendarImportNow());
      const s = await fetchGoogleCalendarSyncStatus(profile.id);
      setGcalLastSynced(s.lastSyncedAt);
    } catch {
      setGcalStatus('Could not save — try again.');
    } finally {
      setGcalSaving(false);
    }
  }

  async function handleSaveImportUrl() {
    await saveImportUrl(gcalImportUrl.trim() || null);
  }

  async function handleDisconnectImport() {
    if (!window.confirm('Disconnect your Google Calendar? Your Google events will be removed from Sparrow. You can reconnect any time.')) return;
    setGcalImportUrl('');
    await saveImportUrl(null);
  }

  // Ground-truth check, once per Settings visit: profiles.push_enabled
  // defaults true and never self-corrects, so it can keep claiming push is
  // on long after iOS has silently dropped the real subscription. Only acts
  // on a confident `false` from OneSignal itself -- null (missing config,
  // network hiccup, anything ambiguous) is deliberately left alone, so a
  // flaky check can never wrongly flip a real, working subscription off.
  useEffect(() => {
    if (!profile?.push_enabled || getPushPermission() !== 'granted') return;
    let cancelled = false;
    void checkPushSubscription().then((subscribed) => {
      if (cancelled || subscribed !== false) return;
      setPushEnabled(false);
      setPushJustReset(true);
      void updateMyProfile(profile.id, { push_enabled: false }).then(() => patchProfile({ push_enabled: false }));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  if (!profile) return null;

  async function saveProfile() {
    if (!profile) return;
    setProfileSaving(true);
    setProfileStatus(null);
    try {
      const blocks = scheduleBlocks.filter((b) => b.days.length > 0);
      const patch = {
        blurb: blurb.trim() || null,
        birthday: joinBirthday(birthMonth, birthDay),
        work_schedule: blocks.length > 0 ? { blocks } : null,
      };
      await updateMyProfile(profile.id, patch);
      patchProfile(patch);
      setProfileStatus('Profile saved.');
    } catch {
      setProfileStatus('Could not save — try again.');
    } finally {
      setProfileSaving(false);
    }
  }

  function toggleBlockDay(index: number, day: string) {
    setScheduleBlocks((prev) =>
      prev.map((b, i) =>
        i === index ? { ...b, days: b.days.includes(day) ? b.days.filter((d) => d !== day) : [...b.days, day] } : b,
      ),
    );
  }

  function updateBlockTime(index: number, field: 'start' | 'end', value: string) {
    setScheduleBlocks((prev) => prev.map((b, i) => (i === index ? { ...b, [field]: value } : b)));
  }

  function addBlock() {
    setScheduleBlocks((prev) => [...prev, { ...BLANK_BLOCK }]);
  }

  function removeBlock(index: number) {
    setScheduleBlocks((prev) => prev.filter((_, i) => i !== index));
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <h1 className="font-serif text-2xl font-semibold">Settings</h1>
      <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Preferences for {profile.full_name}.</p>

      <div role="tablist" aria-label="Settings sections" className="mt-6 inline-flex rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-1 text-sm">
        {SETTINGS_TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={settingsTab === t.id}
            onClick={() => pickTab(t.id)}
            className={`rounded-lg px-3.5 py-1.5 font-medium transition ${
              settingsTab === t.id
                ? 'bg-sparrow-green text-white'
                : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-6 space-y-4">

        {/* My Profile */}
        {settingsTab === 'profile' && (
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
          <h2 className="mb-3 text-sm font-semibold text-sparrow-ink dark:text-sparrow-dark-ink">My Profile</h2>
          <p className="mb-4 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Visible to all staff on the Team page. Your role description is set by the Systems Admin.
          </p>

          {profile.role_description && (
            <div className="mb-4">
              <p className="field-label">Role</p>
              <p className="mt-1 rounded-lg bg-sparrow-mist dark:bg-sparrow-dark-surface2 px-3 py-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
                {profile.role_description}
              </p>
            </div>
          )}

          <div className="mb-4">
            <label className="field-label" htmlFor="blurb">About me</label>
            <textarea
              id="blurb"
              rows={2}
              value={blurb}
              onChange={(e) => setBlurb(e.target.value)}
              placeholder="e.g. Love hiking and great coffee. Ask me about…"
              className="field-input resize-none"
            />
          </div>

          <div className="mb-4">
            <label className="field-label" htmlFor="birthday-month">
              Birthday <span className="font-normal text-sparrow-gray dark:text-sparrow-dark-gray">(adds a yearly all-staff calendar event — no year needed)</span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <select
                id="birthday-month"
                value={birthMonth}
                onChange={(e) => {
                  const m = e.target.value;
                  setBirthMonth(m);
                  const max = m ? DAYS_IN_MONTH[Number(m) - 1] : 31;
                  if (Number(birthDay) > max) setBirthDay('');
                }}
                className="field-input"
              >
                <option value="">Month</option>
                {MONTHS.map((name, i) => (
                  <option key={name} value={String(i + 1).padStart(2, '0')}>{name}</option>
                ))}
              </select>
              <select
                id="birthday-day"
                value={birthDay}
                onChange={(e) => setBirthDay(e.target.value)}
                className="field-input"
              >
                <option value="">Day</option>
                {Array.from({ length: birthMonth ? DAYS_IN_MONTH[Number(birthMonth) - 1] : 31 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={String(d).padStart(2, '0')}>{d}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="mb-4">
            <p className="field-label">Typical working hours</p>
            <p className="mb-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Add a block for each chunk of time you typically work — split your day however it actually goes.
            </p>
            <div className="space-y-3">
              {scheduleBlocks.map((block, index) => (
                <div key={index} className="rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border p-3">
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_DAYS.map((day) => (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleBlockDay(index, day)}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          block.days.includes(day)
                            ? 'bg-sparrow-green text-white'
                            : 'bg-sparrow-mist dark:bg-sparrow-dark-surface2 text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
                        }`}
                      >
                        {day}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label className="field-label" htmlFor={`sched-start-${index}`}>Start time</label>
                      <input
                        id={`sched-start-${index}`}
                        type="time"
                        value={block.start}
                        onChange={(e) => updateBlockTime(index, 'start', e.target.value)}
                        className="field-input min-w-0"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="field-label" htmlFor={`sched-end-${index}`}>End time</label>
                      <input
                        id={`sched-end-${index}`}
                        type="time"
                        value={block.end}
                        onChange={(e) => updateBlockTime(index, 'end', e.target.value)}
                        className="field-input min-w-0"
                      />
                    </div>
                  </div>
                  {scheduleBlocks.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeBlock(index)}
                      className="mt-2 text-xs text-sparrow-gray dark:text-sparrow-dark-gray hover:text-priority-p1"
                    >
                      Remove block
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button type="button" onClick={addBlock} className="btn-ghost mt-2 border border-sparrow-rule dark:border-sparrow-dark-border text-sm">
              + Add another block
            </button>
          </div>

          {profileStatus && (
            <p className={`mb-3 text-xs ${profileStatus.includes('Could not') ? 'text-priority-p1' : 'text-sparrow-green dark:text-sparrow-dark-green'}`}>
              {profileStatus}
            </p>
          )}

          <button
            onClick={() => void saveProfile()}
            disabled={profileSaving}
            className="btn-primary text-sm"
          >
            {profileSaving ? 'Saving…' : 'Save profile'}
          </button>
        </section>
        )}

        {/* Time off */}
        {settingsTab === 'timeoff' && <AwaySettings />}

        {settingsTab === 'general' && (<>
        <AppearanceSettings />
        <PhoneCalendarSettings />

        {/* Push notifications */}
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Push notifications</p>
              <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                {pushBlocked
                  ? 'Blocked in your browser — click the lock icon in your address bar to allow, then reload.'
                  : 'Alerts for new direct messages and announcements, even when the app isn\'t open.'}
              </p>
              <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                On iPhone, this only works reliably if you open Sparrow from the icon you added to your home
                screen — not from a browser tab or bookmark, even in Chrome (every browser on iPhone runs
                the same underlying engine).
              </p>
            </div>
            <button
              role="switch"
              aria-checked={pushEnabled && !pushBlocked}
              disabled={pushBlocked || pushAsking}
              onClick={async () => {
                const next = !pushEnabled;
                setPushHint(null);
                setPushDetails(null);
                if (next && getPushPermission() !== 'granted') {
                  setPushAsking(true);
                  const answer = await requestPushPermissionTimed();
                  setPushAsking(false);
                  if (answer === 'no_answer') {
                    setPushHint("Your phone never answered, so notifications couldn't be turned on. This usually means notifications aren't set up for this web address yet. Send the details below to whoever manages the portal.");
                    setPushDetails(pushDiagnostics());
                    return;
                  }
                  const granted = answer === 'granted';
                  if (!granted) {
                    setPushDetails(pushDiagnostics());
                    const denied = getPushPermission() === 'denied';
                    setPushBlocked(denied);
                    // Dismissed, or the browser quietly suppressed the prompt: say so instead
                    // of leaving the switch looking like it ignored the click.
                    if (!denied) {
                      setPushHint("Your browser didn't confirm permission. If you didn't see a prompt, click the icon at the left of the address bar, allow notifications, and try again.");
                    }
                    return;
                  }
                }
                setPushEnabled(next);
                setPushJustReset(false);
                try {
                  await updateMyProfile(profile!.id, { push_enabled: next });
                  patchProfile({ push_enabled: next });
                } catch {
                  // Save failed — revert instead of leaving the toggle showing a
                  // state that isn't actually saved (it would otherwise silently
                  // snap back later on the next background session refresh).
                  setPushEnabled(!next);
                }
              }}
              className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition ${
                pushEnabled && !pushBlocked ? 'bg-sparrow-green' : 'bg-sparrow-rule dark:bg-sparrow-dark-border'
              } ${pushBlocked ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  pushEnabled && !pushBlocked ? 'left-[1.375rem]' : 'left-0.5'
                }`}
              />
            </button>
          </div>
          {pushAsking && (
            <p className="mt-3 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">Asking your phone for permission… If a box pops up, tap Allow.</p>
          )}
          {pushDetails && (
            <p className="mt-2 rounded-lg border border-sparrow-rule dark:border-sparrow-dark-border px-3 py-2 text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">{pushDetails}</p>
          )}
          {pushHint && (
            <p className="mt-3 rounded-lg bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-2 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">
              {pushHint}
            </p>
          )}
          {pushJustReset && (
            <p className="mt-3 rounded-lg bg-sparrow-cream dark:bg-sparrow-dark-surface2 px-3 py-2 text-xs text-sparrow-ink dark:text-sparrow-dark-ink">
              Push notifications had stopped actually working on this device, so we turned the setting back off
              rather than leave it showing on. Flip it back on any time.
            </p>
          )}
        </section>

        {/* Google Calendar sync */}
        <section className="rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-4 shadow-card">
          <p className="text-sm font-medium text-sparrow-ink dark:text-sparrow-dark-ink">Google Calendar</p>
          <p className="mt-0.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
            Two independent, one-way links — not a live two-way sync. Each refreshes on its own schedule,
            not instantly.
          </p>

          <div className="mt-4">
            <GcalStepHeading n={1}>See your Sparrow calendar in Google</GcalStepHeading>
            <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
              Get your link and copy it. Then in Google Calendar, open Settings (the gear icon) → click
              <strong> your name</strong> → select "Add calendar" at the top → "From URL" → paste it in.
            </p>
            {gcalExportToken ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  readOnly
                  value={exportFeedUrl(gcalExportToken)}
                  onFocus={(e) => e.currentTarget.select()}
                  className="field-input mt-0 flex-1 text-xs"
                />
                <button onClick={() => void handleCopyExportLink()} className="btn-ghost text-xs">
                  {gcalCopied ? 'Copied ✓' : 'Copy link'}
                </button>
                <button
                  onClick={() => void handleGetExportLink()}
                  disabled={gcalResetting}
                  className="text-xs font-medium text-priority-p1 hover:underline disabled:opacity-50"
                >
                  Reset link
                </button>
              </div>
            ) : (
              <button
                onClick={() => void handleGetExportLink()}
                disabled={gcalResetting}
                className="btn-primary mt-2 text-sm disabled:opacity-50"
              >
                {gcalResetting ? 'Generating…' : 'Get my calendar link'}
              </button>
            )}
            {gcalExportToken && (
              <p className="mt-1.5 text-[11px] text-sparrow-gray/70">
                Anyone with this link can see your calendar's event titles/times — reset it if it's ever shared
                or exposed by mistake.
              </p>
            )}
          </div>

          <div className="mt-5 border-t border-sparrow-rule dark:border-sparrow-dark-border pt-4">
            <GcalStepHeading n={2}>See your Google Calendar in Sparrow</GcalStepHeading>
            {gcalSavedUrl && !gcalEditing ? (
              // Saved: shown locked, so it can't be changed by accident.
              <div className="mt-2 rounded-xl border border-sparrow-green/30 bg-sparrow-green/5 dark:bg-sparrow-green/10 p-3">
                <p className="text-sm font-semibold text-sparrow-green dark:text-sparrow-dark-green">✓ Connected to Google Calendar</p>
                <p className="mt-0.5 truncate text-xs text-sparrow-gray dark:text-sparrow-dark-gray" title={gcalSavedUrl}>
                  {maskGcalUrl(gcalSavedUrl)}
                </p>
                <p className="mt-1 text-[11px] text-sparrow-gray dark:text-sparrow-dark-gray">
                  {gcalLastSynced
                    ? `Last synced ${new Date(gcalLastSynced).toLocaleString()}. Refreshes when you open Calendar or Home.`
                    : 'Refreshes when you open Calendar or Home.'}
                  {' '}Read-only: make changes in Google Calendar itself.
                </p>
                <div className="mt-2 flex items-center gap-4">
                  <button
                    onClick={() => { setGcalImportUrl(gcalSavedUrl); setGcalEditing(true); setGcalStatus(null); }}
                    className="btn-ghost text-xs"
                  >
                    Change link
                  </button>
                  <button
                    onClick={() => void handleDisconnectImport()}
                    disabled={gcalSaving}
                    className="text-xs font-medium text-priority-p1 hover:underline disabled:opacity-50"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="mt-1 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">
                  In Google Calendar, open Settings (the gear icon) → under "Settings for my calendars" on the
                  left, click <strong>your name</strong> → scroll down to "Integrate calendar" → copy the
                  "Secret address in iCal format" and paste it here.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="url"
                    value={gcalImportUrl}
                    onChange={(e) => setGcalImportUrl(e.target.value)}
                    placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
                    className="field-input mt-0 flex-1 text-xs"
                  />
                  <button
                    onClick={() => void handleSaveImportUrl()}
                    disabled={gcalSaving || !gcalImportUrl.trim()}
                    className="btn-primary text-sm disabled:opacity-50"
                  >
                    {gcalSaving ? 'Saving…' : 'Save'}
                  </button>
                  {gcalEditing && (
                    <button
                      onClick={() => { setGcalEditing(false); setGcalImportUrl(gcalSavedUrl ?? ''); setGcalStatus(null); }}
                      className="btn-ghost text-xs"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </>
            )}
            {gcalStatus && <p className="mt-1.5 text-xs text-sparrow-gray dark:text-sparrow-dark-gray">{gcalStatus}</p>}
          </div>
        </section>

        </>)}
      </div>
    </div>
  );
}
