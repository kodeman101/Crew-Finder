import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceM, bearingDeg, compassPoint, fmtDistance, fmtAgo, angleDiff } from './geo.ts';

// Two points ~111 m apart (0.001 deg latitude).
const a = { lat: -31.95, lng: 115.86 };
const north = { lat: -31.949, lng: 115.86 };
const east = { lat: -31.95, lng: 115.861 };

test('distance', () => {
  assert.ok(Math.abs(distanceM(a, north) - 111.2) < 1);
  assert.ok(Math.abs(distanceM(a, east) - 94.4) < 1);
  assert.equal(distanceM(a, a), 0);
});

test('bearing and compass point', () => {
  assert.ok(Math.abs(bearingDeg(a, north) - 0) < 0.5 || Math.abs(bearingDeg(a, north) - 360) < 0.5);
  assert.ok(Math.abs(bearingDeg(a, east) - 90) < 0.5);
  assert.equal(compassPoint(bearingDeg(a, north)), 'N');
  assert.equal(compassPoint(bearingDeg(a, east)), 'E');
  assert.equal(compassPoint(bearingDeg(north, a)), 'S');
  assert.equal(compassPoint(-10), 'N');
  assert.equal(compassPoint(350), 'N');
});

test('angleDiff turns the short way', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), -20);
  assert.equal(angleDiff(0, 180), -180);
});

test('formatting', () => {
  assert.equal(fmtDistance(4), 'under 10 m');
  assert.equal(fmtDistance(123), '125 m');
  assert.equal(fmtDistance(1530), '1.5 km');
  const now = Date.parse('2026-12-18T10:00:00Z');
  assert.equal(fmtAgo('2026-12-18T09:59:40Z', now), 'just now');
  assert.equal(fmtAgo('2026-12-18T09:45:00Z', now), '15 min ago');
  assert.equal(fmtAgo('2026-12-18T08:30:00Z', now), '1 h 30 min ago');
  assert.equal(fmtAgo(null, now), 'never');
});
