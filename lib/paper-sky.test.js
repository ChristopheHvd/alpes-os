import test from 'node:test';
import assert from 'node:assert/strict';
import { solarSceneAt } from '../public/paper-sky.js';

const sky = time => solarSceneAt(new Date(time));

test('the winter sun moves from east to west and disappears after sunset in Annecy', () => {
  const overnight = sky('2026-12-08T03:00:00Z');
  const morning = sky('2026-12-08T08:30:00Z');
  const noon = sky('2026-12-08T11:28:00Z');
  const evening = sky('2026-12-08T15:22:00Z');
  const night = sky('2026-12-08T19:00:00Z');
  assert.equal(overnight.sunOpacity, 0);
  assert.equal(night.sunOpacity, 0);
  assert.equal(night.daylight, 0);
  assert.equal(morning.sunOpacity, 1);
  assert.equal(noon.sunOpacity, 1);
  assert.equal(evening.sunOpacity, 1);
  assert.ok(morning.progress < noon.progress && noon.progress < evening.progress);
  assert.ok(Math.abs(noon.progress - .5) < .02);
  assert.ok(evening.warmth > noon.warmth);
});

test('the sun is above Annecy earlier and later around the summer solstice', () => {
  for (const time of ['04:30:00Z', '19:00:00Z']) {
    assert.equal(sky('2026-06-21T' + time).sunOpacity, 1);
    assert.equal(sky('2026-12-21T' + time).sunOpacity, 0);
  }
});

test('civil twilight lights the sky before the sun comes into view', () => {
  const dawn = sky('2026-12-08T06:45:00Z');
  assert.equal(dawn.sunOpacity, 0);
  assert.ok(dawn.daylight > 0);
  assert.ok(dawn.warmth > 0);
});

test('stars appear after civil dusk and fade before dawn', () => {
  assert.equal(sky('2026-12-08T15:40:00Z').starlight, 0);
  assert.equal(sky('2026-12-08T16:05:00Z').starlight, 0);
  assert.equal(sky('2026-12-08T19:00:00Z').starlight, 1);
  assert.equal(sky('2026-12-08T06:45:00Z').starlight, 0);
});
