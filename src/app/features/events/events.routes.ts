import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/guards/permission.guard';
import { EVENTS_CREATE, EVENTS_EDIT } from './data-access/event.permissions';

/** Events feature routes (lazy children of the shell). */
export const eventsRoutes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./event-list/event-list.component').then((m) => m.EventListComponent),
  },
  {
    path: 'new',
    canActivate: [permissionGuard(EVENTS_CREATE)],
    loadComponent: () =>
      import('./event-form/event-form.component').then((m) => m.EventFormComponent),
  },
  // A new event prefilled from `:id` — a create, so it needs events.create.
  {
    path: ':id/duplicate',
    canActivate: [permissionGuard(EVENTS_CREATE)],
    loadComponent: () =>
      import('./event-form/event-form.component').then((m) => m.EventFormComponent),
  },
  {
    path: ':id/edit',
    canActivate: [permissionGuard(EVENTS_EDIT)],
    loadComponent: () =>
      import('./event-form/event-form.component').then((m) => m.EventFormComponent),
  },
  {
    path: ':id',
    loadComponent: () =>
      import('./event-detail/event-detail.component').then((m) => m.EventDetailComponent),
  },
];
