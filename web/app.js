// Crew Finder for the web: same Supabase backend as the phone app.
// Browsers only share GPS while the page is open, so this is the "no install" version.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';

/* ---------------- config ---------------- */
const cfg = window.CREW_CONFIG || {};
const stored = (() => { try { return JSON.parse(localStorage.getItem('crew:cfg') || '{}'); } catch { return {}; } })();
const SB_URL = cfg.url || stored.url || '';
const SB_KEY = cfg.key || stored.key || '';
const configured = /^https:\/\//.test(SB_URL) && SB_KEY.length > 10;
const sb = configured ? createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }) : null;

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
  if (/fetch|network|offline|timed? ?out/i.test(m)) return 'No connection right now. It will catch up when you have signal.';
  if (/anonymous.*disabled|signups not allowed/i.test(m)) return 'Anonymous sign-ins are off in Supabase (Authentication > Sign In / Providers).';
  return m;
}
const av = (name, color, size = 36, ring) =>
  `<span class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px;background:${pin(color)};${ring ? `border:3px solid ${ring}` : ''}">${esc((String(name || '?').trim()[0] || '?').toUpperCase())}</span>`;
const tag = (k) => `<span class="tag" style="background:${st(k)[1]}">${esc(st(k)[0])}</span>`;
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 3500); }
const chk = ({ data, error }) => { if (error) throw error; return data; };

/* ---------------- state ---------------- */
const S = { uid: null, profile: null, crew: null, view: null, myPos: null, heading: null, watch: null, timers: [], channel: null, map: null, layers: null, fitted: false, wake: null, pickMeet: false, geoDenied: false };
const sharing = () => localStorage.getItem('crew:sharing') === '1';

/* ---------------- data ---------------- */
async function ensureSession() {
  const { data } = await sb.auth.getSession();
  if (data.session) return data.session.user.id;
  const r = await sb.auth.signInAnonymously();
  if (r.error) throw r.error;
  return r.data.user.id;
}
async function loadCrew(id) {
  const [c, m, mt] = await Promise.all([
    sb.from('crews').select('*').eq('id', id).maybeSingle(),
    sb.from('crew_members').select('user_id').eq('crew_id', id),
    sb.from('meetups').select('*').eq('crew_id', id).maybeSingle(),
  ]);
  const crew = chk(c);
  if (!crew) throw new Error('You are no longer in this crew.');
  const ids = chk(m).map((x) => x.user_id);
  const [p, pos] = await Promise.all([sb.from('profiles').select('id,name,color').in('id', ids), sb.from('positions').select('*').in('user_id', ids)]);
  const profs = new Map(chk(p).map((x) => [x.id, x])), poss = new Map(chk(pos).map((x) => [x.user_id, x]));
  return { crew, meetup: chk(mt), members: ids.map((i) => ({ ...(profs.get(i) || { id: i, name: 'New member', color: 0 }), position: poss.get(i) || null })) };
}
const where = (m) => (m.position?.sharing && m.position.lat != null && m.position.lng != null ? { lat: m.position.lat, lng: m.position.lng } : null);

