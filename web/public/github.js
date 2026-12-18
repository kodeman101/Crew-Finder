// Crew Finder storage on GitHub. There is no server of our own: the page talks to api.github.com directly.
//
// - A crew is a secret gist on the GitHub account of the person who started it.
// - The crew's name and meet-up, and each member's name and position, are comments on that gist,
//   each encrypted (AES-GCM) with a key that only exists in the invite link. GitHub only ever sees ciphertext.
// - The invite link also carries the crew starter's GitHub token, so friends don't need a GitHub account.
//   Each person edits only their own comment, so two phones never overwrite each other.
// - GitHub allows about 500 writes an hour per account, shared by the whole crew, so position
//   uploads are spaced out by crew size (see writeGap) and reads use ETags, which GitHub doesn't count.
// - A festival map picture is a file in the gist (festival-map.txt), encrypted the same way. How it lines
//   up with the real world is kept with the crew's name, and each phone downloads the picture once.

import { b64, dataUrl, picStore, MAX_SPOTS } from './festmap.js';

const API = 'https://api.github.com';
const STATUSES = new Set(['ok', 'moving', 'meet', 'low', 'help']);
const MAX_MEMBERS = 40, MAX_CREWS = 10;
const TOKEN_PAGE = 'https://github.com/settings/tokens/new?scopes=gist&description=Crew%20Finder';
const GIST_NOTE = `# Crew Finder crew

This secret gist is a crew in Crew Finder, the festival friend-finder.
Its comments hold the crew's names and locations, encrypted with a key that only the invite link has.
festival-map.txt, if there is one, is the crew's festival map picture, encrypted the same way.

Delete this gist to end the crew and remove its data.
`;

/* ---------- small helpers ---------- */
const te = new TextEncoder(), td = new TextDecoder();
const MAP_FILE = 'festival-map.txt', MAP_MAX_TEXT = 900000, MAP_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const b64u = {
  enc: (u8) => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)),
};
const nowIso = () => new Date().toISOString();
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const numIn = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const iso = (v) => (typeof v === 'string' && v.length < 40 && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

class GhError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/* ---------- GitHub requests ---------- */
// One pause per token: after GitHub says "slow down" we wait instead of asking again and making it worse.
const pausedUntil = new Map();

async function gh(token, method, path, body, etag) {
  const until = pausedUntil.get(token) || 0;
  if (until > Date.now()) throw Object.assign(new GhError('rate', `GitHub asked Crew Finder to slow down. Trying again in ${Math.ceil((until - Date.now()) / 1000)} s.`), { until });
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', authorization: `Bearer ${token}` };
  if (body) headers['content-type'] = 'application/json';
  if (etag) headers['if-none-match'] = etag;
  let r;
  try { r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
  catch { throw new GhError('network', 'network'); }
  if (r.status === 304) return { status: 304 };
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (r.ok) return { status: r.status, data, etag: r.headers.get('etag'), scopes: r.headers.get('x-oauth-scopes') };
  const msg = String(data?.message || '');
  const retry = Number(r.headers.get('retry-after')), reset = Number(r.headers.get('x-ratelimit-reset'));
  if (r.status === 429 || (r.status === 403 && (/rate limit|abuse|secondary/i.test(msg) || r.headers.get('x-ratelimit-remaining') === '0'))) {
    // Wait as long as GitHub says (retry-after, or when the hourly allowance resets), at most 15 minutes.
    const until = Math.min(retry > 0 ? Date.now() + retry * 1000 : reset > 0 ? reset * 1000 : Date.now() + 60000, Date.now() + 15 * 60000);
    pausedUntil.set(token, until);
    throw Object.assign(new GhError('rate', 'GitHub asked Crew Finder to slow down. It will try again shortly.'), { until });
  }
  if (r.status === 401) throw new GhError('auth', 'The crew’s GitHub key has stopped working (it may have expired or been deleted). Whoever started the crew needs to start a new one.');
  if (r.status === 404) throw new GhError('gone', 'This crew has ended or the invite link is wrong.');
  if (r.status === 403) throw new GhError('auth', 'GitHub refused this. The key may be missing the “gist” permission.');
  throw new GhError('other', `GitHub error ${r.status}${msg ? `: ${msg}` : ''}`);
}

/* ---------- encryption ---------- */
const keys = new Map();
function cryptoKey(c) {
  if (!keys.has(c.key)) keys.set(c.key, crypto.subtle.importKey('raw', b64u.dec(c.key), 'AES-GCM', false, ['encrypt', 'decrypt']));
  return keys.get(c.key);
}
async function seal(c, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(c.id) }, await cryptoKey(c), te.encode(JSON.stringify(obj)));
  return `cf1.${b64u.enc(iv)}.${b64u.enc(new Uint8Array(ct))}`;
}
// Pictures are sealed to their own id, so an old or swapped file can't pass as the current map.
async function sealBytes(c, ad, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(ad) }, await cryptoKey(c), bytes);
  return `cf1.${b64u.enc(iv)}.${b64u.enc(new Uint8Array(ct))}`;
}
async function openBytes(c, ad, body) {
  const m = /^cf1\.([\w-]{16})\.([\w-]{20,})$/.exec(String(body || '').trim());
  if (!m) return null;
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.dec(m[1]), additionalData: te.encode(ad) }, await cryptoKey(c), b64u.dec(m[2]))); } catch { return null; }
}
const opened = new Map(); // comment body -> decrypted record, so a poll that changed one comment decrypts one
async function unseal(c, body) {
  const m = /^cf1\.([\w-]{16})\.([\w-]{20,})$/.exec(String(body || '').trim());
  if (!m) return null;
  const hit = opened.get(c.id + body);
  if (hit !== undefined) return hit;
  let rec = null;
  try { rec = JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.dec(m[1]), additionalData: te.encode(c.id) }, await cryptoKey(c), b64u.dec(m[2])))); } catch {}
  if (opened.size > 2000) opened.clear();
  opened.set(c.id + body, rec);
  return rec;
}

