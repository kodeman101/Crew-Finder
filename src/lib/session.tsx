import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { cache, ensureSession, friendly, getProfile, type Profile } from './api';
import { configured } from './supabase';

type SessionState = {
  ready: boolean;
  userId: string | null;
  profile: Profile | null;
  error: string | null;
  setProfile: (p: Profile | null) => void;
  retry: () => void;
};

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfileState] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!configured) {
      setReady(true);
      return;
    }
    let live = true;
    (async () => {
      // Open straight away with who you were last time. That's all there is with no signal,
      // and it saves waiting on the network at every launch. The server check below follows.
      const saved = await cache.loadMe();
      if (live && saved) {
        setUserId(saved.data.userId);
        setProfileState(saved.data.profile);
        setError(null);
        setReady(true);
      }
      try {
        const uid = await ensureSession();
        const p = await getProfile(uid);
        if (!live) return;
        // A different sign-in (the old one ran out): the saved crews belong to someone else now.
        if (saved && saved.data.userId !== uid) await cache.clear().catch(() => {});
        setUserId(uid);
        setProfileState(p);
        setError(null);
        if (p) await cache.saveMe({ userId: uid, profile: p });
      } catch (e) {
        // With a saved copy on screen, keep it: the screens show their own "no signal" notes.
        if (live && !saved) setError(friendly(e));
      } finally {
        if (live) setReady(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [attempt]);

  const setProfile = useCallback(
    (p: Profile | null) => {
      setProfileState(p);
      if (p && userId) cache.saveMe({ userId, profile: p });
    },
    [userId],
  );

  const retry = useCallback(() => {
    setReady(false);
    setAttempt((n) => n + 1);
  }, []);

  return <Ctx.Provider value={{ ready, userId, profile, error, setProfile, retry }}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be inside SessionProvider');
  return v;
}
