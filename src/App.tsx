import { useEffect } from 'react';
import { useAuth } from './auth/AuthContext';
import { Login } from './pages/Login';
import { AppShell } from './components/AppShell';
import { initOneSignal, loginOneSignal, logoutOneSignal } from './lib/push';
import { prefsFromProfile, startThemeWatcher } from './lib/theme';

initOneSignal();

function Splash({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-sparrow-mist dark:bg-sparrow-dark-bg">
      <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray">{message}</p>
    </div>
  );
}

export function App() {
  const { session, profile, loading, signOut } = useAuth();

  useEffect(() => {
    if (profile?.id) loginOneSignal(profile.id);
  }, [profile?.id]);

  useEffect(() => {
    if (!session) logoutOneSignal();
  }, [session]);

  // Appearance: Light / Dark / Match my device / Set times (Settings → General).
  useEffect(() => {
    if (!profile) return;
    return startThemeWatcher(prefsFromProfile(profile));
  }, [profile?.id, profile?.dark_mode, profile?.theme_mode, profile?.theme_dark_from, profile?.theme_dark_until]);

  if (loading) return <Splash message="Loading…" />;
  if (!session) return <Login />;

  // Signed in but no roster profile (shouldn't normally happen — the DB trigger
  // links staff on first sign-in and rejects unknown emails).
  if (!profile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-sparrow-sage dark:bg-sparrow-dark-bg px-4">
        <div className="max-w-sm rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-8 text-center shadow-card">
          <h1 className="font-serif text-xl font-semibold">Not authorized</h1>
          <p className="mt-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            This account isn’t on the Sparrow staff roster. Ask an admin to add your email.
          </p>
          <button onClick={signOut} className="btn-primary mt-6 w-full">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  // Deactivated in Staff admin. Migration 0191 also blocks sign-in at the auth level;
  // this covers a session that was already open when they were deactivated.
  if (profile.active === false) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-sparrow-sage dark:bg-sparrow-dark-bg px-4">
        <div className="max-w-sm rounded-2xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-8 text-center shadow-card">
          <h1 className="font-serif text-xl font-semibold">Account deactivated</h1>
          <p className="mt-2 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            This account has been deactivated. If you think that's a mistake, contact a Sparrow admin.
          </p>
          <button onClick={signOut} className="btn-primary mt-6 w-full">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return <AppShell />;
}
