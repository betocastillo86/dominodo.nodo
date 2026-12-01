import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { TablerIconComponent } from 'angular-tabler-icons';
import { catchError, finalize, forkJoin, map, Observable, of, startWith, switchMap } from 'rxjs';
import { CurrentUserResponse } from '../../../core/auth/auth.models';
import { domiWhatsAppUrl } from '../../../core/handoff/domi-whatsapp';
import { TenantStore } from '../../../core/tenant/tenant.store';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { SpinnerComponent } from '../../../shared/ui/spinner/spinner.component';
import {
  formatPrice,
  REGISTRATION_STATUS_BADGE,
  REGISTRATION_STATUS_LABEL,
  registrationsOpen,
} from '../../events/data-access/event-format';
import {
  EVENT_ATTENDEE_NAME_MAX_LENGTH,
  EVENT_MAX_ATTENDEES,
  EventDetail,
  EventRegistrationDetail,
} from '../../events/data-access/event.models';
import { formatInstantAsTimeOfDay } from '../../reservations/data-access/reservation-format';
import {
  toLoadMessage,
  toRegistrationFailure,
} from '../data-access/event-registration-errors';
import { EventRegistrationHandoffService } from '../data-access/event-registration-handoff.service';

type ViewState = 'loading' | 'error' | 'ready' | 'saved';

type AttendeeGroup = FormGroup<{ name: FormControl<string>; isGuest: FormControl<boolean> }>;

/** The conjunto's day for an instant — the API reports every local time at a fixed -05:00. */
const BOGOTA_LONG_DATE = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'America/Bogota',
});

const BOGOTA_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' });

/**
 * The resident's registration to a community event (ADR-0035), reached only
 * through a Domi handoff (`/acceso?t=…&eventId=…[&people=N]` → `/eventos`).
 * Domi registers one person in the chat; a list of names is typed here
 * (Domi ADR-0022 §1).
 *
 * One link, two cases, told apart by the event read itself rather than by the
 * link: `GET /events/{id}` carries `myRegistration`, the live registration of
 * the resident's apartment. None → a new registration, its first row already
 * holding the resident's own name (editable: to the kids' party goes the child,
 * not the parent). One the resident holds → its attendee list, editable. One a
 * housemate holds → the API would answer `403` to an edit, so the screen only
 * says the apartment is already registered.
 *
 * `?people=N` is Domi's hint of how many are going: the form opens with that
 * many rows, clamped to what the event allows. A malformed value is ignored —
 * the resident can still add rows by hand.
 *
 * Cancelling is deliberately not offered here; the resident asks Domi.
 */
