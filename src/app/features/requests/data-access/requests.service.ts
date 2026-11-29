import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { forkJoin, Observable, throwError } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { environment } from '../../../../environments/environment';
import { TenantFilesService } from '../../../core/files/tenant-files.service';
import { toMessage } from '../../../core/http/problem-details';
import { PagedResult } from '../../../core/models/paged-result';
import {
  AddRequestUpdateBody,
  AttachmentDownloadUrlDto,
  BOARD_STATUSES,
  CommentAttachmentBody,
  compareByPriorityThenDate,
  CreateAttachmentUploadUrlBody,
  RequestDetailDto,
  RequestAttachmentUploadTicketDto,
  RequestDto,
  RequestPriority,
  RequestSort,
  RequestStatus,
  UpdateRequestBody,
} from './request.models';

const BOARD_PAGE_SIZE = 50;

/** The blob PUT of a comment image failed — there is no ProblemDetails to translate. */
export class CommentImageUploadError extends Error {}

/**
 * Data-access for the Requests (PQRS) module. List state lives here as signals;
 * X-Tenant is attached globally by tenantInterceptor — no per-call handling.
 *
 * Board state is loaded separately via forkJoin (one request per status column).
 */
@Injectable({ providedIn: 'root' })
export class RequestsService {
  private readonly http = inject(HttpClient);
  private readonly files = inject(TenantFilesService);
  private readonly base = `${environment.apiBaseUrl}/requests`;

