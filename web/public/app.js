// Crew Finder website. Runs entirely on GitHub: GitHub Pages serves this page, and each crew's data is kept
// encrypted in a secret gist (see github.js). The same page also runs as a demo with sample friends (demo.js).
// Browsers only share GPS while the page is open, so this is the "no install" version.

import { fit, shrink, warpedLayer, MAX_SPOTS } from './festmap.js';

const DEMO = document.documentElement.dataset.mode === 'demo';

/* ---------------- storage (can be missing, e.g. in private browsing) ---------------- */
// The demo keeps its own keys, so trying it on the same site never touches your real name or crews.
const NS = DEMO ? 'demo:' : '';
const mem = new Map();
const ls = {
  get(k) { k = NS + k; try { const v = localStorage.getItem(k); if (v != null) return v; } catch {} return mem.has(k) ? mem.get(k) : null; },
  set(k, v) { k = NS + k; mem.set(k, v); try { localStorage.setItem(k, v); } catch {} },
  del(k) { k = NS + k; mem.delete(k); try { localStorage.removeItem(k); } catch {} },
  json(k, d) { try { return JSON.parse(ls.get(k)) ?? d; } catch { return d; } },
  put(k, v) { ls.set(k, JSON.stringify(v)); },
};
const sess = {
  get(k) { k = NS + k; try { const v = sessionStorage.getItem(k); if (v != null) return v; } catch {} return mem.get('s:' + k) ?? null; },
  set(k, v) { k = NS + k; mem.set('s:' + k, v); try { sessionStorage.setItem(k, v); } catch {} },
  del(k) { k = NS + k; mem.delete('s:' + k); try { sessionStorage.removeItem(k); } catch {} },
};

/* ---------------- identity & backend ---------------- */
// Each browser gets a random id. No accounts.
const ME = (() => {
  const m = ls.json('crew:me', null);
  if (m?.id) return m;
  const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
  const id = crypto.randomUUID ? crypto.randomUUID() : `${hex(4)}-${hex(2)}-4${hex(2).slice(1)}-a${hex(2).slice(1)}-${hex(6)}`;
  ls.put('crew:me', { id });
  return { id };
})();
const B = (await import(DEMO ? './demo.js' : './github.js')).default({ ls, uid: ME.id });
const GEO = B.geo || navigator.geolocation;

/* ---------------- constants & helpers ---------------- */
const PIN = ['#FF4F2E', '#3B82F6', '#8B5CF6', '#10B981', '#C98A12', '#EC4899', '#0891B2', '#A16207'];
const ST = {
  ok: ['All good', '#5B4A3D'], moving: ['On the move', '#3B82F6'], meet: ['Heading to meet-up', '#FF4F2E'],
  low: ['Low battery', '#C98A12'], help: ['Need help', '#E5243F'],
};
const STALE_MIN = 20, HELP_MIN = 180;
const THROTTLE = { ms: 15000, m: 20 };
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pin = (i) => PIN[Math.abs(Number(i) || 0) % PIN.length];
const st = (k) => ST[k] || ST.ok;
const rad = (d) => (d * Math.PI) / 180;
function distM(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
const point = (b) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((b % 360) + 360) % 360) / 45) % 8];
const fmtDist = (m) => (m < 10 ? 'under 10 m' : m < 1000 ? `${Math.round(m / 5) * 5} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const ageMin = (iso) => (iso && !isNaN(Date.parse(iso)) ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);
function ago(iso) {
  const m = Math.round(ageMin(iso));
  if (!isFinite(m)) return 'never';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min ago` : 'over a day ago';
}
const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function until(iso) {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60000), a = Math.abs(m);
  const s = a < 60 ? `${a} min` : `${Math.floor(a / 60)} h${a % 60 ? ` ${a % 60} min` : ''}`;
  return m === 0 ? 'now' : m > 0 ? `in ${s}` : `${s} ago`;
}
function friendly(e) {
  const m = e?.message || String(e);
  if (e?.code === 'network' || /fetch|network|offline|timed? ?out/i.test(m)) return 'No connection right now. It will catch up when you have signal.';
  return m;
}
const av = (name, color, size = 36, ring) =>
  `<span class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px;background:${pin(color)};${ring ? `border:3px solid ${ring}` : ''}">${esc((String(name || '?').trim()[0] || '?').toUpperCase())}</span>`;
const tag = (k) => `<span class="tag" style="background:${st(k)[1]}">${esc(st(k)[0])}</span>`;
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 3500); }
async function busy(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } finally { if (btn) btn.disabled = false; } }

/* ---------------- state ---------------- */
const S = { uid: ME.id, profile: null, view: null, myPos: null, heading: null, watch: null, timers: [], gen: 0, map: null, maps: [], mapKey: null, proj: null, layers: null, fitted: false, wake: null, pickMeet: false, geoDenied: false };
const PICS = new Map(); // crew id/picture id -> { url } | { loading } | { err, t }: festival map pictures this page has opened
const festView = () => ls.get('crew:mapview') !== 'street';
const osm = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' });
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sharing = () => ls.get('crew:sharing') === '1';
const where = (m) => (m.position?.sharing && m.position.lat != null && m.position.lng != null ? { lat: m.position.lat, lng: m.position.lng } : null);
if (B.banner) { $('#banner').textContent = B.banner; $('#banner').hidden = false; }

/* ---------------- location sharing ---------------- */
let lastSent = ls.json('crew:last', null);
async function report(p, force) {
  if (!force && !sharing()) return;
  const fix = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy ?? null, t: p.timestamp || Date.now() };
  if (!force && lastSent && fix.t - lastSent.t < THROTTLE.ms && distM(lastSent, fix) < THROTTLE.m) return;
  if (!force && lastSent && (fix.acc ?? 0) > 80 && (lastSent.acc ?? 999) < fix.acc && fix.t - lastSent.t < 120000) return;
  lastSent = fix;
  ls.put('crew:last', fix);
  let battery = null;
  try { const b = await navigator.getBattery?.(); if (b) battery = Math.round(b.level * 100); } catch {}
  // The backend keeps the newest position and sends it when it can (spaced out, and again after a dead spot).
  B.pos({ pos: { lat: fix.lat, lng: fix.lng, accuracy: fix.acc, battery, sharing: true, recorded_at: new Date(fix.t).toISOString() }, urgent: !!force }).catch(() => {});
}
addEventListener('online', () => B.flush?.());
function startWatch() {
  if (S.watch != null || !GEO) return;
  S.watch = GEO.watchPosition(
    (p) => { S.myPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; report(p); onPos(); },
    (e) => { if (e.code === 1) { S.geoDenied = true; onPos(); } },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
}
async function setSharing(on) {
  if (on) {
    if (!GEO) return toast('This browser can’t share location.');
    ls.set('crew:sharing', '1');
    S.geoDenied = false;
    GEO.getCurrentPosition((p) => { S.myPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; report(p, true); onPos(); },
      (e) => { if (e.code === 1) { S.geoDenied = true; ls.set('crew:sharing', '0'); onPos(); } }, { enableHighAccuracy: true, timeout: 20000 });
    startWatch();
    keepAwake(true);
  } else {
    ls.set('crew:sharing', '0');
    ls.del('crew:last'); lastSent = null;
    keepAwake(false);
    try { await B.pos({ pos: { sharing: false }, urgent: true }); }
    catch { toast('No signal. Your crew will stop seeing you as soon as you’re back online.'); }
  }
  refresh();
}
async function keepAwake(on) {
  if (DEMO) return; // the claude.ai frame doesn't allow it
  try {
    if (on && 'wakeLock' in navigator && !S.wake && document.visibilityState === 'visible') { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => (S.wake = null)); }
    if (!on && S.wake) { await S.wake.release(); S.wake = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (sharing()) keepAwake(true); B.flush?.(); refresh(); } });

