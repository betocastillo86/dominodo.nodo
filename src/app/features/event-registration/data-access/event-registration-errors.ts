import { HttpErrorResponse } from '@angular/common/http';
import { errorCode, knownApiMessage } from '../../../core/http/problem-details';

export interface RegistrationFailure {
  /** Resident-facing Spanish copy. Never the API's own `detail`, which is English. */
  message: string;
  /** The event on screen is now stale — reload it before the resident tries again. */
  staleEvent: boolean;
}

/**
 * Error codes of `POST /events/{id}/registrations` and `PUT /event-registrations/{id}`
 * (ADR-0035 §4) in the resident's voice. Codes that carry a number — the cupo
 * left, the per-apartment maximum — fall through to the portal-wide catalog
 * (`core/http/api-error-messages.ts`), whose copy already reads right to a
 * resident and knows how to fill the number in.
 *
 * `staleEvent` marks the failures that mean the screen no longer matches the
 * server: registrations closed, a housemate registered the apartment first, or
 * the registration was rejected or cancelled meanwhile. Reloading turns the
 * form into whatever the resident can still do.
 */
const MESSAGES: Record<string, RegistrationFailure> = {
  'EventRegistration.RegistrationClosed': {
    message: 'Las inscripciones de este evento ya cerraron.',
    staleEvent: true,
  },
  'EventRegistration.ApartmentAlreadyRegistered': {
    message: 'Alguien de tu apartamento acaba de inscribirse a este evento.',
    staleEvent: true,
  },
  'EventRegistration.NotEditable': {
    message: 'Tu inscripción ya no se puede modificar: fue rechazada o cancelada.',
    staleEvent: true,
  },
  'EventRegistration.EventNotFound': {
    message: 'Este evento ya no está disponible.',
    staleEvent: false,
  },
  'EventRegistration.EventNotAvailable': {
    message: 'Este evento ya no está disponible.',
    staleEvent: false,
  },
  'EventRegistration.Forbidden': {
    message: 'Solo quien hizo la inscripción de tu apartamento puede modificarla.',
    staleEvent: false,
  },
  'EventRegistration.ApartmentAmbiguous': {
    message:
      'Figuras como residente en más de un apartamento, así que no podemos saber a nombre de cuál inscribirte. Escríbele a la administración de tu conjunto.',
    staleEvent: false,
  },
  'EventRegistration.NoResidency': {
    message: 'No figuras como residente activo de este conjunto, así que no puedes inscribirte.',
    staleEvent: false,
  },
  'EventRegistration.NotAResident': {
    message: 'No figuras como residente activo de tu apartamento. Escríbele a la administración de tu conjunto.',
    staleEvent: false,
  },
  'EventRegistration.NotAMember': {
    message: 'Tu cuenta no está activa en este conjunto, así que no puedes inscribirte.',
    staleEvent: false,
  },
  'EventRegistration.FeatureDisabled': {
    message: 'Este conjunto no tiene habilitados los eventos.',
    staleEvent: false,
  },
};

const UNEXPECTED: RegistrationFailure = {
  message: 'No pudimos guardar tu inscripción. Inténtalo de nuevo en un momento.',
  staleEvent: false,
};

const OFFLINE: RegistrationFailure = {
  message: 'No pudimos conectarnos. Verifica tu conexión e inténtalo de nuevo.',
  staleEvent: false,
};

export function toRegistrationFailure(error: unknown): RegistrationFailure {
  if (!(error instanceof HttpErrorResponse)) {
    return UNEXPECTED;
  }
  if (error.status === 0) {
    return OFFLINE;
  }

  const known = MESSAGES[errorCode(error)];
  if (known) {
    return known;
  }

  const message = knownApiMessage(error);
  return message ? { message, staleEvent: false } : UNEXPECTED;
}

/** Why the screen could not load: the event read, or the registration read after it. */
export function toLoadMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return OFFLINE.message;
    // A missing, deleted or disabled event is the same 404 to a resident.
    if (error.status === 404) return 'Este evento ya no está disponible. Pídele a Domi la lista de eventos.';
    const message = knownApiMessage(error);
    if (message) return message;
  }
  return 'No pudimos cargar el evento. Inténtalo de nuevo en un momento.';
}
