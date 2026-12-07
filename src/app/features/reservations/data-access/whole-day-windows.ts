import type {
  AmenityAvailabilityDay,
  AmenityAvailabilitySlot,
  AmenityPolicy,
} from './reservation-availability.models';

/** `en-CA` renders `yyyy-MM-dd`, the shape of an availability day's `date`. */
const BOGOTA_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' });

const HOUR_MS = 60 * 60 * 1000;

/**
 * The windows of an area that takes ONE booking a day (`allowsMultiplePerDay`
 * off): picking an hour makes no sense when the first booking takes the whole
 * day, so the day's free slots are merged into the full window they cover.
 *
 * Returns `null` when the area is not one-a-day, or when a merged window would
 * be longer than `maxHours` — `POST /reservations` refuses those
 * (`Reservation.DurationTooLong`), so the caller falls back to the plain slots.
 *
 * The merge is what the server accepts and nothing more: a window is built only
 * from consecutive FREE slots (so a past hour or an administrative block cuts
 * it) and never crosses from one opening tramo into the next — a booking
 * straddling a midday closure is `Reservation.OutsideOpeningHours`. Usually
 * that leaves one window; a split day leaves one per piece.
 */
export function wholeDayWindows(
  day: AmenityAvailabilityDay,
  policy: AmenityPolicy,
): AmenityAvailabilitySlot[] | null {
  if (policy.allowsMultiplePerDay) return null;

  const tramoOpenings = policy.openingHours
    .filter((tramo) => tramo.dayOfWeek === day.dayOfWeek)
    .map((tramo) => minutesOf(tramo.opensAt))
    .sort((a, b) => a - b);

  const windows: AmenityAvailabilitySlot[] = [];
  let first: AmenityAvailabilitySlot | null = null;
  let last: AmenityAvailabilitySlot | null = null;

  const close = () => {
    if (first && last) {
      windows.push({
        startsAtUtc: first.startsAtUtc,
        endsAtUtc: last.endsAtUtc,
        startsAtLocal: first.startsAtLocal,
        endsAtLocal: last.endsAtLocal,
        isAvailable: true,
        reason: null,
      });
    }
    first = last = null;
  };

  for (const slot of day.slots) {
    if (!slot.isAvailable) {
      close();
      continue;
    }
    if (
      last &&
      (Date.parse(slot.startsAtUtc) - Date.parse(last.startsAtUtc) !== HOUR_MS ||
        tramoOf(slot, day.date, tramoOpenings) !== tramoOf(last, day.date, tramoOpenings))
    ) {
      close();
    }
    first ??= slot;
    last = slot;
  }
  close();

  const maxHours = policy.maxHours;
  if (
    maxHours != null &&
    windows.some((w) => Date.parse(w.endsAtUtc) - Date.parse(w.startsAtUtc) > maxHours * HOUR_MS)
  ) {
    return null;
  }
  return windows;
}

/**
 * Index of the tramo a slot starts in: the last one that opens at or before it.
 * The after-midnight hours of an overnight tramo still belong to the day it
 * opened (ADR-0034), so they count as `24:00` onwards rather than wrapping.
 */
function tramoOf(slot: AmenityAvailabilitySlot, date: string, openings: number[]): number {
  const nextDay = BOGOTA_DATE.format(new Date(slot.startsAtUtc)) !== date;
  const minutes = minutesOf(slot.startsAtLocal) + (nextDay ? 24 * 60 : 0);
  let index = -1;
  openings.forEach((opens, i) => {
    if (opens <= minutes) index = i;
  });
  return index;
}

/** `"HH:mm:ss"` → minutes since midnight. */
function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