/* ---------------- routing ---------------- */
// The demo keeps its route in memory (the claude.ai frame doesn't pass #paths through); GitHub Pages uses the URL hash.
const MEM_ROUTES = !!B.memoryRouting;
let memHash = '';
const curHash = () => (MEM_ROUTES ? memHash : location.hash.slice(1));
function go(hash) {
  const h = hash.replace(/^#/, '');
  if (MEM_ROUTES) { memHash = h; return route(); }
  if (location.hash.slice(1) === h) route(); else location.hash = h;
}
if (!MEM_ROUTES) addEventListener('hashchange', route);
function header(title, back, act) {
  $('#title').textContent = title;
  $('#back').hidden = !back; $('#back').onclick = back || null;
  $('#act').hidden = !act; if (act) { $('#act').textContent = act[0]; $('#act').onclick = act[1]; }
}
function teardown() {
  S.gen++;
  S.timers.forEach(clearTimeout); S.timers = [];
  if (S.map) S.maps.push(S.map);
  dropMaps();
  S.map = null; S.layers = null; S.mapKey = null; S.proj = null;
  window.removeEventListener('deviceorientationabsolute', onOrient); window.removeEventListener('deviceorientation', onOrient);
  S.fitted = false; S.pickMeet = false;
  $('#sheet').hidden = true;
}
// Maps are removed once they've finished any animation, or Leaflet can trip over itself.
function dropMaps() {
  S.maps.splice(0).forEach((m) => { try { m.stop(); m.off(); } catch {} setTimeout(() => { try { m.remove(); } catch {} }, 400); });
}
let onPos = () => {};
let refresh = () => {};
// Checks for updates while the page is in front, as often as the backend allows.
function poll(load, getState) {
  const gen = S.gen;
  const next = () => { if (gen === S.gen) S.timers.push(setTimeout(run, B.pollMs(getState()))); };
  const run = async () => { if (gen !== S.gen) return; if (document.visibilityState === 'visible') await load(); next(); };
  next();
}

async function route() {
  teardown();
  onPos = () => {}; refresh = () => {};
  const app = $('#app');
  let h = curHash();
  if (h.startsWith('join=')) {
    // Keep the invite for after the name step, and take its key out of the address bar and history.
    if (B.parseInvite?.('#' + h)) sess.set('crew:join', '#' + h);
    else toast('That invite link is incomplete. Ask your friend to send it again.');
    if (!MEM_ROUTES) history.replaceState(null, '', location.pathname + location.search);
    else memHash = '';
    h = '';
  }
  if (!S.profile) {
    try { S.profile = (await B.me()).profile; }
    catch (e) { header('Crew Finder'); app.innerHTML = `<div class="card"><h2>Can’t start</h2><p class="mu">${esc(friendly(e))}</p><button class="btn full" id="retry">Try again</button></div>`; $('#retry').onclick = route; return; }
  }
  if (sharing()) { startWatch(); B.flush?.(); }
  if (!S.profile) return profileView(app);
  const pending = sess.get('crew:join');
  if (pending) {
    sess.del('crew:join');
    header('Crew Finder');
    app.innerHTML = '<p class="mu">Joining the crew…</p>';
    try { const c = await B.join({ invite: pending }); return go(`#crew/${c.id}`); } catch (e) { toast(friendly(e)); }
  }
  let m;
  if ((m = h.match(/^crew\/([A-Za-z0-9-]{6,40})$/))) return crewView(app, m[1]);
  if ((m = h.match(/^crew\/([A-Za-z0-9-]{6,40})\/map$/))) return mapSetupView(app, m[1]);
  if ((m = h.match(/^find\/([A-Za-z0-9-]{6,40})\/([0-9a-f-]{36}|meetup)$/))) return findView(app, m[1], m[2]);
  homeView(app);
}

/* ---------------- views ---------------- */
function profileView(app, editing) {
  header(editing ? 'Your pin' : 'Crew Finder', editing ? () => go('#') : null);
  let color = S.profile?.color ?? Math.floor(Math.random() * PIN.length);
  app.innerHTML = `<div class="card"><div class="row" style="margin-bottom:6px"><span id="pv"></span><h2 style="margin:0">${editing ? 'Edit your pin' : 'Find your crew at the festival'}</h2></div>
  ${editing ? '' : `<p class="mu">Pick the name and colour your friends will see on the map. No email or password needed.${sess.get('crew:join') ? ' Then you’ll join your friend’s crew.' : ''}</p>`}
  <label for="n">Your name</label><input id="n" maxlength="30" placeholder="e.g. Kody" value="${esc(S.profile?.name || '')}">
  <label>Pin colour</label><div class="wrap" id="cols"></div>
  <button class="btn full" id="save">${editing ? 'Save' : 'Continue'}</button><p class="err" id="e"></p></div>`;
  const draw = () => {
    $('#pv').innerHTML = av($('#n').value || '?', color, 48);
    $('#cols').innerHTML = PIN.map((c, i) => `<button class="chip" style="width:44px;min-height:44px;padding:0;background:${c};border:3px solid ${i === color ? '#F7ECDF' : 'transparent'}" data-i="${i}" aria-label="Pin colour ${i + 1}" aria-pressed="${i === color}"></button>`).join('');
  };
  draw();
  $('#n').oninput = draw;
  $('#cols').onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { color = +b.dataset.i; draw(); } };
  $('#save').onclick = async () => {
    const name = $('#n').value.trim();
    if (!name) return ($('#e').textContent = 'Add the name your friends know you by.');
    try { S.profile = await B.profile({ name, color }); go('#'); }
    catch (e) { $('#e').textContent = friendly(e); }
  };
}

