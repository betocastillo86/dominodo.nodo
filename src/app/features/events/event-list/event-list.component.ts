import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TablerIconComponent } from 'angular-tabler-icons';
import { debounceTime, distinctUntilChanged } from 'rxjs';
import { PermissionStore } from '../../../core/authz/permission.store';
import {
  DataTableComponent,
  TableColumn,
} from '../../../shared/ui/data-table/data-table.component';
import { PageHeaderComponent } from '../../../shared/ui/page-header/page-header.component';
import { toFromUtc, toToUtc } from '../../dashboard/data-access/date-range';
import { formatDateTime } from '../../announcements/shared/format-date';
import {
  eventTimingLabel,
  occupancyBadgeClass,
  occupancyLabel,
  registrationsOpen,
} from '../data-access/event-format';
import { EventFilters, EventListItem, EventTiming } from '../data-access/event.models';
import { EVENTS_CREATE } from '../data-access/event.permissions';
import { EventsService } from '../data-access/events.service';

/** A tri-state select (`''` = no filter) as the API's nullable boolean. */
const toBool = (value: string): boolean | null => (value === '' ? null : value === 'true');

/**
 * Events list. Server-side filters + paging via the shared DataTable. The
 * "Cupos" column reads `taken/capacity` (just `taken` without a capacity) and goes green → orange → red as the
 * event fills up (see `event-format.ts`).
 */
@Component({
  selector: 'app-event-list',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TablerIconComponent,
    PageHeaderComponent,
    DataTableComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './event-list.component.html',
})
export class EventListComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly permissions = inject(PermissionStore);
  readonly service = inject(EventsService);

  private page = 1;

  readonly canCreate = computed(
    () => !this.permissions.loaded() || this.permissions.has(EVENTS_CREATE),
  );

  readonly filters = new FormGroup({
    search: new FormControl('', { nonNullable: true }),
    timing: new FormControl<EventTiming | ''>('', { nonNullable: true }),
    enabled: new FormControl('', { nonNullable: true }),
    full: new FormControl('', { nonNullable: true }),
    hasPending: new FormControl('', { nonNullable: true }),
    from: new FormControl('', { nonNullable: true }),
    to: new FormControl('', { nonNullable: true }),
  });

  readonly timingOptions: readonly { value: EventTiming | ''; label: string }[] = [
    { value: '', label: 'Todas las fechas' },
    { value: 'Upcoming', label: 'Próximos' },
    { value: 'Ongoing', label: 'En curso' },
    { value: 'Past', label: 'Finalizados' },
  ];

  readonly columns = computed<readonly TableColumn<EventListItem>[]>(() => {
    const taken = this.service.taken();
    return [
      {
        header: 'Evento',
        value: (e) => e.name,
        link: (e) => ['/events', e.id],
        class: 'table-cell-wrap',
      },
      { header: 'Fecha', value: (e) => formatDateTime(e.startsAtUtc) },
      { header: 'Lugar', value: (e) => e.place, class: 'table-cell-wrap' },
      {
        header: 'Cupos',
        hint: 'Personas inscritas (pendientes y confirmadas) / cupos permitidos; sin límite, solo las inscritas. Verde: hay cupo · naranja: casi lleno · rojo: lleno.',
        value: (e) => occupancyLabel(e.capacity, taken[e.id] ?? null),
        badgeClass: (e) => occupancyBadgeClass(e.capacity, taken[e.id] ?? null),
        class: 'text-center',
      },
      {
        header: 'Inscripción',
        value: (e) => (registrationsOpen(e) ? 'Abierta' : 'Cerrada'),
        badgeClass: (e) => (registrationsOpen(e) ? 'badge bg-green-lt' : 'badge bg-secondary-lt'),
      },
      {
        header: 'Estado',
        value: (e) => (e.isEnabled ? eventTimingLabel(e) : 'Deshabilitado'),
        badgeClass: (e) => (e.isEnabled ? 'badge bg-blue-lt' : 'badge bg-yellow-lt'),
      },
    ];
  });

  readonly rowLink = (row: EventListItem): unknown[] => ['/events', row.id];
  readonly rowKey = (row: EventListItem): unknown => row.id;

  ngOnInit(): void {
    this.filters.controls.search.valueChanges
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.reloadFromFirstPage());

    const { timing, enabled, full, hasPending, from, to } = this.filters.controls;
    for (const control of [timing, enabled, full, hasPending, from, to] as FormControl<string>[]) {
      control.valueChanges
        .pipe(distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.reloadFromFirstPage());
    }

    this.reload();
  }

  onPageChange(page: number): void {
    this.page = page;
    this.reload();
  }

  clearFilters(): void {
    this.filters.reset();
  }

  private reloadFromFirstPage(): void {
    this.page = 1;
    this.reload();
  }

  private reload(): void {
    const v = this.filters.getRawValue();
    const filters: EventFilters = {
      search: v.search,
      from: v.from ? toFromUtc(v.from) : null,
      to: v.to ? toToUtc(v.to) : null,
      enabled: toBool(v.enabled),
      timing: v.timing || null,
      requiresConfirmation: null,
      requiresPayment: null,
      hasPendingRegistrations: toBool(v.hasPending),
      full: toBool(v.full),
      sortBy: 'StartsAt',
      direction: 'Desc',
    };
    this.service.load(filters, this.page);
  }
}
