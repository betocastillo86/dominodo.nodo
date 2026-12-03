import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  TemplateRef,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { TablerIconComponent } from 'angular-tabler-icons';
import { concatMap, from, last, map, Observable, takeWhile, timer } from 'rxjs';
import { PermissionStore } from '../../../core/authz/permission.store';
import { toMessage } from '../../../core/http/problem-details';
import { NotificationService } from '../../../core/notifications/notification.service';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { PageHeaderComponent } from '../../../shared/ui/page-header/page-header.component';
import {
  SearchSelectComponent,
  SearchSelectFn,
} from '../../../shared/ui/search-select/search-select.component';
import { SpinnerComponent } from '../../../shared/ui/spinner/spinner.component';
import {
  APARTMENT_TYPE_LABEL,
  ApartmentDetailDto,
  apartmentLabel,
  formatMoney,
  RELATION_BADGE,
  RELATION_LABEL,
  RESIDENTE_ROLE_ID,
  ResidentDto,
  ResidentRelationType,
} from '../data-access/apartment.models';
import {
  PRIORITY_BADGE,
  PRIORITY_LABEL,
  RequestDto,
  STATUS_BADGE,
  STATUS_LABEL,
  TYPE_LABEL,
} from '../../requests/data-access/request.models';
import { ApartmentAnnexesModalComponent } from '../apartment-annexes-modal/apartment-annexes-modal.component';
import { ApartmentRequestsService } from '../data-access/apartment-requests.service';
import { ApartmentsService } from '../data-access/apartments.service';
import { ResidentsLookupService } from '../data-access/residents-lookup.service';
import { DEFAULT_DIAL_CODE, DIAL_CODES, toE164 } from '../../../shared/phone/dial-codes';
import { ResidentEditModalComponent } from '../resident-edit-modal/resident-edit-modal.component';

/**
 * The national part of a phone number, as typed: digits with optional spacing,
 * or a full international number pasted with its own `+` prefix. `toE164` turns
 * either into the E.164 string the API's `InviteMemberCommandValidator` wants.
 */
const PHONE_INPUT = /^\+?[\d\s-]{6,20}$/;

/**
 * Delays (ms) between the refetches that wait for an invited resident to show
 * up. `POST /memberships/invite` writes the apartment link asynchronously, so
 * the first read right after the 201 usually still returns the old list.
 */
const RESIDENT_LINK_POLL_DELAYS_MS = [0, 1000, 2000, 3000];

/**
 * Apartment detail. The apartment's identity (tower, number, type) is
 * read-only; what the administrator manages here is its residents, its
 * monthly administration fee, its account statement (a one-off manual
 * correction — the monthly figures arrive through the bulk load) and its
 * annexes: vehicles, parking spots and storage units (API ADR-0029). A resident's own profile — document and additional
 * contacts included — is edited from their row, with users.edit.
 *
 * Adding a resident takes one of two API paths, chosen by whether the person
 * already belongs to the conjunto:
 *  - picked from the typeahead → they already hold a membership, so
 *    `POST /apartments/{id}/residents` just links them (inviting again would
 *    409 Membership.AlreadyExists);
 *  - "registrar nueva persona" → `POST /memberships/invite` with
 *    roleId = Residente, which creates the user, the membership and (via a
 *    domain event) the apartment link.
 *
 * Removing is `PUT .../residents/{id}/end`: it disables the RESIDENCY, keeping
 * it as history. The membership is intentionally left alone — the API
 * deactivates it on its own when that is warranted.
 */
