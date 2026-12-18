/**
 * The offline copy: what the app last saw, kept on the phone so it still opens and shows your
 * crew with no signal. It holds who you are, your crews, and each crew's members, their last
 * positions, the meet-up and how the festival map lines up. (The festival map picture itself is a
 * file, kept by pictures.ts.) Each save replaces the one before. Leaving a crew removes its copy,
 * and "Delete my data" removes all of it.
 *
 * It takes the storage as an argument so the tests can run it without a phone. The app's copy,
 * on AsyncStorage, is `cache` in api.ts.
 */
import type { Crew, CrewState, Profile } from './api';

/** The part of AsyncStorage this needs. */
export type KeyValueStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
  multiRemove(keys: readonly string[]): Promise<void>;
};

export type Me = { userId: string; profile: Profile };
export type Saved<T> = { data: T; savedAt: number };

const PREFIX = 'crew:cache:';
// Bump when the saved shape changes, so an older copy is ignored instead of misread.
// 2: crews carry their festival map.
const VERSION = 2;

export function createCache(store: KeyValueStore, now: () => number = Date.now) {
  async function read<T>(key: string): Promise<Saved<T> | null> {
    try {
      const raw = await store.getItem(PREFIX + key);
      if (!raw) return null;
      const box = JSON.parse(raw) as { v?: unknown; savedAt?: unknown; data?: T };
      if (box?.v !== VERSION || typeof box.savedAt !== 'number' || box.data == null) return null;
      return { data: box.data, savedAt: box.savedAt };
    } catch {
      return null; // an unreadable copy is treated as no copy
    }
  }

  async function write<T>(key: string, data: T, savedAt = now()): Promise<void> {
    try {
      await store.setItem(PREFIX + key, JSON.stringify({ v: VERSION, savedAt, data }));
    } catch {
      // Phone storage full or unavailable: the app still works, just without a fresh copy.
    }
  }

  return {
    loadMe: () => read<Me>('me'),
    saveMe: (me: Me) => write('me', me),

    loadCrews: () => read<Crew[]>('crews'),
    saveCrews: (crews: Crew[]) => write('crews', crews),

    loadCrew: (crewId: string) => read<CrewState>(`crew:${crewId}`),
    saveCrew: (state: CrewState) => write(`crew:${state.crew.id}`, state),

    /** Forgets one crew: its own copy and its line in the crews list. */
    async dropCrew(crewId: string): Promise<void> {
      try {
        await store.removeItem(`${PREFIX}crew:${crewId}`);
      } catch {
        // nothing more we can do; the next successful load replaces it anyway
      }
      const list = await read<Crew[]>('crews');
      if (list?.data.some((c) => c.id === crewId)) {
        await write('crews', list.data.filter((c) => c.id !== crewId), list.savedAt);
      }
    },

    /** Removes the whole offline copy. Leaves the sign-in and sharing settings alone. Throws if it can't. */
    async clear(): Promise<void> {
      const keys = (await store.getAllKeys()).filter((k) => k.startsWith(PREFIX));
      if (keys.length) await store.multiRemove(keys);
    },
  };
}

export type Cache = ReturnType<typeof createCache>;