/* ---------- cleaning what other phones wrote (never trust it) ---------- */
function cleanMember(r, comment) {
  if (r?.kind !== 'member' || !isUuid(r.id)) return null;
  const p = r.pos && typeof r.pos === 'object' ? r.pos : {};
  let lat = numIn(p.lat, -90, 90), lng = numIn(p.lng, -180, 180);
  if (lat == null || lng == null) lat = lng = null;
  const battery = numIn(p.battery, 0, 100);
  return {
    id: r.id,
    name: text(r.name, 30) || 'Friend',
    color: Number.isInteger(r.color) && r.color >= 0 && r.color < 8 ? r.color : 0,
    position: {
      user_id: r.id, sharing: p.sharing === true && lat != null, lat, lng,
      accuracy: numIn(p.accuracy, 0, 1e6), battery: battery == null ? null : Math.round(battery),
      recorded_at: iso(p.recorded_at), status: STATUSES.has(p.status) ? p.status : 'ok', note: text(p.note, 80),
      // GitHub's own clock, so a phone with the wrong time can't look fresher than it is.
      updated_at: iso(comment.updated_at) || iso(r.at),
    },
  };
}
function cleanMeetup(m) {
  if (!m || typeof m !== 'object') return null;
  const lat = numIn(m.lat, -90, 90), lng = numIn(m.lng, -180, 180), label = text(m.label, 40);
  if (lat == null || lng == null || !label) return null;
  return { lat, lng, label, note: text(m.note, 80), meet_at: iso(m.meet_at), set_by: isUuid(m.set_by) ? m.set_by : null, updated_at: iso(m.updated_at) || nowIso() };
}
function cleanMap(m) {
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !/^[\w-]{8,40}$/.test(m.id)) return null;
  const size = (v) => (Number.isInteger(v) && v > 0 && v <= 8192 ? v : null);
  const w = size(m.w), h = size(m.h);
  if (!w || !h || !Array.isArray(m.pts)) return null;
  const pts = m.pts.slice(0, MAX_SPOTS)
    .map((p) => ({ x: numIn(p?.x, 0, w), y: numIn(p?.y, 0, h), lat: numIn(p?.lat, -90, 90), lng: numIn(p?.lng, -180, 180) }))
    .filter((p) => p.x != null && p.y != null && p.lat != null && p.lng != null);
  if (pts.length < 2) return null;
  return { id: m.id, w, h, type: MAP_TYPES.has(m.type) ? m.type : 'image/jpeg', pts, set_by: isUuid(m.set_by) ? m.set_by : null, updated_at: iso(m.updated_at) };
}

