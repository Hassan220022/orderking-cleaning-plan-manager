import assert from 'node:assert/strict';
import test from 'node:test';
import { cairoDate, dateLabel, hm, timeLabel, timestamp } from '../../src/time';

test('cairoDate follows Africa/Cairo across the midnight boundary', () => {
  assert.equal(cairoDate(new Date('2026-12-17T21:59:59Z')), '2026-12-17');
  assert.equal(cairoDate(new Date('2026-12-17T22:00:00Z')), '2026-12-18');
  // Cairo observes daylight saving: UTC+3 in April.
  assert.equal(cairoDate(new Date('2026-04-23T22:30:00Z')), '2026-04-24');
});

test('dateLabel, timeLabel and timestamp render Cairo local time', () => {
  assert.equal(dateLabel(new Date('2026-12-18T08:00:00Z')), 'Friday 18 December');
  assert.equal(timeLabel('2026-12-18T08:00:00Z'), '10:00');
  assert.equal(timeLabel('2026-04-24T08:00:00Z'), '11:00');
  assert.equal(timestamp('2026-12-17T08:00:00Z'), '17 Dec, 10:00');
});

test('label helpers keep missing or malformed values legible', () => {
  assert.equal(timeLabel(undefined), '—');
  assert.equal(timeLabel('not a date'), 'not a date');
  assert.equal(timestamp(null), '—');
  assert.equal(timestamp('not a date'), 'not a date');
  assert.equal(hm('08:00:00'), '08:00');
  assert.equal(hm('08:30'), '08:30');
});