/* ---------------- location sharing ---------------- */
let lastSent = null, flushing = null;
try { lastSent = JSON.parse(localStorage.getItem('crew:last') || 'null'); } catch {}
async function report(p, force) {
  if (!force && !sharing()) return;
  const fix = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy ?? null, t: p.timestamp || Date.now() };
  if (!force && lastSent && fix.t - lastSent.t < THROTTLE.ms && distM(lastSent, fix) < THROTTLE.m) return;
  if (!force && lastSent && (fix.acc ?? 0) > 80 && (lastSent.acc ?? 999) < fix.acc && fix.t - lastSent.t < 120000) return;
  lastSent = fix;
  localStorage.setItem('crew:last', JSON.stringify(fix));
  localStorage.setItem('crew:pending', JSON.stringify(fix));
  flush();
}
function flush() {
  if (!flushing) flushing = doFlush().catch(() => false).finally(() => (flushing = null));
  return flushing;
}
async function doFlush() {
  const raw = localStorage.getItem('crew:pending');
  if (!raw || !S.uid) return true;
  const f = JSON.parse(raw);
  let battery = null;
  try { const b = await navigator.getBattery?.(); if (b) battery = Math.round(b.level * 100); } catch {}
  const { error } = await sb.from('positions').upsert({ user_id: S.uid, lat: f.lat, lng: f.lng, accuracy: f.acc, battery, sharing: true, recorded_at: new Date(f.t).toISOString() });
  if (error) return false;
  if (localStorage.getItem('crew:pending') === raw) localStorage.removeItem('crew:pending');
  return true;
}
addEventListener('online', flush);
function startWatch() {
  if (S.watch != null || !navigator.geolocation) return;
  S.watch = navigator.geolocation.watchPosition(
    (p) => { S.myPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; report(p); onPos(); },
    (e) => { if (e.code === 1) { S.geoDenied = true; onPos(); } },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
}
async function setSharing(on) {
  if (on) {
    if (!navigator.geolocation) return toast('This browser can’t share location.');
    localStorage.setItem('crew:sharing', '1');
    S.geoDenied = false;
    navigator.geolocation.getCurrentPosition((p) => { S.myPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; report(p, true); onPos(); },
      (e) => { if (e.code === 1) { S.geoDenied = true; localStorage.setItem('crew:sharing', '0'); onPos(); } }, { enableHighAccuracy: true, timeout: 20000 });
    startWatch();
    keepAwake(true);
  } else {
    localStorage.setItem('crew:sharing', '0');
    localStorage.removeItem('crew:pending'); localStorage.removeItem('crew:last'); lastSent = null;
    keepAwake(false);
    try { await sb.from('positions').upsert({ user_id: S.uid, sharing: false, lat: null, lng: null, accuracy: null, recorded_at: null }); } catch {}
  }
  refresh();
}
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !S.wake && document.visibilityState === 'visible') { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => (S.wake = null)); }
    if (!on && S.wake) { await S.wake.release(); S.wake = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (sharing()) keepAwake(true); flush(); refresh(); } });

/* ---------------- routing ---------------- */
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
addEventListener('hashchange', route);
function header(title, back, act) {
  $('#title').textContent = title;
  $('#back').hidden = !back; $('#back').onclick = back || null;
  $('#act').hidden = !act; if (act) { $('#act').textContent = act[0]; $('#act').onclick = act[1]; }
}
function teardown() {
  S.timers.forEach(clearInterval); S.timers = [];
  if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
  if (S.map) { S.map.remove(); S.map = null; S.layers = null; }
  window.removeEventListener('deviceorientationabsolute', onOrient); window.removeEventListener('deviceorientation', onOrient);
  S.crew = null; S.fitted = false; S.pickMeet = false;
}
let onPos = () => {};
let refresh = () => {};

async function route() {
  teardown();
  onPos = () => {}; refresh = () => {};
  const app = $('#app');
  if (!configured) return setupView(app);
  if (!S.uid) {
    try { S.uid = await ensureSession(); S.profile = chk(await sb.from('profiles').select('id,name,color').eq('id', S.uid).maybeSingle()); }
    catch (e) { header('Crew Finder'); app.innerHTML = `<div class="card"><h2>Can’t connect</h2><p class="mu">${esc(friendly(e))}</p><button class="btn full" id="retry">Try again</button></div>`; $('#retry').onclick = route; return; }
  }
  if (sharing()) { startWatch(); flush(); }
  const h = location.hash.slice(1);
  const join = h.match(/^join=([A-Za-z0-9]{4,10})$/);
  if (join) sessionStorage.setItem('crew:join', join[1].toUpperCase());
  if (!S.profile) return profileView(app);
  const pending = sessionStorage.getItem('crew:join');
  if (pending) { sessionStorage.removeItem('crew:join'); try { const c = chk(await sb.rpc('join_crew', { p_code: pending })); return go(`#crew/${c.id}`); } catch (e) { toast(friendly(e)); } }
  let m;
  if ((m = h.match(/^crew\/([0-9a-f-]{36})$/))) return crewView(app, m[1]);
  if ((m = h.match(/^find\/([0-9a-f-]{36})\/([0-9a-f-]{36}|meetup)$/))) return findView(app, m[1], m[2]);
  homeView(app);
}

