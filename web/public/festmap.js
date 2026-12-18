// Festival map pictures: getting an upload small enough to share, lining it up with the real world
// from a few matching spots, and drawing it. Shared by the page and both storage backends.

const R = 6371000, D2R = Math.PI / 180;
export const MAX_BYTES = 640000; // stays under GitHub's 1 MB per gist file once encrypted and written as text
export const MAX_SPOTS = 6;

/* ---------- bytes <-> text ---------- */
export function b64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export const dataUrl = (bytes, type) => `data:${type};base64,${b64(bytes)}`;

/* ---------- an uploaded picture, made small enough to share ---------- */
const readUrl = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

export async function shrink(file) {
  if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) throw new Error('PDFs don’t work here. Take a screenshot of the map and use that.');
  let img;
  try { img = await loadImg(await readUrl(file)); } catch { throw new Error('Couldn’t open that picture. Try a screenshot (PNG or JPEG).'); }
  const W = img.naturalWidth, H = img.naturalHeight;
  if (!W || !H) throw new Error('Couldn’t open that picture. Try a screenshot (PNG or JPEG).');
  for (const [side, q] of [[2048, 0.82], [2048, 0.7], [1600, 0.72], [1280, 0.7], [1024, 0.65]]) {
    const s = Math.min(1, side / Math.max(W, H)), w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); // see-through PNGs would turn black as JPEG
    cx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= MAX_BYTES) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { bytes, type: 'image/jpeg', w, h, url: dataUrl(bytes, 'image/jpeg') };
    }
  }
  throw new Error('That picture is too detailed to share. Try a smaller screenshot of the map.');
}

/* ---------- lining a picture up with the world ---------- */
// spots: [{ x, y } on the picture (pixels, y down), { lat, lng } of the same place]. Two spots fix position,
// size and turn; three or more also allow for a map that's squashed or stretched (least squares).
// Works in metres on a flat patch of ground around the spots, which is plenty for a festival site.
export function fit(spots) {
  const n = spots?.length || 0;
  if (n < 2) return null;
  const lat0 = spots.reduce((s, p) => s + p.lat, 0) / n, lng0 = spots.reduce((s, p) => s + p.lng, 0) / n;
  const kx = D2R * R * Math.cos(lat0 * D2R), ky = D2R * R;
  const G = spots.map((p) => [(p.lng - lng0) * kx, (p.lat - lat0) * ky]);
  const U = spots.map((p) => [p.x, -p.y]); // y up, like north
  const mean = (A, i) => A.reduce((s, a) => s + a[i], 0) / n;
  const ge = mean(G, 0), gn = mean(G, 1), uu = mean(U, 0), uv = mean(U, 1);
  let See = 0, Sen = 0, Snn = 0, Seu = 0, Snu = 0, Sev = 0, Snv = 0;
  for (let i = 0; i < n; i++) {
    const e = G[i][0] - ge, nn = G[i][1] - gn, u = U[i][0] - uu, v = U[i][1] - uv;
    See += e * e; Sen += e * nn; Snn += nn * nn; Seu += e * u; Snu += nn * u; Sev += e * v; Snv += nn * v;
  }
  const spread = See + Snn;
  if (!(spread > 1)) return null; // the spots are all in the same place
  let a, b, c, d, kind = 'similar';
  const det2 = See * Snn - Sen * Sen;
  if (n >= 3 && det2 > 0.01 * spread * spread) {
    kind = 'affine';
    a = (Seu * Snn - Snu * Sen) / det2; b = (Snu * See - Seu * Sen) / det2;
    c = (Sev * Snn - Snv * Sen) / det2; d = (Snv * See - Sev * Sen) / det2;
  } else {
    const p = (Seu + Snv) / spread, q = (Sev - Snu) / spread; // turn and size only
    a = p; b = -q; c = q; d = p;
  }
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
  const toPic = (lat, lng) => {
    const e = (lng - lng0) * kx - ge, nn = (lat - lat0) * ky - gn;
    return { x: a * e + b * nn + uu, y: -(c * e + d * nn + uv) };
  };
  const toGeo = (x, y) => {
    const u = x - uu, v = -y - uv;
    const e = (d * u - b * v) / det + ge, nn = (-c * u + a * v) / det + gn;
    return { lat: lat0 + nn / ky, lng: lng0 + e / kx };
  };
  const off = spots.map((p) => { const g = toGeo(p.x, p.y); return Math.hypot((g.lng - p.lng) * kx, (g.lat - p.lat) * ky); });
  return {
    kind, toPic, toGeo,
    scale: Math.sqrt(Math.abs(det)), // picture pixels per metre
    flipped: det < 0, // the spots only fit a mirror image: some are mixed up
    worst: Math.max(...off), worstAt: off.indexOf(Math.max(...off)),
  };
}

/* ---------- the picture laid over the real map, turned and stretched to fit ---------- */
export function warpedLayer(L, url, w, h, toGeo, opacity = 0.5) {
  const Warped = L.Layer.extend({
    onAdd(map) {
      const img = (this._img = L.DomUtil.create('img', 'leaflet-image-layer warped'));
      img.src = url; img.alt = '';
      Object.assign(img.style, { width: `${w}px`, height: `${h}px`, opacity });
      map.getPanes().overlayPane.appendChild(img);
      map.on('zoomstart', this._hide, this).on('zoomend viewreset resize', this._place, this);
      this._place();
    },
    onRemove(map) {
      this._img.remove();
      map.off('zoomstart', this._hide, this).off('zoomend viewreset resize', this._place, this);
    },
    setOpacity(o) { opacity = o; if (this._img) this._img.style.opacity = o; return this; },
    _hide() { this._img.style.visibility = 'hidden'; },
    _place() {
      const m = this._map, P = (x, y) => { const g = toGeo(x, y); return m.latLngToLayerPoint([g.lat, g.lng]); };
      const o = P(0, 0), r = P(w, 0), b = P(0, h);
      this._img.style.transform = `matrix(${(r.x - o.x) / w},${(r.y - o.y) / w},${(b.x - o.x) / h},${(b.y - o.y) / h},${o.x},${o.y})`;
      this._img.style.visibility = '';
    },
  });
  return new Warped();
}

/* ---------- pictures kept on this phone, so they download once ---------- */
let dbp;
function db() {
  return (dbp ||= new Promise((res) => {
    try {
      const r = indexedDB.open('crew-finder', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('maps');
      r.onsuccess = () => res(r.result);
      r.onerror = r.onblocked = () => res(null);
    } catch { res(null); }
  }));
}
async function tx(mode, fn) {
  const d = await db();
  if (!d) return null;
  return new Promise((res) => {
    try {
      const t = d.transaction('maps', mode), req = fn(t.objectStore('maps'));
      t.oncomplete = () => res(req.result ?? null);
      t.onerror = t.onabort = () => res(null);
    } catch { res(null); }
  });
}
export const picStore = {
  get: (k) => tx('readonly', (s) => s.get(k)),
  put: (k, v) => tx('readwrite', (s) => s.put(v, k)),
  del: (k) => tx('readwrite', (s) => s.delete(k)),
};
