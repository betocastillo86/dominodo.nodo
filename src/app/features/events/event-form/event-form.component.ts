import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TablerIconComponent } from 'angular-tabler-icons';
import { finalize, Observable } from 'rxjs';
import { errorCode, toMessage, translateFieldError } from '../../../core/http/problem-details';
import { NotificationService } from '../../../core/notifications/notification.service';
import { RichTextEditorComponent } from '../../../shared/ui/rich-text-editor/rich-text-editor.component';
import { SpinnerComponent } from '../../../shared/ui/spinner/spinner.component';
import { PageHeaderComponent } from '../../../shared/ui/page-header/page-header.component';
import {
  fromDatetimeLocal,
  toDatetimeLocal,
} from '../../announcements/shared/format-date';
import { hasVisibleText } from '../data-access/event-format';
import {
  CreateEventRequest,
  EVENT_DESCRIPTION_MAX_LENGTH,
  EVENT_IMAGE_CONTENT_TYPES,
  EVENT_IMAGE_MAX_BYTES,
  EVENT_MAX_DURATION_HOURS,
  EVENT_MIN_DURATION_HOURS,
  EVENT_NAME_MAX_LENGTH,
  EVENT_PLACE_MAX_LENGTH,
  EVENT_RULES_MAX_LENGTH,
  EventDetail,
  EventRequest,
} from '../data-access/event.models';
import { EventImageUploadError, EventsService } from '../data-access/events.service';

type FormMode = 'create' | 'edit' | 'duplicate';

/** Which control a domain error code points at, so it shows under that field. */
const CODE_TO_CONTROL: Record<string, string> = {
  'CommunityEvent.NameRequired': 'name',
  'CommunityEvent.NameTooLong': 'name',
  'CommunityEvent.DescriptionRequired': 'description',
  'CommunityEvent.PlaceRequired': 'place',
  'CommunityEvent.StartRequired': 'startsAt',
  'CommunityEvent.CapacityInvalid': 'capacity',
  'CommunityEvent.CapacityBelowRegistered': 'capacity',
  'CommunityEvent.MaxPeoplePerApartmentInvalid': 'maxPeoplePerApartment',
  'CommunityEvent.MaxPeoplePerApartmentBelowRegistered': 'maxPeoplePerApartment',
  'CommunityEvent.PriceInvalid': 'residentPrice',
  'CommunityEvent.PriceRequired': 'residentPrice',
  'CommunityEvent.RegistrationClosesAfterStart': 'registrationClosesAt',
};

/** `registrationClosesAt` (when set) may not be after `startsAt` — mirrors the aggregate. */
function closesBeforeStartValidator(group: AbstractControl): ValidationErrors | null {
  const start = fromDatetimeLocal(group.get('startsAt')?.value);
  const closes = fromDatetimeLocal(group.get('registrationClosesAt')?.value);
  return start && closes && closes > start ? { closesAfterStart: true } : null;
}

/** The rich-text description must carry visible text — an empty editor emits `<p></p>`. */
function visibleTextValidator(control: AbstractControl): ValidationErrors | null {
  return hasVisibleText(control.value) ? null : { required: true };
}

/**
 * Create/edit form for a community event (ADR-0035) — one component for every
 * mode. The enabled state is NOT part of an edit (it has its own endpoints,
 * driven from the detail); on create it picks "publicar" vs "borrador".
 *
 * `duplicate` (`/events/:id/duplicate`) is a create prefilled from another
 * event: every field is copied, dates included, for the administrator to
 * change before saving. Its image is copied into a new blob rather than
 * sharing the key — see `EventsService.copyImage`.
 *
 * Business rule mirrored from the API: paying implies confirming
 * (`RequiresPayment ⇒ RequiresConfirmation`), so ticking payment ticks and locks
 * "requiere confirmación", and both prices become required.
 *
 * The image is uploaded as it is picked (straight to Blob); only its key rides
 * along on save, like the amenity photos and the branding logo.
 */
