import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { PagedResult } from '../../../core/models/paged-result';
import {
  CreateEventRegistrationRequest,
  EventRegistration,
  EventRegistrationStatus,
  UpdateEventRegistrationRequest,
} from './event.models';

/**
 * Registrations of the events (`/events/{id}/registrations`, `/event-registrations/*`).
 * Everything here is administrative: the resident flow lives in Domi. Reads and
 * writes both return Observables — the detail page owns the list state.
 */
@Injectable({ providedIn: 'root' })
export class EventRegistrationsService {
  private readonly http = inject(HttpClient);
  private readonly eventsUrl = `${environment.apiBaseUrl}/events`;
  private readonly registrationsUrl = `${environment.apiBaseUrl}/event-registrations`;

  list(
    eventId: string,
    page: number,
    status: EventRegistrationStatus | null,
    pageSize = 20,
  ): Observable<PagedResult<EventRegistration>> {
    let params = new HttpParams().set('page', page).set('pageSize', pageSize);
    if (status) params = params.set('status', status);
    return this.http.get<PagedResult<EventRegistration>>(`${this.eventsUrl}/${eventId}/registrations`, {
      params,
    });
  }

  /** Sign an apartment up on behalf of one of its residents (eventregistrations.create). */
  create(eventId: string, body: CreateEventRegistrationRequest): Observable<EventRegistration> {
    return this.http.post<EventRegistration>(`${this.eventsUrl}/${eventId}/registrations`, body);
  }

  update(id: string, body: UpdateEventRegistrationRequest): Observable<void> {
    return this.http.put<void>(`${this.registrationsUrl}/${id}`, body);
  }

  cancel(id: string): Observable<void> {
    return this.http.post<void>(`${this.registrationsUrl}/${id}/cancel`, {});
  }

  confirm(id: string, comment: string | null): Observable<void> {
    return this.http.post<void>(`${this.registrationsUrl}/${id}/confirm`, { comment });
  }

  reject(id: string, comment: string | null): Observable<void> {
    return this.http.post<void>(`${this.registrationsUrl}/${id}/reject`, { comment });
  }
}