@Component({
  selector: 'app-apartment-detail',
  standalone: true,
  imports: [
    PageHeaderComponent,
    SpinnerComponent,
    EmptyStateComponent,
    SearchSelectComponent,
    ReactiveFormsModule,
    RouterLink,
    TablerIconComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './apartment-detail.component.html',
})
export class ApartmentDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(ApartmentsService);
  private readonly residentsLookup = inject(ResidentsLookupService);
  private readonly apartmentRequests = inject(ApartmentRequestsService);
  private readonly permissions = inject(PermissionStore);
  private readonly notifications = inject(NotificationService);
  private readonly modal = inject(NgbModal);

  private readonly id = this.route.snapshot.paramMap.get('id')!;

  readonly apartment = signal<ApartmentDetailDto | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  readonly residents = signal<ResidentDto[]>([]);
  readonly residentsLoading = signal(true);
  readonly residentsError = signal<string | null>(null);

  readonly requests = signal<RequestDto[]>([]);
  readonly requestsTotal = signal(0);
  readonly requestsLoading = signal(false);
  readonly requestsError = signal<string | null>(null);

  /** In flight for the add / end-residency writes. */
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly submitted = signal(false);

  /** True while the form collects a brand-new person instead of an existing member. */
  readonly registerNew = signal(false);

  readonly dialCodes = DIAL_CODES;

  /**
   * The account-statement dialog. The two fields are independent on purpose
   * (ADR-0025 §2): `isOverdue` is a separate decision, never derived from the
   * balance, so the form carries both and sends both. The balance has no floor:
   * a negative one is a credit (saldo a favor).
   */
  readonly statementForm = new FormGroup({
    overdueBalance: new FormControl<number | null>(null, Validators.required),
    isOverdue: new FormControl(false, { nonNullable: true }),
  });
  readonly statementSubmitted = signal(false);
  readonly statementError = signal<string | null>(null);
  private statementModal: NgbModalRef | null = null;

  /**
   * The administration-fee dialog. Empty means "not configured" (null), which
   * is not the same as 0 — an exempt unit — so the field is not required.
   */
  readonly feeForm = new FormGroup({
    administrationFee: new FormControl<number | null>(null, [Validators.min(0)]),
  });
  readonly feeSubmitted = signal(false);
  readonly feeError = signal<string | null>(null);
  private feeModal: NgbModalRef | null = null;

  /** The residency the end-residency confirmation is currently about. */
  readonly targetResident = signal<ResidentDto | null>(null);

  /**
   * Held so the component closes the add dialog itself on success. The template
   * context's `$implicit` is the NgbActiveModal, so handing `modal.close` to a
   * handler would strip its `this` — keep the ref here instead.
   */
  private addModal: NgbModalRef | null = null;

  /** Linking an existing person needs apartments.edit; inviting needs memberships.manage. */
  readonly canEdit = computed(() => this.permissions.has('apartments.edit'));
  readonly canInvite = computed(() => this.permissions.has('memberships.manage'));
  /** Same permission the API demands for `PUT /apartments/{id}/account-statement`. */
  readonly canEditStatement = computed(() => this.permissions.has('apartments.edit'));
  readonly canAddResident = computed(() => this.canEdit() || this.canInvite());
  /** `PUT /users/{id}`; the API also requires the person to be a member of this conjunto. */
  readonly canEditResidentProfile = computed(() => this.permissions.has('users.edit'));
  /** The apartment's PQRS card is only fetched (and shown) with requests.view. */
  readonly canViewRequests = computed(() => this.permissions.has('requests.view'));

  readonly activeResidents = computed(() => this.residents().filter((r) => r.isActive));
  readonly pastResidents = computed(() => this.residents().filter((r) => !r.isActive));

  readonly title = computed(() => {
    const a = this.apartment();
    return a ? `Apto. ${apartmentLabel(a)}` : 'Apartamento';
  });

  readonly addForm = new FormGroup({
    /** userId of an existing member, set by the typeahead. */
    userId: new FormControl<string | null>(null),
    dialCode: new FormControl(DEFAULT_DIAL_CODE, { nonNullable: true }),
    phone: new FormControl('', { nonNullable: true }),
    firstName: new FormControl('', { nonNullable: true }),
    lastName: new FormControl('', { nonNullable: true }),
    email: new FormControl('', { nonNullable: true }),
    relationType: new FormControl<ResidentRelationType>('Owner', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    livesHere: new FormControl(true, { nonNullable: true }),
    /** Owners only; unchecked whenever the relation flips to Renter. */
    isPrimaryOwner: new FormControl(false, { nonNullable: true }),
  });

  /** Whoever holds the mark now — the add modal names them when it would move. */
  readonly primaryOwner = computed(() => this.activeResidents().find((r) => r.isPrimaryOwner) ?? null);

  /** Typeahead over Active members — matches name, email or phone server-side. */
  readonly searchPeople: SearchSelectFn = (term) =>
    this.residentsLookup.search(term).pipe(
      map((items) =>
        items.map((m) => ({
          value: m.userId,
          label: m.userName,
          sublabel: m.phone,
        })),
      ),
    );

  readonly typeLabel = APARTMENT_TYPE_LABEL;
  readonly relationLabel = RELATION_LABEL;
  readonly relationBadge = RELATION_BADGE;
  readonly requestStatusLabel = STATUS_LABEL;
  readonly requestStatusBadge = STATUS_BADGE;
  readonly requestPriorityLabel = PRIORITY_LABEL;
  readonly requestPriorityBadge = PRIORITY_BADGE;
  readonly requestTypeLabel = TYPE_LABEL;

  /** Only the newest PQRS are shown inline; the footer reports the full count. */
  private readonly requestsPageSize = 10;

  constructor() {
    this.addForm.controls.relationType.valueChanges.pipe(takeUntilDestroyed()).subscribe((relation) => {
      if (relation !== 'Owner') this.addForm.controls.isPrimaryOwner.setValue(false);
    });
    this.applyModeValidators();
    this.fetch();
    this.fetchResidents();
    if (this.canViewRequests()) {
      this.fetchRequests();
    }
  }

  // ── Add resident ───────────────────────────────────────────────────────────

  openAdd(tpl: TemplateRef<unknown>): void {
    this.resetAddForm();
    // Registering a new person is the default; the typeahead is the fallback,
    // and the only path at all without memberships.manage.
    this.registerNew.set(this.canInvite());
    this.applyModeValidators();
    this.addModal = this.modal.open(tpl);
    this.addModal.result.then(
      () => (this.addModal = null),
      () => (this.addModal = null),
    );
  }

  toggleRegisterNew(): void {
    this.registerNew.update((v) => !v);
    this.submitted.set(false);
    this.formError.set(null);
    this.applyModeValidators();
  }

  submitAdd(): void {
    this.submitted.set(true);
    this.formError.set(null);
    if (this.addForm.invalid) return;

    const value = this.addForm.getRawValue();
    const op: Observable<unknown> = this.registerNew()
      ? this.service.inviteResident({
          phone: toE164(value.dialCode, value.phone),
          roleId: RESIDENTE_ROLE_ID,
          email: value.email.trim() || null,
          firstName: value.firstName.trim(),
          lastName: value.lastName.trim() || null,
          apartmentId: this.id,
          relationType: value.relationType,
          livesHere: value.livesHere,
          isPrimaryOwner: value.isPrimaryOwner,
        })
      : this.service.assignResident(this.id, {
          userId: value.userId!,
          relationType: value.relationType,
          livesHere: value.livesHere,
          startDate: today(),
          isPrimaryOwner: value.isPrimaryOwner,
        });

    this.saving.set(true);
    op.subscribe({
      next: () => {
        this.saving.set(false);
        this.addModal?.close();
        this.notifications.success('Residente agregado.');
        if (this.registerNew()) {
          this.fetchResidentsUntilLinked(this.activeResidents().length);
        } else {
          this.fetchResidents();
        }
      },
      error: (error: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(toMessage(error));
      },
    });
  }

  // ── Account statement ──────────────────────────────────────────────────────

  /** Opens the dialog prefilled with the current statement (zero / not overdue if none). */
  openStatement(tpl: TemplateRef<unknown>): void {
    const current = this.apartment()?.accountStatement;
    this.statementForm.reset({
      overdueBalance: current?.overdueBalance ?? 0,
      isOverdue: current?.isOverdue ?? false,
    });
    this.statementSubmitted.set(false);
    this.statementError.set(null);
    this.statementModal = this.modal.open(tpl);
    this.statementModal.result.then(
      () => (this.statementModal = null),
      () => (this.statementModal = null),
    );
  }

  submitStatement(): void {
    this.statementSubmitted.set(true);
    this.statementError.set(null);
    if (this.statementForm.invalid) return;

    const { overdueBalance, isOverdue } = this.statementForm.getRawValue();
    this.saving.set(true);
    this.service
      .updateAccountStatement(this.id, { overdueBalance: overdueBalance!, isOverdue })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.statementModal?.close();
          this.notifications.success('Estado de cuenta actualizado.');
          this.refreshApartment();
        },
        error: (error: HttpErrorResponse) => {
          this.saving.set(false);
          this.statementError.set(toMessage(error));
        },
      });
  }

  readonly formatMoney = formatMoney;

  // ── Administration fee ─────────────────────────────────────────────────────

  openFee(tpl: TemplateRef<unknown>): void {
    this.feeForm.reset({ administrationFee: this.apartment()?.administrationFee ?? null });
    this.feeSubmitted.set(false);
    this.feeError.set(null);
    this.feeModal = this.modal.open(tpl);
    this.feeModal.result.then(
      () => (this.feeModal = null),
      () => (this.feeModal = null),
    );
  }

  /**
   * `PUT /apartments/{id}` is a full replace, so the identity and attributes go
   * back exactly as the detail read them; only the fee changes.
   */
  submitFee(): void {
    this.feeSubmitted.set(true);
    this.feeError.set(null);
    const apartment = this.apartment();
    if (!apartment || this.feeForm.invalid) return;

    this.saving.set(true);
    this.service
      .update(this.id, {
        number: apartment.number,
        type: apartment.type,
        tower: apartment.tower,
        attributes: apartment.attributes,
        administrationFee: this.feeForm.controls.administrationFee.value,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.feeModal?.close();
          this.notifications.success('Valor de administración actualizado.');
          this.refreshApartment();
        },
        error: (error: HttpErrorResponse) => {
          this.saving.set(false);
          this.feeError.set(toMessage(error));
        },
      });
  }

  // ── Annexes (ADR-0029) ─────────────────────────────────────────────────────

  openAnnexes(): void {
    const apartment = this.apartment();
    if (!apartment) return;

    const ref = this.modal.open(ApartmentAnnexesModalComponent, { size: 'lg' });
    (ref.componentInstance as ApartmentAnnexesModalComponent).init(this.id, apartment.annexes);
    ref.result.then(
      () => {
        this.notifications.success('Anexos actualizados.');
        this.refreshApartment();
      },
      () => undefined,
    );
  }

  // ── Resident profile ───────────────────────────────────────────────────────

  openResidentProfile(resident: ResidentDto): void {
    const ref = this.modal.open(ResidentEditModalComponent, { size: 'lg' });
    (ref.componentInstance as ResidentEditModalComponent).init(resident.userId);
    ref.result.then(
      () => {
        this.notifications.success(`Datos de ${this.residentName(resident)} actualizados.`);
        // The residents list carries the name, which may just have changed.
        this.fetchResidents();
      },
      () => undefined,
    );
  }

  // ── Primary owner ──────────────────────────────────────────────────────────

  /** Marks the owner as primary (moving the mark from whoever had it), or unmarks them. */
  togglePrimaryOwner(resident: ResidentDto): void {
    const name = this.residentName(resident);
    const op = resident.isPrimaryOwner
      ? this.service.clearPrimaryOwner(this.id, resident.id)
      : this.service.setPrimaryOwner(this.id, resident.id);

    this.saving.set(true);
    op.subscribe({
      next: () => {
        this.saving.set(false);
        this.notifications.success(
          resident.isPrimaryOwner
            ? `${name} ya no es el propietario principal.`
            : `${name} es ahora el propietario principal.`,
        );
        this.fetchResidents();
      },
      error: (error: HttpErrorResponse) => {
        this.saving.set(false);
        this.notifications.error(toMessage(error));
      },
    });
  }

  // ── End residency (double confirmation) ────────────────────────────────────

  /**
   * Two sequential modals: the first states what happens, the second asks for a
   * final confirmation. Dismissing either one aborts without a write.
   */
  confirmEnd(
    resident: ResidentDto,
    firstStep: TemplateRef<unknown>,
    secondStep: TemplateRef<unknown>,
  ): void {
    this.targetResident.set(resident);
    this.modal.open(firstStep).result.then(
      () =>
        this.modal.open(secondStep).result.then(
          () => this.endResidency(resident),
          () => this.targetResident.set(null),
        ),
      () => this.targetResident.set(null),
    );
  }

  residentName(resident: ResidentDto | null): string {
    return resident?.user?.fullName?.trim() || 'este residente';
  }

  formatDate(value: string | null): string {
    if (!value) return '—';
    const [year, month, day] = value.slice(0, 10).split('-');
    return `${day}/${month}/${year}`;
  }

  /** `dd/mm/yyyy` from an ISO instant (PQRS timestamps, not DateOnly). */
  formatInstant(value: string): string {
    const d = new Date(value);
    const day = `${d.getDate()}`.padStart(2, '0');
    const month = `${d.getMonth() + 1}`.padStart(2, '0');
    return `${day}/${month}/${d.getFullYear()}`;
  }

  private fetchRequests(): void {
    this.requestsLoading.set(true);
    this.requestsError.set(null);
    this.apartmentRequests.list(this.id, 1, this.requestsPageSize).subscribe({
      next: (result) => {
        this.requests.set(result.items);
        this.requestsTotal.set(result.totalCount);
        this.requestsLoading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.requests.set([]);
        this.requestsTotal.set(0);
        this.requestsError.set(toMessage(error));
        this.requestsLoading.set(false);
      },
    });
  }

  private endResidency(resident: ResidentDto): void {
    this.saving.set(true);
    this.service.endResidency(this.id, resident.id, { endDate: today() }).subscribe({
      next: () => {
        this.saving.set(false);
        this.targetResident.set(null);
        this.notifications.success(`Residencia de ${this.residentName(resident)} finalizada.`);
        this.fetchResidents();
      },
      error: (error: HttpErrorResponse) => {
        this.saving.set(false);
        this.targetResident.set(null);
        this.notifications.error(toMessage(error));
      },
    });
  }

  // ── Loading ────────────────────────────────────────────────────────────────

  private fetch(): void {
    this.loading.set(true);
    this.error.set(null);
    this.service.getById(this.id).subscribe({
      next: (a) => {
        this.apartment.set(a);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(toMessage(error));
        this.loading.set(false);
      },
    });
  }

  /** Re-reads the apartment without the page spinner — the card just changes in place. */
  private refreshApartment(): void {
    this.service.getById(this.id).subscribe({
      next: (a) => this.apartment.set(a),
      error: (error: HttpErrorResponse) => this.notifications.error(toMessage(error)),
    });
  }

  private fetchResidents(): void {
    this.residentsLoading.set(true);
    this.residentsError.set(null);
    this.service.listResidents(this.id).subscribe({
      next: (list) => {
        this.residents.set(list);
        this.residentsLoading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.residents.set([]);
        this.residentsError.set(toMessage(error));
        this.residentsLoading.set(false);
      },
    });
  }

  /**
   * Refetch the residents until the newly invited one appears, instead of
   * leaving the administrator to reload the page: the API creates the
   * membership synchronously but links the apartment through a domain event,
   * so the read right after the 201 can still miss it. Stops at the first list
   * that grew, or after the last attempt — in which case the list is still
   * refreshed and the wait is only announced then.
   */
  private fetchResidentsUntilLinked(previousActive: number): void {
    this.residentsLoading.set(true);
    this.residentsError.set(null);

    from(RESIDENT_LINK_POLL_DELAYS_MS)
      .pipe(
        concatMap((delay) =>
          timer(delay).pipe(concatMap(() => this.service.listResidents(this.id))),
        ),
        takeWhile((list) => list.filter((r) => r.isActive).length <= previousActive, true),
        last(),
      )
      .subscribe({
        next: (list) => {
          this.residents.set(list);
          this.residentsLoading.set(false);
          if (list.filter((r) => r.isActive).length <= previousActive) {
            this.notifications.info(
              'El residente puede tardar unos segundos en aparecer en la lista.',
            );
          }
        },
        error: (error: HttpErrorResponse) => {
          this.residents.set([]);
          this.residentsError.set(toMessage(error));
          this.residentsLoading.set(false);
        },
      });
  }

  private resetAddForm(): void {
    this.addForm.reset({
      userId: null,
      dialCode: DEFAULT_DIAL_CODE,
      phone: '',
      firstName: '',
      lastName: '',
      email: '',
      relationType: 'Owner',
      livesHere: true,
      isPrimaryOwner: false,
    });
    this.submitted.set(false);
    this.formError.set(null);
  }

  /**
   * The two paths need different required fields, so validators are swapped
   * whenever the mode changes rather than declared once on the group.
   */
  private applyModeValidators(): void {
    const { userId, phone, firstName, email } = this.addForm.controls;

    if (this.registerNew()) {
      userId.clearValidators();
      phone.setValidators([Validators.required, Validators.pattern(PHONE_INPUT)]);
      // The API rejects an unknown phone without a first name (Membership.FirstNameRequired).
      firstName.setValidators([Validators.required, Validators.maxLength(100)]);
      email.setValidators([Validators.email]);
    } else {
      userId.setValidators([Validators.required]);
      phone.clearValidators();
      firstName.clearValidators();
      email.clearValidators();
    }

    for (const control of [userId, phone, firstName, email]) {
      control.updateValueAndValidity({ emitEvent: false });
    }
  }
}

/** Today as `YYYY-MM-DD` in local time — the DateOnly shape the API expects. */
function today(): string {
  const d = new Date();
  const month = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}