@Component({
  selector: 'app-event-form',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TablerIconComponent,
    PageHeaderComponent,
    SpinnerComponent,
    RichTextEditorComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './event-form.component.html',
})
export class EventFormComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(EventsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  protected id = '';
  protected mode: FormMode = 'create';

  readonly loadingDetail = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly submitted = signal(false);

  readonly imageKey = signal<string | null>(null);
  readonly imageUrl = signal<string | null>(null);
  readonly uploadingImage = signal(false);
  readonly imageError = signal<string | null>(null);

  readonly nameMaxLength = EVENT_NAME_MAX_LENGTH;
  readonly placeMaxLength = EVENT_PLACE_MAX_LENGTH;
  readonly descriptionMaxLength = EVENT_DESCRIPTION_MAX_LENGTH;
  readonly rulesMaxLength = EVENT_RULES_MAX_LENGTH;
  readonly minDuration = EVENT_MIN_DURATION_HOURS;
  readonly maxDuration = EVENT_MAX_DURATION_HOURS;
  readonly imageAccept = EVENT_IMAGE_CONTENT_TYPES.join(',');
  readonly imageMaxLabel = `${EVENT_IMAGE_MAX_BYTES / (1024 * 1024)} MB`;

  readonly isEdit = computed(() => this.mode === 'edit');
  readonly isDuplicate = computed(() => this.mode === 'duplicate');
  /** Name of the event being duplicated, for the notice on top of the form. */
  readonly sourceName = signal<string | null>(null);

  readonly form = this.fb.group(
    {
      name: this.fb.nonNullable.control('', [
        Validators.required,
        Validators.maxLength(EVENT_NAME_MAX_LENGTH),
        Validators.pattern(/\S/),
      ]),
      place: this.fb.nonNullable.control('', [
        Validators.required,
        Validators.maxLength(EVENT_PLACE_MAX_LENGTH),
        Validators.pattern(/\S/),
      ]),
      startsAt: this.fb.nonNullable.control('', [Validators.required]),
      durationHours: this.fb.nonNullable.control(2, [
        Validators.required,
        Validators.min(EVENT_MIN_DURATION_HOURS),
        Validators.max(EVENT_MAX_DURATION_HOURS),
        Validators.pattern(/^\d+$/),
      ]),
      description: this.fb.nonNullable.control('', [
        visibleTextValidator,
        Validators.maxLength(EVENT_DESCRIPTION_MAX_LENGTH),
      ]),
      rules: this.fb.nonNullable.control('', [Validators.maxLength(EVENT_RULES_MAX_LENGTH)]),
      requiresConfirmation: this.fb.nonNullable.control(false),
      requiresPayment: this.fb.nonNullable.control(false),
      residentPrice: this.fb.control<number | null>(null, [Validators.min(0)]),
      guestPrice: this.fb.control<number | null>(null, [Validators.min(0)]),
      capacity: this.fb.control<number | null>(null, [Validators.min(1), Validators.pattern(/^\d+$/)]),
      maxPeoplePerApartment: this.fb.control<number | null>(null, [
        Validators.min(1),
        Validators.pattern(/^\d+$/),
      ]),
      registrationClosesAt: this.fb.nonNullable.control(''),
      enabled: this.fb.nonNullable.control(true),
    },
    { validators: closesBeforeStartValidator },
  );

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('id') ?? '';
    const duplicating = this.route.snapshot.url.some((segment) => segment.path === 'duplicate');
    this.mode = !this.id ? 'create' : duplicating ? 'duplicate' : 'edit';

    this.form.controls.requiresPayment.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((paid) => this.applyPaymentRules(paid));

    if (this.mode !== 'create') this.fetch();
  }

  /** Payment ⇒ confirmation (locked on), and both prices become mandatory. */
  private applyPaymentRules(paid: boolean): void {
    const { requiresConfirmation, residentPrice, guestPrice } = this.form.controls;
    if (paid) {
      requiresConfirmation.setValue(true);
      requiresConfirmation.disable({ emitEvent: false });
      residentPrice.addValidators(Validators.required);
      guestPrice.addValidators(Validators.required);
    } else {
      requiresConfirmation.enable({ emitEvent: false });
      residentPrice.removeValidators(Validators.required);
      guestPrice.removeValidators(Validators.required);
    }
    residentPrice.updateValueAndValidity({ emitEvent: false });
    guestPrice.updateValueAndValidity({ emitEvent: false });
  }

  onImagePicked(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.imageError.set(null);
    if (!EVENT_IMAGE_CONTENT_TYPES.includes(file.type)) {
      this.imageError.set('Solo puedes subir imágenes PNG, JPG o WebP.');
      return;
    }
    if (file.size > EVENT_IMAGE_MAX_BYTES) {
      this.imageError.set(`La imagen supera ${this.imageMaxLabel}. Intenta con una más liviana.`);
      return;
    }

    this.uploadingImage.set(true);
    this.service
      .uploadImage(file)
      .pipe(finalize(() => this.uploadingImage.set(false)))
      .subscribe({
        next: (ticket) => {
          this.imageKey.set(ticket.key);
          this.imageUrl.set(ticket.url);
        },
        error: (error: unknown) =>
          this.imageError.set(
            error instanceof EventImageUploadError
              ? 'No se pudo subir la imagen. Inténtalo de nuevo.'
              : toMessage(error as HttpErrorResponse),
          ),
      });
  }

  removeImage(): void {
    this.imageKey.set(null);
    this.imageUrl.set(null);
    this.imageError.set(null);
  }

  submit(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    this.formError.set(null);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.uploadingImage()) return;

    const raw = this.form.getRawValue();
    const body: EventRequest = {
      name: raw.name.trim(),
      description: raw.description,
      rules: hasVisibleText(raw.rules) ? raw.rules : null,
      place: raw.place.trim(),
      startsAtUtc: fromDatetimeLocal(raw.startsAt)!,
      durationHours: raw.durationHours,
      requiresConfirmation: raw.requiresPayment || raw.requiresConfirmation,
      requiresPayment: raw.requiresPayment,
      residentPrice: raw.requiresPayment ? raw.residentPrice : null,
      guestPrice: raw.requiresPayment ? raw.guestPrice : null,
      capacity: raw.capacity,
      maxPeoplePerApartment: raw.maxPeoplePerApartment,
      registrationClosesAtUtc: fromDatetimeLocal(raw.registrationClosesAt),
      imageKey: this.imageKey(),
    };

    this.saving.set(true);
    const request: Observable<unknown> =
      this.mode === 'edit'
        ? this.service.update(this.id, body)
        : this.service.create({ ...body, enabled: raw.enabled } satisfies CreateEventRequest);

    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (result) => {
        this.notifications.success(this.mode === 'edit' ? 'Evento actualizado.' : 'Evento creado.');
        const target = this.mode === 'edit' ? this.id : (result as EventDetail).id;
        void this.router.navigate(['/events', target]);
      },
      error: (error: HttpErrorResponse) => this.onSaveError(error),
    });
  }

  invalid(name: string): boolean {
    const control = this.form.get(name);
    return !!control && control.invalid && (control.touched || this.submitted());
  }

  private onSaveError(error: HttpErrorResponse): void {
    const target = CODE_TO_CONTROL[errorCode(error)];
    if (target) {
      this.form.get(target)?.setErrors({ server: toMessage(error) });
      this.form.get(target)?.markAsTouched();
      return;
    }

    const fieldErrors = error.error?.errors as { property: string; message: string }[] | undefined;
    if (error.status === 400 && fieldErrors?.length) {
      let unmatched = false;
      for (const fieldError of fieldErrors) {
        const name = fieldError.property.charAt(0).toLowerCase() + fieldError.property.slice(1);
        const control = this.form.get(name === 'startsAtUtc' ? 'startsAt' : name);
        if (control) {
          control.setErrors({ server: translateFieldError(fieldError) });
          control.markAsTouched();
        } else {
          unmatched = true;
        }
      }
      if (!unmatched) return;
    }
    this.formError.set(toMessage(error));
  }

  private fetch(): void {
    this.loadingDetail.set(true);
    this.loadError.set(null);
    this.service
      .getById(this.id)
      .pipe(finalize(() => this.loadingDetail.set(false)))
      .subscribe({
        next: (event) => this.patch(event),
        error: (error: HttpErrorResponse) => this.loadError.set(toMessage(error)),
      });
  }

  private patch(event: EventDetail): void {
    this.form.patchValue({
      name: event.name,
      place: event.place,
      startsAt: toDatetimeLocal(event.startsAtUtc),
      durationHours: event.durationHours,
      description: event.description,
      rules: event.rules ?? '',
      requiresConfirmation: event.requiresConfirmation,
      requiresPayment: event.requiresPayment,
      residentPrice: event.residentPrice,
      guestPrice: event.guestPrice,
      capacity: event.capacity,
      maxPeoplePerApartment: event.maxPeoplePerApartment,
      registrationClosesAt: toDatetimeLocal(event.registrationClosesAtUtc),
    });
    this.applyPaymentRules(event.requiresPayment);

    if (this.mode === 'duplicate') {
      this.sourceName.set(event.name);
      if (event.imageUrl) this.copyImage(event.imageUrl);
      return;
    }
    this.imageKey.set(event.imageKey);
    this.imageUrl.set(event.imageUrl);
  }

  /** Same spinner and save block as a picked image; a failure only asks for the image again. */
  private copyImage(imageUrl: string): void {
    this.uploadingImage.set(true);
    this.service
      .copyImage(imageUrl)
      .pipe(finalize(() => this.uploadingImage.set(false)))
      .subscribe({
        next: (ticket) => {
          this.imageKey.set(ticket.key);
          this.imageUrl.set(ticket.url);
        },
        error: () =>
          this.imageError.set('No pudimos copiar la imagen del evento original. Súbela de nuevo si la necesitas.'),
      });
  }
}
