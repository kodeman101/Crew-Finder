// Demo storage for Crew Finder: sample friends moving around a pretend festival, a pretend GPS,
// and nothing leaves the page. Used by demo.html (and the Claude link), where real GPS and GitHub
// can't be reached. Same shape as github.js, so the screens are exactly the real ones.

import { dataUrl } from './festmap.js';

const W = 630, H = 490; // size of the drawn site map, in map units
const C = { lat: -28.0, lng: 153.0 };
const SPAN = { lat: 0.0044, lng: 0.0064 }; // about 490 m by 630 m
const bounds = [[C.lat - SPAN.lat / 2, C.lng - SPAN.lng / 2], [C.lat + SPAN.lat / 2, C.lng + SPAN.lng / 2]];
const ll = (x, y) => ({ lat: bounds[1][0] - (y / H) * SPAN.lat, lng: bounds[0][1] + (x / W) * SPAN.lng });
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const uuid = (n) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;

const SITE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-weight="700">
<rect width="${W}" height="${H}" fill="#1f2a1c"/>
<rect x="18" y="372" width="190" height="104" rx="10" fill="#24331f" stroke="#3f5236" stroke-dasharray="6 5"/>
${[[40, 392], [80, 410], [120, 395], [160, 418], [55, 440], [100, 450], [145, 445]].map(([x, y]) => `<path d="M${x} ${y + 14}l12-16 12 16z" fill="#4b6640"/>`).join('')}
<g fill="none" stroke="#5a4a38" stroke-linecap="round" stroke-width="16">
<path d="M315 486V300L315 150"/><path d="M315 300C250 280 180 250 120 190"/><path d="M315 300C400 290 470 270 540 250"/><path d="M315 380C260 400 220 410 200 420"/><path d="M315 380H500"/></g>
<ellipse cx="315" cy="150" rx="150" ry="70" fill="#2b3a26"/>
<rect x="235" y="26" width="160" height="56" rx="8" fill="#FF4F2E"/>
<rect x="296" y="168" width="38" height="24" rx="4" fill="#5B4A3D" stroke="#F7ECDF" stroke-width="2"/>
<circle cx="110" cy="170" r="58" fill="#3B2F5c" stroke="#8B5CF6" stroke-width="3"/>
<rect x="505" y="195" width="100" height="110" rx="10" fill="#1c3550" stroke="#3B82F6" stroke-width="3"/>
<rect x="425" y="108" width="64" height="30" rx="6" fill="#C98A12"/><rect x="128" y="290" width="64" height="30" rx="6" fill="#C98A12"/>
${[0, 1, 2, 3].map((i) => `<rect x="${236 + i * 38}" y="${322}" width="30" height="22" rx="4" fill="#A16207"/>`).join('')}
<rect x="30" y="268" width="50" height="30" rx="5" fill="#0891B2"/><rect x="560" y="34" width="50" height="30" rx="5" fill="#0891B2"/>
<rect x="470" y="352" width="70" height="34" rx="6" fill="#F7ECDF"/><path d="M499 358h12v8h8v12h-8v8h-12v-8h-8v-12h8z" transform="translate(-26 -1) scale(.9)" fill="#E5243F"/>
<circle cx="200" cy="232" r="22" fill="#2f5a2a" stroke="#10B981" stroke-width="3"/>
<rect x="286" y="462" width="58" height="22" rx="4" fill="#F7ECDF"/>
<g fill="#F7ECDF" font-size="15" text-anchor="middle">
<text x="315" y="60">MAIN STAGE</text><text x="315" y="210" font-size="11">Sound desk</text><text x="110" y="174">Dance tent</text>
<text x="555" y="255" font-size="13">Valley</text><text x="555" y="271" font-size="13">Stage</text><text x="457" y="128" font-size="12" fill="#16110E">Bar</text><text x="160" y="310" font-size="12" fill="#16110E">Bar</text>
<text x="311" y="362" font-size="12">Food trucks</text><text x="55" y="288" font-size="11">Toilets</text><text x="585" y="54" font-size="11">Toilets</text>
<text x="518" y="374" font-size="11" fill="#16110E">First aid</text><text x="200" y="270" font-size="12">Big tree</text><text x="315" y="478" font-size="12" fill="#16110E">Entry</text>
<text x="113" y="468" font-size="13" fill="#9fb58f">Camping</text></g></svg>`;

// A sample "printed" festival map: the same site, turned on its side with a title, like a festival's own map.
const PAD = 30, TOP = 70, SW = H + PAD * 2, SH = W + PAD * 2 + TOP;
const toSample = (x, y) => ({ x: PAD + H - y, y: TOP + PAD + x }); // site map -> sample picture
const SAMPLE = `<svg xmlns="http://www.w3.org/2000/svg" width="${SW}" height="${SH}" viewBox="0 0 ${SW} ${SH}" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-weight="800">
<rect width="${SW}" height="${SH}" fill="#F3E3C8"/><rect x="${PAD - 8}" y="${TOP + PAD - 8}" width="${H + 16}" height="${W + 16}" rx="14" fill="#2E241D"/>
<text x="${SW / 2}" y="44" font-size="30" text-anchor="middle" fill="#16110E">SUNSET FIELDS 2027 · SITE MAP</text>
<g transform="translate(${PAD + H} ${TOP + PAD}) rotate(90)">${SITE.replace('<svg ', `<svg width="${W}" height="${H}" `)}</g></svg>`;

export default function demoBackend({ ls, uid }) {
  const friends = () => [
    { id: uuid(1), name: 'Sam', color: 1, at: [306, 182], to: [330, 140], pos: { status: 'ok', note: 'Front of house, left of the desk', battery: 64 } },
    { id: uuid(2), name: 'Priya', color: 2, at: [118, 186], to: [95, 160], pos: { status: 'help', note: 'Lost my group near the dance tent', battery: 22, minutes: 3 } },
    { id: uuid(3), name: 'Jordan', color: 3, at: [262, 340], to: [205, 240], pos: { status: 'meet', note: null, battery: 47 } },
    { id: uuid(4), name: 'Mia', color: 5, at: [548, 232], to: null, pos: { status: 'ok', note: null, battery: 81, minutes: 26 } },
  ];
  const fresh = () => [{
    id: 'demo-sunset-fields', name: 'Sunset Fields 2027', mine: false, created_at: ago(60 * 24),
    people: friends(),
    meetup: { ...ll(200, 232), label: 'Big tree', note: 'Under the fairy lights', meet_at: new Date(Date.now() + 30 * 60000).toISOString(), set_by: uuid(1), updated_at: ago(12) },
  }];
  let crews = fresh();
  let myPos = { sharing: false, status: 'ok', note: null };
  let me = [330, 262];
  const profile = () => ls.json('crew:profile', null);
  const find = (id) => crews.find((c) => c.id === id);

  // Friends wander towards where they're going.
  const step = () => {
    for (const c of crews) for (const p of c.people) {
      if (!p.to) continue;
      const dx = p.to[0] - p.at[0], dy = p.to[1] - p.at[1], d = Math.hypot(dx, dy);
      if (d < 4) { p.to = [p.at[0] + (Math.random() - 0.5) * 80, p.at[1] + (Math.random() - 0.5) * 60].map((v, i) => Math.max(20, Math.min(i ? H - 20 : W - 20, v))); continue; }
      p.at = [p.at[0] + (dx / d) * 2.5, p.at[1] + (dy / d) * 2.5];
      p.pos.minutes = Math.min(p.pos.minutes ?? 0, 0.2);
    }
  };
  setInterval(step, 3000);

  const member = (p) => ({
    id: p.id, name: p.name, color: p.color,
    position: { user_id: p.id, sharing: true, ...ll(...p.at), accuracy: 8, battery: p.pos.battery, recorded_at: ago(p.pos.minutes ?? 0), status: p.pos.status, note: p.pos.note, updated_at: ago(p.pos.minutes ?? 0) },
  });
  const mine = () => {
    const pr = profile();
    return pr && { id: uid, name: pr.name, color: pr.color, position: { user_id: uid, ...myPos, sharing: !!myPos.sharing && myPos.lat != null, updated_at: new Date().toISOString() } };
  };

  // Pretend GPS: you, standing behind the sound desk and shuffling about.
  const watches = new Map();
  let wid = 0;
  const fix = () => {
    me = [me[0] + (Math.random() - 0.5) * 3, me[1] + (Math.random() - 0.5) * 3];
    return { coords: { ...(({ lat, lng }) => ({ latitude: lat, longitude: lng }))(ll(...me)), accuracy: 8 }, timestamp: Date.now() };
  };
  const geo = {
    getCurrentPosition(ok) { setTimeout(() => ok(fix()), 300); },
    watchPosition(ok) { const id = ++wid; setTimeout(() => ok(fix()), 200); watches.set(id, setInterval(() => ok(fix()), 4000)); return id; },
    clearWatch(id) { clearInterval(watches.get(id)); watches.delete(id); },
  };

  return {
    kind: 'demo',
    banner: 'Demo with sample friends and a pretend festival map. Real crews, GPS and invites work in the GitHub version.',
    memoryRouting: true,
    pollMs: () => 3000,
    home: [C.lat, C.lng],
    geo,
    mapLayer: (L) => {
      const el = new DOMParser().parseFromString(SITE, 'image/svg+xml').documentElement;
      return L.svgOverlay(el, bounds, { attribution: 'Pretend festival map' });
    },
    parseInvite: (s) => (/join=/.test(String(s)) ? {} : null),
    invite: () => null,

    async me() {
      return { profile: profile(), crews: crews.map((c) => ({ id: c.id, code: c.id, name: c.name, count: c.people.length + (profile() ? 1 : 0), mine: c.mine, created_at: c.created_at })) };
    },
    async profile({ name, color }) {
      const p = { name: String(name).trim().slice(0, 30), color: Number.isInteger(color) ? color : 0 };
      ls.put('crew:profile', p);
      return { id: uid, ...p };
    },
    async create({ name }) {
      const c = { id: `demo-${Math.random().toString(36).slice(2, 10)}`, name: String(name).trim().slice(0, 40), mine: true, created_at: new Date().toISOString(), people: [], meetup: null };
      crews.unshift(c);
      // A pretend friend "opens your invite" a few seconds later.
      setTimeout(() => c.people.push({ id: uuid(9), name: 'Alex', color: 4, at: [315, 455], to: [315, 330], pos: { status: 'moving', note: 'Just got in', battery: 90 } }), 6000);
      return { id: c.id, code: c.id, name: c.name };
    },
    async join() { throw new Error('This demo can’t join real crews. Open the invite link in the GitHub version.'); },
    async crew({ code }) {
      const c = find(code);
      if (!c) throw Object.assign(new Error('That crew isn’t in this demo any more.'), { code: 'gone' });
      const m = mine();
      return {
        crew: { id: c.id, code: c.id, name: c.name, created_at: c.created_at }, mine: c.mine,
        meetup: c.meetup && { ...c.meetup },
        map: c.map && { ...c.map, pts: c.map.pts.map((p) => ({ ...p })) },
        members: [...c.people.map(member), ...(m ? [m] : [])],
      };
    },
    async pos({ pos }) {
      myPos = { ...myPos, ...pos };
      if (myPos.sharing === false) myPos.lat = myPos.lng = myPos.recorded_at = null;
      return { ok: true };
    },
    flush() {},
    async meet({ code, meetup }) {
      const c = find(code);
      if (c) c.meetup = meetup && { ...meetup, set_by: uid, updated_at: new Date().toISOString() };
      return { ok: true };
    },
    // Festival map, kept in this page only.
    async saveMap({ code, image, pts }) {
      const c = find(code);
      if (!c) throw new Error('That crew isn’t in this demo any more.');
      if (image) { c.pic = { url: image.url || dataUrl(image.bytes, image.type) }; c.map = { id: `pic-${Math.random().toString(36).slice(2, 10)}`, w: image.w, h: image.h, type: image.type }; }
      if (!c.map) throw new Error('Add the festival map picture first.');
      c.map = { ...c.map, pts: pts.map(({ x, y, lat, lng }) => ({ x, y, lat, lng })), set_by: uid, updated_at: new Date().toISOString() };
      return c.map;
    },
    async removeMap({ code }) { const c = find(code); if (c) c.map = c.pic = null; return { ok: true }; },
    async mapImage({ code }) { const c = find(code); if (!c?.pic) throw new Error('No festival map.'); return c.pic; },
    // A ready-made picture with three spots already matched, so the demo shows the whole idea in one tap.
    sampleMap() {
      const spots = [[315, 54], [315, 473], [555, 250]].map(([x, y]) => ({ ...toSample(x, y), ...ll(x, y) }));
      return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SAMPLE)}`, type: 'image/svg+xml', w: SW, h: SH, pts: spots };
    },
    async leave({ code }) { crews = crews.filter((c) => c.id !== code); return { ok: true }; },
    async end({ code }) { crews = crews.filter((c) => c.id !== code); return { ok: true }; },
    async forget() { crews = fresh(); myPos = { sharing: false, status: 'ok', note: null }; ls.del('crew:profile'); return { ok: true }; },
  };
}
