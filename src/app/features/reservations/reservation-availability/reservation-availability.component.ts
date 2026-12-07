import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  OnInit,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, ParamMap } from '@angular/router';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { TablerIconComponent } from 'angular-tabler-icons';
import { finalize, forkJoin } from 'rxjs';
import { domiWhatsAppUrl } from '../../../core/handoff/domi-whatsapp';
import { toMessage } from '../../../core/http/problem-details';
import { NotificationService } from '../../../core/notifications/notification.service';
import { TenantStore } from '../../../core/tenant/tenant.store';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { RichTextPipe } from '../../../shared/ui/rich-text/rich-text.pipe';
import { SpinnerComponent } from '../../../shared/ui/spinner/spinner.component';
import { formatSchedule, parseSchedule } from '../../../shared/ui/schedule-editor/schedule.model';
import { slotsToScheduleValue } from '../../tenant-info/amenities/data-access/amenity-schedule';
import {
  paymentProofDeadlineNotice,
  paymentProofWindowNotice,
  paymentProofWindowText,
} from '../data-access/payment-proof-window';
import { ReservationAvailabilityService } from '../data-access/reservation-availability.service';
import { toBookingFailure } from '../data-access/reservation-errors';
import { wholeDayWindows } from '../data-access/whole-day-windows';
import {
  formatCurrencyCOP,
  formatInstant,
  formatInstantAsTimeOfDay,
  formatLongDate,
  formatSlotWindow,
  formatTimeOfDay,
} from '../data-access/reservation-format';
import {
  AmenityAvailability,
  AmenityAvailabilityDay,
  AmenityAvailabilitySlot,
  AmenityDetail,
  AmenityPhoto,
  BLOCKING_RESERVATION_STATUSES,
  MyReservation,
  RESIDENT_RESERVATION_STATUS_BADGE,
  RESIDENT_RESERVATION_STATUS_LABEL,
  ReservationDetailDto,
} from '../data-access/reservation-availability.models';
import { DayAvailability, MonthCalendarComponent } from '../month-calendar/month-calendar.component';
import { daysInMonth, MONTH_NAMES_ES, toIsoDate } from '../month-calendar/month-grid';
import { ReservationPaymentProofComponent } from '../reservation-payment-proof/reservation-payment-proof.component';
import { ReservationSuccessComponent } from '../reservation-success/reservation-success.component';

type ViewState = 'loading' | 'error' | 'gate' | 'ready' | 'booked';

/**
 * The day and window a Domi link may already carry, in the conjunto's LOCAL
 * terms — `?date=2027-02-15&time=15:00`, the same shape `dateLocal` and
 * `startsAtLocal` use. Matched as strings, never parsed into a `Date`: these
 * are wall-clock values with no offset, and reading them through the device's
 * timezone is how a 3 p.m. slot becomes someone else's 8 p.m.
 */
interface LinkPreselection {
  date: string;
  /** `HH:mm`, or null when the link named only a day. */
  time: string | null;
}

/** `yyyy-MM-dd`. */
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/**
 * `HH:mm`, with optional seconds and a tolerated single-digit hour. The date
 * comes from the API's own `DateOnly` and is unambiguous; the hour is the half
 * a chat writes loosely, so `9:00` is padded rather than thrown away.
 */
const TIME_OF_DAY_PATTERN = /^(\d{1,2}):(\d{2})(?::\d{2})?$/;

/**
 * Resident booking screen for a social area (ADR-0018). Reached only through a
 * redeemed handoff session (`handoffGuard` on the `/reservas` route) — every
 * call this screen makes runs as that session, never the portal's own.
 *
 * The amenity comes in via `?amenityId=` on the handoff link, a param the API
 * never carries (it only knows `/acceso?t=`, ADR-0017 §3) — Domi appends it
 * before sending the link, and `AccesoComponent` forwards it here verbatim.
 * `?date=` and `?time=` ride along the same way when the chat already settled
 * them: the screen then opens ON that day with that window selected, so the
 * resident's next tap is Reservar and not a calendar they already filled in
 * once, in words, with Domi.
 *
 * The whole flow lives here, on one screen: pick a day, pick one of that day's
 * free windows, confirm, and land on the booking's code. One window per
 * booking, always the area's minimum duration — that is the atomic bookable
 * unit the availability endpoint generates (ADR-0018 §3), so echoing a slot
 * back is the only shape the server is guaranteed to accept.
 */