/* ---------------- views ---------------- */
function setupView(app) {
  header('Set up Crew Finder');
  app.innerHTML = `<div class="card"><h2>Connect to Supabase</h2><p class="mu">Paste your Supabase Project URL and publishable key. On Netlify you can set them once for everyone instead (see the README).</p>
  <label for="u">Project URL</label><input id="u" placeholder="https://abcd1234.supabase.co" autocomplete="off">
  <label for="k">Publishable key</label><input id="k" placeholder="sb_publishable_…" autocomplete="off">
  <button class="btn full" id="save">Save</button><p class="err" id="e"></p></div>`;
  $('#save').onclick = () => {
    const url = $('#u').value.trim().replace(/\/+$/, ''), key = $('#k').value.trim();
    if (!/^https:\/\/.+/.test(url) || key.length < 10) return ($('#e').textContent = 'Check both values and try again.');
    if (/service_role|sb_secret_/.test(key)) return ($('#e').textContent = 'That’s a secret key. Use the publishable one.');
    localStorage.setItem('crew:cfg', JSON.stringify({ url, key }));
    location.reload();
  };
}

function profileView(app, editing) {
  header(editing ? 'Your pin' : 'Crew Finder', editing ? () => go('#') : null);
  let color = S.profile?.color ?? Math.floor(Math.random() * PIN.length);
  app.innerHTML = `<div class="card"><div class="row" style="margin-bottom:6px"><span id="pv"></span><h2 style="margin:0">${editing ? 'Edit your pin' : 'Find your crew at the festival'}</h2></div>
  ${editing ? '' : '<p class="mu">Pick the name and colour your friends will see on the map. No email or password needed.</p>'}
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
    try { S.profile = chk(await sb.from('profiles').upsert({ id: S.uid, name, color }).select('id,name,color').single()); go('#'); }
    catch (e) { $('#e').textContent = friendly(e); }
  };
}

async function homeView(app) {
  header('Crew Finder');
  app.innerHTML = `<button class="li" id="me" style="border:0;margin-bottom:8px">${av(S.profile.name, S.profile.color, 44)}<span><b style="font-size:22px">Hi ${esc(S.profile.name)}</b><small>Tap to change your name or colour</small></span></button>
  <div class="card"><h2>Your crews</h2><div id="crews"><p class="mu">Loading…</p></div></div>
  <div class="card"><h2>Start a crew</h2><label for="cn">Crew name</label><input id="cn" maxlength="40" placeholder="e.g. Falls Festival 2027"><button class="btn full" id="create">Create crew</button></div>
  <div class="card"><h2>Join a crew</h2><label for="code">Invite code</label><input id="code" maxlength="8" placeholder="e.g. K7QF2M" autocapitalize="characters" autocomplete="off"><button class="btn ink full" id="join">Join</button></div>
  <p class="err" id="e"></p>
  <p class="mu" style="margin:6px 0 14px">This web version shares your location only while this page is open. Add it to your home screen for one-tap access.</p>
  <button class="btn danger sm" id="forget">Delete my data</button>`;
  $('#me').onclick = () => profileView(app, true);
  const err = (e) => ($('#e').textContent = friendly(e));
  try {
    const crews = chk(await sb.from('crews').select('*').order('created_at', { ascending: false }));
    $('#crews').innerHTML = crews.length ? crews.map((c) => `<button class="li" data-id="${esc(c.id)}"><span><b>${esc(c.name)}</b><small>Invite code ${esc(c.code)}</small></span></button>`).join('')
      : '<p class="mu">You’re not in a crew yet. Start one and send the code to your friends, or join theirs.</p>';
    $('#crews').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) go(`#crew/${b.dataset.id}`); };
  } catch (e) { err(e); }
  $('#create').onclick = async () => {
    const n = $('#cn').value.trim(); if (!n) return ($('#e').textContent = 'Give your crew a name, like the festival you’re going to.');
    try { const c = chk(await sb.rpc('create_crew', { p_name: n })); sessionStorage.setItem('crew:new', c.id); go(`#crew/${c.id}`); } catch (e) { err(e); }
  };
  $('#join').onclick = async () => {
    const code = $('#code').value.replace(/[^a-z0-9]/gi, ''); if (code.length < 6) return ($('#e').textContent = 'Invite codes are 6 letters and numbers.');
    try { const c = chk(await sb.rpc('join_crew', { p_code: code })); go(`#crew/${c.id}`); } catch (e) { err(e); }
  };
  $('#forget').onclick = () => confirmSheet('Delete everything about you?', 'This removes your name, location and crews from Crew Finder. It can’t be undone.', 'Delete', async () => {
    try { await setSharing(false); chk(await sb.rpc('forget_me')); await sb.auth.signOut({ scope: 'local' }); S.uid = null; S.profile = null; toast('Your data has been deleted.'); route(); } catch (e) { err(e); }
  });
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
  let state, synced = 0, statusDraft = null, lastHtml = '';
  const load = async () => {
    try { state = await loadCrew(id); synced = Date.now(); draw(); }
    catch (e) { if (!state) { app.innerHTML = `<div class="card"><p class="mu">${esc(friendly(e))}</p><button class="btn full" id="r">Try again</button></div>`; $('#r').onclick = load; } }
  };
  refresh = load;
  onPos = () => { if (state) draw(); };
  const invite = async () => {
    const url = `${location.origin}${location.pathname}#join=${state.crew.code}`;
    const text = `Join my crew "${state.crew.name}" on Crew Finder so we can find each other at the festival. Code: ${state.crew.code}`;
    try { if (navigator.share) await navigator.share({ title: 'Crew Finder', text, url }); else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Invite copied. Paste it to your friends.'); } } catch {}
  };

  function draw() {
    const me = state.members.find((m) => m.id === S.uid);
    const others = state.members.filter((m) => m.id !== S.uid);
    const myLL = S.myPos || (me && where(me));
    const helpers = others.filter((m) => m.position?.status === 'help' && ageMin(m.position.updated_at) < HELP_MIN);
    header(state.crew.name, () => go('#'), ['Invite', invite]);
    const isNew = sessionStorage.getItem('crew:new') === id || state.members.length < 2;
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

    // Keep the map element alive between redraws.
    const mapEl = $('#mapbox');
    const html = `
      ${helpers.map((m) => `<button class="help" data-find="${esc(m.id)}"><span style="flex:1">${esc(m.name)} needs help${m.position.note ? `: “${esc(m.position.note)}”` : ''} · ${ago(m.position.updated_at)}</span><span>Find</span></button>`).join('')}
      <div id="mapslot"></div>
      ${isNew ? `<div class="card hot"><h2>Invite your friends</h2><p class="mu">Send them the link or code. They open it, pick a name and they’re in.</p><div class="code">${esc(state.crew.code)}</div><button class="btn full" id="inv">Send invite</button></div>` : ''}
      <div class="card"><div class="row"><div style="flex:1"><h2>Share my location</h2><p class="mu">${sharing() ? (S.geoDenied ? 'Location is blocked for this site. Allow it in your browser settings.' : 'On while this page is open. Keep the screen on and the page in front.') : 'Off. Your crew can’t see where you are.'}</p></div>
        <label class="sw"><input type="checkbox" id="share" ${sharing() ? 'checked' : ''} aria-label="Share my location"><span></span></label></div>
        ${sharing() && !S.geoDenied ? '<p class="warn">Web browsers pause GPS when you lock the phone or switch apps. The phone app keeps sharing in your pocket.</p>' : ''}</div>
      <div class="card"><h2>Your status</h2><div class="wrap" id="sts">${Object.keys(ST).map((k) => `<button class="chip ${k === 'ok' ? '' : 'c'}" data-st="${k}" aria-pressed="${k === curSt}" ${k === curSt && k !== 'ok' ? `style="background:${st(k)[1]}"` : ''}>${esc(st(k)[0])}</button>`).join('')}</div>
        <div class="row" style="margin-top:10px"><input id="note" maxlength="80" placeholder="Note for the crew, e.g. front left near the flag" value="${esc(note)}"><button class="btn ink sm" id="savenote">Save</button></div></div>
      ${mt ? `<div class="card hot"><h2>Meet: ${esc(mt.label)}</h2><p style="margin:0 0 4px">${mt.meet_at ? `${hhmm(mt.meet_at)}, ${until(mt.meet_at)}` : 'No set time'}${myLL ? ` · ${fmtDist(distM(myLL, mt))} ${point(bearing(myLL, mt))} of you` : ''}</p>${mt.note ? `<p class="mu">“${esc(mt.note)}”</p>` : ''}<p class="mu">Set by ${setter?.id === S.uid ? 'you' : esc(setter?.name || 'someone')} ${ago(mt.updated_at)}</p>
        <div class="wrap" style="margin-top:12px"><button class="btn sm" data-find="meetup">Find it</button><button class="btn ink sm" id="showmt">Show on map</button><button class="btn gh sm" id="omw">I’m on my way</button><button class="btn gh sm" id="clr">Clear</button></div></div>`
        : `<div class="card"><h2>Meet-up point</h2><p class="mu">Pick a spot everyone heads to if you get split up.</p><div class="wrap" style="margin-top:10px"><button class="btn sm" id="pick">Pick on the map</button>${myLL ? '<button class="btn gh sm" id="here">Meet where I am</button>' : ''}</div></div>`}
      <div class="card"><h2>Your crew</h2>${others.length ? '' : '<p class="mu">Nobody else has joined yet. Send them the invite.</p>'}
        ${sorted.map((m) => {
          const p = where(m), pos = m.position, old = ageMin(pos?.recorded_at) > STALE_MIN;
          const line = !pos?.sharing ? 'Not sharing location' : !p ? 'Waiting for GPS' : [myLL ? `${fmtDist(distM(myLL, p))} ${point(bearing(myLL, p))}` : null, ago(pos.recorded_at), pos.battery != null ? `battery ${pos.battery}%` : null].filter(Boolean).join(' · ');
          return `<div class="li" style="cursor:default">${av(m.name, m.color, 36, pos?.status === 'help' ? '#E5243F' : null)}<span style="flex:1;cursor:pointer" data-focus="${esc(m.id)}"><b>${esc(m.name)}</b>${pos && pos.status !== 'ok' ? `<br>${tag(pos.status)}` : ''}<small style="${old ? 'color:#C98A12' : ''}">${esc(line)}</small>${pos?.note ? `<small style="color:var(--ink)">“${esc(pos.note)}”</small>` : ''}</span>${p ? `<button class="btn gh sm" data-find="${esc(m.id)}">Find</button>` : ''}</div>`;
        }).join('')}</div>
      <button class="btn danger sm" id="leave">Leave this crew</button>`;
    // Only rebuild the page when something visible changed, so a redraw never swallows a tap.
    if (html === lastHtml && mapEl && app.contains(mapEl)) { drawMap(myLL, others, mt); return noteMap(); }
    lastHtml = html;
    app.innerHTML = html;
    if (mapEl) $('#mapslot').replaceWith(mapEl); else $('#mapslot').outerHTML = `<div class="mapbox" id="mapbox"><div id="map"></div><div class="mapbtns"><button class="btn ink sm" id="fit">Everyone</button><button class="btn ink sm" id="mebtn">Me</button></div><div class="mapnote" id="mapnote" hidden></div></div>`;
    if (focused && $('#' + focused)) { const f = $('#' + focused); f.focus(); if (f.type === 'text' && f.value) f.setSelectionRange(f.value.length, f.value.length); }
    drawMap(myLL, others, mt);
    noteMap();

    // events
    $('#inv') && ($('#inv').onclick = () => { sessionStorage.removeItem('crew:new'); invite(); });
    $('#share').onchange = (e) => setSharing(e.target.checked);
    $('#sts').onclick = async (e) => { const b = e.target.closest('[data-st]'); if (!b) return; try { chk(await sb.from('positions').upsert({ user_id: S.uid, status: b.dataset.st, note: $('#note').value.trim() || null })); statusDraft = null; if (b.dataset.st === 'help') navigator.vibrate?.(200); load(); } catch (er) { toast(friendly(er)); } };
    $('#note').oninput = (e) => (statusDraft = e.target.value);
    $('#savenote').onclick = async () => { try { chk(await sb.from('positions').upsert({ user_id: S.uid, status: curSt, note: $('#note').value.trim() || null })); statusDraft = null; toast('Note saved.'); load(); } catch (er) { toast(friendly(er)); } };
    app.querySelectorAll('[data-find]').forEach((b) => (b.onclick = () => go(`#find/${id}/${b.dataset.find}`)));
    app.querySelectorAll('[data-focus]').forEach((b) => (b.onclick = () => { const m = state.members.find((x) => x.id === b.dataset.focus); const p = m && where(m); if (p) { S.map.setView([p.lat, p.lng], 18); $('#mapbox').scrollIntoView({ behavior: 'smooth' }); } }));
    $('#fit').onclick = () => fitAll(true);
    $('#mebtn').onclick = () => { const ll = S.myPos || myLL; if (ll) S.map.setView([ll.lat, ll.lng], 18); else toast('Turn on sharing to see yourself.'); };
    $('#pick') && ($('#pick').onclick = () => { S.pickMeet = true; $('#mapbox').scrollIntoView({ behavior: 'smooth' }); noteMap(); });
    $('#here') && ($('#here').onclick = () => meetSheet(myLL));
    $('#showmt') && ($('#showmt').onclick = () => { S.map.setView([mt.lat, mt.lng], 18); $('#mapbox').scrollIntoView({ behavior: 'smooth' }); });
    $('#omw') && ($('#omw').onclick = async () => { try { chk(await sb.from('positions').upsert({ user_id: S.uid, status: 'meet' })); load(); } catch (er) { toast(friendly(er)); } });
    $('#clr') && ($('#clr').onclick = async () => { try { chk(await sb.from('meetups').delete().eq('crew_id', id)); load(); } catch (er) { toast(friendly(er)); } });
    $('#leave').onclick = () => confirmSheet(`Leave ${state.crew.name}?`, 'You’ll stop seeing this crew and they’ll stop seeing you. You can rejoin with the code.', 'Leave', async () => {
      try { chk(await sb.from('crew_members').delete().eq('crew_id', id).eq('user_id', S.uid)); go('#'); } catch (er) { toast(friendly(er)); }
    });
  }

  function noteMap() {
    const stale = synced && Date.now() - synced > 90000;
    $('#mapnote').hidden = !(stale || S.pickMeet);
    $('#mapnote').textContent = S.pickMeet ? 'Tap the map where you want to meet.' : `Weak signal · last update ${ago(new Date(synced).toISOString())}`;
  }

  function drawMap(myLL, others, mt) {
    if (!window.L) return;
    if (!S.map) {
      S.map = L.map('map', { zoomControl: false, attributionControl: true }).setView(myLL ? [myLL.lat, myLL.lng] : [-31.95, 115.86], myLL ? 17 : 12);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(S.map);
      S.layers = L.layerGroup().addTo(S.map);
      const pick = (e) => { if (S.pickMeet || e.type === 'contextmenu') { S.pickMeet = false; noteMap(); meetSheet({ lat: e.latlng.lat, lng: e.latlng.lng }); } };
      S.map.on('click', pick); S.map.on('contextmenu', pick);
    }
    S.layers.clearLayers();
    if (mt) L.marker([mt.lat, mt.lng], { icon: L.divIcon({ className: '', html: `<div class="pin"><svg width="26" height="36"><path d="M13 35C13 35 1 21 1 13a12 12 0 0 1 24 0c0 8-12 22-12 22Z" fill="#FF4F2E" stroke="#fff" stroke-width="2"/><circle cx="13" cy="13" r="4" fill="#fff"/></svg><span>Meet</span></div>`, iconSize: [0, 0] }) }).addTo(S.layers);
    for (const m of others) {
      const p = where(m); if (!p) continue;
      const old = ageMin(m.position.recorded_at) > STALE_MIN, help = m.position.status === 'help';
      L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: `<div class="pin" style="opacity:${old ? 0.55 : 1}">${av(m.name, m.color, 34, help ? '#E5243F' : null)}<span>${esc(m.name.split(' ')[0])}</span></div>`, iconSize: [0, 0] }) })
        .bindPopup(`<b>${esc(m.name)}</b><br>${esc(st(m.position.status)[0])} · ${ago(m.position.recorded_at)}`).addTo(S.layers);
    }
    if (myLL) L.marker([myLL.lat, myLL.lng], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [0, 0] }), interactive: false }).addTo(S.layers);
    S.map.invalidateSize();
    if (!S.fitted) fitAll(false);
  }

  function fitAll(user) {
    const pts = state.members.map(where).filter(Boolean);
    if (S.myPos) pts.push(S.myPos);
    if (state.meetup) pts.push(state.meetup);
    if (!pts.length) { if (user) toast('Nobody is sharing a location yet.'); return; }
    S.fitted = true;
    if (pts.length === 1) S.map.setView([pts[0].lat, pts[0].lng], 17);
    else S.map.fitBounds(pts.map((p) => [p.lat, p.lng]), { padding: [50, 50], maxZoom: 18 });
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
    $('#ms').onclick = async () => {
      const label = $('#ml').value.trim(); if (!label) return ($('#me').textContent = 'Name the spot, like “Sound desk” or “Big tree”.');
      try {
        chk(await sb.from('meetups').upsert({ crew_id: id, set_by: S.uid, lat: ll.lat, lng: ll.lng, label, note: $('#mn').value.trim() || null, meet_at: when == null ? null : new Date(Date.now() + when * 60000).toISOString() }));
        sh.hidden = true; load();
      } catch (e) { $('#me').textContent = friendly(e); }
    };
    setTimeout(() => $('#ml').focus(), 50);
  }

  S.channel = sb.channel(`crew-${id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'positions' }, () => setTimeout(load, 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => setTimeout(load, 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meetups', filter: `crew_id=eq.${id}` }, () => setTimeout(load, 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'crew_members', filter: `crew_id=eq.${id}` }, () => setTimeout(load, 300))
    .subscribe();
  S.timers.push(setInterval(load, 30000), setInterval(() => state && !document.activeElement?.matches('input') && draw(), 20000));
  await load();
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
  let state, shown = 0;
  startWatch();
  const load = async () => { try { state = await loadCrew(crewId); draw(); } catch (e) { app.innerHTML = `<p class="mu">${esc(friendly(e))}</p>`; } };
  const listen = () => { window.addEventListener('deviceorientationabsolute', onOrient); window.addEventListener('deviceorientation', onOrient); };
  const needsPerm = typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  if (!needsPerm) listen();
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
  S.timers.push(setInterval(load, 20000));
  await load();
}

route();
