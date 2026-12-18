/**
 * Festival map maths: lining a picture up with the real world from a few matching spots, drawing it
 * turned and stretched over the real map, and panning and zooming the picture on its own.
 * fit() is a port of the website's web/public/festmap.js, so both line pictures up the same way.
 * No phone-only imports, so the tests run in plain Node.
 */
import type { LatLng } from './geo';

/** A place matched on both maps: x, y on the picture in pixels (y down), and its real position. */
export type Spot = { x: number; y: number; lat: number; lng: number };
export type Point = { x: number; y: number };

export const MAX_SPOTS = 6;

const R = 6371000;
const D2R = Math.PI / 180;

export type Fit = {
  kind: 'similar' | 'affine';
  toPic: (lat: number, lng: number) => Point;
  toGeo: (x: number, y: number) => LatLng;
  /** Picture pixels per metre. */
  scale: number;
  /** The spots only fit a mirror image of the picture: some are mixed up. */
  flipped: boolean;
  /** How far, in metres, the worst spot is from where the fit puts it, and which one that is. */
  worst: number;
  worstAt: number;
};

/**
 * Lines a picture up with the world. Two spots fix position, size and turn; three or more also allow
 * for a map that's squashed or stretched (least squares). Works in metres on a flat patch of ground
 * around the spots, which is plenty for a festival site.
 */
export function fit(spots: readonly Spot[] | null | undefined): Fit | null {
  const n = spots?.length ?? 0;
  if (!spots || n < 2) return null;
  const lat0 = spots.reduce((s, p) => s + p.lat, 0) / n;
  const lng0 = spots.reduce((s, p) => s + p.lng, 0) / n;
  const kx = D2R * R * Math.cos(lat0 * D2R);
  const ky = D2R * R;
  const G = spots.map((p) => [(p.lng - lng0) * kx, (p.lat - lat0) * ky]);
  const U = spots.map((p) => [p.x, -p.y]); // y up, like north
  const mean = (A: number[][], i: number) => A.reduce((s, a) => s + a[i], 0) / n;
  const ge = mean(G, 0);
  const gn = mean(G, 1);
  const uu = mean(U, 0);
  const uv = mean(U, 1);
  let See = 0, Sen = 0, Snn = 0, Seu = 0, Snu = 0, Sev = 0, Snv = 0;
  for (let i = 0; i < n; i++) {
    const e = G[i][0] - ge, nn = G[i][1] - gn, u = U[i][0] - uu, v = U[i][1] - uv;
    See += e * e; Sen += e * nn; Snn += nn * nn; Seu += e * u; Snu += nn * u; Sev += e * v; Snv += nn * v;
  }
  const spread = See + Snn;
  if (!(spread > 1)) return null; // the spots are all in the same place
  let a: number, b: number, c: number, d: number;
  let kind: Fit['kind'] = 'similar';
  const det2 = See * Snn - Sen * Sen;
  if (n >= 3 && det2 > 0.01 * spread * spread) {
    kind = 'affine';
    a = (Seu * Snn - Snu * Sen) / det2;
    b = (Snu * See - Seu * Sen) / det2;
    c = (Sev * Snn - Snv * Sen) / det2;
    d = (Snv * See - Sev * Sen) / det2;
  } else {
    const p = (Seu + Snv) / spread, q = (Sev - Snu) / spread; // turn and size only
    a = p; b = -q; c = q; d = p;
  }
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
  const toPic = (lat: number, lng: number): Point => {
    const e = (lng - lng0) * kx - ge, nn = (lat - lat0) * ky - gn;
    return { x: a * e + b * nn + uu, y: -(c * e + d * nn + uv) };
  };
  const toGeo = (x: number, y: number): LatLng => {
    const u = x - uu, v = -y - uv;
    const e = (d * u - b * v) / det + ge, nn = (-c * u + a * v) / det + gn;
    return { lat: lat0 + nn / ky, lng: lng0 + e / kx };
  };
  const off = spots.map((p) => {
    const g = toGeo(p.x, p.y);
    return Math.hypot((g.lng - p.lng) * kx, (g.lat - p.lat) * ky);
  });
  const worst = Math.max(...off);
  return { kind, toPic, toGeo, scale: Math.sqrt(Math.abs(det)), flipped: det < 0, worst, worstAt: off.indexOf(worst) };
}