@Component({
  selector: 'app-reservation-availability',
  standalone: true,
  imports: [
    TablerIconComponent,
    SpinnerComponent,
    EmptyStateComponent,
    MonthCalendarComponent,
    ReservationSuccessComponent,
    ReservationPaymentProofComponent,
    RichTextPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reservation-availability.component.html',
  styles: `
    /* Sized for a thumb: these are the booking's tap targets, and a Tabler
       badge is far below 44px. */
    .slot-chip {
      display: inline-flex;
      align-items: center;
      min-height: 2.75rem;
      font-size: 0.9375rem;
      white-space: nowrap;
      border: 1px solid transparent;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .slot-chip:not(:disabled):active {
      filter: brightness(0.94);
    }
    @media (hover: hover) {
      .slot-chip:not(:disabled):hover {
        filter: brightness(0.97);
      }
    }
    .book-btn {
      min-height: 2.75rem;
      touch-action: manipulation;
    }

    /* The resident's own booking for the day: an alert that is also the way
       into it, so it keeps the alert's look and gains a button's target. */
    .own-reservation {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      min-height: 2.75rem;
      text-align: left;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .own-reservation:active {
      filter: brightness(0.96);
    }
    @media (hover: hover) {
      .own-reservation:hover {
        filter: brightness(0.98);
      }
    }

    /* The cover is the gallery's trigger, so it is a button that is all image:
       there is no hover on a phone to hint that it opens, which is what the
       badge is for. */
    .amenity-cover {
      display: block;
      position: relative;
      width: 100%;
      padding: 0;
      border: 0;
      background: none;
      border-radius: var(--tblr-border-radius) var(--tblr-border-radius) 0 0;
      overflow: hidden;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .amenity-cover img {
      display: block;
      width: 100%;
      height: 180px;
      object-fit: cover;
    }
    .amenity-cover:active img {
      filter: brightness(0.9);
    }
    @media (hover: hover) {
      .amenity-cover:hover img {
        filter: brightness(0.92);
      }
    }
    .amenity-cover__badge {
      position: absolute;
      right: 0.5rem;
      bottom: 0.5rem;
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.25rem 0.5rem;
      border-radius: var(--tblr-border-radius);
      background-color: rgba(0, 0, 0, 0.6);
      color: #fff;
      font-size: 0.75rem;
      line-height: 1;
    }

    /* Gallery: dark stage, contained photo, overlaid arrows. Heights stay in
       vh so the strip of thumbnails still fits on a 360x640 screen. */
    .gallery-stage {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 40vh;
      background-color: #000;
      /* Vertical scroll stays the browser's; horizontal is the swipe. */
      touch-action: pan-y;
    }
    .gallery-image {
      max-width: 100%;
      max-height: 60vh;
      object-fit: contain;
    }
    .gallery-nav {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      z-index: 1;
      width: 2.75rem;
      height: 2.75rem;
      opacity: 0.85;
    }
    .gallery-nav--prev {
      left: 0.5rem;
    }
    .gallery-nav--next {
      right: 0.5rem;
    }
    .gallery-thumb {
      width: 3.25rem;
      height: 3.25rem;
      flex-shrink: 0;
      padding: 0;
      overflow: hidden;
      border: 2px solid transparent;
      border-radius: var(--tblr-border-radius);
      background: none;
      opacity: 0.55;
      touch-action: manipulation;
    }
    .gallery-thumb img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .gallery-thumb.active {
      opacity: 1;
      border-color: var(--tblr-primary);
    }
  `,
})
export class ReservationAvailabilityComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly reservations = inject(ReservationAvailabilityService);
  private readonly modal = inject(NgbModal);
  private readonly notifications = inject(NotificationService);
  readonly tenant = inject(TenantStore);

  readonly state = signal<ViewState>('loading');
  readonly errorMessage = signal<string | null>(null);

  readonly amenity = signal<AmenityDetail | null>(null);
  readonly availability = signal<AmenityAvailability | null>(null);
  readonly myReservations = signal<MyReservation[]>([]);

  private readonly now = new Date();
  readonly year = signal(this.now.getFullYear());
  readonly month = signal(this.now.getMonth() + 1);
  readonly selectedDate = signal<string | null>(null);
  readonly today = toIsoDate(this.now.getFullYear(), this.now.getMonth() + 1, this.now.getDate());

  // ── Booking ────────────────────────────────────────────────────────────────

  readonly selectedSlot = signal<AmenityAvailabilitySlot | null>(null);
  readonly attendees = signal(1);
  readonly booking = signal(false);
  readonly bookingError = signal<string | null>(null);
  readonly createdReservation = signal<MyReservation | null>(null);

  readonly whatsAppUrl = domiWhatsAppUrl();

  // ── An own booking, reopened ───────────────────────────────────────────────

  /**
   * The booking the resident tapped in the day panel, and its full detail.
   * Two shapes because only the detail carries `paymentProofs` — the summary
   * renders from the row that is already in hand, so the sheet has something on
   * screen while the detail is still in flight.
   */
  readonly ownReservation = signal<MyReservation | null>(null);
  readonly ownDetail = signal<ReservationDetailDto | null>(null);
  readonly ownDetailLoading = signal(false);
  readonly ownDetailError = signal<string | null>(null);

  readonly statusLabel = RESIDENT_RESERVATION_STATUS_LABEL;
  readonly statusBadge = RESIDENT_RESERVATION_STATUS_BADGE;

  /**
   * A booking takes proofs only while it blocks a slot (`Pending`/`Confirmed`)
   * — and only on an area that charges: a free area has no payment to prove,
   * so offering the upload there only invents a debt.
   */
  readonly ownAcceptsProofs = computed(() => {
    const reservation = this.ownReservation();
    return (
      !!this.amenity()?.policy.paymentRequired &&
      !!reservation &&
      BLOCKING_RESERVATION_STATUSES.includes(reservation.status)
    );
  });

  /**
   * Whether the sheet mentions comprobantes at all. A free area says nothing —
   * unless the booking already carries proofs, which happens when the area
   * stopped charging after the resident had already sent one: those stay
   * visible to whoever sent them, with no way to add more.
   */
  readonly ownShowsProofs = computed(
    () =>
      !!this.amenity()?.policy.paymentRequired ||
      (this.ownDetail()?.paymentProofs.length ?? 0) > 0,
  );

  /** The per-booking cap when the area sets one; otherwise the area's occupancy. */
  readonly maxAttendees = computed(() => {
    const amenity = this.amenity();
    return amenity ? (amenity.policy.maxAttendeesPerReservation ?? amenity.maxOccupancy) : 1;
  });

  readonly attendeesValid = computed(() => {
    const value = this.attendees();
    return Number.isInteger(value) && value >= 1 && value <= this.maxAttendees();
  });

  /**
   * What the resident has to know BEFORE confirming: whether the booking is
   * born `Confirmed` or `Pending` (ADR-0018 §2), and what it will cost them.
   * Finding either out afterwards is how a resident walks away believing a slot
   * is theirs when it is not — or owing an amount they never saw.
   *
   * The price is named here rather than left to the card beside the calendar:
   * this dialog is the last screen before the booking exists, and it is the one
   * a resident reads.
   */
  readonly bookingNotice = computed(() => {
    const amenity = this.amenity();
    if (!amenity) return null;

    const needsApproval = amenity.requiresApproval;
    const needsPayment = amenity.policy.paymentRequired;
    const price = amenity.policy.price;
    // An area may require payment without a price on file; then there is only
    // the obligation to state, and the amount comes from the administration.
    const cost =
      needsPayment && price ? `tiene un costo de ${formatCurrencyCOP(price)}` : 'requiere pago';

    if (needsApproval && needsPayment) {
      return `Esta área ${cost} y requiere aprobación de la administración, así que tu reserva quedará pendiente.`;
    }
    if (needsPayment) {
      return `Esta área ${cost}, así que tu reserva quedará pendiente hasta que la administración confirme el pago.`;
    }
    if (needsApproval) {
      return 'Esta área requiere aprobación de la administración, así que tu reserva quedará pendiente.';
    }
    return null;
  });

  /**
   * Everything the confirmation dialog warns about, as separate sentences: one
   * reads as a paragraph, several as a bullet list. Two conditions run together
   * in one block of text read as one long excuse and get skimmed — and these
   * are precisely the lines that must not be.
   */
  readonly confirmNotices = computed(() =>
    [this.bookingNotice(), this.proofNotice()].filter((notice): notice is string => !!notice),
  );

  /**
   * The area's comprobante plazo, in the three places it has to be said: as
   * reference on the area card, as a warning before confirming, and as a date
   * on a booking that is already waiting for it (`payment-proof-window.ts`).
   */
  readonly proofWindowText = computed(() => paymentProofWindowText(this.amenity()));

  readonly proofNotice = computed(() => paymentProofWindowNotice(this.amenity()));

  readonly ownProofDeadline = computed(() =>
    paymentProofDeadlineNotice(this.amenity(), this.ownReservation()),
  );

  /**
   * The notice the holder owes to cancel once the booking is CONFIRMED
   * (`ReservationRules.CheckCancellationWindow`): it stops being cancellable
   * this many days before it starts. `0` — and a policy written before the rule
   * existed, which reads back as null — means no window.
   */
  readonly cancelBeforeDays = computed(() => this.amenity()?.policy.cancelBeforeTotalDays ?? 0);

  readonly cancellationText = computed(() => {
    const days = this.cancelBeforeDays();
    if (days <= 0) return 'En cualquier momento';
    return days === 1 ? 'Hasta 1 día antes' : `Hasta ${days} días antes`;
  });

  /**
   * Said BEFORE confirming, not afterwards: with a paid area the window is the
   * difference between a booking the resident can still undo and one they
   * cannot. Nothing to warn about when there is no window.
   */
  readonly cancellationNotice = computed(() => {
    const days = this.cancelBeforeDays();
    if (days <= 0) return null;
    const notice = `${days} ${days === 1 ? 'día' : 'días'} antes del día reservado`;
    return `Una vez confirmada, solo podrás cancelarla hasta ${notice}.`;
  });

  readonly selectedDateLabel = computed(() => {
    const date = this.selectedDate();
    return date ? formatLongDate(date) : '';
  });

  readonly monthLabel = computed(() => `${MONTH_NAMES_ES[this.month() - 1]} ${this.year()}`);

  readonly canGoPrev = computed(
    () =>
      this.year() > this.now.getFullYear() ||
      (this.year() === this.now.getFullYear() && this.month() > this.now.getMonth() + 1),
  );

  /** The area's opening hours, rendered as the same sentence the admin schedule editor would show. */
  readonly scheduleText = computed(() => {
    const policy = this.amenity()?.policy;
    if (!policy) return null;
    const schedule = parseSchedule(slotsToScheduleValue(policy.openingHours));
    return schedule ? formatSchedule(schedule) : null;
  });

  // ── Photo gallery ──────────────────────────────────────────────────────────

  /**
   * The area's photos in the order the administrator arranged them: the API
   * carries `sortOrder` but does not promise the array comes sorted, and the
   * first one is the cover the card shows.
   */
  readonly photos = computed<AmenityPhoto[]>(() =>
    [...(this.amenity()?.photos ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
  );

  readonly viewerIndex = signal(0);

  readonly viewerPhoto = computed<AmenityPhoto | null>(
    () => this.photos()[this.viewerIndex()] ?? null,
  );

  readonly galleryLabel = computed(() => {
    const count = this.photos().length;
    return count > 1 ? `Ver las ${count} fotos del área` : 'Ver la foto del área';
  });

  /** Where the finger went down, to tell a swipe from a tap on the stage. */
  private touchStartX: number | null = null;

  // ── The gate in front of the calendar ──────────────────────────────────────

  /**
   * The resident's own bookings for THIS area that are still ahead of them:
   * pending or confirmed, and whose window has not finished yet. A booking from
   * last season is history, not a reason to stand between anybody and the
   * calendar — which is why the end of the window, and not just the status,
   * decides. Soonest first.
   */
  readonly activeReservations = computed<MyReservation[]>(() => {
    const amenityId = this.amenity()?.id;
    if (!amenityId) return [];

    const now = Date.now();
    return this.myReservations()
      .filter(
        (reservation) =>
          reservation.amenityId === amenityId &&
          BLOCKING_RESERVATION_STATUSES.includes(reservation.status) &&
          new Date(reservation.endsAtUtc).getTime() > now,
      )
      .sort((a, b) => new Date(a.startsAtUtc).getTime() - new Date(b.startsAtUtc).getTime());
  });

  private readonly ownReservationDates = computed(() => {
    const amenityId = this.amenity()?.id;
    const dates = new Set<string>();
    if (!amenityId) return dates;
    for (const reservation of this.myReservations()) {
      if (
        reservation.amenityId === amenityId &&
        BLOCKING_RESERVATION_STATUSES.includes(reservation.status)
      ) {
        dates.add(reservation.dateLocal);
      }
    }
    return dates;
  });

  readonly dayAvailability = computed<ReadonlyMap<string, DayAvailability>>(() => {
    const map = new Map<string, DayAvailability>();
    const availability = this.availability();
    if (!availability) return map;

    const ownDates = this.ownReservationDates();
    for (const day of availability.days) {
      map.set(day.date, {
        hasAvailability: day.slots.some((slot) => slot.isAvailable),
        hasOwnReservation: ownDates.has(day.date),
      });
    }
    return map;
  });

  private readonly selectedDay = computed<AmenityAvailabilityDay | null>(() => {
    const date = this.selectedDate();
    return this.availability()?.days.find((day) => day.date === date) ?? null;
  });

  readonly selectedDaySlots = computed<AmenityAvailabilitySlot[]>(
    () => this.selectedDay()?.slots ?? [],
  );

  /**
   * Non-null when the area takes one booking a day: the day's free time merged
   * into the full window(s) instead of hour-by-hour chips — whoever books first
   * takes the whole day, so the hour is not the resident's choice to make.
   */
  readonly wholeDayWindows = computed<AmenityAvailabilitySlot[] | null>(() => {
    const day = this.selectedDay();
    const policy = this.amenity()?.policy;
    return day && policy ? wholeDayWindows(day, policy) : null;
  });

  /** What the day panel offers: the whole-day window(s), or the area's slots. */
  readonly dayOptions = computed<AmenityAvailabilitySlot[]>(
    () => this.wholeDayWindows() ?? this.selectedDaySlots(),
  );

  readonly hasFreeSlots = computed(() => this.dayOptions().some((slot) => slot.isAvailable));

  /** Chips only when there is a choice to make; a lone whole-day window is just stated. */
  readonly showsSlotChips = computed(() => {
    const whole = this.wholeDayWindows();
    return !whole || whole.length > 1;
  });

  /**
   * The window the booking will be made for. A one-a-day area with a single
   * free window needs no tap to pick it — it is the only answer there is.
   */
  readonly chosenSlot = computed<AmenityAvailabilitySlot | null>(() => {
    const whole = this.wholeDayWindows();
    return this.selectedSlot() ?? (whole?.length === 1 ? whole[0] : null);
  });

  readonly selectedDayOwnReservations = computed<MyReservation[]>(() => {
    const date = this.selectedDate();
    const amenityId = this.amenity()?.id;
    if (!date || !amenityId) return [];
    return this.myReservations().filter(
      (reservation) =>
        reservation.dateLocal === date &&
        reservation.amenityId === amenityId &&
        BLOCKING_RESERVATION_STATUSES.includes(reservation.status),
    );
  });

  /**
   * Said when the link's window is gone. A resident who was told "te aparto las
   * 3" and lands on a day where 3 is grey deserves the reason, not a silent
   * calendar — and the honest answer is that somebody got there first.
   */
  readonly takenSlotNotice = signal<string | null>(null);

  private amenityId: string | null = null;

  /** The link's day/window, consumed once the first availability answer lands. */
  private preselection: LinkPreselection | null = null;

  /** Set once the resident has asked for the calendar; the gate never returns after that. */
  private calendarOpened = false;

  private readonly dayPanel = viewChild<ElementRef<HTMLElement>>('dayPanel');
  private readonly bookAction = viewChild<ElementRef<HTMLElement>>('bookAction');

  /**
   * Held so the component closes the confirmation itself. The template
   * context's `$implicit` is the NgbActiveModal, so handing `modal.close` to a
   * handler would strip its `this` — keep the ref here instead.
   */
  private confirmModal: NgbModalRef | null = null;

  constructor() {
    // The screen follows the resident down the flow, because each step renders
    // BELOW the one that triggered it: on a phone the day's windows sit under a
    // full-height calendar, and a tap whose result is off-screen reads as broken.
    effect(() => {
      const panel = this.dayPanel();
      if (panel && this.selectedDate()) {
        this.reveal(panel.nativeElement);
      }
    });

    // Same problem one step later, and worse the more windows the day has: the
    // Reservar button is born under a list that can be taller than the screen.
    effect(() => {
      const action = this.bookAction();
      if (action && this.selectedSlot()) {
        this.reveal(action.nativeElement);
      }
    });
  }

  /**
   * Brings an element into view, and leaves the page alone when it already is.
   *
   * Not `scrollIntoView({ block: 'nearest' })`: that stops as soon as the
   * nearest EDGE is visible, so a button one pixel below the fold — or a long
   * list of windows — stays half-hidden, which is exactly the case this screen
   * hits on a phone. The 16px margin keeps something sitting flush against a
   * browser toolbar from counting as visible.
   */
  private reveal(element: HTMLElement): void {
    const rect = element.getBoundingClientRect();
    const viewport = window.innerHeight || document.documentElement.clientHeight;
    if (rect.top >= 0 && rect.bottom <= viewport - 16) {
      return;
    }
    // Centred where it fits; anchored to its top where it cannot, so a tall
    // panel shows its heading and first rows instead of its bottom edge.
    element.scrollIntoView({
      behavior: 'smooth',
      block: rect.height > viewport ? 'start' : 'center',
    });
  }

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.amenityId = params.get('amenityId');
    if (!this.amenityId) {
      this.fail('No se especificó un área social. Vuelve a intentarlo desde el enlace que te compartieron.');
      return;
    }

    // Before the first load, never after: the month it moves to is the range
    // the availability request asks for, so the resident never watches the
    // current month paint and then jump.
    this.readPreselection(params);
    this.loadAmenity(this.amenityId);
  }

  /**
   * Reads `?date=`/`?time=` off the link and points the calendar at that month.
   *
   * A malformed value is ignored rather than failing the screen: the link is
   * written by Domi, and a resident who reached a valid handoff ticket must
   * still be able to book, with or without a usable hint. A day already past is
   * ignored for the same reason — the calendar could not select it anyway.
   */
  private readPreselection(params: ParamMap): void {
    const date = params.get('date');
    if (!date || !ISO_DATE_PATTERN.test(date) || date < this.today) {
      return;
    }

    this.preselection = { date, time: this.parseTime(params.get('time')) };
    const [year, month] = date.split('-').map(Number);
    this.year.set(year);
    this.month.set(month);
  }

  /** `"9:00"` / `"09:00:00"` → `"09:00"`, the shape a slot's `startsAtLocal` trims to. */
  private parseTime(raw: string | null): string | null {
    const match = raw?.match(TIME_OF_DAY_PATTERN);
    if (!match) return null;

    const [, hours, minutes] = match;
    return `${hours.padStart(2, '0')}:${minutes}`;
  }

  /**
   * Applies the link's day — and its window, when that window is still free —
   * once the availability for the month is in, then forgets it: from there on
   * the resident navigates like any other visit.
   *
   * A taken window is deliberately NOT selected. Selecting it would send the
   * resident into a confirmation the server is going to refuse (ADR-0018 §8:
   * availability is a snapshot, the booking ladder is the authority), so the
   * day opens with the window greyed out and the notice says why.
   */
  private applyPreselection(): void {
    const preselection = this.preselection;
    if (!preselection) return;
    this.preselection = null;

    const day = this.availability()?.days.find((d) => d.date === preselection.date);
    if (!day) return;

    this.selectedDate.set(preselection.date);
    // A one-a-day area is booked by the day: the link's hour picks nothing.
    if (!preselection.time || this.wholeDayWindows()) return;

    const slot = day.slots.find((s) => s.startsAtLocal.slice(0, 5) === preselection.time);
    if (!slot) {
      // The link named an hour this area does not open a window at — nothing
      // to explain, the day's real windows are right there to choose from.
      return;
    }

    if (slot.isAvailable) {
      this.selectedSlot.set(slot);
    } else {
      this.takenSlotNotice.set(formatTimeOfDay(slot.startsAtLocal));
    }
  }

  /**
   * Leaves the gate for the calendar. One-way for this visit — the gate holds
   * nothing the day panel does not also reach — and remembered, so a month
   * change (which reloads, and with it the resident's bookings) does not drop
   * them back in front of it.
   */
  startNewReservation(): void {
    this.calendarOpened = true;
    this.state.set('ready');
  }

  prevMonth(): void {
    if (this.canGoPrev()) {
      this.shiftMonth(-1);
    }
  }

  nextMonth(): void {
    this.shiftMonth(1);
  }

  selectDay(date: string): void {
    this.takenSlotNotice.set(null);
    this.selectedDate.set(this.selectedDate() === date ? null : date);
    this.selectedSlot.set(null);
  }

  selectSlot(slot: AmenityAvailabilitySlot): void {
    if (!slot.isAvailable) return;
    this.takenSlotNotice.set(null);
    const current = this.selectedSlot();
    this.selectedSlot.set(current?.startsAtUtc === slot.startsAtUtc ? null : slot);
  }

  /** Opens the photos full size; the arrows and the swipe move through the rest. */
  openGallery(tpl: TemplateRef<unknown>): void {
    if (!this.photos().length) return;
    this.viewerIndex.set(0);
    const ref = this.modal.open(tpl, { size: 'lg', centered: true });

    // Esc is ng-bootstrap's; the arrows are ours, for the desk. The listener
    // lives only as long as the modal does.
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') this.galleryNext();
      else if (event.key === 'ArrowLeft') this.galleryPrev();
    };
    document.addEventListener('keydown', onKeydown);
    ref.hidden.subscribe(() => document.removeEventListener('keydown', onKeydown));
  }

  galleryNext(): void {
    const count = this.photos().length;
    if (count > 1) this.viewerIndex.update((i) => (i + 1) % count);
  }

  galleryPrev(): void {
    const count = this.photos().length;
    if (count > 1) this.viewerIndex.update((i) => (i - 1 + count) % count);
  }

  galleryGoTo(index: number): void {
    this.viewerIndex.set(index);
  }

  onGalleryTouchStart(event: TouchEvent): void {
    this.touchStartX = event.changedTouches[0]?.clientX ?? null;
  }

  /**
   * A horizontal drag of at least 40px turns the photo. Below that it is a tap
   * or the start of a vertical scroll, and turning the photo on either is how a
   * gallery feels like it is fighting the thumb.
   */
  onGalleryTouchEnd(event: TouchEvent): void {
    const start = this.touchStartX;
    this.touchStartX = null;
    const end = event.changedTouches[0]?.clientX;
    if (start === null || end === undefined) return;

    const dx = end - start;
    if (Math.abs(dx) < 40) return;
    if (dx < 0) this.galleryNext();
    else this.galleryPrev();
  }

  /**
   * Opens one of the resident's own bookings for this day. The sheet exists for
   * one errand — the comprobante — which is why it is reachable from the
   * calendar at all: a resident who booked yesterday has no other way back to
   * the booking, since the success screen lives only for the session that
   * created it.
   */
  openOwnReservation(reservation: MyReservation, tpl: TemplateRef<unknown>): void {
    this.ownReservation.set(reservation);
    this.ownDetail.set(null);
    this.ownDetailError.set(null);
    // Scrollable: the summary, the proof and its buttons outgrow a 360x640
    // screen, and a modal that cannot scroll hides its own actions.
    this.modal.open(tpl, { centered: true, scrollable: true });
    this.loadOwnReservation(reservation.id);
  }

  retryOwnReservation(): void {
    const reservation = this.ownReservation();
    if (reservation) {
      this.loadOwnReservation(reservation.id);
    }
  }

  formatInstant(iso: string): string {
    return formatInstant(iso);
  }

  /** The booked window in the conjunto's clock, in the calendar's own style. */
  ownTimeLabel(reservation: MyReservation): string {
    return `${formatInstantAsTimeOfDay(reservation.startsAtUtc)} – ${formatInstantAsTimeOfDay(reservation.endsAtUtc)}`;
  }

  private loadOwnReservation(reservationId: string): void {
    this.ownDetailLoading.set(true);
    this.ownDetailError.set(null);

    this.reservations
      .getReservation(reservationId)
      .pipe(finalize(() => this.ownDetailLoading.set(false)))
      .subscribe({
        next: (detail) => this.ownDetail.set(detail),
        error: (error: unknown) =>
          this.ownDetailError.set(
            error instanceof HttpErrorResponse
              ? toMessage(error)
              : 'No pudimos cargar tu reserva. Verifica tu conexión e intenta de nuevo.',
          ),
      });
  }

  isSelected(slot: AmenityAvailabilitySlot): boolean {
    return this.selectedSlot()?.startsAtUtc === slot.startsAtUtc;
  }

  openConfirm(tpl: TemplateRef<unknown>): void {
    if (!this.chosenSlot()) return;
    this.bookingError.set(null);
    this.attendees.set(1);
    // Scrollable as well as centered: on a 360×640 screen the details, the
    // attendee field and the pending-booking notice together can outgrow the
    // viewport, and a modal that cannot scroll hides its own confirm button.
    this.confirmModal = this.modal.open(tpl, { centered: true, scrollable: true });
    this.confirmModal.result.then(
      () => (this.confirmModal = null),
      () => (this.confirmModal = null),
    );
  }

  setAttendees(event: Event): void {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    this.attendees.set(Number.isNaN(value) ? 0 : Math.trunc(value));
  }

  confirmBooking(): void {
    const amenityId = this.amenityId;
    const slot = this.chosenSlot();
    if (!amenityId || !slot || !this.attendeesValid() || this.booking()) return;

    this.booking.set(true);
    this.bookingError.set(null);

    this.reservations
      .create({
        amenityId,
        startsAtUtc: slot.startsAtUtc,
        endsAtUtc: slot.endsAtUtc,
        attendees: this.attendees(),
      })
      .pipe(finalize(() => this.booking.set(false)))
      .subscribe({
        next: (reservation) => {
          this.createdReservation.set(reservation);
          this.closeConfirm();
          this.state.set('booked');
        },
        error: (error: unknown) => this.onBookingError(error),
      });
  }

  retry(): void {
    if (this.amenityId) {
      this.loadAmenity(this.amenityId);
    }
  }

  formatTime(time: string): string {
    return formatTimeOfDay(time);
  }

  formatSlot(slot: AmenityAvailabilitySlot): string {
    return formatSlotWindow(slot, this.selectedDate());
  }

  formatDate(isoDate: string): string {
    return formatLongDate(isoDate);
  }

  formatPrice(amount: number): string {
    return formatCurrencyCOP(amount);
  }

  /**
   * A rejected booking is either the resident's own situation — which they read
   * inside the dialog and can act on — or proof that the calendar on screen is
   * already stale, and then the dialog has to get out of the way so they can
   * see the corrected calendar underneath (ADR-0018 §8: a free-looking slot can
   * still be refused).
   */
  private onBookingError(error: unknown): void {
    const failure = toBookingFailure(error);

    if (!failure.staleAvailability) {
      this.bookingError.set(failure.message);
      return;
    }

    this.closeConfirm();
    this.notifications.error(failure.message);
    this.selectedSlot.set(null);
    if (this.amenityId) {
      this.loadAvailabilityAndReservations(this.amenityId);
    }
  }

  private closeConfirm(): void {
    this.confirmModal?.close();
    this.confirmModal = null;
  }

  private shiftMonth(delta: number): void {
    const next = new Date(this.year(), this.month() - 1 + delta, 1);
    this.year.set(next.getFullYear());
    this.month.set(next.getMonth() + 1);
    this.takenSlotNotice.set(null);
    this.selectedDate.set(null);
    this.selectedSlot.set(null);
    if (this.amenityId) {
      this.loadAvailabilityAndReservations(this.amenityId);
    }
  }

  private loadAmenity(amenityId: string): void {
    this.state.set('loading');
    this.reservations.getAmenity(amenityId).subscribe({
      next: (amenity) => {
        this.amenity.set(amenity);
        this.loadAvailabilityAndReservations(amenityId);
      },
      error: (error: unknown) => this.onError(error, 'No encontramos esta área social.'),
    });
  }

  private loadAvailabilityAndReservations(amenityId: string): void {
    const { from, to } = this.monthRange();
    forkJoin({
      availability: this.reservations.getAvailability(amenityId, from, to),
      mine: this.reservations.getMyReservations(),
    }).subscribe({
      next: ({ availability, mine }) => {
        this.availability.set(availability);
        this.myReservations.set(mine.items);
        this.state.set(this.showsGate() ? 'gate' : 'ready');
        // Applied even behind the gate: the link's day and window are then
        // already chosen when the resident taps through to the calendar.
        this.applyPreselection();
      },
      error: (error: unknown) =>
        this.onError(error, 'Esta área no está disponible para reservar en este momento.'),
    });
  }

  /** Read right after a load settles: the bookings are in, the resident has not opted out. */
  private showsGate(): boolean {
    return !this.calendarOpened && this.activeReservations().length > 0;
  }

  private monthRange(): { from: string; to: string } {
    const year = this.year();
    const month = this.month();
    return { from: toIsoDate(year, month, 1), to: toIsoDate(year, month, daysInMonth(year, month)) };
  }

  private onError(error: unknown, notFoundMessage: string): void {
    if (error instanceof HttpErrorResponse) {
      // Missing area, another conjunto's area, or one Out of Service all answer
      // 404 here (ADR-0018 §8 keeps this read's known inconsistency with the
      // rest of the module, which answers 403 inside the conjunto).
      this.fail(error.status === 404 ? notFoundMessage : toMessage(error));
      return;
    }
    this.fail('No pudimos cargar la información. Verifica tu conexión e intenta de nuevo.');
  }

  private fail(message: string): void {
    this.closeConfirm();
    this.errorMessage.set(message);
    this.state.set('error');
  }
}
