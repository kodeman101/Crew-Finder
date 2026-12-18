import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCache, type KeyValueStore } from './cache.ts';

/** An in-memory stand-in for AsyncStorage. */
function memoryStore(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  const store: KeyValueStore = {
    getItem: async (k) => m.get(k) ?? null,
    setItem: async (k, v) => void m.set(k, v),
    removeItem: async (k) => void m.delete(k),
    getAllKeys: async () => [...m.keys()],
    multiRemove: async (keys) => keys.forEach((k) => m.delete(k)),
  };
  return { m, store };
}

const crew = (id: string) => ({ id, name: `Crew ${id}`, code: 'K7QF2M', created_by: 'u1', created_at: '2026-12-01T00:00:00Z' });
const crewState = (id: string) => ({
  crew: crew(id),
  members: [
    {
      id: 'u2',
      name: 'Sam',
      color: 3,
      position: {
        user_id: 'u2',
        lat: -33.86,
        lng: 151.21,
        accuracy: 8,
        battery: 64,
        status: 'meet' as const,
        note: null,
        sharing: true,
        recorded_at: '2026-12-18T10:00:00Z',
        updated_at: '2026-12-18T10:00:01Z',
      },
    },
  ],
  meetup: null,
  map: null,
});

test('saves and reads back each kind of copy with the time it was saved', async () => {
  const { store } = memoryStore();
  const cache = createCache(store, () => 1000);
  await cache.saveMe({ userId: 'u1', profile: { id: 'u1', name: 'Kody', color: 2 } });
  await cache.saveCrews([crew('a'), crew('b')]);
  await cache.saveCrew(crewState('a'));

  assert.deepEqual(await cache.loadMe(), { data: { userId: 'u1', profile: { id: 'u1', name: 'Kody', color: 2 } }, savedAt: 1000 });
  assert.deepEqual((await cache.loadCrews())?.data.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(await cache.loadCrew('a'), { data: crewState('a'), savedAt: 1000 });
  assert.equal(await cache.loadCrew('b'), null);
});

test('ignores a copy that is missing, broken or from an older version', async () => {
  const { store } = memoryStore({
    'crew:cache:crews': '{not json',
    'crew:cache:me': JSON.stringify({ v: 0, savedAt: 1, data: { userId: 'u1' } }),
    'crew:cache:crew:a': JSON.stringify({ v: 2, savedAt: 'yesterday', data: {} }),
    'crew:cache:crew:b': JSON.stringify({ v: 1, savedAt: 1, data: {} }),
  });
  const cache = createCache(store);
  assert.equal(await cache.loadCrews(), null);
  assert.equal(await cache.loadMe(), null);
  assert.equal(await cache.loadCrew('a'), null);
  assert.equal(await cache.loadCrew('b'), null);
  assert.equal(await cache.loadCrew('nope'), null);
});

test('a storage failure never breaks the app', async () => {
  const broken: KeyValueStore = {
    getItem: async () => {
      throw new Error('disk');
    },
    setItem: async () => {
      throw new Error('full');
    },
    removeItem: async () => {
      throw new Error('disk');
    },
    getAllKeys: async () => [],
    multiRemove: async () => {},
  };
  const cache = createCache(broken);
  await cache.saveCrews([crew('a')]);
  assert.equal(await cache.loadCrews(), null);
  await cache.dropCrew('a');
});

test('dropping a crew removes its copy and its line in the list, keeping the list date', async () => {
  let t = 1000;
  const { store } = memoryStore();
  const cache = createCache(store, () => t);
  await cache.saveCrews([crew('a'), crew('b')]);
  await cache.saveCrew(crewState('a'));
  await cache.saveCrew(crewState('b'));
  t = 5000;
  await cache.dropCrew('a');

  assert.equal(await cache.loadCrew('a'), null);
  assert.ok(await cache.loadCrew('b'));
  assert.deepEqual(await cache.loadCrews(), { data: [crew('b')], savedAt: 1000 });
});

test('clearing removes only the offline copy, not the sign-in or sharing settings', async () => {
  const { m, store } = memoryStore({
    'sb-abc-auth-token': '{"access_token":"x"}',
    'crew:sharing': '1',
    'crew:pending': '{"lat":1}',
  });
  const cache = createCache(store);
  await cache.saveMe({ userId: 'u1', profile: { id: 'u1', name: 'Kody', color: 2 } });
  await cache.saveCrews([crew('a')]);
  await cache.saveCrew(crewState('a'));
  await cache.clear();

  assert.deepEqual([...m.keys()].sort(), ['crew:pending', 'crew:sharing', 'sb-abc-auth-token']);
});
