import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Room } from '../src/domain';
import { reminderCandidates, reminderJobKey, reminderKey } from '../src/reminder-plan';

const room = (id: string, status: Room['status'], windowEnd: string): Room => ({
  id,
  name: `Room ${id}`,
  floor: '1',
  status,
  window_start: '08:00',
  window_end: windowEnd,
});

test('reminder candidates keep only future due rooms, soonest first', () => {
  const now = Date.parse('2026-12-18T09:00:00Z');
  const candidates = reminderCandidates(
    [
      room('done', 'done', '2026-12-18T10:00:00Z'),
      room('past', 'due', '2026-12-18T08:59:59Z'),
      room('overdue', 'overdue', '2026-12-18T11:00:00Z'),
      room('late', 'due', '2026-12-18T12:00:00Z'),
      room('soon', 'due', '2026-12-18T09:30:00Z'),
      room('invalid', 'due', 'not a date'),
      room('too-soon', 'due', '2026-12-18T09:00:00.500Z'),
    ],
    now,
  );
  assert.deepEqual(
    candidates.map((entry) => entry.id),
    ['soon', 'late'],
  );
});

test('reminder jobs are capped at 32 rooms per refresh', () => {
  const now = Date.parse('2026-12-18T09:00:00Z');
  const many = Array.from({ length: 40 }, (_, index) =>
    room(`room-${index}`, 'due', new Date(now + (index + 10) * 60_000).toISOString()),
  );
  assert.equal(reminderCandidates(many, now).length, 32);
});

test('reminder storage keys are scoped per account', () => {
  assert.equal(reminderKey('staff-1'), 'cleanplan:v1:reminders:staff-1');
  assert.equal(reminderJobKey('staff-1'), 'cleanplan:v1:notificationIds:staff-1');
  assert.notEqual(reminderKey('staff-1'), reminderKey('staff-2'));
});