/** A fit that can be shown: lined up, and not a mirror image. */
export function usableFit(spots: readonly Spot[] | null | undefined): Fit | null {
  const F = fit(spots);
  return F && !F.flipped ? F : null;
}

/* ---------- the picture drawn over the real map, turned and stretched to fit ---------- */

/** React Native transform steps. Plain steps rather than one matrix, because Android only draws a skew exactly that way. */
export type Warp = { translateX: number; translateY: number; rotate: number; skewX: number; scaleX: number; scaleY: number };

/**
 * How to draw a w×h view, placed at left 0, top 0, so its corners land on screen at o (top left),
 * r (top right) and b (bottom left). React Native turns a view about its centre, which this allows for.
 * Null if the corners would flip the picture over or squash it flat.
 */
export function warp(o: Point, r: Point, b: Point, w: number, h: number): Warp | null {
  // Where the picture's x and y axes go, per picture pixel.
  const ax = (r.x - o.x) / w, ay = (r.y - o.y) / w;
  const bx = (b.x - o.x) / h, by = (b.y - o.y) / h;
  const scaleX = Math.hypot(ax, ay);
  if (!(scaleX > 1e-9)) return null;
  const rotate = Math.atan2(ay, ax);
  const cos = Math.cos(rotate), sin = Math.sin(rotate);
  // Undo the turn: what's left is a skew along x and a scale.
  const m = cos * bx + sin * by;
  const scaleY = -sin * bx + cos * by;
  if (!(scaleY > 1e-9)) return null;
  const skewX = Math.atan(m / scaleY);
  // The steps act about the centre c: screen = c + T + A(p - c). We want screen = o + A p, so T = o + A c - c.
  const cx = w / 2, cy = h / 2;
  return {
    translateX: o.x + ax * cx + bx * cy - cx,
    translateY: o.y + ay * cx + by * cy - cy,
    rotate,
    skewX,
    scaleX,
    scaleY,
  };
}

/** The warp as a React Native `transform` style. */
export function warpTransform(wp: Warp) {
  return [
    { translateX: wp.translateX },
    { translateY: wp.translateY },
    { rotate: `${wp.rotate}rad` },
    { skewX: `${wp.skewX}rad` },
    { scaleX: wp.scaleX },
    { scaleY: wp.scaleY },
  ];
}

/** Where a warp puts picture pixel p, worked out the way React Native applies it. For tests and checks. */
export function applyWarp(wp: Warp, p: Point, w: number, h: number): Point {
  const cx = w / 2, cy = h / 2;
  let x = (p.x - cx) * wp.scaleX, y = (p.y - cy) * wp.scaleY;
  x += Math.tan(wp.skewX) * y;
  const cos = Math.cos(wp.rotate), sin = Math.sin(wp.rotate);
  [x, y] = [cos * x - sin * y, sin * x + cos * y];
  return { x: x + cx + wp.translateX, y: y + cy + wp.translateY };
}

/* ---------- panning and zooming the picture on its own ---------- */

/** How the picture sits on screen: screen = picture * s + (tx, ty). */
export type View = { s: number; tx: number; ty: number };

/** Fits a box of the picture (x, y, w, h in picture pixels) inside a vw×vh view with `pad` points spare. */
export function viewFor(box: { x: number; y: number; w: number; h: number }, vw: number, vh: number, pad = 0): View {
  const s = Math.min((vw - 2 * pad) / Math.max(box.w, 1), (vh - 2 * pad) / Math.max(box.h, 1));
  return { s, tx: vw / 2 - (box.x + box.w / 2) * s, ty: vh / 2 - (box.y + box.h / 2) * s };
}

/** Keeps the zoom in range and the middle of the screen on the picture, so it can't be lost off the side. */
export function clampView(v: View, vw: number, vh: number, w: number, h: number, minS: number, maxS: number): View {
  const s = Math.min(maxS, Math.max(minS, v.s));
  const k = s / v.s;
  // Zooming to stay in range keeps the middle of the screen still.
  let tx = vw / 2 - (vw / 2 - v.tx) * k;
  let ty = vh / 2 - (vh / 2 - v.ty) * k;
  tx = Math.min(vw / 2, Math.max(vw / 2 - w * s, tx));
  ty = Math.min(vh / 2, Math.max(vh / 2 - h * s, ty));
  return { s, tx, ty };
}