/* ---------- invite links ---------- */
// #join=<gist id>.<encryption key>.<GitHub token>. It's after the #, so it never reaches any server.
export function parseInvite(s) {
  const m = /(?:^|[#&?\s])join=([0-9a-f]{20,40})\.([\w-]{43})\.([\w]{20,255})(?![\w-])/.exec(String(s || '').trim());
  return m ? { id: m[1], key: m[2], token: m[3] } : null;
}

/* ---------- the backend the page uses ---------- */
export default function githubBackend({ ls, uid }) {
  let crews = ls.json('crew:crews', []).filter((c) => c && c.id && c.key && c.token);
  const save = () => ls.put('crew:crews', crews.map(({ id, key, token, name, mine, cid, crewCid, n, joined_at }) => ({ id, key, token, name, mine, cid, crewCid, n, joined_at })));
  const find = (id) => crews.find((c) => c.id === id);
  const etags = new Map(); // gist id -> { etag, list }
  const pics = new Map(); // gist id/map/picture id -> promise of { url }
  let myPos = ls.json('crew:mypos', { sharing: false, status: 'ok', note: null });
  const profile = () => ls.json('crew:profile', null);

  // Space uploads out so the whole crew stays under GitHub's ~500 writes an hour.
  const writeGap = (c) => Math.max(15000, (c.n || 4) * 8000);
  const STILL_GAP = 120000, STILL_M = 15;

  async function listComments(c) {
    const prev = etags.get(c.id);
    const r = await gh(c.token, 'GET', `/gists/${c.id}/comments?per_page=100`, null, prev?.etag);
    if (r.status === 304 && prev) return prev.list;
    const list = Array.isArray(r.data) ? r.data : [];
    etags.set(c.id, { etag: r.etag, list });
    return list;
  }

  async function readCrew(c) {
    const list = await listComments(c);
    let info = null, crewCid = null;
    const byId = new Map();
    for (const cm of list) {
      const rec = await unseal(c, cm.body);
      if (!rec) continue;
      if (rec.kind === 'crew' && !info) { info = rec; crewCid = cm.id; continue; }
      const m = cleanMember(rec, cm);
      if (!m) continue;
      if (m.id === uid && c.cid && cm.id !== c.cid) continue; // an old copy of me
      const had = byId.get(m.id);
      if (!had || (m.position.updated_at || '') > (had.m.position.updated_at || '')) byId.set(m.id, { m, cid: cm.id });
    }
    if (!info) throw new GhError('gone', 'This invite link doesn’t open a crew. Ask for a fresh link.');
    // Someone removed my comment, or I haven't been written yet: show me from what this phone knows.
    if (c.cid && !list.some((cm) => cm.id === c.cid)) c.cid = null;
    const me = byId.get(uid);
    if (me) c.cid = me.cid;
    const members = [...byId.values()].map((x) => x.m);
    if (!me) { const p = profile(); if (p) members.push(cleanMember(myRecord(), { updated_at: nowIso() })); }
    c.crewCid = crewCid;
    const name = text(info.name, 40) || 'Crew';
    if (c.name !== name || c.n !== members.length) { c.name = name; c.n = members.length; save(); }
    return { info, state: { crew: { id: c.id, code: c.id, name, created_at: iso(info.created_at) }, meetup: cleanMeetup(info.meetup), map: cleanMap(info.map), members, mine: !!c.mine } };
  }

  async function writeInfo(c, info) {
    const body = await seal(c, info);
    if (c.crewCid) await gh(c.token, 'PATCH', `/gists/${c.id}/comments/${c.crewCid}`, { body });
    else c.crewCid = (await gh(c.token, 'POST', `/gists/${c.id}/comments`, { body })).data.id;
    etags.delete(c.id);
  }

  function myRecord() {
    const p = profile() || { name: 'Friend', color: 0 };
    return { v: 1, kind: 'member', id: uid, name: p.name, color: p.color, pos: myPos, at: nowIso() };
  }

  async function writeMe(c) {
    const body = await seal(c, myRecord());
    if (c.cid) {
      try { await gh(c.token, 'PATCH', `/gists/${c.id}/comments/${c.cid}`, { body }); }
      catch (e) { if (e.code !== 'gone') throw e; c.cid = null; }
    }
    if (!c.cid) { const r = await gh(c.token, 'POST', `/gists/${c.id}/comments`, { body }); c.cid = r.data.id; save(); }
    c.wrote = { t: Date.now(), lat: myPos.lat, lng: myPos.lng };
  }

  function stop(c) {
    clearTimeout(c.timer); c.timer = null; c.dirty = false;
    (c.waiters || []).forEach((w) => w.res()); c.waiters = [];
  }

  // Marks my record as changed for one crew. The promise settles when that change has been uploaded.
  function sync(c, urgent) {
    c.dirty = true;
    if (urgent) c.urgent = true;
    const p = new Promise((res, rej) => (c.waiters ||= []).push({ res, rej }));
    pump(c);
    return p;
  }

  // Uploads now or as soon as GitHub's budget allows, one upload at a time, always the newest record.
  function pump(c) {
    if (c.busy || !c.dirty) return;
    clearTimeout(c.timer); c.timer = null;
    const now = Date.now(), since = now - (c.wrote?.t || 0);
    const moved = c.wrote?.lat == null || myPos.lat == null ? Infinity : dist(c.wrote, myPos);
    // After a dropped connection an urgent change (like "stop sharing") tries again straight away;
    // after GitHub says "slow down", everything waits as long as GitHub asked.
    const backoff = c.retryAt && (c.retryWhy === 'rate' || !c.urgent) ? c.retryAt - now : 0;
    const due = Math.max(0, backoff, c.urgent ? 2000 - since
      : Math.max(writeGap(c) - since, moved < STILL_M ? STILL_GAP - since : 0));
    if (due > 0) { c.timer = setTimeout(() => { c.timer = null; pump(c); }, due); return; }
    const urgent = c.urgent, waiters = c.waiters || [];
    c.dirty = c.urgent = false; c.waiters = []; c.retryAt = 0; c.retryWhy = null;
    c.busy = writeMe(c).then(
      () => waiters.forEach((w) => w.res()),
      (e) => {
        // Offline or busy: keep it and try again (this matters most for "stop sharing").
        if (e.code === 'network' || e.code === 'rate') {
          c.dirty = true; c.urgent ||= urgent; c.retryWhy = e.code;
          c.retryAt = e.code === 'rate' ? e.until || Date.now() + 60000 : Date.now() + 20000;
        }
        waiters.forEach((w) => w.rej(e));
      },
    ).finally(() => { c.busy = null; pump(c); });
  }

  const api = {
    kind: 'github',
    pollMs: (state) => Math.min(30000, Math.max(10000, (state?.members?.length || 1) * 2000)),
    parseInvite,

    async me() {
      return { profile: profile(), crews: crews.map((c) => ({ id: c.id, code: c.id, name: c.name || 'Crew', count: c.n || 1, mine: !!c.mine, created_at: c.joined_at })) };
    },

    async profile({ name, color }) {
      const p = { name: text(name, 30), color: Number.isInteger(color) && color >= 0 && color < 8 ? color : 0 };
      if (!p.name) throw new Error('Add your name.');
      ls.put('crew:profile', p);
      crews.forEach((c) => sync(c, true).catch(() => {}));
      return { id: uid, ...p };
    },

    /* GitHub account of the person starting crews (friends never need one) */
    github: {
      tokenPage: TOKEN_PAGE,
      account: () => ls.json('crew:gh', null),
      async connect(token) {
        token = String(token || '').trim();
        if (!/^[\w]{20,255}$/.test(token)) throw new Error('That doesn’t look like a GitHub token. It starts with ghp_ or github_pat_.');
        let r;
        try { r = await gh(token, 'GET', '/user'); } catch (e) { if (e.code === 'auth') throw new Error('GitHub didn’t accept that token. Check you copied all of it.'); throw e; }
        if (r.scopes != null && !r.scopes.split(/,\s*/).includes('gist')) throw new Error('That token can’t make gists. Make a new one with the “gist” box ticked.');
        const acct = { token, login: String(r.data?.login || '') };
        ls.put('crew:gh', acct);
        return acct;
      },
      disconnect() { ls.del('crew:gh'); },
    },

    async create({ name }) {
      const acct = ls.json('crew:gh', null);
      if (!acct?.token) throw new GhError('needs-github', 'Connect GitHub first.');
      name = text(name, 40);
      if (!name) throw new Error('Give your crew a name.');
      if (crews.length >= MAX_CREWS) throw new Error(`You can be in up to ${MAX_CREWS} crews. Leave an old one first.`);
      const key = b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
      const g = await gh(acct.token, 'POST', '/gists', { description: 'Crew Finder crew (encrypted)', public: false, files: { 'crew-finder.md': { content: GIST_NOTE } } });
      const c = { id: g.data.id, key, token: acct.token, name, mine: true, cid: null, crewCid: null, n: 1, joined_at: nowIso() };
      try {
        const info = { v: 1, kind: 'crew', name, created_at: nowIso(), created_by: uid, meetup: null, map: null };
        c.crewCid = (await gh(c.token, 'POST', `/gists/${c.id}/comments`, { body: await seal(c, info) })).data.id;
        await writeMe(c);
      } catch (e) {
        gh(acct.token, 'DELETE', `/gists/${c.id}`).catch(() => {});
        throw e;
      }
      crews.unshift(c); save();
      return { id: c.id, code: c.id, name };
    },

    async join({ invite }) {
      const inv = parseInvite(invite);
      if (!inv) throw new Error('That isn’t a Crew Finder invite link. Ask your friend to send it again.');
      const have = find(inv.id);
      if (have) return { id: have.id, code: have.id, name: have.name };
      if (crews.length >= MAX_CREWS) throw new Error(`You can be in up to ${MAX_CREWS} crews. Leave an old one first.`);
      const c = { ...inv, name: null, mine: false, cid: null, crewCid: null, n: 1, joined_at: nowIso() };
      const { state } = await readCrew(c);
      if (state.members.length >= MAX_MEMBERS) throw new Error(`That crew is full (${MAX_MEMBERS} people).`);
      await writeMe(c);
      c.n = state.members.length + 1;
      crews.unshift(c); save();
      return { id: c.id, code: c.id, name: c.name };
    },

    async crew({ code }) {
      const c = find(code);
      if (!c) throw new GhError('not-member', 'You’re not in this crew on this phone. Open the invite link again.');
      const { state } = await readCrew(c);
      if (!c.cid && !c.busy && !c.dirty && profile()) sync(c, true).catch(() => {});
      return state;
    },

    // Position and status. urgent = send now (status, note, stop sharing); otherwise as GitHub's budget allows.
    async pos({ pos, urgent }) {
      myPos = { ...myPos, ...pos };
      if (myPos.sharing === false) { myPos.lat = myPos.lng = myPos.accuracy = myPos.recorded_at = null; }
      ls.put('crew:mypos', myPos);
      const sent = crews.map((c) => sync(c, urgent));
      if (!urgent) { sent.forEach((p) => p.catch(() => {})); return { ok: true }; }
      const bad = (await Promise.allSettled(sent)).find((r) => r.status === 'rejected');
      if (bad) throw bad.reason;
      return { ok: true };
    },

    flush() { crews.forEach((c) => { if (c.dirty) { if (c.retryWhy !== 'rate') c.retryAt = 0; pump(c); } }); },

    async meet({ code, meetup }) {
      const c = find(code);
      if (!c) throw new Error('You’re not in this crew any more.');
      etags.delete(c.id); // read fresh so we don't undo someone else's change
      const { info } = await readCrew(c);
      info.meetup = meetup ? cleanMeetup({ ...meetup, set_by: uid, updated_at: nowIso() }) : null;
      if (meetup && !info.meetup) throw new Error('Pick a spot and give it a name.');
      await writeInfo(c, info);
      return { ok: true };
    },

    /* the festival map: a picture everyone sees the crew on */
    // image (a new picture: { bytes, type, w, h }) is optional when only the spots changed.
    async saveMap({ code, image, pts }) {
      const c = find(code);
      if (!c) throw new Error('You’re not in this crew any more.');
      etags.delete(c.id);
      const { info } = await readCrew(c);
      let pic = cleanMap(info.map);
      if (image) {
        const id = b64u.enc(crypto.getRandomValues(new Uint8Array(12)));
        const content = await sealBytes(c, `${c.id}/map/${id}`, image.bytes);
        if (content.length > MAP_MAX_TEXT) throw new Error('That picture is too big to share. Try a smaller screenshot of the map.');
        // The picture goes up first, so nobody is pointed at a picture that isn't there yet.
        await gh(c.token, 'PATCH', `/gists/${c.id}`, { files: { [MAP_FILE]: { content } } });
        await picStore.put(c.id, { id, type: image.type, bytes: image.bytes });
        pic = { id, w: image.w, h: image.h, type: image.type };
      }
      if (!pic) throw new Error('Add the festival map picture first.');
      const map = cleanMap({ ...pic, pts, set_by: uid, updated_at: nowIso() });
      if (!map) throw new Error('Match at least two spots on the picture and the real map.');
      info.map = map;
      await writeInfo(c, info);
      return map;
    },

    async removeMap({ code }) {
      const c = find(code);
      if (!c) throw new Error('You’re not in this crew any more.');
      etags.delete(c.id);
      const { info } = await readCrew(c);
      info.map = null;
      await writeInfo(c, info);
      await gh(c.token, 'PATCH', `/gists/${c.id}`, { files: { [MAP_FILE]: null } }).catch(() => {});
      picStore.del(c.id);
      return { ok: true };
    },

    // The picture for a crew's map, from this phone if it has it, otherwise downloaded once from the gist.
    mapImage({ code, map }) {
      const c = find(code);
      if (!c || !map) return Promise.reject(new Error('No festival map.'));
      const k = `${c.id}/map/${map.id}`;
      if (!pics.has(k)) {
        pics.set(k, (async () => {
          const have = await picStore.get(c.id);
          if (have?.id === map.id && have.bytes) return { url: dataUrl(have.bytes, map.type) };
          const r = await gh(c.token, 'GET', `/gists/${c.id}`);
          const f = r.data?.files?.[MAP_FILE];
          const bytes = f && !f.truncated ? await openBytes(c, k, f.content) : null;
          if (!bytes) throw new GhError('other', 'Couldn’t open the festival map. Whoever added it can try adding it again.');
          await picStore.put(c.id, { id: map.id, type: map.type, bytes });
          return { url: dataUrl(bytes, map.type) };
        })());
        pics.get(k).catch(() => setTimeout(() => pics.delete(k), 30000)); // try again later
      }
      return pics.get(k);
    },

    async leave({ code }) {
      const c = find(code);
      if (c) {
        stop(c);
        if (c.cid) await gh(c.token, 'DELETE', `/gists/${c.id}/comments/${c.cid}`).catch((e) => { if (e.code !== 'gone' && e.code !== 'auth') throw e; });
      }
      picStore.del(code);
      crews = crews.filter((x) => x.id !== code); save();
      return { ok: true };
    },

    // Deletes the crew's gist: the crew and everything in it are gone for everyone.
    async end({ code }) {
      const c = find(code);
      if (!c) return { ok: true };
      stop(c);
      await gh(c.token, 'DELETE', `/gists/${c.id}`).catch((e) => { if (e.code !== 'gone') throw e; });
      picStore.del(code);
      crews = crews.filter((x) => x.id !== code); save();
      return { ok: true };
    },

    async forget() {
      for (const c of [...crews]) await (c.mine ? api.end({ code: c.id }) : api.leave({ code: c.id }));
      ['crew:crews', 'crew:mypos', 'crew:profile', 'crew:gh'].forEach((k) => ls.del(k));
      return { ok: true };
    },

    invite(code) {
      const c = find(code);
      return c ? `${location.origin}${location.pathname}#join=${c.id}.${c.key}.${c.token}` : null;
    },
  };
  return api;
}

function dist(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
