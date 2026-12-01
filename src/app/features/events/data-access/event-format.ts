import { EventListItem, EventRegistrationStatus } from './event.models';

/** From this share of the capacity taken, the cupo turns orange. */
export const OCCUPANCY_WARNING_RATIO = 0.8;

const MONEY = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

export function formatPrice(value: number | null | undefined): string {
  return value == null ? '—' : value === 0 ? 'Gratis' : MONEY.format(value);
}

/** `capacity/taken`, e.g. `20/18` — allowed first, then taken. */
export function occupancyLabel(capacity: number | null, taken: number | null): string {
  if (capacity == null) return 'Sin límite';
  return taken == null ? `${capacity}/…` : `${capacity}/${taken}`;
}

/** Green while there is room, orange when nearly full, red when completely taken. */
export function occupancyColor(capacity: number | null, taken: number | null): string {
  if (capacity == null || taken == null) return 'secondary';
  if (taken >= capacity) return 'red';
  if (taken / capacity >= OCCUPANCY_WARNING_RATIO) return 'orange';
  return 'green';
}

export function occupancyBadgeClass(capacity: number | null, taken: number | null): string {
  return `badge bg-${occupancyColor(capacity, taken)}-lt`;
}

export const REGISTRATION_STATUS_LABEL: Record<EventRegistrationStatus, string> = {
  Pending: 'Pendiente',
  Confirmed: 'Confirmada',
  Rejected: 'Rechazada',
  Cancelled: 'Cancelada',
};

export const REGISTRATION_STATUS_BADGE: Record<EventRegistrationStatus, string> = {
  Pending: 'badge bg-yellow-lt',
  Confirmed: 'badge bg-green-lt',
  Rejected: 'badge bg-red-lt',
  Cancelled: 'badge bg-secondary-lt',
};

/** Where the event stands now: not started, under way or over. */
export function eventTimingLabel(event: Pick<EventListItem, 'startsAtUtc' | 'endsAtUtc'>): string {
  const now = Date.now();
  if (now < new Date(event.startsAtUtc).getTime()) return 'Próximo';
  if (now < new Date(event.endsAtUtc).getTime()) return 'En curso';
  return 'Finalizado';
}

/** Registrations open until `effectiveRegistrationClosesAtUtc`. */
export function registrationsOpen(event: Pick<EventListItem, 'effectiveRegistrationClosesAtUtc'>): boolean {
  return Date.now() < new Date(event.effectiveRegistrationClosesAtUtc).getTime();
}

/** True when a rich-text value carries any visible text (an empty editor emits `<p></p>`). */
export function hasVisibleText(html: string | null | undefined): boolean {
  return !!html && html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
}
