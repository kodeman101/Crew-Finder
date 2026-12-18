import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyWarp, clampView, fit, fitAdvice, pinch, stepText, toPicture, usableFit, viewFor, warp, type Spot } from './festmap.ts';
// The website's version, to check both line pictures up the same way.
// @ts-expect-error plain JavaScript module without types
import { fit as webFit } from '../../web/public/festmap.js';

const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} vs ${b}`);

// A pretend festival near Byron Bay. The picture is 2000 x 1500 px at 2 px per metre, turned 30 degrees,
// and optionally stretched sideways (a map that isn't drawn to scale).
const LAT0 = -28.64, LNG0 = 153.6;
const KX = (Math.PI / 180) * 6371000 * Math.cos((LAT0 * Math.PI) / 180), KY = (Math.PI / 180) * 6371000;
function spotAt(x: number, y: number, stretch = 1): Spot {
  const t = (30 * Math.PI) / 180;
  const u = (x - 1000) / 2 / stretch, v = -(y - 750) / 2; // metres east and north before turning
  const e = u * Math.cos(t) - v * Math.sin(t), n = u * Math.sin(t) + v * Math.cos(t);
  return { x, y, lat: LAT0 + n / KY, lng: LNG0 + e / KX };
}

test('two spots line up position, size and turn', () => {
  const F = fit([spotAt(200, 300), spotAt(1700, 1200)]);
  assert.ok(F);
  assert.equal(F.kind, 'similar');
  assert.equal(F.flipped, false);
  near(F.scale, 2, 1e-4, 'pixels per metre'); // the fit's flat patch is centred on the spots, so it's off by a few millimetres
  const g = F.toGeo(1000, 750);
  near(g.lat, LAT0, 1e-8, 'centre lat');
  near(g.lng, LNG0, 1e-8, 'centre lng');
  const p = F.toPic(spotAt(500, 100).lat, spotAt(500, 100).lng);
  near(p.x, 500, 0.01, 'x');
  near(p.y, 100, 0.01, 'y');
});

test('three or more spots also fix a stretched map', () => {
  const spots = [spotAt(100, 100, 1.5), spotAt(1900, 200, 1.5), spotAt(1000, 1400, 1.5), spotAt(300, 1300, 1.5)];
  const F = fit(spots);
  assert.ok(F);
  assert.equal(F.kind, 'affine');
  near(F.worst, 0, 0.01, 'worst');
  const s = spotAt(1500, 900, 1.5);
  const p = F.toPic(s.lat, s.lng);
  near(p.x, 1500, 0.01, 'x');
  near(p.y, 900, 0.01, 'y');
});

test('gives the same answer as the website', () => {
  const spots = [spotAt(120, 80, 1.2), spotAt(1800, 260, 1.2), spotAt(900, 1450, 1.2)];
  spots[2] = { ...spots[2], lat: spots[2].lat + 0.00003 }; // a slightly-off spot, so least squares matters
  const F = fit(spots)!, W = webFit(spots);
  for (const [x, y] of [[0, 0], [2000, 0], [0, 1500], [777, 333]]) {
    const a = F.toGeo(x, y), b = W.toGeo(x, y);
    near(a.lat, b.lat, 1e-12, 'lat');
    near(a.lng, b.lng, 1e-12, 'lng');
  }
  near(F.worst, W.worst, 1e-9, 'worst');
});

test('spots in the wrong order are caught as a flipped picture', () => {
  const a = spotAt(200, 200), b = spotAt(1800, 300), c = spotAt(900, 1400);
  // Swap where two places are on the picture, which mirrors it.
  const F = fit([a, { ...b, x: c.x, y: c.y }, { ...c, x: b.x, y: b.y }]);
  assert.ok(F);
  assert.equal(F.flipped, true);
  assert.equal(usableFit([a, { ...b, x: c.x, y: c.y }, { ...c, x: b.x, y: b.y }]), null);
});

test('needs two spots in different places', () => {
  assert.equal(fit([]), null);
  assert.equal(fit([spotAt(10, 10)]), null);
  assert.equal(fit([spotAt(10, 10), spotAt(10, 10)]), null);
});

test('the warp puts the picture corners where the map says, however it is turned and stretched', () => {
  const w = 2000, h = 1500;
  for (const [a, b, c, d, tx, ty] of [
    [0.1, 0, 0, 0.1, 20, 30], // just smaller
    [0.08, 0.05, -0.04, 0.09, 150, -40], // turned
    [0.12, 0.02, 0.03, 0.06, -60, 10], // turned, stretched and skewed
  ]) {
    const map = (x: number, y: number) => ({ x: a * x + c * y + tx, y: b * x + d * y + ty });
    const wp = warp(map(0, 0), map(w, 0), map(0, h), w, h);
    assert.ok(wp);
    for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h], [700, 1100]]) {
      const got = applyWarp(wp, { x, y }, w, h), want = map(x, y);
      near(got.x, want.x, 1e-9, 'x');
      near(got.y, want.y, 1e-9, 'y');
    }
  }
  // A mirror image can't be drawn this way.
  assert.equal(warp({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: -80 }, 200, 160), null);
});

test('panning and zooming the picture', () => {
  // The whole 2000 x 1000 picture fits a 400 x 400 view: 0.2 points per pixel, centred.
  const v = viewFor({ x: 0, y: 0, w: 2000, h: 1000 }, 400, 400);
  near(v.s, 0.2, 1e-12, 's');
  near(v.ty, 100, 1e-12, 'ty');
  assert.deepEqual(toPicture(v, { x: 200, y: 200 }), { x: 1000, y: 500 });

  // Pinching out to twice the size keeps the spot under the fingers still.
  const z = pinch(v, { x: 100, y: 150 }, 100, { x: 100, y: 150 }, 200);
  near(z.s, 0.4, 1e-12, 'zoomed');
  const q0 = toPicture(v, { x: 100, y: 150 }), q1 = toPicture(z, { x: 100, y: 150 });
  near(q0.x, q1.x, 1e-9, 'x');
  near(q0.y, q1.y, 1e-9, 'y');

  // Zoom is kept in range, and the picture can't be dragged off the screen.
  const c = clampView({ s: 5, tx: 5000, ty: -9000 }, 400, 400, 2000, 1000, 0.1, 2);
  assert.equal(c.s, 2);
  assert.ok(c.tx <= 200 && c.tx >= 200 - 2000 * 2);
  assert.ok(c.ty <= 200 && c.ty >= 200 - 1000 * 2);
});

test('the line-up advice', () => {
  assert.match(stepText([], {}, true), /^Spot 1: tap a place on the festival map/);
  assert.match(stepText([], { x: 1, y: 2 }, true), /I’m standing here/);
  assert.doesNotMatch(stepText([], { x: 1, y: 2 }, false), /standing here/);
  assert.match(stepText([], { lat: 1, lng: 2 }, true), /same place on the festival map/);

  assert.equal(fitAdvice([spotAt(10, 10)], 2000, 1500).ok, false);
  const good = fitAdvice([spotAt(200, 300), spotAt(1700, 1200)], 2000, 1500);
  assert.equal(good.ok, true);
  assert.match(good.msg, /covers about 1\.0 km from side to side/);
  assert.equal(good.warn, '');
  assert.match(fitAdvice([spotAt(900, 700), spotAt(960, 720)], 2000, 1500).warn, /close together/);
  // Spot 4 is tapped about 220 m from where it belongs. With four spots the fit spreads that out,
  // but spot 4 is still the one that stands out.
  const off = [spotAt(100, 100), spotAt(1900, 100), spotAt(1900, 1400), { ...spotAt(100, 1400), lat: spotAt(100, 1400).lat + 0.002 }];
  assert.match(fitAdvice(off, 2000, 1500).warn, /^Spot 4 is about 70 m off from the others/);
});
