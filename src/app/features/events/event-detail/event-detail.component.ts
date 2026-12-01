import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  NgbDropdown,
  NgbDropdownItem,
  NgbDropdownMenu,
  NgbDropdownToggle,
  NgbModal,
} from '@ng-bootstrap/ng-bootstrap';
import { TablerIconComponent } from 'angular-tabler-icons';
import { distinctUntilChanged, finalize, Observable } from 'rxjs';
import { PermissionStore } from '../../../core/authz/permission.store';
import { toMessage } from '../../../core/http/problem-details';
import { PagedResult } from '../../../core/models/paged-result';
import { NotificationService } from '../../../core/notifications/notification.service';
import { PageHeaderComponent } from '../../../shared/ui/page-header/page-header.component';
import { SpinnerComponent } from '../../../shared/ui/spinner/spinner.component';
import {
  DataTableComponent,
  TableColumn,
} from '../../../shared/ui/data-table/data-table.component';
import { apartmentLabel } from '../../apartments/data-access/apartment.models';
import { APARTMENTS_VIEW } from '../../apartments/data-access/apartment.permissions';
import { formatDateTime } from '../../announcements/shared/format-date';
import {
  formatPrice,
  occupancyColor,
  occupancyLabel,
  REGISTRATION_STATUS_BADGE,
  REGISTRATION_STATUS_LABEL,
} from '../data-access/event-format';
import {
  EVENT_REVIEW_COMMENT_MAX_LENGTH,
  EventDetail,
  EventRegistration,
  EventRegistrationStatus,
} from '../data-access/event.models';
import {
  EVENT_REGISTRATIONS_CANCEL,
  EVENT_REGISTRATIONS_CREATE,
  EVENT_REGISTRATIONS_EDIT,
  EVENTS_CREATE,
  EVENTS_DELETE,
  EVENTS_EDIT,
} from '../data-access/event.permissions';
import { EventRegistrationsService } from '../data-access/event-registrations.service';
import { EventsService } from '../data-access/events.service';
import { EventRegistrationModalComponent } from '../event-registration-modal/event-registration-modal.component';

type ReviewKind = 'confirm' | 'reject';

/**
 * Event detail: the event, its lifecycle actions (habilitar / deshabilitar /
 * borrar) and the registrations ("inscritos") with their own actions —
 * register an apartment (modal), edit its attendees, confirm / reject a
 * pending one, cancel a live one. Every action is gated by its permission, and
 * the API stays authoritative: failures surface as Spanish toasts or inside the
 * dialog that issued them.
 */
