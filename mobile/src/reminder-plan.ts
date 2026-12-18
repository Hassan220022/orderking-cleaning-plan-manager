import type { Room } from './domain';

export const reminderKey = (id: string) => `cleanplan:v1:reminders:${id}`;
const MAX_SCHEDULED = 32;

/** Due rooms whose window ends in the future, soonest first, capped per batch. */
export function reminderCandidates(rooms: Room[], now = Date.now()) {
  return rooms
    .filter((room) => {
      if (room.status !== 'due') return false;
      const endsAt = Date.parse(room.window_end);
      return Number.isFinite(endsAt) && endsAt > now + 1000;
    })
    .sort((a, b) => Date.parse(a.window_end) - Date.parse(b.window_end))
    .slice(0, MAX_SCHEDULED);
}

export function reminderJobKey(id: string) {
  return `cleanplan:v1:notificationIds:${id}`;
}
