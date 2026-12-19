import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  signOut: () => Promise<void>;
  /** Merge a just-saved change into the in-memory profile. The profile is loaded once per
   *  session, so without this, screens that read it (e.g. Settings) show stale values after
   *  you navigate away and back -- even though the change was saved. */
  patchProfile: (patch: Partial<Profile>) => void;
}

const AuthContext = createContext<AuthState>({
  session: null,
  profile: null,
  loading: true,
  signOut: async () => {},
  patchProfile: () => {},
});

/** The profile picture Google gives us at sign-in, if any. */
function googlePhotoUrl(session: Session): string | null {
  const meta = (session.user.user_metadata ?? {}) as { avatar_url?: unknown; picture?: unknown };
  const url = typeof meta.avatar_url === 'string' && meta.avatar_url
    ? meta.avatar_url
    : typeof meta.picture === 'string' && meta.picture ? meta.picture : null;
  return url && /^https:\/\//i.test(url) ? url : null;
}

/** Keep profiles.photo_url in step with the person's Google picture. Staff can
 *  update their own row (profiles_update_self), so this is a plain update.
 *  Never blocks or breaks sign-in: any failure is ignored and the initials
 *  avatar shows instead. */
async function syncGooglePhoto(
  session: Session,
  profile: Profile,
  isActive: () => boolean,
  setProfile: (fn: (prev: Profile | null) => Profile | null) => void,
): Promise<void> {
  const url = googlePhotoUrl(session);
  if (!url || url === profile.photo_url) return;
  try {
    const { error } = await supabase.from('profiles').update({ photo_url: url }).eq('id', profile.id);
    if (error || !isActive()) return;
    setProfile((prev) => (prev && prev.id === profile.id ? { ...prev, photo_url: url } : prev));
  } catch {
    /* not important enough to surface */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  // Track the Supabase session (handles the OAuth redirect return automatically).
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Load the staff profile for the current session.
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    (async () => {
      if (!session) {
        setProfile(null);
        setLoading(false);
        return;
      }
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .single();
      if (active) {
        setProfile((data as Profile) ?? null);
        setLoading(false);
      }
      if (data) void syncGooglePhoto(session, data as Profile, () => active, setProfile);
    })();
    return () => {
      active = false;
    };
  }, [session]);

  async function signOut() {
    await supabase.auth.signOut();
    setProfile(null);
  }

  function patchProfile(patch: Partial<Profile>) {
    setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  return (
    <AuthContext.Provider value={{ session, profile, loading, signOut, patchProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  return useContext(AuthContext);
}
