/** Limits mirrored from `CommunityEvent` / `Attendee` in the API (ADR-0035). */
export const EVENT_NAME_MAX_LENGTH = 200;
export const EVENT_PLACE_MAX_LENGTH = 200;
export const EVENT_DESCRIPTION_MAX_LENGTH = 4000;
export const EVENT_RULES_MAX_LENGTH = 4000;
export const EVENT_MIN_DURATION_HOURS = 1;
export const EVENT_MAX_DURATION_HOURS = 720;
export const EVENT_ATTENDEE_NAME_MAX_LENGTH = 200;
export const EVENT_REVIEW_COMMENT_MAX_LENGTH = 500;

export const EVENT_IMAGE_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const EVENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export type EventTiming = 'Upcoming' | 'Ongoing' | 'Past';
export type EventSortBy = 'StartsAt' | 'Name' | 'CreatedAt';
export type SortDirection = 'Asc' | 'Desc';
export type EventRegistrationStatus = 'Pending' | 'Confirmed' | 'Rejected' | 'Cancelled';

/** `GET /events` row (CommunityEventDto). Carries `capacity` but not the people taken. */
export interface EventListItem {
  id: string;
  tenantId: string;
  name: string;
  place: string;
  imageKey: string | null;
  imageUrl: string | null;
  startsAtUtc: string;
  durationHours: number;
  endsAtUtc: string;
  requiresConfirmation: boolean;
  requiresPayment: boolean;
  residentPrice: number | null;
  guestPrice: number | null;
  capacity: number | null;
  maxPeoplePerApartment: number | null;
  registrationClosesAtUtc: string | null;
  effectiveRegistrationClosesAtUtc: string;
  isEnabled: boolean;
  publishedAtUtc: string | null;
  createdAtUtc: string;
  updatedAtUtc: string | null;
}

/** The caller's own live registration, embedded in the event detail. */
export interface EventRegistrationSummary {
  id: string;
  userId: string;
  apartmentId: string;
  isHolder: boolean;
  status: EventRegistrationStatus;
  totalPeople: number;
  guestCount: number;
  expectedAmount: number | null;
}

/** `GET /events/{id}` (CommunityEventDetailDto). */
export interface EventDetail extends EventListItem {
  description: string;
  rules: string | null;
  /** Capacity minus live people, floored at 0; null without capacity. */
  remainingCapacity: number | null;
  /** People of live (Pending/Confirmed) registrations, with or without capacity. */
  registeredPeople: number;
  myRegistration: EventRegistrationSummary | null;
}

export interface EventFilters {
  search: string;
  from: string | null;
  to: string | null;
  enabled: boolean | null;
  timing: EventTiming | null;
  requiresConfirmation: boolean | null;
  requiresPayment: boolean | null;
  hasPendingRegistrations: boolean | null;
  full: boolean | null;
  sortBy: EventSortBy;
  direction: SortDirection;
}

/** Body of `POST /events` and `PUT /events/{id}` (`enabled` only on create). */
export interface EventRequest {
  name: string;
  description: string;
  rules: string | null;
  place: string;
  startsAtUtc: string;
  durationHours: number;
  requiresConfirmation: boolean;
  requiresPayment: boolean;
  residentPrice: number | null;
  guestPrice: number | null;
  capacity: number | null;
  maxPeoplePerApartment: number | null;
  registrationClosesAtUtc: string | null;
  /** Resend to keep, a new key replaces, null removes. */
  imageKey: string | null;
}

export interface CreateEventRequest extends EventRequest {
  enabled: boolean;
}

export interface EventImageUploadTicket {
  uploadUrl: string;
  key: string;
  url: string;
}

export interface Attendee {
  name: string;
  isGuest: boolean;
}

export interface EventRegistrationEvent {
  id: string;
  name: string;
  place: string;
  startsAtUtc: string;
  endsAtUtc: string;
  effectiveRegistrationClosesAtUtc: string;
  requiresConfirmation: boolean;
  requiresPayment: boolean;
  residentPrice: number | null;
  guestPrice: number | null;
  isEnabled: boolean;
}

export interface EventRegistrationApartment {
  id: string;
  tower: string | null;
  number: number;
}

/** `GET /events/{id}/registrations` row (EventRegistrationDto). */
export interface EventRegistration {
  id: string;
  tenantId: string;
  eventId: string;
  event: EventRegistrationEvent | null;
  userId: string;
  createdBy: string | null;
  apartmentId: string;
  apartment: EventRegistrationApartment | null;
  attendees: Attendee[];
  totalPeople: number;
  guestCount: number;
  status: EventRegistrationStatus;
  expectedAmount: number | null;
  createdAtUtc: string;
  updatedAtUtc: string | null;
}

/**
 * `GET /event-registrations/{id}` and the 201 of `POST /events/{id}/registrations`
 * (EventRegistrationDetailDto): the row plus the holder's name and the review
 * and cancellation blocks.
 */
export interface EventRegistrationDetail extends EventRegistration {
  holderName: string | null;
  reviewedBy: string | null;
  reviewedAtUtc: string | null;
  reviewComment: string | null;
  cancelledBy: string | null;
  cancelledAtUtc: string | null;
}

export interface CreateEventRegistrationRequest {
  attendees: Attendee[];
  apartmentId: string;
  onBehalfOfUserId: string;
}

/**
 * Body of `POST /events/{id}/registrations` from a resident (handoff session):
 * the API takes the apartment the caller inhabits, so there is no apartment or
 * holder to name (ADR-0035 §4).
 */
export interface ResidentEventRegistrationRequest {
  attendees: Attendee[];
}

export interface UpdateEventRegistrationRequest {
  attendees: Attendee[];
}

export interface RegistrationFilters {
  status: EventRegistrationStatus | null;
}

/** `EventRegistration.MaxAttendees` in the API: a registration lists at most this many people. */
export const EVENT_MAX_ATTENDEES = 100;
