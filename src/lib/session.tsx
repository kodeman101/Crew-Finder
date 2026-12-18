import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ensureSession, friendly, getProfile, type Profile } from './api';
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
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!configured) {
      setReady(true);
      return;
    }
    let live = true;
    (async () => {
      try {
        const uid = await ensureSession();
        const p = await getProfile(uid);
        if (!live) return;
        setUserId(uid);
        setProfile(p);
        setError(null);
      } catch (e) {
        if (live) setError(friendly(e));
      } finally {
        if (live) setReady(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [attempt]);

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