async function homeView(app) {
  header('Crew Finder');
  const acct = B.github?.account();
  app.innerHTML = `<button class="li" id="me" style="border:0;margin-bottom:8px">${av(S.profile.name, S.profile.color, 44)}<span><b style="font-size:22px">Hi ${esc(S.profile.name)}</b><small>Tap to change your name or colour</small></span></button>
  <div class="card"><h2>Your crews</h2><div id="crews"><p class="mu">Loading…</p></div></div>
  <div class="card"><h2>Start a crew</h2><label for="cn">Crew name</label><input id="cn" maxlength="40" placeholder="e.g. Falls Festival 2027"><button class="btn full" id="create">Create crew</button>
    ${B.github && !acct ? '<p class="mu" style="margin-top:10px">Starting a crew needs a free GitHub account, just for you. Friends you invite don’t need one.</p>' : ''}</div>
  <div class="card"><h2>Join a crew</h2><p class="mu">Open the invite link your friend sent you, or paste it here.</p><label for="code">Invite link</label><input id="code" placeholder="Paste the invite link" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn ink full" id="join">Join</button></div>
  <p class="err" id="e"></p>
  <p class="mu" style="margin:6px 0 14px">This web version shares your location only while this page is open. Add it to your home screen for one-tap access.</p>
  ${acct ? `<p class="mu" style="margin:0 0 14px">GitHub: connected as @${esc(acct.login)}. <button class="lnk" id="ghoff">Disconnect</button></p>` : ''}
  <button class="btn danger sm" id="forget">Delete my data</button>`;
  $('#me').onclick = () => profileView(app, true);
  const err = (e) => ($('#e').textContent = friendly(e));
  try {
    const { crews } = await B.me();
    $('#crews').innerHTML = crews.length ? crews.map((c) => `<button class="li" data-id="${esc(c.id)}"><span><b>${esc(c.name)}</b><small>${c.mine ? 'Started by you' : 'Joined'} · ${c.count} ${c.count === 1 ? 'person' : 'people'}</small></span></button>`).join('')
      : '<p class="mu">You’re not in a crew yet. Start one and send the link to your friends, or open theirs.</p>';
    $('#crews').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) go(`#crew/${b.dataset.id}`); };
  } catch (e) { err(e); }
  const create = () => busy($('#create'), async () => {
    const n = $('#cn').value.trim(); if (!n) return ($('#e').textContent = 'Give your crew a name, like the festival you’re going to.');
    if (B.github && !B.github.account()) return githubSheet(create);
    try { const c = await B.create({ name: n }); sess.set('crew:new', c.id); go(`#crew/${c.id}`); }
    catch (e) { if (e.code === 'needs-github' || (e.code === 'auth' && B.github)) { B.github.disconnect(); githubSheet(create); } else err(e); }
  });
  $('#create').onclick = create;
  $('#join').onclick = () => busy($('#join'), async () => {
    const v = $('#code').value.trim(); if (!v) return ($('#e').textContent = 'Paste the invite link your friend sent you.');
    try { const c = await B.join({ invite: v }); go(`#crew/${c.id}`); } catch (e) { err(e); }
  });
  $('#ghoff') && ($('#ghoff').onclick = () => confirmSheet('Disconnect GitHub?', 'Crews you already started keep working. You’ll need to connect again to start a new one.', 'Disconnect', () => { B.github.disconnect(); homeView(app); }));
  $('#forget').onclick = () => confirmSheet('Delete everything about you?', `This removes your name, location and crews from Crew Finder${B.github ? ', and deletes the crews you started for everyone' : ''}. It can’t be undone.`, 'Delete', async () => {
    try {
      await setSharing(false); await B.forget();
      ['crew:me', 'crew:sharing', 'crew:last'].forEach(ls.del);
      if (MEM_ROUTES) { S.profile = null; go('#'); } else { location.hash = ''; location.reload(); }
    } catch (e) { err(e); }
  });
}

