import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TablerIconComponent } from 'angular-tabler-icons';
import { PermissionStore } from '../../core/authz/permission.store';
import { TenantStore } from '../../core/tenant/tenant.store';

/**
 * A single top-level navigation entry. A nav item renders only when BOTH its
 * `permission` is granted (PermissionStore) AND its `feature` is enabled
 * (TenantStore). Either gate may be omitted to skip that check.
 */
export interface NavItem {
  label: string;
  path: string;
  icon: string;
  /** Permission code required to see this item (PermissionStore.has). */
  permission?: string;
  /** Tenant feature key required to see this item (TenantStore.hasFeature). */
  feature?: string;
}

/**
 * Tabler horizontal navigation menu. Ships EMPTY — no feature modules exist yet.
 * When the first module lands, add its entry to `navItems` below, e.g.:
 *
 *   { label: 'PQRS', path: '/requests', icon: 'list-details',
 *     permission: 'requests.view', feature: 'Requests' },
 *
 * and register `IconListDetails` in app.config.ts. The template renders nothing
 * gracefully while the list is empty.
 */
@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, TablerIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'navbar-expand-md',
  },
  templateUrl: './navbar.component.html',
})
export class NavbarComponent {
  private readonly permissions = inject(PermissionStore);
  private readonly tenant = inject(TenantStore);

  private readonly navItems = signal<readonly NavItem[]>([
    // Same permission as "Mi Conjunto": `tenant.info` is what gates
    // `GET /requests/report`, so it is also what decides whether the panel
    // is reachable at all. No FeatureKey applies.
    {
      label: 'Panel',
      path: '/dashboard',
      icon: 'dashboard',
      permission: 'tenant.info',
    },
    {
      label: 'PQRS',
      path: '/requests',
      icon: 'list-details',
      permission: 'requests.view',
      feature: 'Requests',
    },
    {
      label: 'Reservas',
      path: '/reservations',
      icon: 'calendar-event',
      permission: 'reservations.view',
      feature: 'Amenities',
    },
    {
      label: 'Anuncios',
      path: '/announcements',
      icon: 'speakerphone',
      permission: 'announcements.view',
      feature: 'Announcements',
    },
    {
      label: 'Eventos',
      path: '/events',
      icon: 'confetti',
      permission: 'events.view',
      feature: 'Events',
    },
    {
      label: 'Visitantes',
      path: '/visits',
      icon: 'user-check',
      permission: 'visits.view',
      feature: 'Visits',
    },
    // No FeatureKey.Apartments exists server-side (the enum only has Requests,
    // Deliveries, Visits, Announcements, WhatsApp), so this item is gated by
    // permission alone.
    {
      label: 'Apartamentos',
      path: '/apartments',
      icon: 'building',
      permission: 'apartments.view',
    },
    // `tenant.info` is a single permission covering both read and write of the
    // conjunto's own contact info; no FeatureKey gates it. "Base de
    // conocimiento" and "Áreas sociales" are tabs of this page, not top-level
    // entries — see `MI_CONJUNTO_NAV_TABS`.
    {
      label: 'Mi Conjunto',
      path: '/tenant-info',
      icon: 'building-community',
      permission: 'tenant.info',
    },
  ]);

  /** Items the current user + tenant are allowed to see. */
  readonly visibleItems = computed(() =>
    this.navItems().filter(
      (item) =>
        (!item.permission || this.permissions.has(item.permission)) &&
        (!item.feature || this.tenant.hasFeature(item.feature)),
    ),
  );
}
