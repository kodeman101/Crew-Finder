// Crew Finder backend: one Netlify Function with data in Netlify Blobs. No accounts, no keys to set up.
// Each phone makes its own random id and secret token (kept in the browser). Only crew members can read a crew.
import { getStore } from '@netlify/blobs';

const STATUSES = new Set(['ok', 'moving', 'meet', 'low', 'help']);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_MEMBERS = 60, MAX_CREWS = 20;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

let store;
const db = () => (store ??= getStore({ name: 'crew-finder', consistency: 'strong', region: process.env.BLOBS_REGION || 'ap-southeast-2' }));
const get = (key) => db().get(key, { type: 'json' });

// Read-modify-write with an ETag check, so two phones writing at once never overwrite each other.
// fn returns the new value, undefined for "no change" or null to delete.
async function update(key, fn) {
  for (let i = 0; i < 8; i++) {
    const cur = await db().getWithMetadata(key, { type: 'json' });
    const next = await fn(cur ? structuredClone(cur.data) : null);
    if (next === undefined) return cur?.data ?? null;
    if (next === null) { if (cur) await db().delete(key); return null; }
    const r = cur ? await db().setJSON(key, next, { onlyIfMatch: cur.etag }) : await db().setJSON(key, next, { onlyIfNew: true });
    if (r.modified) return next;
    await sleep(40 + Math.random() * 120);
  }
  fail(503, 'The server is busy. Try again in a moment.');
}

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const str = (v, max, required, what) => {
  if (v == null || v === '') { if (required) fail(400, `Add ${what}.`); return null; }
  if (typeof v !== 'string') fail(400, `Check ${what}.`);
  const t = v.trim().slice(0, max);
  if (required && !t) fail(400, `Add ${what}.`);
  return t || null;
};
const num = (v, lo, hi) => (v == null ? null : typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fail(400, 'Bad number.'));
const iso = (v) => (v == null ? null : typeof v === 'string' && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : fail(400, 'Bad time.'));
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const ukey = (id) => `u/${id}`, ckey = (code) => `c/${code}`;
const publicPos = (u) => ({ user_id: u.id, ...(u.pos || {}) });

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 4000) fail(413, 'Too much data.');
    let body; try { body = JSON.parse(raw || '{}'); } catch { fail(400, 'Bad request.'); }
    const uid = req.headers.get('x-uid') || '', token = req.headers.get('x-token') || '';
    if (!/^[0-9a-f-]{36}$/.test(uid) || token.length < 20 || token.length > 200) fail(401, 'This browser has no Crew Finder id yet. Reload the page.');
    const tok = await sha256(token);
    const own = (u) => { if (!u) fail(401, 'Pick your name first.'); if (u.tok !== tok) fail(403, 'This id belongs to another phone.'); return u; };
    const me = async () => own(await get(ukey(uid)));
    const crewFor = async (code) => { const c = await get(ckey(normCode(code))); if (!c || !c.members.includes(uid)) fail(404, 'You’re not in this crew any more.'); return c; };

    switch (body.op) {
      case 'me': {
        const u = await get(ukey(uid));
        if (!u) return json({ profile: null, crews: [] });
        own(u);
        const crews = (await Promise.all(u.crews.map((c) => get(ckey(c))))).filter((c) => c && c.members.includes(uid))
          .map((c) => ({ id: c.code, code: c.code, name: c.name, created_at: c.created_at, count: c.members.length }))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return json({ profile: { id: u.id, name: u.name, color: u.color }, crews });
      }
      case 'profile': {
        const name = str(body.name, 30, true, 'your name');
        const color = Number.isInteger(body.color) && body.color >= 0 && body.color < 8 ? body.color : 0;
        const u = await update(ukey(uid), (u) => {
          if (!u) return { id: uid, tok, name, color, crews: [], pos: { status: 'ok', sharing: false }, created_at: now() };
          own(u); u.name = name; u.color = color; return u;
        });
        return json({ id: u.id, name: u.name, color: u.color });
      }
      case 'create': {
        const name = str(body.name, 40, true, 'a crew name');
        const u = await me();
        if (u.crews.length >= MAX_CREWS) fail(400, `You can be in up to ${MAX_CREWS} crews. Leave an old one first.`);
        let crew;
        for (let i = 0; i < 6 && !crew; i++) {
          const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
          const c = { code, name, created_at: now(), created_by: uid, members: [uid], meetup: null };
          if ((await db().setJSON(ckey(code), c, { onlyIfNew: true })).modified) crew = c;
        }
        if (!crew) fail(503, 'Couldn’t make a code. Try again.');
        await update(ukey(uid), (u) => { own(u); if (!u.crews.includes(crew.code)) u.crews.push(crew.code); return u; });
        return json({ id: crew.code, code: crew.code, name: crew.name });
      }
      case 'join': {
        const code = normCode(body.code);
        if (code.length < 6) fail(400, 'Invite codes are 6 letters and numbers.');
        const u = await me();
        if (!u.crews.includes(code) && u.crews.length >= MAX_CREWS) fail(400, `You can be in up to ${MAX_CREWS} crews. Leave an old one first.`);
        const c = await update(ckey(code), (c) => {
          if (!c) fail(404, 'No crew with that code. Check it and try again.');
          if (c.members.includes(uid)) return undefined;
          if (c.members.length >= MAX_MEMBERS) fail(400, 'That crew is full.');
          c.members.push(uid); return c;
        });
        await update(ukey(uid), (u) => { own(u); if (u.crews.includes(code)) return undefined; u.crews.push(code); return u; });
        return json({ id: c.code, code: c.code, name: c.name });
      }
      case 'leave': {
        const code = normCode(body.code);
        await me();
        await update(ckey(code), (c) => {
          if (!c || !c.members.includes(uid)) return undefined;
          c.members = c.members.filter((m) => m !== uid);
          return c.members.length ? c : null;
        });
        await update(ukey(uid), (u) => { own(u); u.crews = u.crews.filter((c) => c !== code); return u; });
        return json({ ok: true });
      }
      case 'crew': {
        await me();
        const c = await crewFor(body.code);
        const users = (await Promise.all(c.members.map((m) => get(ukey(m))))).filter(Boolean);
        return json({
          crew: { id: c.code, code: c.code, name: c.name, created_at: c.created_at },
          meetup: c.meetup,
          members: users.map((u) => ({ id: u.id, name: u.name, color: u.color, position: publicPos(u) })),
        });
      }
      case 'pos': {
        const p = body.pos || {}, clean = {};
        if ('sharing' in p) clean.sharing = !!p.sharing;
        if ('lat' in p) clean.lat = num(p.lat, -90, 90);
        if ('lng' in p) clean.lng = num(p.lng, -180, 180);
        if ('accuracy' in p) clean.accuracy = num(p.accuracy, 0, 1e6);
        if ('battery' in p) clean.battery = p.battery == null ? null : Math.round(num(p.battery, 0, 100));
        if ('recorded_at' in p) clean.recorded_at = iso(p.recorded_at);
        if ('status' in p) clean.status = STATUSES.has(p.status) ? p.status : fail(400, 'Unknown status.');
        if ('note' in p) clean.note = str(p.note, 80, false, 'a note');
        const u = await update(ukey(uid), (u) => {
          own(u);
          const prev = u.pos || {};
          // Ignore a position older than the one already saved (an upload that was stuck offline).
          if (clean.recorded_at && prev.recorded_at && clean.recorded_at < prev.recorded_at && clean.sharing !== false) { delete clean.lat; delete clean.lng; delete clean.accuracy; delete clean.recorded_at; }
          u.pos = { ...prev, ...clean, updated_at: now() };
          return u;
        });
        return json(publicPos(u));
      }
      case 'meet': {
        await me();
        const code = normCode(body.code);
        const m = body.meetup;
        const meetup = m == null ? null : {
          lat: num(m.lat, -90, 90) ?? fail(400, 'Pick a spot.'), lng: num(m.lng, -180, 180) ?? fail(400, 'Pick a spot.'),
          label: str(m.label, 40, true, 'a name for the spot'), note: str(m.note, 80, false, 'a note'), meet_at: iso(m.meet_at),
          set_by: uid, updated_at: now(),
        };
        await update(ckey(code), (c) => { if (!c || !c.members.includes(uid)) fail(404, 'You’re not in this crew any more.'); c.meetup = meetup; return c; });
        return json({ ok: true, meetup });
      }
      case 'forget': {
        const u = await me();
        for (const code of u.crews) {
          await update(ckey(code), (c) => {
            if (!c || !c.members.includes(uid)) return undefined;
            c.members = c.members.filter((m) => m !== uid);
            if (c.meetup?.set_by === uid) c.meetup = { ...c.meetup, set_by: null };
            return c.members.length ? c : null;
          });
        }
        await db().delete(ukey(uid));
        return json({ ok: true });
      }
      default: fail(400, 'Unknown request.');
    }
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong on the server. Try again.' }, 500);
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

export const config = { path: '/api' };