function githubSheet(then) {
  const sh = $('#sheet');
  sh.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="ght"><h2 id="ght">Connect GitHub</h2>
    <p class="mu">Your crew is kept in a secret gist on your GitHub account, so there’s no other server. Friends you invite don’t need GitHub.</p>
    <ol class="steps"><li><a href="${esc(B.github.tokenPage)}" target="_blank" rel="noopener">Open GitHub’s new-token page</a>. Sign in, or make a free account.</li>
      <li>The <b>gist</b> box is already ticked. Set <b>Expiration</b> to last past your festival, then tap <b>Generate token</b>.</li>
      <li>Copy the token (it starts with <b>ghp_</b>) and paste it here.</li></ol>
    <label for="tok">GitHub token</label><input id="tok" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…">
    <p class="warn">Your invite links carry this token, so anyone with a link can see that crew and change your gists. Only send links to friends.</p>
    <p class="err" id="te"></p>
    <div class="row" style="margin-top:16px"><button class="btn" id="tc" style="flex:1">Connect</button><button class="btn gh" id="tx">Cancel</button></div></div>`;
  sh.hidden = false;
  $('#tx', sh).onclick = () => (sh.hidden = true);
  sh.onclick = (e) => { if (e.target === sh) sh.hidden = true; };
  $('#tc', sh).onclick = () => busy($('#tc', sh), async () => {
    try { const a = await B.github.connect($('#tok', sh).value); sh.hidden = true; toast(`Connected to GitHub as @${a.login}.`); then?.(); }
    catch (e) { $('#te', sh).textContent = friendly(e); }
  });
  setTimeout(() => $('#tok', sh)?.focus(), 50);
}

function confirmSheet(title, body, yes, fn) {
  const sh = $('#sheet');
  sh.innerHTML = `<div role="dialog" aria-modal="true"><h2>${esc(title)}</h2><p class="mu">${esc(body)}</p><div class="row" style="margin-top:16px"><button class="btn danger" id="y" style="flex:1">${esc(yes)}</button><button class="btn gh" id="n">Cancel</button></div></div>`;
  sh.hidden = false;
  $('#n', sh).onclick = () => (sh.hidden = true);
  sh.onclick = (e) => { if (e.target === sh) sh.hidden = true; };
  $('#y', sh).onclick = () => { sh.hidden = true; fn(); };
}

async function crewView(app, id) {
  header('Crew', () => go('#'));
  app.innerHTML = '<p class="mu">Loading your crew…</p>';
  const gen = S.gen;
  let state, synced = 0, statusDraft = null, lastHtml = '';
  const load = async () => {
    try {
      const s = await B.crew({ code: id });
      if (gen !== S.gen) return;
      state = s; synced = Date.now(); draw();
    } catch (e) {
      if (gen !== S.gen) return;
      if (['gone', 'auth', 'not-member'].includes(e.code)) return ended(e);
      if (!state) { app.innerHTML = `<div class="card"><p class="mu">${esc(friendly(e))}</p><button class="btn full" id="r">Try again</button></div>`; $('#r').onclick = load; }
    }
  };
  function ended(e) {
    teardown();
    header('Crew', () => go('#'));
    app.innerHTML = `<div class="card"><h2>${e.code === 'not-member' ? 'Not on this phone' : 'This crew isn’t working'}</h2><p class="mu">${esc(friendly(e))}</p>
      ${e.code === 'not-member' ? '' : '<button class="btn danger full" id="rm">Remove it from this phone</button>'}<button class="btn gh full" id="home">Back to your crews</button></div>`;
    $('#home').onclick = () => go('#');
    $('#rm') && ($('#rm').onclick = async () => { await B.leave({ code: id }).catch(() => {}); go('#'); });
  }
  refresh = load;
  onPos = () => { if (state) draw(); };
  const invite = async () => {
    const url = B.invite(id);
    if (!url) return toast('This demo can’t send real invites. Use the GitHub version for that.');
    const text = `Join my crew "${state.crew.name}" on Crew Finder so we can find each other at the festival.`;
    try { if (navigator.share) return await navigator.share({ title: 'Crew Finder', text, url }); } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Invite copied. Paste it to your friends.'); }
    catch { const f = $('#invlink'); if (f) { f.focus(); f.select(); } toast('Copy the link from the box and send it to your friends.'); }
  };

  function draw() {
    const me = state.members.find((m) => m.id === S.uid);
    const others = state.members.filter((m) => m.id !== S.uid);
    const myLL = S.myPos || (me && where(me));
    const helpers = others.filter((m) => m.position?.status === 'help' && ageMin(m.position.updated_at) < HELP_MIN);
    header(state.crew.name, () => go('#'), ['Invite', invite]);
    const isNew = sess.get('crew:new') === id || state.members.length < 2;
    const link = isNew ? B.invite(id) : null;
    const curSt = me?.position?.status || 'ok';
    const note = statusDraft ?? me?.position?.note ?? '';
    const focused = document.activeElement?.id;
    const sorted = [...others].sort((a, b) => {
      const h = (b.position?.status === 'help') - (a.position?.status === 'help'); if (h) return h;
      const pa = where(a), pb = where(b);
      if (!pa || !pb || !myLL) return pa ? -1 : pb ? 1 : a.name.localeCompare(b.name);
      return distM(myLL, pa) - distM(myLL, pb);
    });
    const mt = state.meetup, setter = mt && state.members.find((x) => x.id === mt.set_by);
    const fm = state.map, pic = fm && festPic(fm), fmBy = fm && state.members.find((x) => x.id === fm.set_by);
    const fmCard = fm
      ? `<div class="card"><h2>Festival map</h2><p class="mu">${pic.err ? esc(pic.err) : !pic.url ? 'Getting the festival map…' : !fit(fm.pts) ? 'This map’s spots don’t line up. Line it up again.'
          : `Added by ${fmBy?.id === S.uid ? 'you' : esc(fmBy?.name || 'someone')}${fm.updated_at ? ` ${ago(fm.updated_at)}` : ''}, lined up with ${fm.pts.length} spots. Switch between it and the street map on the map.`}</p>
        <div class="wrap" style="margin-top:10px"><button class="btn gh sm" id="fmfix">Line it up again</button><button class="btn danger sm" id="fmrm">Remove</button></div></div>`
      : `<div class="card"><h2>Festival map</h2><p class="mu">Add the festival’s own site map and line it up once. Then the whole crew sees each other on it.</p><button class="btn sm" id="fmadd" style="margin-top:10px">Add festival map</button></div>`;

    // Keep the map element alive between redraws.
    const mapEl = $('#mapbox');
    const html = `
      ${helpers.map((m) => `<button class="help" data-find="${esc(m.id)}"><span style="flex:1">${esc(m.name)} needs help${m.position.note ? `: “${esc(m.position.note)}”` : ''} · ${ago(m.position.updated_at)}</span><span>Find</span></button>`).join('')}
      <div id="mapslot"></div>
      ${isNew ? `<div class="card hot"><h2>Invite your friends</h2><p class="mu">Send them this link. They open it, pick a name and they’re in. Anyone with the link can see this crew, so only send it to friends.</p>${link ? `<input id="invlink" readonly value="${esc(link)}" aria-label="Invite link" style="margin-top:10px;font-size:14px">` : ''}<button class="btn full" id="inv">Send invite</button></div>` : ''}
      <div class="card"><div class="row"><div style="flex:1"><h2>Share my location</h2><p class="mu">${sharing() ? (S.geoDenied ? 'Location is blocked for this site. Allow it in your browser settings.' : 'On while this page is open. Keep the screen on and the page in front.') : 'Off. Your crew can’t see where you are.'}</p></div>
        <label class="sw"><input type="checkbox" id="share" ${sharing() ? 'checked' : ''} aria-label="Share my location"><span></span></label></div>
        ${sharing() && !S.geoDenied ? '<p class="warn">Web browsers pause GPS when you lock the phone or switch apps. The phone app keeps sharing in your pocket.</p>' : ''}</div>
      <div class="card"><h2>Your status</h2><div class="wrap" id="sts">${Object.keys(ST).map((k) => `<button class="chip ${k === 'ok' ? '' : 'c'}" data-st="${k}" aria-pressed="${k === curSt}" ${k === curSt && k !== 'ok' ? `style="background:${st(k)[1]}"` : ''}>${esc(st(k)[0])}</button>`).join('')}</div>
        <div class="row" style="margin-top:10px"><input id="note" maxlength="80" placeholder="Note for the crew, e.g. front left near the flag" value="${esc(note)}"><button class="btn ink sm" id="savenote">Save</button></div></div>
      ${mt ? `<div class="card hot"><h2>Meet: ${esc(mt.label)}</h2><p style="margin:0 0 4px">${mt.meet_at ? `${hhmm(mt.meet_at)}, ${until(mt.meet_at)}` : 'No set time'}${myLL ? ` · ${fmtDist(distM(myLL, mt))} ${point(bearing(myLL, mt))} of you` : ''}</p>${mt.note ? `<p class="mu">“${esc(mt.note)}”</p>` : ''}<p class="mu">Set by ${setter?.id === S.uid ? 'you' : esc(setter?.name || 'someone')} ${ago(mt.updated_at)}</p>
        <div class="wrap" style="margin-top:12px"><button class="btn sm" data-find="meetup">Find it</button><button class="btn ink sm" id="showmt">Show on map</button><button class="btn gh sm" id="omw">I’m on my way</button><button class="btn gh sm" id="clr">Clear</button></div></div>`
        : `<div class="card"><h2>Meet-up point</h2><p class="mu">Pick a spot everyone heads to if you get split up.</p><div class="wrap" style="margin-top:10px"><button class="btn sm" id="pick">Pick on the map</button>${myLL ? '<button class="btn gh sm" id="here">Meet where I am</button>' : ''}</div></div>`}
      ${fmCard}
      <div class="card"><h2>Your crew</h2>${others.length ? '' : '<p class="mu">Nobody else has joined yet. Send them the invite.</p>'}
        ${sorted.map((m) => {
          const p = where(m), pos = m.position, old = ageMin(pos?.recorded_at) > STALE_MIN;
          const line = !pos?.sharing ? 'Not sharing location' : !p ? 'Waiting for GPS' : [myLL ? `${fmtDist(distM(myLL, p))} ${point(bearing(myLL, p))}` : null, ago(pos.recorded_at), pos.battery != null ? `battery ${pos.battery}%` : null].filter(Boolean).join(' · ');
          return `<div class="li" style="cursor:default">${av(m.name, m.color, 36, pos?.status === 'help' ? '#E5243F' : null)}<span style="flex:1;cursor:pointer" data-focus="${esc(m.id)}"><b>${esc(m.name)}</b>${pos && pos.status !== 'ok' ? `<br>${tag(pos.status)}` : ''}<small style="${old ? 'color:#C98A12' : ''}">${esc(line)}</small>${pos?.note ? `<small style="color:var(--ink)">“${esc(pos.note)}”</small>` : ''}</span>${p ? `<button class="btn gh sm" data-find="${esc(m.id)}">Find</button>` : ''}</div>`;
        }).join('')}</div>
      <div class="wrap"><button class="btn danger sm" id="leave">Leave this crew</button>${state.mine ? '<button class="btn danger sm" id="end">End crew for everyone</button>' : ''}</div>`;
    // Only rebuild the page when something visible changed, so a redraw never swallows a tap.
    if (html === lastHtml && mapEl && app.contains(mapEl)) { drawMap(myLL, others, mt); return noteMap(); }
    lastHtml = html;
    app.innerHTML = html;
    if (mapEl) $('#mapslot').replaceWith(mapEl); else $('#mapslot').outerHTML = `<div class="mapbox" id="mapbox"><div id="map"></div><button class="btn ink sm maptog" id="fmtog" hidden>Street map</button><div class="mapbtns"><button class="btn ink sm" id="fit">Everyone</button><button class="btn ink sm" id="mebtn">Me</button></div><div class="mapnote" id="mapnote" hidden></div></div>`;
    if (focused && $('#' + focused)) { const f = $('#' + focused); f.focus(); if (f.type === 'text' && f.value && !f.readOnly) f.setSelectionRange(f.value.length, f.value.length); }
    drawMap(myLL, others, mt);
    noteMap();

    // events
    $('#inv') && ($('#inv').onclick = () => { sess.del('crew:new'); invite(); });
    $('#invlink') && ($('#invlink').onfocus = (e) => e.target.select());
    $('#share').onchange = (e) => setSharing(e.target.checked);
    const setStatus = (pos, done) => B.pos({ pos, urgent: true }).then(() => { statusDraft = null; done?.(); load(); }, (er) => toast(friendly(er)));
    $('#sts').onclick = (e) => { const b = e.target.closest('[data-st]'); if (!b) return; if (b.dataset.st === 'help') navigator.vibrate?.(200); setStatus({ status: b.dataset.st, note: $('#note').value.trim() || null }); };
    $('#note').oninput = (e) => (statusDraft = e.target.value);
    $('#savenote').onclick = () => setStatus({ status: curSt, note: $('#note').value.trim() || null }, () => toast('Note saved.'));
    app.querySelectorAll('[data-find]').forEach((b) => (b.onclick = () => go(`#find/${id}/${b.dataset.find}`)));
    app.querySelectorAll('[data-focus]').forEach((b) => (b.onclick = () => { const m = state.members.find((x) => x.id === b.dataset.focus); const p = m && where(m); if (p && S.map) { S.map.setView(S.proj.to(p), S.proj.near); $('#mapbox').scrollIntoView({ behavior: 'smooth' }); } }));
    $('#fit').onclick = () => fitAll(true);
    $('#mebtn').onclick = () => { const ll = S.myPos || myLL; if (ll && S.map) S.map.setView(S.proj.to(ll), S.proj.near); else toast('Turn on sharing to see yourself.'); };
    $('#fmtog').onclick = () => { ls.set('crew:mapview', festView() ? 'street' : 'festival'); drawMap(myLL, others, mt); };
    $('#pick') && ($('#pick').onclick = () => { S.pickMeet = true; $('#mapbox').scrollIntoView({ behavior: 'smooth' }); noteMap(); });
    $('#here') && ($('#here').onclick = () => meetSheet(myLL));
    $('#showmt') && ($('#showmt').onclick = () => { S.map?.setView(S.proj.to(mt), S.proj.near); $('#mapbox').scrollIntoView({ behavior: 'smooth' }); });
    $('#fmadd') && ($('#fmadd').onclick = () => go(`#crew/${id}/map`));
    $('#fmfix') && ($('#fmfix').onclick = () => go(`#crew/${id}/map`));
    $('#fmrm') && ($('#fmrm').onclick = () => confirmSheet('Remove the festival map?', 'It goes for everyone in the crew, and the map goes back to the street map. You can add it again later.', 'Remove', async () => {
      try { await B.removeMap({ code: id }); load(); } catch (er) { toast(friendly(er)); }
    }));
    $('#omw') && ($('#omw').onclick = () => setStatus({ status: 'meet' }));
    $('#clr') && ($('#clr').onclick = async () => { try { await B.meet({ code: id, meetup: null }); load(); } catch (er) { toast(friendly(er)); } });
    $('#leave').onclick = () => confirmSheet(`Leave ${state.crew.name}?`, state.mine
      ? 'You’ll stop seeing this crew and they’ll stop seeing you. The crew keeps going for everyone else. To delete it, use “End crew for everyone”.'
      : 'You’ll stop seeing this crew and they’ll stop seeing you. You can rejoin with the invite link.', 'Leave', async () => {
      try { await B.leave({ code: id }); go('#'); } catch (er) { toast(friendly(er)); }
    });
    $('#end') && ($('#end').onclick = () => confirmSheet(`End ${state.crew.name} for everyone?`, 'This deletes the crew and everyone’s locations in it, and the invite link stops working. It can’t be undone.', 'End crew', async () => {
      try { await B.end({ code: id }); toast('Crew ended.'); go('#'); } catch (er) { toast(friendly(er)); }
    }));
  }

  function noteMap() {
    const stale = synced && Date.now() - synced > 90000;
    $('#mapnote').hidden = !(stale || S.pickMeet);
    $('#mapnote').textContent = S.pickMeet ? 'Tap the map where you want to meet.' : `Weak signal · last update ${ago(new Date(synced).toISOString())}`;
  }

  // The festival map picture for this crew: opened once, then kept for this page.
  function festPic(fm) {
    const k = `${id}/${fm.id}`;
    let p = PICS.get(k);
    if (!p || (p.err && Date.now() - p.t > 30000)) {
      PICS.set(k, (p = { loading: true }));
      B.mapImage({ code: id, map: fm }).then((r) => PICS.set(k, { url: r.url }), (e) => PICS.set(k, { err: friendly(e), t: Date.now() }))
        .finally(() => { if (gen === S.gen && state) draw(); });
    }
    return p;
  }

  // Two kinds of map: the street map, or the festival's own picture with everyone placed on it.
  // S.proj turns real-world spots into map spots and back, so the rest doesn't care which it is.
  function drawMap(myLL, others, mt) {
    if (!window.L) return;
    const fm = state.map, pic = fm && festPic(fm), F = pic?.url ? fit(fm.pts) : null;
    const usePic = !!(F && !F.flipped && festView());
    const key = usePic ? `${fm.id}:${JSON.stringify(fm.pts)}` : 'street';
    const tog = $('#fmtog');
    if (tog) { tog.hidden = !(F && !F.flipped); tog.textContent = usePic ? 'Street map' : 'Festival map'; }
    if (S.map && S.mapKey !== key) {
      const el = $('#map'), fresh = el.cloneNode(false);
      el.replaceWith(fresh);
      S.maps.push(S.map); dropMaps();
      S.map = null; S.fitted = false;
    }
    if (!S.map) {
      if (usePic) {
        const b = L.latLngBounds([[-fm.h, 0], [0, fm.w]]);
        S.map = L.map('map', { crs: L.CRS.Simple, zoomControl: false, attributionControl: false, zoomSnap: 0.25, minZoom: -8, maxZoom: 3 });
        L.imageOverlay(pic.url, b, { alt: 'Festival map' }).addTo(S.map);
        S.map.fitBounds(b);
        S.map.setMinZoom(S.map.getZoom() - 1);
        S.proj = {
          to: (p) => { const q = F.toPic(p.lat, p.lng); return L.latLng(-q.y, q.x); },
          from: (ll) => F.toGeo(ll.lng, -ll.lat),
          near: clamp(Math.log2(2 / F.scale), S.map.getZoom(), 3), // about as close as the street map's 18
          box: b.pad(0.25), all: b,
        };
      } else {
        const start = myLL ? [myLL.lat, myLL.lng] : B.home || [-31.95, 115.86];
        S.map = L.map('map', { zoomControl: false, attributionControl: true }).setView(start, myLL || B.home ? 17 : 12);
        (B.mapLayer ? B.mapLayer(L) : osm()).addTo(S.map);
        S.proj = { to: (p) => L.latLng(p.lat, p.lng), from: (ll) => ({ lat: ll.lat, lng: ll.lng }), near: 18 };
      }
      S.mapKey = key;
      S.layers = L.layerGroup().addTo(S.map);
      const pick = (e) => { if (S.pickMeet || e.type === 'contextmenu') { S.pickMeet = false; noteMap(); meetSheet(S.proj.from(e.latlng)); } };
      S.map.on('click', pick); S.map.on('contextmenu', pick);
    }
    const P = S.proj.to;
    S.layers.clearLayers();
    if (mt) L.marker(P(mt), { icon: L.divIcon({ className: '', html: `<div class="pin"><svg width="26" height="36"><path d="M13 35C13 35 1 21 1 13a12 12 0 0 1 24 0c0 8-12 22-12 22Z" fill="#FF4F2E" stroke="#fff" stroke-width="2"/><circle cx="13" cy="13" r="4" fill="#fff"/></svg><span>Meet</span></div>`, iconSize: [0, 0] }) }).addTo(S.layers);
    for (const m of others) {
      const p = where(m); if (!p) continue;
      const old = ageMin(m.position.recorded_at) > STALE_MIN, help = m.position.status === 'help';
      L.marker(P(p), { icon: L.divIcon({ className: '', html: `<div class="pin" data-who="${esc(m.id)}" style="opacity:${old ? 0.55 : 1}">${av(m.name, m.color, 34, help ? '#E5243F' : null)}<span>${esc(m.name.split(' ')[0])}</span></div>`, iconSize: [0, 0] }) })
        .bindPopup(`<b>${esc(m.name)}</b><br>${esc(st(m.position.status)[0])} · ${ago(m.position.recorded_at)}`).addTo(S.layers);
    }
    if (myLL) L.marker(P(myLL), { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [0, 0] }), interactive: false }).addTo(S.layers);
    S.map.invalidateSize();
    if (!S.fitted) fitAll(false);
  }

  function fitAll(user) {
    if (!S.map) return;
    const pts = state.members.map(where).filter(Boolean);
    if (S.myPos) pts.push(S.myPos);
    if (state.meetup) pts.push(state.meetup);
    let lls = pts.map(S.proj.to);
    if (S.proj.box) {
      // On the festival map, frame whoever is at the festival; if nobody is, show the whole picture.
      lls = lls.filter((x) => S.proj.box.contains(x));
      if (!lls.length) { S.fitted = true; S.map.fitBounds(S.proj.all); if (user && pts.length) toast('Nobody in the crew is on the festival map right now.'); return; }
    }
    if (!lls.length) { if (user) toast('Nobody is sharing a location yet.'); return; }
    S.fitted = true;
    if (lls.length === 1) S.map.setView(lls[0], S.proj.near - 1);
    else S.map.fitBounds(lls, { padding: [50, 50], maxZoom: S.proj.near });
  }

  const WHEN = [['No time', null], ['In 15 min', 15], ['In 30 min', 30], ['In 1 hour', 60], ['After this set', 75]];
  function meetSheet(ll) {
    let when = 30;
    const sh = $('#sheet');
    sh.innerHTML = `<div role="dialog" aria-modal="true"><h2>Set the meet-up here</h2><p class="mu">Everyone in the crew will see it on their map.</p>
      <label for="ml">What’s the spot called?</label><input id="ml" maxlength="40" placeholder="e.g. Sound desk">
      <label>When</label><div class="wrap" id="mw"></div>
      <label for="mn">Note (optional)</label><input id="mn" maxlength="80" placeholder="e.g. left side, under the lights">
      <p class="err" id="me"></p><div class="row" style="margin-top:16px"><button class="btn" id="ms" style="flex:1">Set meet-up</button><button class="btn gh" id="mc">Cancel</button></div></div>`;
    const dw = () => ($('#mw').innerHTML = WHEN.map(([l, v], i) => `<button class="chip" data-i="${i}" aria-pressed="${v === when}">${l}</button>`).join(''));
    dw();
    sh.hidden = false;
    $('#mw').onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { when = WHEN[+b.dataset.i][1]; dw(); } };
    $('#mc').onclick = () => { sh.hidden = true; draw(); };
    $('#ms').onclick = () => busy($('#ms'), async () => {
      const label = $('#ml').value.trim(); if (!label) return ($('#me').textContent = 'Name the spot, like “Sound desk” or “Big tree”.');
      try {
        await B.meet({ code: id, meetup: { lat: ll.lat, lng: ll.lng, label, note: $('#mn').value.trim() || null, meet_at: when == null ? null : new Date(Date.now() + when * 60000).toISOString() } });
        sh.hidden = true; load();
      } catch (e) { $('#me').textContent = friendly(e); }
    });
    setTimeout(() => $('#ml').focus(), 50);
  }

  poll(load, () => state);
  S.timers.push(setInterval(() => state && !document.activeElement?.matches('input') && draw(), 20000));
  await load();
}