/** A two-finger pinch: starting from view v0 with fingers at m0 (midpoint) d0 apart, now at m and d apart. */
export function pinch(v0: View, m0: Point, d0: number, m: Point, d: number): View {
  const s = v0.s * (d0 > 0 ? d / d0 : 1);
  // The picture point that was under the fingers stays under them.
  const qx = (m0.x - v0.tx) / v0.s, qy = (m0.y - v0.ty) / v0.s;
  return { s, tx: m.x - qx * s, ty: m.y - qy * s };
}

/** Screen point to picture point. */
export const toPicture = (v: View, p: Point): Point => ({ x: (p.x - v.tx) / v.s, y: (p.y - v.ty) / v.s });

/* ---------- what the line-up screen says ---------- */

const R_M = (a: LatLng, b: LatLng) => {
  const kx = D2R * R * Math.cos(((a.lat + b.lat) / 2) * D2R);
  return Math.hypot((b.lng - a.lng) * kx, (b.lat - a.lat) * D2R * R);
};

function fmtM(m: number): string {
  const r = Math.round(m / 5) * 5; // round first, so 999.9 m reads "1.0 km", not "1000 m"
  if (r < 1000) return `${Math.max(5, r)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

/** A spot that's half done: tapped on one map but not yet the other. */
export type HalfSpot = { x?: number; y?: number; lat?: number; lng?: number };

/** The instruction for the next tap. */
export function stepText(spots: readonly Spot[], cur: HalfSpot, canLocate: boolean): string {
  const n = spots.length + 1;
  const onPic = cur.x != null, onReal = cur.lat != null;
  if (onPic && !onReal) return `Spot ${n}: now tap the same place on the real map${canLocate ? ', or “I’m standing here” if you’re on it' : ''}.`;
  if (onReal && !onPic) return `Spot ${n}: now tap the same place on the festival map.`;
  if (n === 1) return 'Spot 1: tap a place on the festival map that you can also find on the real map, like the main stage or the entrance.';
  if (n === 2) return 'Spot 2: now another place, far from spot 1.';
  if (spots.length >= MAX_SPOTS) return 'That’s plenty of spots. Check the festival map sits over the real map, then save.';
  return `Check the festival map sits over the real map, then save. A spot ${n} on the far side makes it more accurate. Drag a numbered spot on the real map to adjust it.`;
}

/** How well the spots line the picture up, and anything that looks wrong. */
export function fitAdvice(spots: readonly Spot[], w: number, h: number): { msg: string; warn: string; ok: boolean } {
  const F = fit(spots);
  if (!F) return { msg: spots.length ? 'Match one more spot to line the map up.' : 'Match at least two spots to line the map up.', warn: '', ok: false };
  if (F.flipped) {
    return {
      msg: '',
      warn: 'These spots don’t fit together: the picture would have to be flipped over. Check each number is on the same place in both maps, or undo and try again.',
      ok: false,
    };
  }
  const wide = w / F.scale;
  let msg = `Lined up with ${spots.length} spots. The picture covers about ${fmtM(wide)} from side to side.`;
  let warn = '';
  const [a, b] = spots;
  if (wide < 40 || wide > 20000) warn = 'That size looks wrong for a festival. Check the spots are on the same places.';
  else if (spots.length === 2 && (R_M(a, b) < 40 || Math.hypot(a.x - b.x, a.y - b.y) < 0.15 * Math.max(w, h)))
    warn = 'Spots 1 and 2 are close together, so this may be rough. Spread them out, or add a third.';
  else if (spots.length >= 4 && F.worst > 25) warn = `Spot ${F.worstAt + 1} is about ${fmtM(F.worst)} off from the others. Drag it to fix it, or undo it.`;
  else if (spots.length >= 4) msg += ` The spots agree to within ${fmtM(F.worst)}.`;
  return { msg, warn, ok: true };
}
