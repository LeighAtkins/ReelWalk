export const CREATE_MEDIA_LIMIT = 20;
export const VENUE_SHOT_LIMIT = 10;

export function availableSlots(limit: number, selected: number, pending = 0) {
  return Math.max(0, limit - selected - pending);
}
