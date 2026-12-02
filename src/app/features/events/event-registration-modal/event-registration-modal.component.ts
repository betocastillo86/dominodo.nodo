import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  FormArray,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { TablerIconComponent } from 'angular-tabler-icons';
import { catchError, finalize, map, Observable, of, startWith, switchMap, tap } from 'rxjs';
import { errorCode, toMessage } from '../../../core/http/problem-details';
import {
  SearchSelectComponent,
  SearchSelectFn,
} from '../../../shared/ui/search-select/search-select.component';
import { SpinnerComponent } from '../../../shared/ui/spinner/spinner.component';
import {
  apartmentLabel,
  RELATION_LABEL,
  ResidentDto,
} from '../../apartments/data-access/apartment.models';
import { ApartmentOptionsService } from '../../reservations-admin/data-access/apartment-options.service';
import { formatPrice } from '../data-access/event-format';
import {
  EVENT_ATTENDEE_NAME_MAX_LENGTH,
  EVENT_MAX_ATTENDEES,
  EventDetail,
  EventRegistration,
} from '../data-access/event.models';
import { EventRegistrationsService } from '../data-access/event-registrations.service';

/** Which control a domain error code points at, so it shows under that field. */
const CODE_TO_CONTROL: Record<string, string> = {
  'EventRegistration.ApartmentRequired': 'apartmentId',
  'EventRegistration.ApartmentNotFound': 'apartmentId',
  'EventRegistration.ApartmentAlreadyRegistered': 'apartmentId',
  'EventRegistration.BeneficiaryRequired': 'holder',
  'EventRegistration.NotAResident': 'holder',
  'Residency.NotLivingInApartment': 'holder',
};

/**
 * Registers an apartment for an event, or edits the attendee list of an
 * existing registration (ADR-0035 §4). The API wants the apartment AND a
 * resident who lives in it (`onBehalfOfUserId`): the staff never becomes the
 * holder, so the registration shows up for that apartment's residents.
 *
 * The opener calls {@link init} right after `open`; the modal closes with no
 * value once saved and is dismissed on cancel.
 */
