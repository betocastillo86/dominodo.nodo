import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { CurrentUserResponse } from '../../../core/auth/auth.models';
import { handoffContext } from '../../../core/handoff/handoff.context';
import {
  EventDetail,
  EventRegistrationDetail,
  ResidentEventRegistrationRequest,
  UpdateEventRegistrationRequest,
} from '../../events/data-access/event.models';

/**
 * Data-access for the resident registration screen (ADR-0035 §7). Every call
 * runs as the handoff session (`handoffContext()`) — never the portal's own —
 * since this feature is reachable only through a redeemed handoff ticket.
 *
 * Stateless, like the booking screen's service: the screen is its only reader.
 * The administrative calls live in `features/events/data-access`, which run
 * under the portal session and must not be reused here.
 */
@Injectable({ providedIn: 'root' })
export class EventRegistrationHandoffService {
  private readonly http = inject(HttpClient);
  private readonly eventsUrl = `${environment.apiBaseUrl}/events`;
  private readonly registrationsUrl = `${environment.apiBaseUrl}/event-registrations`;

  /**
   * The event, its `remainingCapacity` and `myRegistration` — the live
   * registration of the resident's apartment, whoever holds it. A disabled
   * event answers `404` to a resident.
   */
  getEvent(eventId: string): Observable<EventDetail> {
    return this.http.get<EventDetail>(`${this.eventsUrl}/${eventId}`, {
      context: handoffContext(),
    });
  }

  /** The attendee list, which the event's `myRegistration` summary does not carry. Holder only. */
  getRegistration(registrationId: string): Observable<EventRegistrationDetail> {
    return this.http.get<EventRegistrationDetail>(`${this.registrationsUrl}/${registrationId}`, {
      context: handoffContext(),
    });
  }

  /** The resident's own profile, to put their name on the first row of a new registration. */
  getCurrentUser(): Observable<CurrentUserResponse> {
    return this.http.get<CurrentUserResponse>(`${environment.apiBaseUrl}/auth/current`, {
      context: handoffContext(),
    });
  }

  /** Born `Pending` when the event requires confirmation, `Confirmed` otherwise. */
  create(eventId: string, body: ResidentEventRegistrationRequest): Observable<EventRegistrationDetail> {
    return this.http.post<EventRegistrationDetail>(`${this.eventsUrl}/${eventId}/registrations`, body, {
      context: handoffContext(),
    });
  }

  /** Replaces the attendee list. `204`: re-read the registration to learn its status. */
  update(registrationId: string, body: UpdateEventRegistrationRequest): Observable<void> {
    return this.http.put<void>(`${this.registrationsUrl}/${registrationId}`, body, {
      context: handoffContext(),
    });
  }
}
