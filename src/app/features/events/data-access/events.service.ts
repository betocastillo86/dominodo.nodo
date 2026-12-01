import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, from, map, mergeMap, Observable, of, Subscription, throwError } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { TenantFilesService } from '../../../core/files/tenant-files.service';
import { toMessage } from '../../../core/http/problem-details';
import { PagedResult } from '../../../core/models/paged-result';
import {
  CreateEventRequest,
  EVENT_IMAGE_CONTENT_TYPES,
  EventDetail,
  EventFilters,
  EventImageUploadTicket,
  EventListItem,
  EventRequest,
} from './event.models';

const DEFAULT_PAGE_SIZE = 20;
/** How many `GET /events/{id}` run at once while filling in the cupos of a page. */
const TAKEN_CONCURRENCY = 5;

/** The blob PUT of the event image failed — there is no ProblemDetails to translate. */
export class EventImageUploadError extends Error {}

/**
 * Data-access for the Events module (ADR-0035). List state lives here as
 * signals; writes return Observables the component manages locally.
 * `X-Tenant` is attached globally by `tenantInterceptor`.
 *
 * The list endpoint has `capacity` but not how many people are registered, so
 * after each page loads the people taken are derived from the detail's
 * `remainingCapacity` (`taken = capacity − remaining`): one read per event with
 * a capacity, a few at a time. `taken` fills in as the answers arrive.
 */
@Injectable({ providedIn: 'root' })
export class EventsService {
  private readonly http = inject(HttpClient);
  private readonly files = inject(TenantFilesService);
  private readonly baseUrl = `${environment.apiBaseUrl}/events`;

  private readonly _items = signal<EventListItem[]>([]);
  private readonly _paging = signal<PagedResult<EventListItem> | null>(null);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);
  private readonly _taken = signal<Record<string, number>>({});

  readonly items = this._items.asReadonly();
  readonly paging = this._paging.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();
  /** People taken by event id, for the events of the current page that have a capacity. */
  readonly taken = this._taken.asReadonly();

  private takenSub: Subscription | null = null;

  load(filters: EventFilters, page = 1, pageSize = DEFAULT_PAGE_SIZE): void {
    this._loading.set(true);
    this._error.set(null);

    let params = new HttpParams()
      .set('page', page)
      .set('pageSize', pageSize)
      .set('sortBy', filters.sortBy)
      .set('direction', filters.direction);
    if (filters.search.trim()) params = params.set('search', filters.search.trim());
    if (filters.from) params = params.set('from', filters.from);
    if (filters.to) params = params.set('to', filters.to);
    if (filters.timing) params = params.set('timing', filters.timing);
    for (const [key, value] of [
      ['enabled', filters.enabled],
      ['requiresConfirmation', filters.requiresConfirmation],
      ['requiresPayment', filters.requiresPayment],
      ['hasPendingRegistrations', filters.hasPendingRegistrations],
      ['full', filters.full],
    ] as const) {
      if (value !== null) params = params.set(key, value);
    }

    this.http.get<PagedResult<EventListItem>>(this.baseUrl, { params }).subscribe({
      next: (result) => {
        this._items.set(result.items);
        this._paging.set(result);
        this._loading.set(false);
        this.loadTaken(result.items);
      },
      error: (error: HttpErrorResponse) => {
        this.takenSub?.unsubscribe();
        this._items.set([]);
        this._paging.set(null);
        this._taken.set({});
        this._error.set(toMessage(error));
        this._loading.set(false);
      },
    });
  }

  getById(id: string): Observable<EventDetail> {
    return this.http.get<EventDetail>(`${this.baseUrl}/${id}`);
  }

  create(body: CreateEventRequest): Observable<EventDetail> {
    return this.http.post<EventDetail>(this.baseUrl, body);
  }

  update(id: string, body: EventRequest): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/${id}`, body);
  }

  enable(id: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/${id}/enable`, {});
  }

  disable(id: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/${id}/disable`, {});
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  /**
   * Upload the event image straight to Blob (`events/image/upload-url` + PUT)
   * and return the ticket: `key` is what the save adopts as `imageKey`, `url`
   * previews it. A failed PUT surfaces as {@link EventImageUploadError}.
   */
  uploadImage(file: File): Observable<EventImageUploadTicket> {
    return this.http
      .post<EventImageUploadTicket>(`${this.baseUrl}/image/upload-url`, { contentType: file.type })
      .pipe(
        mergeMap((ticket) =>
          this.files.upload(ticket.uploadUrl, file, file.type).pipe(
            map(() => ticket),
            catchError(() => throwError(() => new EventImageUploadError())),
          ),
        ),
      );
  }

  /**
   * Copies a published event image into a NEW blob and returns its ticket.
   * Never reuse another event's key: replacing or removing the image of either
   * event deletes the blob (`WhenCommunityEventImageChanged_NormalizeImage`),
   * which would break the other's. The public container allows GET from the
   * browser, and both interceptors skip non-API hosts.
   */
  copyImage(imageUrl: string): Observable<EventImageUploadTicket> {
    return this.http.get(imageUrl, { responseType: 'blob' }).pipe(
      catchError(() => throwError(() => new EventImageUploadError())),
      mergeMap((blob) =>
        EVENT_IMAGE_CONTENT_TYPES.includes(blob.type)
          ? this.uploadImage(new File([blob], 'evento', { type: blob.type }))
          : throwError(() => new EventImageUploadError()),
      ),
    );
  }

  private loadTaken(items: EventListItem[]): void {
    this.takenSub?.unsubscribe();
    this._taken.set({});

    const withCapacity = items.filter((e) => e.capacity != null);
    if (!withCapacity.length) return;

    this.takenSub = from(withCapacity)
      .pipe(
        mergeMap(
          (e) =>
            this.getById(e.id).pipe(
              map((detail) => ({
                id: e.id,
                taken: (e.capacity ?? 0) - (detail.remainingCapacity ?? 0),
              })),
              // A cupo that cannot be read degrades to "…", never breaks the list.
              catchError(() => of(null)),
            ),
          TAKEN_CONCURRENCY,
        ),
      )
      .subscribe((result) => {
        if (result) this._taken.update((taken) => ({ ...taken, [result.id]: result.taken }));
      });
  }
}
