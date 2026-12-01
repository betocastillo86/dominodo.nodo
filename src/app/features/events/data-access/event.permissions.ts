/**
 * Permission codes for the Events module, matching the API's `Permissions`
 * catalog (ADR-0035 §6). The server stays authoritative; these only drive nav
 * visibility, route guards and in-page affordances.
 */
export const EVENTS_VIEW = 'events.view';
export const EVENTS_CREATE = 'events.create';
export const EVENTS_EDIT = 'events.edit';
export const EVENTS_DELETE = 'events.delete';
export const EVENT_REGISTRATIONS_VIEW = 'eventregistrations.view';
export const EVENT_REGISTRATIONS_CREATE = 'eventregistrations.create';
export const EVENT_REGISTRATIONS_EDIT = 'eventregistrations.edit';
export const EVENT_REGISTRATIONS_CANCEL = 'eventregistrations.cancel';

/** Tenant feature key (`FeatureKey.Events`) that enables the module. */
export const EVENTS_FEATURE = 'Events';