  // ── List view ────────────────────────────────────────────────────────────
  private readonly _items = signal<RequestDto[]>([]);
  private readonly _paging = signal<PagedResult<RequestDto> | null>(null);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);

  readonly items = this._items.asReadonly();
  readonly paging = this._paging.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  // ── Board view ───────────────────────────────────────────────────────────
  private readonly _boardColumns = signal<Record<RequestStatus, RequestDto[]>>({
    New: [],
    InProgress: [],
    Resolved: [],
    Closed: [],
  });
  private readonly _boardTotals = signal<Record<RequestStatus, number>>({
    New: 0,
    InProgress: 0,
    Resolved: 0,
    Closed: 0,
  });
  private readonly _boardLoading = signal(false);
  private readonly _boardError = signal<string | null>(null);

  readonly boardColumns = this._boardColumns.asReadonly();
  readonly boardTotals = this._boardTotals.asReadonly();
  readonly boardLoading = this._boardLoading.asReadonly();
  readonly boardError = this._boardError.asReadonly();

  // ── Last list query ──────────────────────────────────────────────────────
  /**
   * Query string of the list the user last saw. The detail's "Volver" link
   * replays it so filters, page and sort survive the round trip — the browser's
   * own back button needs nothing, since the list writes them to the URL.
   */
  private readonly _lastListQuery = signal<Record<string, string | string[]>>({});
  readonly lastListQuery = this._lastListQuery.asReadonly();

  setLastListQuery(query: Record<string, string | string[]>): void {
    this._lastListQuery.set(query);
  }

  /** Load a page of requests with optional filters and ordering. Pushes state into signals. */
  list(
    page: number,
    pageSize: number,
    statuses: RequestStatus[],
    categoryIds: string[],
    priority: RequestPriority | null,
    search: string,
    apartmentId: string | null,
    participantUserId: string | null,
    sort: RequestSort,
  ): void {
    this._loading.set(true);
    this._error.set(null);

    let params = new HttpParams()
      .set('page', page)
      .set('pageSize', pageSize)
      .set('sortBy', sort.sortBy)
      .set('direction', sort.direction)
      // Embeds the reporter's apartment in each row, for the list's "Apto" column.
      .set('includeApartment', true);
    for (const status of statuses) {
      params = params.append('statuses', status);
    }
    for (const categoryId of categoryIds) {
      params = params.append('categoryIds', categoryId);
    }
    if (priority) params = params.set('priority', priority);
    if (search.trim()) params = params.set('search', search.trim());
    if (apartmentId) params = params.set('apartmentId', apartmentId);
    if (participantUserId) params = params.set('participantUserId', participantUserId);

    this.http.get<PagedResult<RequestDto>>(this.base, { params }).subscribe({
      next: (result) => {
        this._items.set(result.items);
        this._paging.set(result);
        this._loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this._items.set([]);
        this._paging.set(null);
        this._error.set(toMessage(error));
        this._loading.set(false);
      },
    });
  }

  /**
   * Load all 4 status columns in parallel for the board view.
   * Each column fetches up to BOARD_PAGE_SIZE items; totalCount drives the
   * "showing X of Y" footer when there are more items than the page size.
   */
  loadBoard(): void {
    this._boardLoading.set(true);
    this._boardError.set(null);

    const requests = BOARD_STATUSES.map((status) => {
      // Board columns are ordered by priority (High → Low) server-side; the API
      // applies a newest-first tiebreaker on equal priority.
      const params = new HttpParams()
        .set('page', 1)
        .set('pageSize', BOARD_PAGE_SIZE)
        .append('statuses', status)
        .set('sortBy', 'Priority')
        .set('direction', 'Desc');
      return this.http.get<PagedResult<RequestDto>>(this.base, { params });
    });

    forkJoin(requests).subscribe({
      next: (results) => {
        const columns: Record<RequestStatus, RequestDto[]> = {
          New: [],
          InProgress: [],
          Resolved: [],
          Closed: [],
        };
        const totals: Record<RequestStatus, number> = {
          New: 0,
          InProgress: 0,
          Resolved: 0,
          Closed: 0,
        };
        BOARD_STATUSES.forEach((status, i) => {
          columns[status] = results[i].items;
          totals[status] = results[i].totalCount;
        });
        this._boardColumns.set(columns);
        this._boardTotals.set(totals);
        this._boardLoading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this._boardError.set(toMessage(error));
        this._boardLoading.set(false);
      },
    });
  }

  /** Fetch the full detail of one request (`GET /requests/{id}`). */
  getById(id: string): Observable<RequestDetailDto> {
    return this.http.get<RequestDetailDto>(`${this.base}/${id}`);
  }

  /** Patch editable fields (`PUT /requests/{id}`, requires requests.edit). */
  update(id: string, body: UpdateRequestBody): Observable<void> {
    return this.http.put<void>(`${this.base}/${id}`, body);
  }

  /**
   * Persist a lifecycle status change (`PUT /requests/{id}/status`, requires requests.edit).
   * An image creates the linked comment even without a note (ADR-0033 §2).
   */
  changeStatus(
    id: string,
    status: RequestStatus,
    note: string | null = null,
    attachments: CommentAttachmentBody[] = [],
  ): Observable<void> {
    return this.http.put<void>(`${this.base}/${id}/status`, { status, note, attachments });
  }

  /**
   * Upload a comment image straight to Blob (`attachments/upload-url` + PUT) and
   * resolve to the descriptor the comment/status command adopts. The bytes PUT
   * fails without a ProblemDetails behind it, so it surfaces as
   * {@link CommentImageUploadError}.
   */
  uploadCommentImage(requestId: string, file: File): Observable<CommentAttachmentBody> {
    const body: CreateAttachmentUploadUrlBody = { fileName: file.name, contentType: file.type };
    return this.http
      .post<RequestAttachmentUploadTicketDto>(`${this.base}/${requestId}/attachments/upload-url`, body)
      .pipe(
        switchMap((ticket) =>
          this.files.upload(ticket.uploadUrl, file, file.type).pipe(
            map((): CommentAttachmentBody => ({ key: ticket.key, ...body })),
            catchError(() => throwError(() => new CommentImageUploadError())),
          ),
        ),
      );
  }

  /** Add a timeline entry (`POST /requests/{id}/updates`). */
  addUpdate(id: string, body: AddRequestUpdateBody): Observable<void> {
    return this.http.post<void>(`${this.base}/${id}/updates`, body);
  }

  /** Mint a signed download URL for an attachment (`GET /requests/{id}/attachments/{aid}/download-url`). */
  getAttachmentDownloadUrl(requestId: string, attachmentId: string): Observable<AttachmentDownloadUrlDto> {
    return this.http.get<AttachmentDownloadUrlDto>(
      `${this.base}/${requestId}/attachments/${attachmentId}/download-url`,
    );
  }

  /**
   * Optimistically move a card between board columns: drop from `from`, prepend
   * to `to` with its status rewritten, and adjust column totals. Immutable
   * updates (new arrays/records) so the signal notifies OnPush consumers.
   * Call it again with (from, to) swapped to revert a failed persist.
   */
  moveInBoard(item: RequestDto, from: RequestStatus, to: RequestStatus): void {
    if (from === to) return;

    const columns = { ...this._boardColumns() };
    columns[from] = columns[from].filter((r) => r.id !== item.id);
    // Insert respecting the column's priority-desc ordering (not just prepend),
    // so the optimistic drop matches what a board reload would return.
    columns[to] = [{ ...item, status: to }, ...columns[to]].sort(compareByPriorityThenDate);
    this._boardColumns.set(columns);

    const totals = { ...this._boardTotals() };
    totals[from] = Math.max(0, totals[from] - 1);
    totals[to] = totals[to] + 1;
    this._boardTotals.set(totals);
  }
}