@Component({
  selector: 'app-event-detail',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TablerIconComponent,
    PageHeaderComponent,
    SpinnerComponent,
    DataTableComponent,
    NgbDropdown,
    NgbDropdownToggle,
    NgbDropdownMenu,
    NgbDropdownItem,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './event-detail.component.html',
  // The dots are the affordance; the toggle's caret would only clutter them.
  styles: `
    .actions-toggle::after {
      display: none;
    }
    /* Description and rules are plain text: keep the line breaks the admin typed. */
    .text-pre-line {
      white-space: pre-line;
    }
  `,
})
export class EventDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly events = inject(EventsService);
  private readonly registrationsService = inject(EventRegistrationsService);
  private readonly permissions = inject(PermissionStore);
  private readonly notifications = inject(NotificationService);
  private readonly modal = inject(NgbModal);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id')!;

  readonly event = signal<EventDetail | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly pending = signal(false);

  readonly registrations = signal<PagedResult<EventRegistration> | null>(null);
  readonly registrationsLoading = signal(false);
  readonly registrationsError = signal<string | null>(null);
  readonly statusControl = new FormControl<EventRegistrationStatus | ''>('', { nonNullable: true });
  private page = 1;

  readonly canEdit = computed(() => this.permissions.has(EVENTS_EDIT));
  readonly canDelete = computed(() => this.permissions.has(EVENTS_DELETE));
  readonly canCreate = computed(() => this.permissions.has(EVENTS_CREATE));
  readonly canRegister = computed(() => this.permissions.has(EVENT_REGISTRATIONS_CREATE));

  readonly formatDateTime = formatDateTime;
  readonly formatPrice = formatPrice;

  readonly statusOptions: readonly { value: EventRegistrationStatus | ''; label: string }[] = [
    { value: '', label: 'Todas las inscripciones' },
    { value: 'Pending', label: 'Pendientes' },
    { value: 'Confirmed', label: 'Confirmadas' },
    { value: 'Rejected', label: 'Rechazadas' },
    { value: 'Cancelled', label: 'Canceladas' },
  ];

  /** `capacity/taken` of the whole event, from the detail's remaining capacity. */
  readonly occupancy = computed(() => {
    const e = this.event();
    if (!e) return null;
    const taken = e.capacity == null ? null : e.capacity - (e.remainingCapacity ?? 0);
    return {
      label: occupancyLabel(e.capacity, taken),
      color: occupancyColor(e.capacity, taken),
      // No bar without a capacity: "Sin límite" has nothing to fill.
      percent: e.capacity && taken != null ? Math.min(100, Math.round((taken / e.capacity) * 100)) : null,
      remaining: e.remainingCapacity,
    };
  });

  private readonly actionsTpl = viewChild<TemplateRef<{ $implicit: EventRegistration }>>('actionsTpl');

  readonly columns = computed<readonly TableColumn<EventRegistration>[]>(() => {
    const event = this.event();
    const columns: TableColumn<EventRegistration>[] = [
      {
        header: 'Apartamento',
        value: (r) => (r.apartment ? apartmentLabel(r.apartment) : '—'),
        // Plain text without `apartments.view`: the detail would only answer 403.
        link: this.permissions.has(APARTMENTS_VIEW) ? (r) => ['/apartments', r.apartmentId] : undefined,
      },
      {
        header: 'Asistentes',
        value: (r) => r.attendees.map((a) => (a.isGuest ? `${a.name} (invitado)` : a.name)).join(', '),
        class: 'table-cell-wrap',
      },
      {
        header: 'Personas',
        value: (r) => r.totalPeople,
        class: 'text-center',
      },
      {
        header: 'Estado',
        value: (r) => REGISTRATION_STATUS_LABEL[r.status],
        badgeClass: (r) => REGISTRATION_STATUS_BADGE[r.status],
      },
    ];
    if (event?.requiresPayment) {
      columns.push({ header: 'Valor esperado', value: (r) => formatPrice(r.expectedAmount) });
    }
    columns.push({ header: 'Inscrito', value: (r) => formatDateTime(r.createdAtUtc) });

    const tpl = this.actionsTpl();
    if (tpl) {
      columns.push({
        header: 'Acciones',
        value: () => '',
        cellTemplate: tpl,
        class: 'w-1 text-end',
      });
    }
    return columns;
  });

  readonly rowKey = (row: EventRegistration): unknown => row.id;

  // ── Dialog state (review / cancel registration, lifecycle) ─────────────────
  readonly reviewKind = signal<ReviewKind>('confirm');
  readonly target = signal<EventRegistration | null>(null);
  readonly commentControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(EVENT_REVIEW_COMMENT_MAX_LENGTH)],
  });
  readonly commentMaxLength = EVENT_REVIEW_COMMENT_MAX_LENGTH;
  readonly dialogBusy = signal(false);
  readonly dialogError = signal<string | null>(null);

  readonly reviewTpl = viewChild.required<TemplateRef<unknown>>('reviewTpl');
  readonly cancelTpl = viewChild.required<TemplateRef<unknown>>('cancelTpl');

  ngOnInit(): void {
    this.fetch();
    this.loadRegistrations();

    this.statusControl.valueChanges
      .pipe(distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page = 1;
        this.loadRegistrations();
      });
  }

  // ── Row permissions ────────────────────────────────────────────────────────

  isLive(r: EventRegistration): boolean {
    return r.status === 'Pending' || r.status === 'Confirmed';
  }

  canReview(r: EventRegistration): boolean {
    return r.status === 'Pending' && this.permissions.has(EVENT_REGISTRATIONS_EDIT);
  }

  canEditRegistration(r: EventRegistration): boolean {
    return this.isLive(r) && this.permissions.has(EVENT_REGISTRATIONS_EDIT);
  }

  canCancelRegistration(r: EventRegistration): boolean {
    return this.isLive(r) && this.permissions.has(EVENT_REGISTRATIONS_CANCEL);
  }

  // ── Event lifecycle ────────────────────────────────────────────────────────

  confirmToggle(tpl: TemplateRef<unknown>): void {
    const e = this.event();
    if (!e) return;
    this.modal.open(tpl).result.then(
      () =>
        this.runEventAction(
          e.isEnabled ? this.events.disable(this.id) : this.events.enable(this.id),
          e.isEnabled ? 'Evento deshabilitado.' : 'Evento habilitado.',
        ),
      () => undefined,
    );
  }

  confirmDelete(tpl: TemplateRef<unknown>): void {
    this.modal.open(tpl).result.then(
      () => {
        this.pending.set(true);
        this.events
          .remove(this.id)
          .pipe(finalize(() => this.pending.set(false)))
          .subscribe({
            next: () => {
              this.notifications.success('Evento eliminado.');
              void this.router.navigate(['/events']);
            },
            error: (error: HttpErrorResponse) => this.notifications.error(toMessage(error)),
          });
      },
      () => undefined,
    );
  }

  private runEventAction(op: Observable<void>, successMessage: string): void {
    this.pending.set(true);
    op.pipe(finalize(() => this.pending.set(false))).subscribe({
      next: () => {
        this.notifications.success(successMessage);
        this.fetch(false);
      },
      error: (error: HttpErrorResponse) => this.notifications.error(toMessage(error)),
    });
  }

  // ── Registrations ──────────────────────────────────────────────────────────

  onPageChange(page: number): void {
    this.page = page;
    this.loadRegistrations();
  }

  openRegister(): void {
    const event = this.event();
    if (!event) return;
    const ref = this.modal.open(EventRegistrationModalComponent, { size: 'lg' });
    (ref.componentInstance as EventRegistrationModalComponent).init(event);
    ref.result.then(
      () => {
        this.notifications.success('Inscripción registrada.');
        this.refreshAfterRegistrationChange(1);
      },
      () => undefined,
    );
  }

  openEdit(registration: EventRegistration): void {
    const event = this.event();
    if (!event) return;
    const ref = this.modal.open(EventRegistrationModalComponent, { size: 'lg' });
    (ref.componentInstance as EventRegistrationModalComponent).init(event, registration);
    ref.result.then(
      () => {
        this.notifications.success('Inscripción actualizada.');
        this.refreshAfterRegistrationChange(this.registrations()?.page ?? 1);
      },
      () => undefined,
    );
  }

  openReview(registration: EventRegistration, kind: ReviewKind): void {
    this.target.set(registration);
    this.reviewKind.set(kind);
    this.commentControl.reset('');
    this.dialogError.set(null);
    this.modal.open(this.reviewTpl()).result.then(
      () => undefined,
      () => undefined,
    );
  }

  /** Runs from the review dialog, which stays open on failure to show why. */
  review(modal: { close(): void }): void {
    const registration = this.target();
    if (!registration || this.commentControl.invalid) return;

    const kind = this.reviewKind();
    const comment = this.commentControl.value.trim() || null;
    const op =
      kind === 'confirm'
        ? this.registrationsService.confirm(registration.id, comment)
        : this.registrationsService.reject(registration.id, comment);

    this.runDialogAction(op, modal, kind === 'confirm' ? 'Inscripción confirmada.' : 'Inscripción rechazada.');
  }

  openCancel(registration: EventRegistration): void {
    this.target.set(registration);
    this.dialogError.set(null);
    this.modal.open(this.cancelTpl()).result.then(
      () => undefined,
      () => undefined,
    );
  }

  /** Runs from the cancel dialog, which stays open on failure to show why. */
  cancelRegistration(modal: { close(): void }): void {
    const registration = this.target();
    if (!registration) return;
    this.runDialogAction(this.registrationsService.cancel(registration.id), modal, 'Inscripción cancelada.');
  }

  private runDialogAction(op: Observable<void>, modal: { close(): void }, successMessage: string): void {
    this.dialogBusy.set(true);
    this.dialogError.set(null);
    op.pipe(finalize(() => this.dialogBusy.set(false))).subscribe({
      next: () => {
        modal.close();
        this.notifications.success(successMessage);
        this.refreshAfterRegistrationChange(this.registrations()?.page ?? 1);
      },
      error: (error: HttpErrorResponse) => this.dialogError.set(toMessage(error)),
    });
  }

  /** The cupo on the event changes with every registration: reload both. */
  private refreshAfterRegistrationChange(page: number): void {
    this.page = page;
    this.fetch(false);
    this.loadRegistrations();
  }

  private loadRegistrations(): void {
    this.registrationsLoading.set(true);
    this.registrationsError.set(null);
    this.registrationsService
      .list(this.id, this.page, this.statusControl.value || null)
      .pipe(finalize(() => this.registrationsLoading.set(false)))
      .subscribe({
        next: (result) => this.registrations.set(result),
        error: (error: HttpErrorResponse) => {
          this.registrations.set(null);
          this.registrationsError.set(toMessage(error));
        },
      });
  }

  private fetch(showSpinner = true): void {
    if (showSpinner) this.loading.set(true);
    this.error.set(null);
    this.events.getById(this.id).subscribe({
      next: (event) => {
        this.event.set(event);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(toMessage(error));
        this.loading.set(false);
      },
    });
  }
}