@Component({
  selector: 'app-event-registration-modal',
  standalone: true,
  imports: [ReactiveFormsModule, TablerIconComponent, SearchSelectComponent, SpinnerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './event-registration-modal.component.html',
})
export class EventRegistrationModalComponent {
  readonly activeModal = inject(NgbActiveModal);
  private readonly service = inject(EventRegistrationsService);
  private readonly apartmentOptions = inject(ApartmentOptionsService);

  readonly event = signal<EventDetail | null>(null);
  /** The registration being edited, or null when creating one. */
  readonly registration = signal<EventRegistration | null>(null);

  readonly saving = signal(false);
  readonly submitted = signal(false);
  readonly error = signal<string | null>(null);

  readonly nameMaxLength = EVENT_ATTENDEE_NAME_MAX_LENGTH;
  readonly maxAttendees = EVENT_MAX_ATTENDEES;
  readonly relationLabel = RELATION_LABEL;

  readonly form = new FormGroup({
    apartmentId: new FormControl<string | null>(null, [Validators.required]),
    holder: new FormControl<string | null>(null, [Validators.required]),
    attendees: new FormArray<FormGroup<{ name: FormControl<string>; isGuest: FormControl<boolean> }>>([]),
  });

  readonly residentsLoading = signal(false);
  readonly residentsError = signal<string | null>(null);

  /** The apartment's ACTIVE residents who live there: only they can hold a registration. */
  readonly residents = toSignal(
    this.form.controls.apartmentId.valueChanges.pipe(
      tap(() => {
        this.residentsError.set(null);
        this.form.controls.holder.reset(null);
      }),
      switchMap((apartmentId) => {
        if (!apartmentId) return of<ResidentDto[]>([]);
        this.residentsLoading.set(true);
        return this.apartmentOptions.residents(apartmentId).pipe(
          map((all) => all.filter((r) => r.isActive && r.livesHere)),
          catchError((error: HttpErrorResponse) => {
            this.residentsError.set(toMessage(error));
            return of<ResidentDto[]>([]);
          }),
          finalize(() => this.residentsLoading.set(false)),
        );
      }),
    ),
    { initialValue: [] as ResidentDto[] },
  );

  readonly hasApartment = computed(() => !!this.apartmentSelected());
  private readonly apartmentSelected = toSignal(
    this.form.controls.apartmentId.valueChanges.pipe(startWith(null)),
    { initialValue: null },
  );

  private readonly attendeesValue = toSignal(
    this.form.controls.attendees.valueChanges.pipe(startWith(null)),
    { initialValue: null },
  );

  /** Prices differ ⇒ "invitado" matters; otherwise the API ignores the flag, so it is not asked. */
  readonly showsGuestFlag = computed(() => {
    const e = this.event();
    return !!e && e.requiresPayment && e.residentPrice !== e.guestPrice;
  });

  readonly totalPeople = computed(() => {
    this.attendeesValue();
    return this.form.controls.attendees.length;
  });

  readonly guestCount = computed(() => {
    this.attendeesValue();
    return this.form.controls.attendees.controls.filter((g) => g.controls.isGuest.value).length;
  });

  /** Mirrors `ExpectedAmount` in the API; null when the event is free. */
  readonly expectedAmount = computed(() => {
    const e = this.event();
    if (!e?.requiresPayment) return null;
    const guests = this.showsGuestFlag() ? this.guestCount() : 0;
    return (this.totalPeople() - guests) * (e.residentPrice ?? 0) + guests * (e.guestPrice ?? 0);
  });

  readonly formatPrice = formatPrice;

  readonly searchApartments: SearchSelectFn = (term) =>
    this.apartmentOptions
      .search(term)
      .pipe(map((items) => items.map((a) => ({ value: a.id, label: apartmentLabel(a) }))));

  readonly apartmentName = computed(() => {
    const apartment = this.registration()?.apartment;
    return apartment ? apartmentLabel(apartment) : '';
  });

  /** The name last copied from the holder into the first attendee, so a new pick can replace it. */
  private prefilledName = '';

  constructor() {
    // The holder is usually the first attendee: prefill their name, but never
    // overwrite one the staff typed.
    this.form.controls.holder.valueChanges.pipe(takeUntilDestroyed()).subscribe((userId) => {
      const first = this.form.controls.attendees.at(0)?.controls.name;
      if (!first || (first.value.trim() && first.value !== this.prefilledName)) return;
      const name = this.residents().find((r) => r.userId === userId)?.user?.fullName ?? '';
      first.setValue(name);
      this.prefilledName = name;
    });
  }

  init(event: EventDetail, registration: EventRegistration | null = null): void {
    this.event.set(event);
    this.registration.set(registration);

    if (registration) {
      this.form.controls.apartmentId.disable();
      this.form.controls.holder.disable();
      for (const attendee of registration.attendees) this.addAttendee(attendee.name, attendee.isGuest);
    } else {
      this.addAttendee();
    }
  }

  addAttendee(name = '', isGuest = false): void {
    if (this.form.controls.attendees.length >= this.maxAttendees) return;
    this.form.controls.attendees.push(
      new FormGroup({
        name: new FormControl(name, {
          nonNullable: true,
          validators: [
            Validators.required,
            Validators.pattern(/\S/),
            Validators.maxLength(EVENT_ATTENDEE_NAME_MAX_LENGTH),
          ],
        }),
        isGuest: new FormControl(isGuest, { nonNullable: true }),
      }),
    );
  }

  removeAttendee(index: number): void {
    // At least one attendee: the last row can only be edited.
    if (this.form.controls.attendees.length > 1) this.form.controls.attendees.removeAt(index);
  }

  residentLabel(resident: ResidentDto): string {
    const name = resident.user?.fullName ?? 'Residente';
    return `${name} · ${this.relationLabel[resident.relationType]}`;
  }

  invalid(name: 'apartmentId' | 'holder'): boolean {
    const control = this.form.controls[name];
    return control.invalid && (control.touched || this.submitted());
  }

  attendeeInvalid(index: number): boolean {
    const control = this.form.controls.attendees.at(index).controls.name;
    return control.invalid && (control.touched || this.submitted());
  }

  submit(): void {
    this.submitted.set(true);
    this.error.set(null);
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    const event = this.event();
    if (!event) return;

    const raw = this.form.getRawValue();
    const attendees = raw.attendees.map((a) => ({
      name: a.name.trim(),
      isGuest: this.showsGuestFlag() && a.isGuest,
    }));

    const registration = this.registration();
    const request: Observable<unknown> = registration
      ? this.service.update(registration.id, { attendees })
      : this.service.create(event.id, {
          attendees,
          apartmentId: raw.apartmentId!,
          onBehalfOfUserId: raw.holder!,
        });

    this.saving.set(true);
    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => this.activeModal.close(),
      error: (error: HttpErrorResponse) => this.onError(error),
    });
  }

  private onError(error: HttpErrorResponse): void {
    const message = toMessage(error);
    const target = CODE_TO_CONTROL[errorCode(error)];
    if (target) {
      this.form.get(target)?.setErrors({ server: message });
      this.form.get(target)?.markAsTouched();
      return;
    }
    this.error.set(message);
  }
}