/* ---------------- festival map: add a picture and line it up ---------------- */
// Opens the phone's photo picker. Resolves with the file, or null if they back out.
function pickFile() {
  return new Promise((res) => {
    const f = document.createElement('input');
    f.type = 'file'; f.accept = 'image/*';
    f.style.cssText = 'position:fixed;left:-200px;top:0;width:1px;height:1px;opacity:0'; // some iPhones won't open a hidden one
    document.body.append(f);
    const done = (v) => { f.remove(); res(v); };
    f.onchange = () => done(f.files?.[0] || null);
    f.addEventListener('cancel', () => done(null));
    f.click();
  });
}

async function mapSetupView(app, id) {
  header('Festival map', () => go(`#crew/${id}`));
  const gen = S.gen;
  app.innerHTML = '<p class="mu">Loading…</p>';
  let state;
  try { state = await B.crew({ code: id }); }
  catch (e) {
    if (gen !== S.gen) return;
    app.innerHTML = `<div class="card"><p class="mu">${esc(friendly(e))}</p><button class="btn gh full" id="home">Back</button></div>`;
    $('#home').onclick = () => go(`#crew/${id}`);
    return;
  }
  if (gen !== S.gen) return;
  // img: the picture ({ url, w, h }, plus bytes when it's new). spots: matched places. cur: a spot that's half done.
  let img = null, spots = [], cur = {}, changed = false, opacity = 0.5;
  if (state.map) {
    try { const r = await B.mapImage({ code: id, map: state.map }); img = { url: r.url, w: state.map.w, h: state.map.h }; spots = state.map.pts.map((p) => ({ ...p })); }
    catch (e) { toast(friendly(e)); }
    if (gen !== S.gen) return;
  }
  img ? lineUp() : choose();

  function choose() {
    dropMaps();
    app.innerHTML = `<div class="card"><h2>Add the festival map</h2>
      <p class="mu">Use the festival’s own site map: a screenshot from their website or app, or a photo of the printed map taken straight on.</p>
      <ol class="steps"><li>Choose the picture.</li><li>Match a few places on it with the real map, like the main stage and the entrance.</li><li>Save. Everyone in the crew then sees each other on it.</li></ol>
      <button class="btn full" id="pickpic">Choose picture</button>${B.sampleMap ? '<button class="btn gh full" id="sample">Use the sample festival map</button>' : ''}
      <p class="err" id="fe"></p></div>`;
    $('#pickpic').onclick = () => choosePicture($('#pickpic'));
    $('#sample') && ($('#sample').onclick = () => { const smp = B.sampleMap(); img = { ...smp, fresh: true }; spots = smp.pts; cur = {}; changed = true; lineUp(); });
  }

  async function choosePicture(btn) {
    const file = await pickFile();
    if (!file || gen !== S.gen) return;
    const was = btn.textContent;
    btn.disabled = true; btn.textContent = 'Getting it ready…';
    try { const p = await shrink(file); if (gen !== S.gen) return; img = { ...p, fresh: true }; spots = []; cur = {}; changed = true; lineUp(); }
    catch (e) { btn.disabled = false; btn.textContent = was; if ($('#fe')) $('#fe').textContent = friendly(e); else toast(friendly(e)); }
  }

  function lineUp() {
    dropMaps();
    scrollTo(0, 0);
    app.innerHTML = `<p class="fm-step" id="step" role="status"></p>
      <div class="fm-pane" id="pp"><div class="fm-map" id="fpic"></div><span class="fm-lbl">Festival map</span></div>
      <div class="fm-pane" id="rp"><div class="fm-map" id="freal"></div><span class="fm-lbl">Real map</span><div class="mapbtns" style="top:8px;bottom:auto"><button class="btn ink sm" id="ihere">I’m standing here</button></div></div>
      ${DEMO ? '' : '<form class="row" id="ff" style="margin-bottom:14px"><input id="fq" placeholder="Find the town or venue on the real map" autocomplete="off" enterkeyhint="search" aria-label="Find a place on the real map"><button class="btn ink sm">Find</button></form>'}
      <div class="card"><p id="fitmsg" class="mu"></p><p class="warn" id="fitwarn" hidden></p>
        <div id="opbox"><label for="op">Festival map over the real map</label><input type="range" id="op" min="0" max="100" value="${Math.round(opacity * 100)}"></div>
        <div class="wrap" style="margin-top:12px"><button class="btn gh sm" id="undo">Undo last spot</button><button class="btn gh sm" id="chg">Change picture</button></div>
        <button class="btn full" id="fsave">Save for the crew</button><p class="err" id="fe"></p></div>`;
    const pb = L.latLngBounds([[-img.h, 0], [0, img.w]]);
    const pm = L.map('fpic', { crs: L.CRS.Simple, zoomControl: false, attributionControl: false, zoomSnap: 0.25, minZoom: -8, maxZoom: 3 });
    L.imageOverlay(img.url, pb, { alt: 'Festival map' }).addTo(pm);
    pm.fitBounds(pb);
    pm.setMinZoom(pm.getZoom() - 1);
    const rm = L.map('freal', { zoomControl: false });
    (B.mapLayer ? B.mapLayer(L) : osm()).addTo(rm);
    S.maps.push(pm, rm);
    const pl = L.layerGroup().addTo(pm), rl = L.layerGroup().addTo(rm);
    let warp = null, F = null;

    // Start the real map somewhere useful: the picture if it's lined up, else you, your crew or the demo site.
    const F0 = fit(spots), seen = [...state.members.map(where).filter(Boolean), state.meetup].filter(Boolean);
    if (F0 && !F0.flipped) rm.fitBounds([[0, 0], [img.w, 0], [0, img.h], [img.w, img.h]].map(([x, y]) => { const g = F0.toGeo(x, y); return [g.lat, g.lng]; }), { maxZoom: 18 });
    else if (S.myPos) rm.setView([S.myPos.lat, S.myPos.lng], 17);
    else if (seen.length) rm.fitBounds(seen.map((p) => [p.lat, p.lng]), { padding: [40, 40], maxZoom: 17 });
    else if (B.home) rm.setView(B.home, 16);
    else rm.setView([-31.95, 115.86], 5);

    pm.on('click', (e) => {
      const x = e.latlng.lng, y = -e.latlng.lat;
      if (x < 0 || y < 0 || x > img.w || y > img.h) return toast('Tap on the picture.');
      cur.x = x; cur.y = y; step();
    });
    rm.on('click', (e) => { cur.lat = e.latlng.lat; cur.lng = e.latlng.lng; step(); });

    $('#ihere').onclick = () => {
      if (!GEO) return toast('This browser can’t share location.');
      const btn = $('#ihere');
      btn.disabled = true;
      GEO.getCurrentPosition((p) => {
        btn.disabled = false;
        if (gen !== S.gen) return;
        const acc = p.coords.accuracy;
        S.myPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc };
        cur.lat = S.myPos.lat; cur.lng = S.myPos.lng;
        rm.setView([cur.lat, cur.lng], Math.max(rm.getZoom(), 17));
        if (acc > 30) toast(`GPS is only accurate to about ${Math.round(acc)} m right now. Drag the spot if it’s off.`);
        step();
      }, (e) => {
        btn.disabled = false;
        toast(e.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings.' : 'Couldn’t get your GPS position. Try again out in the open.');
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
    };

    // Finding the festival on the real map, with OpenStreetMap's place search.
    $('#ff') && ($('#ff').onsubmit = (e) => {
      e.preventDefault();
      const q = $('#fq').value.trim();
      if (!q) return;
      busy($('#ff button'), async () => {
        try {
          const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`);
          const [hit] = r.ok ? await r.json() : [];
          if (!hit) return toast('Couldn’t find that. Try the nearest town.');
          const bb = (hit.boundingbox || []).map(Number);
          if (bb.length === 4 && bb.every(Number.isFinite)) rm.fitBounds([[bb[0], bb[2]], [bb[1], bb[3]]], { maxZoom: 17 });
          else rm.setView([+hit.lat, +hit.lon], 15);
          $('#fq').blur();
        } catch { toast('Couldn’t search right now. Move the real map by hand instead.'); }
      });
    });

    $('#op').oninput = (e) => { opacity = e.target.value / 100; warp?.setOpacity(opacity); };
    $('#undo').onclick = () => { if (cur.x != null || cur.lat != null) cur = {}; else { spots.pop(); changed = true; } draw(); };
    $('#chg').onclick = () => choosePicture($('#chg'));
    $('#fsave').onclick = () => busy($('#fsave'), async () => {
      const btn = $('#fsave');
      btn.textContent = img.bytes ? 'Uploading the picture…' : 'Saving…';
      try {
        const map = await B.saveMap({ code: id, image: img.fresh ? img : null, pts: spots });
        PICS.set(`${id}/${map.id}`, { url: img.url });
        ls.set('crew:mapview', 'festival');
        toast('Festival map saved. Your crew will see it in a moment.');
        if (gen === S.gen) go(`#crew/${id}`);
      } catch (e) { if (gen !== S.gen) return toast(friendly(e)); btn.textContent = 'Save for the crew'; $('#fe').textContent = friendly(e); }
    });

    function step() {
      if (cur.x != null && cur.lat != null) {
        if (spots.length >= MAX_SPOTS) { toast(`That’s ${MAX_SPOTS} spots already. Undo one first.`); cur = {}; }
        else { spots.push(cur); cur = {}; changed = true; }
      }
      draw();
    }

    function draw() {
      const n = spots.length + 1;
      const dot = (k, half) => L.divIcon({ className: '', html: `<div class="fm-dot${half ? ' half' : ''}">${k}</div>`, iconSize: [0, 0] });
      pl.clearLayers(); rl.clearLayers();
      spots.forEach((sp, i) => {
        L.marker(L.latLng(-sp.y, sp.x), { icon: dot(i + 1), draggable: true, keyboard: false, title: `Spot ${i + 1}` })
          .on('dragend', (e) => { const ll = e.target.getLatLng(); sp.x = clamp(ll.lng, 0, img.w); sp.y = clamp(-ll.lat, 0, img.h); changed = true; draw(); }).addTo(pl);
        L.marker([sp.lat, sp.lng], { icon: dot(i + 1), draggable: true, keyboard: false, title: `Spot ${i + 1}` })
          .on('dragend', (e) => { const ll = e.target.getLatLng(); sp.lat = ll.lat; sp.lng = ll.lng; changed = true; draw(); }).addTo(rl);
      });
      if (cur.x != null) L.marker(L.latLng(-cur.y, cur.x), { icon: dot(n, true), interactive: false }).addTo(pl);
      if (cur.lat != null) L.marker([cur.lat, cur.lng], { icon: dot(n, true), interactive: false }).addTo(rl);

      F = fit(spots);
      if (warp) { rm.removeLayer(warp); warp = null; }
      if (F && !F.flipped) {
        warp = warpedLayer(L, img.url, img.w, img.h, F.toGeo, opacity).addTo(rm);
        const me = S.myPos && F.toPic(S.myPos.lat, S.myPos.lng);
        if (me) L.marker(L.latLng(-me.y, me.x), { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [0, 0] }), interactive: false, zIndexOffset: -1000 }).addTo(pl);
      }

      const half = cur.x != null || cur.lat != null;
      $('#step').textContent = cur.x != null && cur.lat == null ? `Spot ${n}: now tap the same place on the real map${GEO ? ', or “I’m standing here” if you’re on it' : ''}.`
        : cur.lat != null && cur.x == null ? `Spot ${n}: now tap the same place on the festival map.`
        : n === 1 ? 'Spot 1: tap a place on the festival map that you can also find on the real map, like the main stage or the entrance.'
        : n === 2 ? 'Spot 2: now another place, far from spot 1.'
        : spots.length >= MAX_SPOTS ? 'That’s plenty of spots. Check the festival map sits over the real map, then save.'
        : `Check the festival map sits over the real map below, then save. A spot ${n} on the far side makes it more accurate. Drag a numbered spot to adjust it.`;
      $('#pp').classList.toggle('next', (half || spots.length < 2) && cur.x == null);
      $('#rp').classList.toggle('next', cur.x != null && cur.lat == null);

      let msg = '', warn = '';
      if (!F) msg = spots.length ? 'Match one more spot to line the map up.' : 'Match at least two spots to line the map up.';
      else if (F.flipped) warn = 'These spots don’t fit together: the picture would have to be flipped over. Check each number is on the same place in both maps, or undo and try again.';
      else {
        const wide = img.w / F.scale;
        msg = `Lined up with ${spots.length} spots. The picture covers about ${fmtDist(wide)} from side to side.`;
        const [a, b] = spots;
        if (wide < 40 || wide > 20000) warn = 'That size looks wrong for a festival. Check the spots are on the same places.';
        else if (spots.length === 2 && (distM(a, b) < 40 || Math.hypot(a.x - b.x, a.y - b.y) < 0.15 * Math.max(img.w, img.h))) warn = 'Spots 1 and 2 are close together, so this may be rough. Spread them out, or add a third.';
        else if (spots.length >= 4 && F.worst > 25) warn = `Spot ${F.worstAt + 1} is about ${fmtDist(F.worst)} off from the others. Drag it to fix it, or undo it.`;
        else if (spots.length >= 4) msg += ` The spots agree to within ${fmtDist(F.worst)}.`;
      }
      $('#fitmsg').textContent = msg; $('#fitmsg').hidden = !msg;
      $('#fitwarn').textContent = warn; $('#fitwarn').hidden = !warn;
      $('#opbox').hidden = !warp;
      $('#undo').disabled = !half && !spots.length;
      $('#fsave').disabled = !(F && !F.flipped && changed);
    }
    draw();
  }
}

/* ---------------- compass ---------------- */
function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) h = (360 - e.alpha) % 360;
  if (h != null) { S.heading = h; onPos(); }
}
async function findView(app, crewId, target) {
  header('Find', () => go(`#crew/${crewId}`));
  const gen = S.gen;
  let state, shown = 0;
  startWatch();
  const load = async () => {
    try { const s = await B.crew({ code: crewId }); if (gen !== S.gen) return; state = s; draw(); }
    catch (e) { if (gen === S.gen && !state) app.innerHTML = `<p class="mu">${esc(friendly(e))}</p>`; }
  };
  const listen = () => { window.addEventListener('deviceorientationabsolute', onOrient); window.addEventListener('deviceorientation', onOrient); };
  // The demo runs in a frame that gets no compass, so it shows the written direction instead.
  const needsPerm = !DEMO && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  if (!needsPerm && !DEMO) listen();
  refresh = load; onPos = () => state && draw();
  function draw() {
    const mt = target === 'meetup' ? state.meetup : null;
    const fr = target !== 'meetup' ? state.members.find((m) => m.id === target) : null;
    const dest = mt ? { lat: mt.lat, lng: mt.lng } : fr && where(fr);
    const title = mt ? `Meet: ${mt.label}` : fr?.name || 'Friend';
    header(title, () => go(`#crew/${crewId}`));
    if (!dest) { app.innerHTML = `<p class="mu" style="margin-top:40px">${fr ? `${esc(fr.name)} isn’t sharing their location right now.` : 'That meet-up was cleared.'}</p>`; return; }
    const me = S.myPos, d = me ? distM(me, dest) : null, b = me ? bearing(me, dest) : null;
    if (b != null && S.heading != null) { const turn = b - S.heading; shown += ((((turn - shown) % 360) + 540) % 360) - 180; }
    const arrived = d != null && d < 15;
    app.innerHTML = `<div class="compass"><div class="row">${fr ? av(fr.name, fr.color, 44) : ''}<div><h2 style="margin:0">${esc(title)}</h2><p class="mu">${fr ? `${esc(st(fr.position?.status)[0])} · position from ${ago(fr.position?.recorded_at)}` : mt.note ? `“${esc(mt.note)}”` : 'Meet-up point'}</p></div></div>
      <div>${!me ? `<p class="mu">${S.geoDenied ? 'Allow location for this site in your browser settings.' : 'Getting your GPS position…'}</p>`
        : S.heading == null ? (needsPerm ? '<button class="btn" id="perm">Turn on the compass</button>' : '<p class="mu">Your phone’s compass isn’t available here. Use the direction below.</p>')
        : `<div class="dial" aria-label="Arrow pointing ${point(b)}"><svg width="100" height="160" style="transform:rotate(${shown}deg)"><path d="M50 0 L94 80 L63 80 L63 155 L37 155 L37 80 L6 80Z" fill="${arrived ? '#10B981' : '#FF4F2E'}"/></svg></div>`}
      <div class="big">${d == null ? '–' : arrived ? 'You’re here' : fmtDist(d)}</div>${b != null && !arrived ? `<p class="mu" style="font-size:18px">${point(b)} (${Math.round(b)}°)</p>` : ''}${arrived ? '<p class="mu">Look around. GPS is only accurate to a few metres.</p>' : ''}</div>
      <p class="mu" style="margin-bottom:12px">Hold your phone flat. The arrow points to their last shared spot, so it may be a little behind if they’re moving.</p></div>`;
    $('#perm') && ($('#perm').onclick = async () => { try { if ((await DeviceOrientationEvent.requestPermission()) === 'granted') listen(); else toast('Compass permission was declined.'); } catch { toast('Compass isn’t available.'); } });
    if (arrived && !findView.buzzed) { findView.buzzed = true; navigator.vibrate?.([100, 60, 100]); } else if (!arrived) findView.buzzed = false;
  }
  poll(load, () => state);
  await load();
}

route();