@Component({
  selector: 'app-event-registration-handoff',
  standalone: true,
  imports: [ReactiveFormsModule, TablerIconComponent, EmptyStateComponent, SpinnerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './event-registration-handoff.component.html',
  styles: `
    /* 16px or iOS zooms the page on focus; 44px to be tapped reliably. */
    .attendee-name {
      font-size: 1rem;
      min-height: 2.75rem;
    }
    .attendee-remove {
      width: 2.75rem;
      height: 2.75rem;
      touch-action: manipulation;
    }
    .action-btn {
      min-height: 2.75rem;
      touch-action: manipulation;
    }
    .submit-btn {
      min-height: 3.25rem;
      font-size: 1.0625rem;
      touch-action: manipulation;
    }
    /* The button stays under the thumb however long the list grows, and the
       error that answers it sits right above it, never off screen. */
    .submit-bar {
      position: sticky;
      bottom: 0;
      z-index: 1;
      background-color: var(--tblr-bg-surface);
      border-bottom-left-radius: inherit;
      border-bottom-right-radius: inherit;
    }
    .guest-check {
      min-height: 2.75rem;
      display: flex;
      align-items: center;
    }
  `,
})
export class EventRegistrationHandoffComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(EventRegistrationHandoffService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly tenant = inject(TenantStore);

  readonly state = signal<ViewState>('loading');
  readonly errorMessage = signal<string | null>(null);
  readonly canRetry = signal(false);

  readonly event = signal<EventDetail | null>(null);
  /** The resident's own live registration, with its attendees; null when creating one. */
  readonly registration = signal<EventRegistrationDetail | null>(null);
  /** The registration as saved, for the success screen. */
  readonly saved = signal<EventRegistrationDetail | null>(null);
  readonly savedWasUpdate = signal(false);

  readonly saving = signal(false);
  readonly submitted = signal(false);
  readonly formError = signal<string | null>(null);

  readonly whatsAppUrl = domiWhatsAppUrl();
  readonly nameMaxLength = EVENT_ATTENDEE_NAME_MAX_LENGTH;
  readonly statusLabel = REGISTRATION_STATUS_LABEL;
  readonly statusBadge = REGISTRATION_STATUS_BADGE;

  readonly attendees = new FormArray<AttendeeGroup>([]);
  readonly form = new FormGroup({ attendees: this.attendees });

  private readonly attendeesValue = toSignal(this.attendees.valueChanges.pipe(startWith(null)), {
    initialValue: null,
  });

  private eventId: string | null = null;
  private requestedPeople: number | null = null;
  private residentName = '';

  // ── What the event allows ────────────────────────────────────────────────────

  readonly isEdit = computed(() => this.registration() !== null);

  /** The apartment is registered by a housemate: the API lets only the holder edit. */
  readonly heldByHousemate = computed(() => {
    const summary = this.event()?.myRegistration;
    return !!summary && !summary.isHolder;
  });

  readonly closed = computed(() => {
    const event = this.event();
    return !!event && !registrationsOpen(event);
  });

  /**
   * How many rows the list can hold: the per-apartment maximum and the cupo
   * left, whichever binds first. `remainingCapacity` already counts this
   * registration's own people, so an edit gets them back.
   */
  readonly maxRows = computed(() => {
    const event = this.event();
    if (!event) return 1;
    let max = EVENT_MAX_ATTENDEES;
    if (event.maxPeoplePerApartment != null) max = Math.min(max, event.maxPeoplePerApartment);
    if (event.remainingCapacity != null) {
      max = Math.min(max, event.remainingCapacity + (this.registration()?.totalPeople ?? 0));
    }
    return max;
  });

  readonly full = computed(() => !this.isEdit() && this.maxRows() < 1);

  /** Why the form is not shown, or null when the resident can register or edit. */
  readonly blockedMessage = computed(() => {
    if (this.heldByHousemate()) {
      return 'Tu apartamento ya está inscrito a este evento. Solo quien hizo la inscripción puede cambiar los inscritos.';
    }
    if (this.closed()) return 'Las inscripciones de este evento ya cerraron.';
    if (this.full()) return 'El evento ya está lleno: no quedan cupos disponibles.';
    return null;
  });

  readonly rowCount = computed(() => {
    this.attendeesValue();
    return this.attendees.length;
  });

  readonly atMax = computed(() => this.rowCount() >= this.maxRows());

  /** What caps the list, said once under it. */
  readonly limitHint = computed(() => {
    const event = this.event();
    if (!event) return null;
    const max = this.maxRows();
    if (event.maxPeoplePerApartment != null && max === event.maxPeoplePerApartment) {
      return `Máximo ${max} ${max === 1 ? 'persona' : 'personas'} por apartamento.`;
    }
    if (event.remainingCapacity != null && max < EVENT_MAX_ATTENDEES) {
      return `Hay cupo para ${max} ${max === 1 ? 'persona' : 'personas'} más.`;
    }
    return null;
  });

  /** Prices differ ⇒ "invitado" changes the amount; otherwise the API ignores the flag, so it is not asked. */
  readonly showsGuestFlag = computed(() => {
    const event = this.event();
    return !!event && event.requiresPayment && event.residentPrice !== event.guestPrice;
  });

  /**
   * The API sends a Confirmed registration back to Pending when its holder adds
   * people to an event that requires confirmation (ADR-0035 §2). Said before
   * the resident taps, not after.
   */
  readonly reconfirmNotice = computed(() => {
    const registration = this.registration();
    const event = this.event();
    return (
      !!registration &&
      !!event?.requiresConfirmation &&
      registration.status === 'Confirmed' &&
      this.rowCount() > registration.totalPeople
    );
  });

  // ── Labels ───────────────────────────────────────────────────────────────────

  readonly dateLabel = computed(() => {
    const event = this.event();
    return event ? BOGOTA_LONG_DATE.format(new Date(event.startsAtUtc)) : '';
  });

  /** `7:00 p. m. – 11:00 p. m.`, naming the end's day when the event runs past it. */
  readonly timeLabel = computed(() => {
    const event = this.event();
    if (!event) return '';
    const start = formatInstantAsTimeOfDay(event.startsAtUtc);
    const end = formatInstantAsTimeOfDay(event.endsAtUtc);
    const lastInstant = new Date(new Date(event.endsAtUtc).getTime() - 1);
    const sameDay = BOGOTA_DATE.format(new Date(event.startsAtUtc)) === BOGOTA_DATE.format(lastInstant);
    return sameDay ? `${start} – ${end}` : `${start} – ${BOGOTA_LONG_DATE.format(new Date(event.endsAtUtc))}, ${end}`;
  });

  readonly savedAmount = computed(() => {
    const saved = this.saved();
    return this.event()?.requiresPayment && saved?.expectedAmount ? formatPrice(saved.expectedAmount) : null;
  });

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.eventId = params.get('eventId');
    if (!this.eventId) {
      this.fail('No sabemos a qué evento quieres inscribirte. Pídele a Domi un nuevo enlace.', false);
      return;
    }

    const people = Number(params.get('people'));
    this.requestedPeople = Number.isInteger(people) && people >= 1 ? people : null;

    this.load();
  }

  retry(): void {
    this.load();
  }

  /** Back from the success screen to the form, re-read so the cupo is current. */
  editAgain(): void {
    this.requestedPeople = null;
    this.load();
  }

  /**
   * The event and the resident's profile in parallel, then — only when the
   * resident holds the apartment's registration — its attendee list. The
   * profile is a nicety for the first row; failing it never fails the screen.
   */
  private load(notice: string | null = null): void {
    const eventId = this.eventId;
    if (!eventId) return;

    this.state.set('loading');
    this.errorMessage.set(null);

    forkJoin({
      event: this.service.getEvent(eventId),
      me: this.service.getCurrentUser().pipe(catchError(() => of<CurrentUserResponse | null>(null))),
    })
      .pipe(
        switchMap(({ event, me }) => {
          const summary = event.myRegistration;
          const registration$: Observable<EventRegistrationDetail | null> =
            summary?.isHolder ? this.service.getRegistration(summary.id) : of(null);
          return registration$.pipe(map((registration) => ({ event, me, registration })));
        }),
      )
      .subscribe({
        next: ({ event, me, registration }) => {
          this.residentName = me ? `${me.user.firstName} ${me.user.lastName}`.trim() : '';
          this.event.set(event);
          this.registration.set(registration);
          this.buildForm();
          this.submitted.set(false);
          this.formError.set(notice);
          this.state.set('ready');
        },
        error: (error: unknown) => this.fail(toLoadMessage(error), true),
      });
  }

  private buildForm(): void {
    this.attendees.clear();
    const registration = this.registration();
    const max = this.maxRows();

    if (registration) {
      for (const attendee of registration.attendees) this.pushRow(attendee.name, attendee.isGuest);
    } else {
      this.pushRow(this.residentName);
    }

    // Domi's count opens the rows the resident still has to fill.
    const wanted = Math.min(this.requestedPeople ?? 0, max);
    while (this.attendees.length < wanted) this.pushRow();
  }

  // ── The list ─────────────────────────────────────────────────────────────────

  addAttendee(): void {
    if (this.atMax()) return;
    this.pushRow();
    this.focusRow(this.attendees.length - 1);
  }

  removeAttendee(index: number): void {
    // At least one attendee: removing everyone is cancelling, which is Domi's.
    if (this.attendees.length > 1) this.attendees.removeAt(index);
  }

  /** "Siguiente" on the phone keyboard moves down the list instead of submitting half of it. */
  nextRow(event: Event, index: number): void {
    event.preventDefault();
    if (index + 1 < this.attendees.length) {
      this.focusRow(index + 1);
    } else {
      (event.target as HTMLElement).blur();
    }
  }

  attendeeInvalid(index: number): boolean {
    const control = this.attendees.at(index).controls.name;
    return control.invalid && (control.touched || this.submitted());
  }

  private pushRow(name = '', isGuest = false): void {
    this.attendees.push(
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

  private focusRow(index: number): void {
    afterNextRender(
      () => {
        const inputs = this.host.nativeElement.querySelectorAll<HTMLInputElement>('.attendee-name');
        inputs[index]?.focus();
      },
      { injector: this.injector },
    );
  }

  // ── Saving ───────────────────────────────────────────────────────────────────

  submit(): void {
    this.submitted.set(true);
    this.formError.set(null);
    this.attendees.markAllAsTouched();
    if (this.attendees.invalid || this.saving()) {
      if (this.attendees.invalid) this.focusFirstInvalid();
      return;
    }

    const event = this.event();
    if (!event) return;

    const attendees = this.attendees.getRawValue().map((a) => ({
      name: a.name.trim(),
      isGuest: this.showsGuestFlag() && a.isGuest,
    }));

    const registration = this.registration();
    const request: Observable<EventRegistrationDetail> = registration
      ? this.service
          .update(registration.id, { attendees })
          .pipe(switchMap(() => this.service.getRegistration(registration.id)))
      : this.service.create(event.id, { attendees });

    this.saving.set(true);
    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (saved) => {
        this.saved.set(saved);
        this.savedWasUpdate.set(!!registration);
        this.state.set('saved');
        window.scrollTo({ top: 0 });
      },
      error: (error: unknown) => {
        const failure = toRegistrationFailure(error);
        if (failure.staleEvent) {
          this.load(failure.message);
        } else {
          this.formError.set(failure.message);
        }
      },
    });
  }

  private focusFirstInvalid(): void {
    const index = this.attendees.controls.findIndex((group) => group.invalid);
    if (index >= 0) this.focusRow(index);
  }

  private fail(message: string, retryable: boolean): void {
    this.errorMessage.set(message);
    this.canRetry.set(retryable);
    this.state.set('error');
  }
}
