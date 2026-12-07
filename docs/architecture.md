# Dominodo Nodo — Architecture

> **Nodo** is the **per-tenant administration portal**: an Angular SPA that lets the administrators of a
> single residential complex (*conjunto residencial*) manage their community. It consumes the
> `dominodo.api` REST API **scoped to exactly one tenant**, resolved from the **domain** the user
> connects from.
>
> This is a high-level guide to how the portal is built and how to extend it. It captures the shape and
> the conventions, not every field and method — read the code for specifics. Keep it current as the
> portal grows. It is deliberately modeled on `dominodo.admin`'s architecture doc; the two portals share
> a stack and most conventions, and the **key difference is multi-tenancy** (see §4).

---

## 1. Purpose and scope

`dominodo.nodo` is the **tenant-facing** administration interface. Its users are the **administrators of
one conjunto** (`Administrador`, `AsistenteAdministracion` — `Tenant`-scoped roles). Unlike
`dominodo.admin` (the cross-tenant SuperAdmin panel), Nodo **always operates within a single tenant**:

- The tenant is **never chosen in the UI**. It is derived from the **domain/subdomain** the user opened
  (e.g. `los-almendros.nodo.dominodo.com` → slug `los-almendros`) and sent as the `X-Tenant` header on
  every request. A user who needs another conjunto changes domains; there is no tenant switcher.
- Access and data are **whatever that one tenant allows**. Fine-grained authorization is enforced
  **server-side** by permission (`requests.*`, `announcements.*`, …); the client mirrors those
  permissions to drive navigation and route guards, and treats a `403` as the source of truth.

**Planned initial modules:**

| Module | Purpose | Backend (domain model) |
| --- | --- | --- |
| **Authentication** | Login by phone + password; establishes a tenant-scoped session. | `Users` — `POST /auth/*` |
| **PQRS (Requests)** | See the requests created in this tenant, respond to and manage them simply. | `Operations.Request` (§3.1 of the domain model) |
| **Announcements** ✅ | Browse/filter, review and manage community announcements (edit + publish/archive). | `Operations.Announcement` (§3.4) |

Future modules (memberships, deliveries, visits, settings) follow the same conventions described here.

---

## 2. Stack

Identical to `dominodo.admin` — keep them aligned so patterns, skills and muscle memory transfer.

- **Angular (v20+), standalone + signals** — no `NgModule`; `provideRouter`/`provideHttpClient`,
  **functional** interceptors and guards, `@if`/`@for`, `inject()`, `changeDetection: OnPush`.
- **Tabler** (`@tabler/core`, SCSS) as the global theme (Bootstrap 5, no jQuery). We use the
  **horizontal top-navbar layout** (not the sidebar layout `admin` uses) — see §5.
- **ng-bootstrap** for interactive components (dropdowns, modals, typeahead) on top of Tabler's CSS —
  Bootstrap's JS is not used.
- **`angular-tabler-icons`** for icons (every icon must be registered in `app.config.ts`).
- **State**: signals + services (`AuthStore`, `TenantStore`, `PermissionStore`, `data-access` services).
  No NgRx.
- **HTTP**: `HttpClient` + functional interceptors (tenant header, Bearer auth, ProblemDetails + refresh
  on 401).
- **Forms**: Reactive Forms. **JWT**: `jwt-decode` (client reads claims; verification is the server's job).
- **`ngx-quill` + `quill`** for the one rich-text control (`shared/ui/rich-text-editor`), as in `admin`.
  Lazy by construction — Quill is imported dynamically, so it only reaches the chunk that mounts the
  editor; its `snow` theme CSS is the one global stylesheet added in `angular.json`.
- **Install notes (inherited from `admin`):** a repo-root `.npmrc` with `legacy-peer-deps=true` (stale
  peer range in `angular-tabler-icons`, runtime-compatible); Tabler v1 uses legacy Sass `@import`, so
  build-time `@import` deprecation warnings are expected and originate in Tabler, not our code.

---

## 3. API contract

- **Base URL:** `http://localhost:5083/api/v1/` (configurable via `environment`). **Swagger:**
  `/swagger/index.html`.
- **Paged responses:** `PagedResult<T> = { items, page, pageSize, totalCount, totalPages }`.
- **Errors:** RFC 9457 `ProblemDetails` → `{ type, title, status, detail, errors?: [{ property, message }] }`.
  `title` is the error **code** (`Reservation.ApartmentOverdue`) and `detail` an **English** sentence, so
  the UI never shows `detail`: `core/http/api-error-messages.ts` maps **every** code the API can return
  to Spanish, `validation-messages.ts` translates `errors[]` (FluentValidation's English), and `toMessage`
  falls back by HTTP status for an unknown code (warning in dev). Feature mappers
  (`reservation-errors.ts`, `reservation-action-errors.ts`) override a code only for audience-specific
  copy, then fall back to the catalog. `npm run check:error-codes` scans `../dominodo.api/src` and lists
  codes missing from the catalog — run it whenever a change consumes a new or changed endpoint.
- **Multi-tenancy (the defining trait):** **every** request carries `X-Tenant: <slug>`. The slug is
  resolved from the domain at bootstrap (§4). There is no cross-tenant read in this portal.
- **Auth:** `POST /auth/login` (`{phone,password}` → `{accessToken, refreshToken, expiresAt}`),
  `POST /auth/refresh`, `POST /auth/logout`. The JWT is **tenant-agnostic** and carries **no**
  permissions — the tenant comes from `X-Tenant`, and effective permissions for `(user, tenant)` are
  resolved server-side.

### 3.1 New endpoints this portal needs (proposed contracts)

Two reads do not exist in the API yet. They are documented here as the contract Nodo assumes; the API
team implements them. Until then, the client wires them behind a small adapter and can fall back to
defaults (branding) or a permissive stance (permissions) with a logged `TODO`.

> **Status:**
> - **Authorization read — DONE.** The permissions read shipped as **`GET /auth/current`** (not the
>   originally-proposed `GET /me/permissions`). `PermissionService.load()` consumes it after login and at
>   startup (`authBootstrap`, an app initializer that runs after the tenant bootstrap so `X-Tenant` is
>   set). It fills `PermissionStore` (permissions), derives `noMembership` from the returned Active
>   membership (`tenantMemberGuard` → `/sin-acceso`), and enriches `AuthStore` with the profile
>   (name/email/role) for the header. The old permissive fallback has been **removed**; on a genuine
>   failure it fails closed. Nav/guards/buttons use `PermissionStore.has(code)`.
> - `GET /tenant/current` → `TenantService.getCurrent()`: still carries a graceful fallback — `404`/network
>   ⇒ fallback profile (name titleized from slug, default primary color `#066fd1`, all features enabled) +
>   `console.warn` TODO; genuine `400 Tenant.Unknown` ⇒ `TenantStore.error` ⇒ `tenantResolvedGuard` routes
>   to `/conjunto-no-encontrado`. Remove this fallback once confirmed the endpoint is stable.

**`GET /tenant/current`** — *the tenant bootstrap read.* **Anonymous** (`[AllowAnonymous]`) but
**scoped by `X-Tenant`** — it must work before login, because the login screen itself needs the tenant's
name, logo and colors. Returns only data that is **safe to be public per tenant**:

```jsonc
// 200 OK — resolved from the X-Tenant header
{
  "slug": "los-almendros",
  "name": "Conjunto Los Almendros",
  "type": "Conjunto",
  "status": "Active",
  "branding": {                    // from Tenant.Branding (json) — see domain model §2.1
    "logoUrl": "https://…",
    "primaryColor": "#206bc4",
    "loginText": "Bienvenido a la administración de Los Almendros"
  },
  // enabled FeatureKey names (§2.2) — gate nav. NOTE the API's spelling:
  // `enabledFeatures`, normalized to `TenantProfile.features` by TenantService.
  // The enum is Requests | Deliveries | Visits | Announcements | Amenities —
  // anything else (e.g. KnowledgeResources) must be gated by permission alone.
  "enabledFeatures": ["Requests", "Announcements", "Amenities"]
}
// 400 Tenant.Unknown  — unknown/suspended slug (middleware rejects before reaching the handler)
```

> Rationale for anonymous: the multi-tenancy design (`09-multitenancy.md`) explicitly supports anonymous
> endpoints that are still tenant-scoped by the slug. Branding on the login page is exactly this case.
> The endpoint must expose **nothing** that isn't already public.

**`GET /auth/current`** ✅ *implemented* — *the post-login authorization read.* Authenticated + `X-Tenant`.
Returns the caller's **profile**, their **effective permission codes** for `(current user, resolved
tenant)` (the union described by `IUsersModuleApi.GetEffectivePermissions`, domain model §1.8), and their
**membership(s)** in the resolved tenant. Drives which nav items show and which route guards pass; the
server still enforces on every write, this read only shapes the UI.

```jsonc
// 200 OK — always 200 for an authenticated caller (no 403 for missing membership)
{
  "user": {
    "id": "…", "phone": "+57…", "email": "a@b.co",
    "firstName": "Ana", "lastName": "Ruiz",
    "status": "Active", "phoneVerified": true
  },
  "permissions": ["announcements.view", "announcements.edit", "requests.view"],
  "memberships": [
    { "userId": "…", "tenantId": "…", "roleId": 2, "roleName": "Administrador",
      "status": "Active", "userName": "Ana Ruiz", "phone": "+57…", "email": "a@b.co",
      "invitedAtUtc": "…", "joinedAtUtc": "…" }
  ]
}
// A caller with no Active membership here → 200 with empty `permissions`/no Active membership →
// the client sets `noMembership` → "sin acceso" screen.
```

### 3.2 Existing endpoints the initial modules consume

Tenant-scoped (all with `X-Tenant`), from the `Operations` module:

- **PQRS:** `GET /requests` (paged, filterable by status/type/priority/category/search),
  `GET /requests/{id}`, `PUT /requests/{id}`, `PUT /requests/{id}/status`,
  `POST /requests/{id}/participants`, and the timeline `POST /requests/{id}/updates`
  (`RequestUpdate` — progress/comment/evidence/resolution, `isInternal`).
- **Announcements:** `GET /announcements`, `GET /announcements/{id}`, `POST /announcements`,
  `PUT /announcements/{id}`, plus publish/archive status transitions.

> Verify exact routes and DTOs against live Swagger (`/swagger/v1/swagger.json`) before implementing a
> module. The domain model (`dominodo.api/docs/domain/00-domain-model.md`) is the source of truth for
> shapes; DTOs are typed **exactly** as the API returns them (camelCase), not renamed.

---

## 4. Multi-tenancy — the defining concept

This is the one part of Nodo that has **no analog in `dominodo.admin`**. Read `dominodo.api`'s
`docs/architecture/09-multitenancy.md` for the server side; below is the client contract.

### 4.1 Resolving the slug

The slug is resolved **once, at application bootstrap**, by a `TenantResolver`:

1. **Environment override (dev):** if `environment.defaultTenantSlug` is set, use it. This lets you
   develop on `localhost:4200` against a fixed tenant without DNS games.
2. **Subdomain (prod):** otherwise parse it from `window.location.hostname`. The **first label** of the
   host, minus the app's base domain, is the slug — `los-almendros.nodo.dominodo.com` → `los-almendros`.
   A configurable `baseDomain`/`ignoredHosts` list handles `www`, apex, and staging hosts.

Slugs are kebab-case (`^[a-z0-9-]+$`); the resolver normalizes and validates the candidate before use.

### 4.2 Sending the header

A **functional `tenantInterceptor`** attaches `X-Tenant: <slug>` to **every** request to `apiBaseUrl`
(including `/auth/*` and `/tenant/current`). It reads the slug from the `TenantStore` (a signal set once
at bootstrap). This is the client analog of pollaya's `x-site-domain` interceptor, adapted to Dominodo's
slug-based `X-Tenant` header.

### 4.3 Bootstrapping the tenant

At startup, **before rendering routes**, `provideAppInitializer` runs a `TenantBootstrap` step:

1. Resolve the slug (§4.1) and store it in `TenantStore`.
2. Call `GET /tenant/current` and store the tenant profile (name, branding, features) in `TenantStore`.
3. **Apply branding:** set `document.title`, the favicon, the Tabler primary color (CSS custom property),
   and expose `logoUrl`/`name` to the layout header and the login screen.
4. **Feature gating:** the enabled `features[]` decide which nav groups render (no `Announcements`
   feature → hide that section).

If the slug is unknown/suspended (`400 Tenant.Unknown`), Nodo renders a **standalone "conjunto not
found" page** instead of the app shell — there is nothing to log into.

### 4.4 `TenantStore`

A `providedIn: 'root'` signal store: `slug`, `tenant` (the `/tenant/current` DTO), `loading`, `error`,
and computed `hasFeature(key)`. It is read-only to features; only the bootstrap step writes it. It is
**not** re-resolved on navigation — the tenant is fixed for the lifetime of the tab.

---

## 5. Project structure

**Feature-first**, mirroring `dominodo.admin`'s `core` / `layout` / `shared` / `features` split. Each
feature separates `data-access` (services + models) from its presentation components and is
**lazy-loaded**. The **only structural differences** from `admin` are the added `core/tenant/` and a
`core/authz/` (permission store), and a **top-navbar `layout/`** instead of a sidebar.

```
src/app/
├── core/                # singletons & cross-cutting, no feature UI
│   ├── auth/               # service, store (signals), token storage, jwt util
│   ├── tenant/             # ← Nodo-specific: tenant-resolver, TenantStore, tenant.bootstrap, tenant.service, tenant.models
│   │                       #   + TenantInfoService: the single owner/cache of GET/PUT /tenants/info.
│   │                       #   In core, not in the feature, because two features read it — Mi Conjunto
│   │                       #   edits every block and the apartment list needs `apartments.towerList`
│   │                       #   for its filter. One cache, so editing the towers is visible at once.
│   ├── authz/              # ← PermissionStore (effective permissions) + PermissionService (loads /auth/current)
│   ├── handoff/            # ← HandoffStore (sessionStorage, isolated from AuthStore) + HandoffService
│   │                       #   (POST /auth/handoff/redeem) + handoff.context (HANDOFF_REQUEST: the
│   │                       #   per-request opt-in) + domi-whatsapp (the wa.me deep link back to the
│   │                       #   chat; the number is per-environment). ADR-0017 — see §5.1 below.
│   ├── http/               # tenant + auth + error interceptors (functional) + problem-details (+ toMessage)
│   │                       #   + api-error-messages (every API error code → Spanish) + validation-messages.
│   │                       #   authInterceptor sends the handoff token ONLY for requests flagged
│   │                       #   HANDOFF_REQUEST, with no fallback between the two sessions;
│   │                       #   errorInterceptor treats a 401 on such a request as "link expired",
│   │                       #   never as a cue to run the portal's own refresh-and-retry.
│   ├── guards/             # tenantResolvedGuard, authGuard, tenantMemberGuard, permissionGuard(perm),
│   │                       #   handoffGuard(purpose)
│   ├── models/             # shared contracts (PagedResult)
│   ├── files/              # TenantFilesService: the module-wide two-step upload (ticket → PUT to blob)
│   └── notifications/      # signal-based notification bus (NotificationService)
├── layout/              # portal chrome — HORIZONTAL top-navbar layout
│   ├── shell/              # header + top navbar + <router-outlet>
│   ├── header/             # tenant logo/name (from TenantStore) + user menu (AuthStore)
│   └── navbar/             # horizontal menu; items filtered by PermissionStore + TenantStore.features
├── shared/ui/           # reusable presentational pieces
│   ├── data-table/         # generic paged table (ported from admin, plus an optional SECOND
│   │                       #   row action: rowActionIcon/rowActionVisible + (rowAction) emit a
│   │                       #   button next to the navigating one — used by Reservas to answer
│   │                       #   a booking in place. Opt-in, so every other list is unchanged.
│   ├── schedule-editor/    # weekly opening-hours control (CVA + Validator over a JSON string)
│   ├── tower-editor/       # add/remove the conjunto's towers (CVA over string[]; the caller joins
│   │                       #   them into the comma-separated text /tenants/info stores)
│   ├── rich-text-editor/   # cut-down Quill (bold, italic, both lists, link, clear) as a CVA over a
│   │                       #   plain HTML string — see "Rich text in policy fields" below
│   ├── rich-text/          # the stored HTML dialect: sanitize/normalize + the `richText` render pipe
│   ├── duration-input/     # a number + "Horas/Días" select as a CVA over a number of HOURS — the
│   │                       #   unit is a reinterpretation, so "7 Días" is stored as 168
│   ├── page-header/  spinner/  empty-state/
│   └── notifications/      # toast host rendering NotificationService.items()
└── features/            # lazy domains, each with data-access/ + components
    ├── auth/               # blank layout → login (branded from TenantStore)
    ├── home/               # placeholder (no longer the default route — requests is)
    ├── tenant-error/       # standalone "conjunto no encontrado" page (no shell)
    ├── no-access/          # standalone "sin acceso a este conjunto" page
    ├── handoff/            # ✅ /acceso?t=<ticket> — redeems a Domi handoff ticket (ADR-0017), then
    │                       #    routes by `purpose` (HANDOFF_PURPOSE_ROUTES in core/handoff/handoff.models).
    │                       #    Standalone, no shell: reached only via an external link, never from nav.
    ├── reservations/       # ✅ landing for the `amenity-reservation` purpose (handoffGuard-protected,
    │                       #    ADR-0018): the area's info + policy, this month's availability calendar
    │                       #    (own CSS grid, not the FullCalendar widget — no new JS dependency for a
    │                       #    3-state day), the selected day's bookable time ranges, and booking one
    │                       #    of them: pick a window → confirm (headcount + whether it is born
    │                       #    Pending) → the booking's CODE and the way back to Domi's chat.
    │                       #    data-access/ (reservation-availability.models + .service, stateless: one
    │                       #    reader; reservation-errors: the POST's codes → resident Spanish;
    │                       #    reservation-format: COP, the conjunto's clock) · month-calendar/
    │                       #    (presentational grid) · reservation-availability/ (the page,
    │                       #    `?amenityId=` from the route) · reservation-success/ (presentational
    │                       #    confirmation). Still pending: payment proofs and cancelling (§5.3).
    ├── requests/           # ✅ PQRS: list view (filters + pagination) + board/kanban view (4 status columns)
    │                       #    data-access/ (request.models, requests.service: list + loadBoard + changeStatus/moveInBoard)
    │                       #    request-list/ (dual-mode: list table + kanban with @angular/cdk drag-drop to
    │                       #    change status — dragging gated by requests.edit; permission: requests.view)
    ├── announcements/      # ✅ list (status/category filters) + detail + edit + publish/archive
    │                       #    data-access/ (models, announcements.service signals, status util,
    │                       #    permission codes) · announcement-list / -detail / -edit components
    ├── apartments/         # ✅ READ-ONLY apartments + resident management (permission: apartments.view;
                            #    no FeatureKey.Apartments exists server-side, so no feature gate)
                            #    List filters: number OR annex — plate, parking spot, storage unit
                            #    (search, ADR-0029), resident (typeahead → residentUserId)
                            #    and tower (exact `tower`, options from TenantInfoService). The tower
                            #    select hides when the conjunto declares none; towers sit behind
                            #    `tenant.info`, so a role without it just does not get that filter.
                            #    data-access/ (apartment.models, apartments.service signals,
                            #    residents-lookup.service, apartment-import.*, apartment.permissions)
                            #    apartment-list / -detail components, apartment-annexes-modal +
                            #    resident-edit-modal (opened from the detail) + apartment-import/ (bulk load
                            #    wizard, apartments.create AND memberships.manage) +
                            #    account-statement-import/ (bulk account-statement wizard, see below)
    ├── reservations-admin/ # ✅ admin view of amenity bookings (permission: reservations.view;
                            #    feature: Amenities). Distinct from `features/reservations/` above, which
                            #    is the RESIDENT handoff booking flow at the standalone `/reservas` route —
                            #    this one lives under the shell at `/reservations`. List defaults to
                            #    upcoming bookings — `sortBy=StartDate&direction=Asc` (the API defaults to
                            #    the LATEST window first, so the sort is always explicit) plus
                            #    `fromUtc` = today in the conjunto's reporting zone, matching the booked
                            #    window and never the creation date. Filters: date range + área social.
                            #    The list row carries `apartment` ({id,tower,number}), `price` (the area's
                            #    CURRENT price, not frozen at booking) and `paymentUploaded`. The DETAIL
                            #    carries none of those three, so it rebuilds them: apartment via
                            #    `GET /apartments/{id}` (needs apartments.view, falls back to the raw id),
                            #    payment from `paymentProofs`/`amountPaid`, value from `policy.price` —
                            #    plus the resident's name/phone via `GET /users/{id}` (no permission
                            #    needed). STILL MISSING server-side: `paymentUploaded` as a list FILTER
                            #    (it is a row field only), which is why there is no payment filter in the
                            #    UI; the plumbing for it is in reservations-admin.service.ts.
                            #    The list also ANSWERS a booking in place: a "responder" row button opens a
                            #    modal asking for the new state — Aprobar (POST /confirm), Rechazar
                            #    (POST /reject) or Cancelar (POST /cancel) — the last two with a mandatory
                            #    reason (<=500 chars, Reservation.ReasonMaxLength). Which states a row
                            #    offers mirrors the API guards (availableReservationActions): confirm and
                            #    reject only while Pending and only with reservations.edit; cancel while
                            #    pending/confirmed and not yet started, and with reservations.cancel — a
                            #    DIFFERENT permission. Failures map to Spanish by CODE in
                            #    reservation-action-errors.ts (never the API's English `detail`).
                            #    "Nueva reserva" (/reservations/new, reservations.create): POST /reservations
                            #    on the STAFF branch — área + apartamento (mandatory) + one slot of
                            #    GET /amenities/{id}/availability for the chosen day, echoed verbatim — and
                            #    the TITULAR (`onBehalfOfUserId`, ADR-0028): an active resident who LIVES in
                            #    the apartment (the rest are listed disabled), or explicitly "nadie", which
                            #    leaves the administrator as holder. Residents come from
                            #    GET /apartments/{id}/residents (apartments.view). The detail shows
                            #    "Registrada por" when `createdBy` ≠ `userId`.
                            #    data-access/ (reservation.models, reservations-admin.service signals,
                            #    amenity-options.service for the filter dropdown, resident-info.service)
                            #    reservation-admin-list / -detail / -create components
    ├── events/             # ✅ Eventos (API ADR-0035): list (search/timing/enabled/cupo/pendientes/date filters)
    │                       #    with a `taken/capacity` badge (just `taken` without a limit; green → orange ≥80% → red full), form (create/edit,
    │                       #    image upload, rich-text description/rules, payment ⇒ confirmation), detail with
    │                       #    enable/disable/delete and the "Inscritos" table (register-an-apartment modal,
    │                       #    edit attendees, confirm/reject with comment, cancel). Gated by `events.view` +
    │                       #    tenant feature `Events`. The list API has no taken count, so `EventsService`
    │                       #    reads it from each detail's `registeredPeople` (≤5 reads in flight).
    ├── visits/             # ✅ Visitantes (ADR-0027): list (kind/status/apartment/validOn/search filters;
                            #    API order = newest validFrom) + detail with its entries (check-ins) and a
                            #    "Registrar ingreso" dialog (POST /visits/{id}/entries, `visits.checkin`).
                            #    Gated by `visits.view` + tenant feature `Visits`. No approval flow exists.
    ├── tenant-info/        # ✅ "Mi Conjunto": five tabs, one URL each (see §6) —
                            #    Contacto (/tenant-info/contact): the contactInfo block of
                            #      GET/PUT /tenants/info
                            #    Tema (/tenant-info/theme): theme + logo (GET/PUT /tenants/branding, and
                            #      POST /tenants/files/upload-url → direct-to-blob upload)
                            #    Configuración (/tenant-info/settings): per-module settings —
                            #      the tower list (apartments.towers, CSV on write / towerList on
                            #      read) and the PQRS auto-close window (requests.autoCloseDays,
                            #      0 = off; that section gated by the Requests feature)
                            #    Contacto and Configuración share one endpoint, so TenantInfoService
                            #    owns the single GET + snapshot: the PUT rewrites contactInfo
                            #    wholesale, so Configuración resends the cached block (and blocks
                            #    saving while phone/schedules are still empty)
                            #    guarded by the `tenant.info` permission (read + write in one code);
                            #    saving goes through a confirmation modal · no feature gate
                            #    Áreas sociales (/tenant-info/amenities): the one tab that is NOT a
                            #      mounted form but a routed CRUD sub-feature (list/new/:id/edit behind
                            #      its own <router-outlet>, see TenantInfoAmenitiesPageComponent) —
                            #      amenities.* permissions + the Amenities tenant feature (ADR-0016 in
                            #      dominodo.api). Photos go through the aggregate's OWN upload-url
                            #      endpoint (not core/files/'s generic one); activate/out-of-service are
                            #      separate endpoints from the edit save, toggled from the edit form.
                            #      The schedule REUSES shared/ui/schedule-editor with
                            #      [allowHolidays]="false" + [requireOpenDay]="false" — see
                            #      amenities/data-access/amenity-schedule.ts for the mapping
                            #      "Reglas de uso" / "Servicios adicionales" are rich text
                            #      (shared/ui/rich-text-editor) — see the subsection below
                            #      "Plazo para enviar el comprobante" (policy.paymentProofExpiryHours)
                            #      is typed in days or hours via shared/ui/duration-input and always
                            #      stored in hours; it hangs off the "Requiere pago" switch
                            #    Base de conocimiento (/tenant-info/knowledge-resources): the other
                            #      routed CRUD sub-feature, same shape as Áreas sociales (list/new/
                            #      :id/edit behind TenantInfoKnowledgePageComponent) —
                            #      GET/POST/PUT /knowledge-resources, filters `search` + `status`
                            #      (Draft | Published | Archived, the transition made from the edit
                            #      form). knowledge.view to read, knowledge.edit to write; no
                            #      FeatureKey covers it server-side, so permission alone gates it
    └── profile/            # ✅ "Mi perfil": the caller's own profile (GET /auth/current, read-only)
                            #    plus "Cambiar clave" (PUT /auth/password, own-password change proving
                            #    the current one). Reached from the header user menu, not the top
                            #    navbar — no permission guard, every member may see their own data.
                            #    A successful change revokes the caller's refresh tokens server-side,
                            #    so the client logs out right after
```

### 5.1 Handoff sessions (ADR-0017)

Domi mints a one-time link (`https://{slug}.dominodo.com/acceso?t=<ticket>`) so a resident can jump
straight into a form the chat can't render well — reserving an amenity is the first case. The nodo's
job is narrow: redeem the ticket, land on the right page, stay isolated from the portal's own session.

- `GET /acceso` authenticates nothing; it only reads `t`. `AccesoComponent` fires the real exchange —
  `POST /auth/handoff/redeem` — and routes on the `purpose` the response carries, via
  `HANDOFF_PURPOSE_ROUTES` (the nodo owns this table, not the API).
- `/acceso` also accepts optional context params — `amenityId`/`date`/`time` for a booking,
  `eventId`/`people` for an event registration — that the API's minted link never carries (it only
  ever builds `/acceso?t=…`, ADR-0017 §3); Domi appends them itself once it has resolved what the
  resident wants, and `AccesoComponent` forwards an allowlist of them verbatim to the landing route.
- The redeemed token lives in `HandoffStore`, backed by `sessionStorage` under its own key — never
  `AuthStore`'s `localStorage` key. Both sessions can exist in the same browser (same origin), so they
  are separated **per request, not per tab**: a call is authenticated as the handoff session only when
  it opts in with `{ context: handoffContext() }` (`core/handoff/handoff.context.ts`), and
  `authInterceptor` never falls back from one session to the other.
  **The axis cannot be the URL:** `GET /auth/current` is in the server's `[AllowsHandoff]` allowlist, so
  a path rule would feed the resident's identity to the portal's own bootstrap and paint an admin's
  shell with someone else's profile and permissions.
- There is no refresh token for this token shape. `errorInterceptor` checks the same request flag
  **before** its normal 401-refresh dance — a handoff 401 means the link is simply spent, and retrying
  with the portal's own refresh token would answer under the wrong identity.
- `handoffGuard(purpose)` protects a purpose's landing route; failing it (no session, wrong purpose,
  expired) redirects to `/acceso`, which — reached with no `t` — shows the same "link is no longer
  valid" state.
- Every error the API can return — unknown/expired/revoked/wrong-tenant ticket (all identical,
  `400 Handoff.InvalidTicket`, by design) and `429 RateLimit.Exceeded` — gets its own copy in
  `AccesoComponent`, with a retry action where retrying can plausibly help.

### 5.2 The resident surface is mobile-first — and it arrives from WhatsApp

This app serves **two audiences on one codebase**, and they do not share a device. The portal (every
route under the shell) is an administrator at a desk. The **resident surface** — `/acceso`, `/reservas`,
`/eventos`, and anything else a handoff session reaches — is someone who just tapped a link in a WhatsApp chat on
their phone. Build and verify that surface at **360px first**; a wide screen is the afterthought, not
the baseline.

**Design rules for anything behind a handoff session:**

- **44px minimum touch target.** Not a guideline here: at 360px the calendar's seven columns compute to
  ~35px, so `.day-cell` carries `min-height: 2.75rem` and `aspect-ratio` only squares it where there is
  room. The slot chips — which ARE the booking tap target — and both confirm buttons are sized the
  same way.
- **No hover-only affordance.** Touch has no hover, and a WebView makes `:hover` stick *after* a tap —
  put it behind `@media (hover: hover)` and give touch an `:active` state instead. Add
  `touch-action: manipulation` to anything tapped in sequence, or every tap pays the 300ms double-tap
  delay.
- **Order the DOM for the phone, then restore the desktop with `order-*`.** The booking screen puts the
  calendar first and the area's details after it, because the calendar is what the resident opened the
  link to use; `order-lg-*` swaps them back on a wide screen. Doing it the other way round leaves the
  phone inheriting a layout chosen for a monitor.
- **Follow the flow down the page.** Every step of the booking screen renders *below* the one that
  triggered it — the day's windows under a full-height calendar, the Reservar button under a list of
  windows that can be taller than the screen — so each tap scrolls its own result into view and a tap
  never reads as broken. `scrollIntoView({ block: 'nearest' })` is not enough: it stops at the nearest
  edge. The screen's `reveal()` checks the element's rect first (so an element already in view is left
  alone), then centres it, or anchors a taller-than-viewport panel to its top.
- **Stay cheap on mobile data.** The booking screen costs three reads (area, availability, own
  bookings) plus one write. Never fetch per day, per slot, or per month-cell.
- **Never render a bare `yyyy-MM-dd` through `new Date(iso)`** — it parses as UTC midnight and the
  conjunto's -05:00 renders the *previous* day. Build the date from its parts.

**What the in-app browser actually does** (the part that is easy to get wrong):

- WhatsApp opens links in **its own WebView**, not Chrome or Safari. `sessionStorage` is scoped to that
  WebView, so the very common "Open in Chrome/Safari" starts a blank one and **the handoff session does
  not follow**. Android also kills WebViews under memory pressure, with the same result. The recovery
  is the chat itself: the ticket is reusable for its whole TTL (ADR-0018 §10 dropped the burn-on-booking
  of ADR-0017 §6), so tapping the original link again just works. Note the session cannot recover
  *in place* — `/reservas` no longer carries `t`, since `AccesoComponent` redirects with `replaceUrl`.
- **Do not "fix" this by moving the session to `localStorage`.** Surviving the tab is precisely what
  ADR-0017 forbids: the handoff session shares an origin with the portal's and must not outlive it.
- **Storage access can throw outright** (private mode, blocked site data — both plausible here), which
  would otherwise take down app bootstrap. `HandoffStore` catches it and runs in memory for that visit.
- The link-preview crawler pre-fetches the URL. Harmless by construction: the `GET` redeems nothing,
  only the `POST` does (ADR-0017 §1).

Since the project has no automated tests, "done" on this surface means **exercised at 360px in the
device toolbar**, not only at desktop width.

### 5.3 Booking a slot (ADR-0018)

The write half of the resident surface. The screen is one page end to end — pick a day, pick a window,
confirm, read the code — because a resident on a phone should never wonder which step they are on.

- **A booking is exactly one availability slot, echoed back.** `GET /amenities/{id}/availability`
  generates candidate windows of the area's `MinHours` — the atomic bookable unit (ADR-0018 §3) — and
  `POST /reservations` re-validates the window against the same policy. Sending the slot's own
  `startsAtUtc`/`endsAtUtc` verbatim is therefore the only shape the server is guaranteed to accept;
  the client never composes a window of its own, and never offers a longer one (`MaxHours` would need
  contiguity logic the availability payload does not describe).
- **Except an area that takes one booking a day** (`policy.allowsMultiplePerDay` off): the first
  booking takes the whole day, so the hour is not asked. `data-access/whole-day-windows.ts` merges the
  day's consecutive FREE slots into the full window — never across two opening tramos
  (`Reservation.OutsideOpeningHours`) — and that window is what is booked. Usually there is one and the
  panel just states it; a past hour or an administrative block can leave several, shown as chips. A
  merged window longer than `maxHours` (`Reservation.DurationTooLong`) falls back to the plain slots.
  The staff "Nueva reserva" screen makes the same offer.
- **`attendees` is asked for, not assumed.** The API requires 1..`MaxOccupancy`, and the aforo caps
  *declared attendees* — a booking takes the whole area regardless, it does not compete for seats.
- **The confirmation says whether the booking will be born `Pending`.** A booking is `Confirmed`
  immediately only when the area asks for neither approval nor payment (ADR-0018 §2). Saying so
  *before* the resident confirms, and again on the success screen with its deadline, is the difference
  between "reservado" and a slot that silently expires.
- **A paid area's comprobante has a clock, and the resident is told before they commit.**
  `ReservationPolicy.PaymentProofExpiryHours` (hours; `null` = no clock) is how long a `Pending`
  booking waits for the comprobante — or for the resident to pay at the office — before the slot is
  released. `data-access/payment-proof-window.ts` owns the three wordings of that one rule (reference
  on the area card, warning in the confirmation dialog, deadline on a booking that already exists), so
  they cannot drift apart. Once the booking exists the date comes from the server's own
  `pendingDeadlineUtc` whenever it sent one, and is only derived from `createdAtUtc + the plazo` when
  it did not — and it **replaces** the generic "si no se confirma antes del…" line rather than joining
  it: two deadlines for one booking is how a resident picks the wrong one.
- **The booking's `code` (`R001`) is what the resident is shown, never its GUID.** ADR-0011 created the
  code so a human — and Domi, in the chat — can name the booking out loud.
- **"Disponible" is not "aceptado", so every rejection has resident copy.** The calendar deliberately
  does not apply `MaxPerDayPerApartment` (ADR-0018 §8: availability is the same answer for the whole
  conjunto), and the overlap check has no lock behind it (§11), so a slot drawn as free can still be
  refused. `data-access/reservation-errors.ts` maps each `Reservation.*` code to resident Spanish (falling
  back to the portal-wide catalog, `core/http/api-error-messages.ts`) and flags the
  ones that mean *the calendar on screen is stale* — those close the dialog, toast, and refetch, so the
  resident sees the corrected calendar instead of arguing with the old one. The rest stay inside the
  dialog, where the resident can act on them.
- **The API's `detail` is English, so the resident never sees it.** `errorInterceptor` skips its generic
  toast for any request flagged `HANDOFF_REQUEST`; that surface owns its own copy. The handoff 401 keeps
  its toast — that one is the only notice the resident gets that the link expired.
- **The way out is the way in: `wa.me`.** After booking, the resident goes back to Domi's chat, not to a
  portal they have no account for. The number is Domi's Twilio sender and is **not the same per
  environment** (dev and stage share the non-production sender; prod has its own), so it lives in
  `src/environments/*.ts` as `domiWhatsAppNumber`, mirroring `Twilio:FromNumber` in `dominodo.domi`.
  `core/handoff/domi-whatsapp.ts` builds the link and returns `null` when none is configured, so the
  button simply disappears rather than linking nowhere.

**Deliberately not built yet** (all reachable by a handoff session per ADR-0018 §9, so each is a screen
away): uploading the payment proof (`POST /reservations/{id}/payment-proofs*`), cancelling
(`POST /reservations/{id}/cancel`), and the resident's own booking list beyond the calendar's tints.
One known gap: a resident with **two or more active residencies** must send an `apartmentId`, and no
endpoint reachable from a handoff session lists their apartments — `GET /auth/current` carries
memberships, not residencies. That case comes back as `Reservation.ApartmentAmbiguous` and is shown as
"escríbele a la administración".

### 5.4 Registering for an event (API ADR-0035, Domi ADR-0022)

`/eventos?eventId=…[&people=N]`, behind `handoffGuard('event-registration')`. Domi registers one person
in the chat; whenever a **list of names** is involved it hands off here. One page: the event (name,
date/time, place — deliberately nothing more), a row per attendee, and one big button.

- **One link, two cases, decided by the read — not by the link.** `GET /events/{id}` carries
  `myRegistration`, the live registration of the resident's apartment. None → *Inscribirse*, the first
  row prefilled with the resident's name from `GET /auth/current` (editable; failing that read only
  leaves the row empty). Held by the resident → its attendees (`GET /event-registrations/{id}`) and
  *Actualizar inscritos* (`PUT`). Held by a housemate → read-only: the API lets only the holder edit.
- **`people=N` opens N rows**, clamped to `min(maxPeoplePerApartment, remainingCapacity + own people,
  100)`; the same cap disables *Agregar otra persona*. A malformed value is ignored.
- **No cancel here** — at least one row always remains, and cancelling is Domi's
  (`cancel_event_registration`). The *Invitado* checkbox appears only when the event charges different
  resident and guest prices, the only case where the API gives it weight.
- **Status after saving is read, not guessed.** `POST` returns the registration; a `PUT` is `204`, so it
  is re-read. A holder adding people to a `Confirmed` registration of an event that requires
  confirmation sends it back to `Pending` — the page says so before the tap.
- Errors map to resident copy in `features/event-registration/data-access/event-registration-errors.ts`;
  the ones that mean the screen is stale (closed, a housemate registered first, rejected meanwhile)
  reload the event and show the message on the refreshed screen.

### Opening hours (`schedules`)

`TenantSettings.Schedules` is a free-text `string` (required, max 1000) on the API, and
`dominodo.admin` still edits it as a plain textarea. Nodo writes a structured envelope into that same
column via `shared/ui/schedule-editor`:

```json
{"v":1,"d":{"mon":["08:00-12:00","14:00-18:00"],"tue":["08:00-17:00"],"hol":["09:00-13:00"]}}
```

Keys are the seven weekdays plus `hol` (public holidays, always serialized last). Only open days
appear; an absent day is closed. `hol` never joins a "Lunes a viernes" run in `formatSchedule()` —
it reads as its own trailing clause. Worst case (8 rows × 6 ranges) serializes to ~750 chars, inside
the 1000 cap. Hours are entered as slots only; because the column is shared, a stored
value that is not this envelope is shown read-only in a warning banner so the admin sees what the
save replaces (and the form stays invalid until real slots exist). `formatSchedule()` in
`schedule-editor/schedule.model.ts` renders the envelope as the sentence a resident reads — reuse it
instead of re-parsing. Nothing outside the Tenants module consumes `Schedules` today; any future
consumer (resident app, WhatsApp bot) must handle both shapes.

**The same control, a different store.** Áreas sociales mounts this editor too — the day switches,
several ranges per day, "Copiar a…" and the preview are worth having in both places — but
`Amenity.OpeningHours` is **structured** (`[{ dayOfWeek, opensAt, closesAt }]`, `TimeOnly` as
`HH:mm:ss`), not this text column. Two inputs carry that difference, both defaulting to the Contacto
behaviour: `[allowHolidays]="false"` hides the festivos row (`DayOfWeek` has no member for it, so
those hours would have nowhere to land) and `[requireOpenDay]="false"` makes an empty schedule valid
(ADR-0016 §4 — an area may be configured before its hours are known). `amenities/data-access/
amenity-schedule.ts` converts between the envelope and the slot list; holidays are dropped there too,
so a hand-crafted value can never smuggle them into the API.

**Apartments — the two write paths.** Apartments themselves are never created or deleted here, and their
identity (tower, number, type) is never edited; what the administrator manages is the resident list of
`GET /apartments/{id}/residents`, the administration fee, the account statement and the annexes (below).
Adding a resident
branches on whether the person already belongs to the conjunto, because the API models membership and
residency as separate rows in different modules:

| Situation | Endpoint | Permission |
|---|---|---|
| Picked from the typeahead (already a member) | `POST /apartments/{id}/residents` | `apartments.edit` |
| New phone → "registrar nueva persona" | `POST /memberships/invite` (`roleId` = Residente) | `memberships.manage` |
| Remove | `PUT /apartments/{id}/residents/{residentId}/end` | `apartments.edit` |
| Mark / unmark primary owner (star) | `PUT` / `DELETE /apartments/{id}/residents/{residentId}/primary-owner` | `apartments.edit` |

Inviting someone who already holds a membership returns `409 Membership.AlreadyExists`, which is why the
first row exists. The invite path links the apartment **asynchronously** (via a domain event), so an
immediate refetch may not show the new resident yet. Removal disables the **residency** only, keeping it
as history — the membership is deliberately untouched; the API deactivates it on its own when warranted.

**Primary owner** (API ADR-0036): at most one active `Owner` per apartment is the administration's contact,
`isPrimaryOwner` on each resident. Both add paths send `isPrimaryOwner` (the checkbox only shows for
`Propietario`; on the invite path the mark travels with the async link), and marking another owner moves
it. Ending the residency clears it and nothing is promoted in its place. The list shows it in its own
column (name + phone) via `GET /apartments?includePrimaryOwner=true`.

The resident filter on the list resolves a phone to a `userId` through `GET /memberships?search=` before
sending `residentUserId`, because `GET /apartments` has no phone filter. Its `search` matches the
apartment **number** or any **annex** — vehicle plate, parking spot or storage unit — partially and
ignoring case, spaces and hyphens (API ADR-0029 §1). Every apartment typeahead built on it (PQRS,
reservations, visits) inherits that, so a plate finds its apartment there too.

**Apartments — annexes and resident profiles (API ADR-0029).** Parking spots and storage units are no
longer units (`ApartmentType` lost `Parking` / `Storage`; the import rejects them with
`ApartmentImport.TypeRetired`) but **annexes** of an apartment, next to its vehicles (plate + optional
model). The detail shows them in an *Anexos* card; *Editar* (`apartments.edit`) opens
`apartment-annexes-modal` → `PUT /apartments/{id}/annexes`, a **full replace** of the three lists (max 10
each, repeats allowed, no `|`). From a resident's row, the pencil (`users.edit`) opens
`resident-edit-modal`: it loads `GET /users/{id}` and saves `PUT /users/{id}` — name, email, document
(type and number together or neither) and up to 5 additional emails / phones, which are contact data
only (no login, no password recovery). Also a **full replace**, so the form sends back everything it
loaded; `preferredLanguage` is not in `UserDto` and goes empty (= `es`). The login phone is read-only. A
`User` is global, so the edit is visible from every conjunto the person belongs to, and with `X-Tenant`
the API only reaches members of this one (anyone else → `404 User.NotFound`).

**Apartments — administration fee and overdue filter (API ADR-0025/0030, 2026-11-25 amendments).**
`administrationFee` (list + detail) is the unit's monthly fee: `null` = not configured, `0` = exempt, so
the list shows `—` only for `null`. The detail's *Administración* card (`apartments.edit`) saves it with
`PUT /apartments/{id}`, a **full replace** of number/type/tower/attributes/fee — the identity and
attributes are echoed from the detail unchanged (the tower allowlist is only checked when the tower moves,
so a legacy tower is safe), and an empty field sends `null`. In bulk it travels with the **account-statement
load**, not the apartment import (2026-11-27 amendments): optional column `valor_administracion` (es-CO
amount; blank = leave the stored fee alone). An apartment-import file that still has the column is rejected
whole with `ApartmentImport.HeaderAdministrationFeeMoved`. The
list's *Mora* filter sends `isOverdue` to both `GET /apartments` and `/export`: `true` = flagged in
arrears, `false` = **everything else, including units that never got an account statement**.

**Apartments — the bulk import.** The one path that does create units is the CSV load
(`features/apartments/apartment-import/`, API ADR-0012), reached from the list header and gated by
`apartments.create` **AND** `memberships.manage` — two stacked `permissionGuard`s, the same AND the API
applies with two `[HasPermission]` attributes. It is a three-step wizard over five calls:

| Step | Call | Notes |
|---|---|---|
| 1 · Prepare | `POST /tenants/files/upload-url` (`purpose: ApartmentImport`) → `PUT <uploadUrl>` | `TenantFilesService`; content type pinned to `text/csv` because the browser reports `application/vnd.ms-excel` for a .csv |
| 2 · Diagnose | `POST /apartments/imports {fileKey}` → 202, then poll `GET /apartments/imports/{id}` | `Validating → Validated \| Rejected` |
| 3 · Apply | `POST /apartments/imports/{id}/confirm` → 202, keep polling | `Applying → Applied`, or `Rejected` if the re-validation fails |

Three things shape the UI. The import is a **resource with a life cycle**, so the wizard's step is derived
from the import (`confirmedAtUtc` splits step 2 from step 3) and the id lives in the URL
(`/apartments/import/:importId`) — a reload resumes instead of restarting. Both POSTs answer **202**, so
every outcome is reached by polling, which stops as soon as the import stops moving (`Validated` counts as
stopped: it is waiting on the administrator). And the report is **three categories, not two** — file
errors kill the load, row errors kill a row, warnings kill nothing but must still be shown, because
"unit reused" and "user reused" are exactly what the administrator would otherwise assume was updated.

The CSV itself is the one place where the platform speaks **Spanish**: columns are
`torre,numero,tipo,telefono,nombre,apellido,correo,relacion,vive_aqui` plus seven optional ones from
API ADR-0030 — the unit's annexes `placas,parqueaderos,depositos` and the person's
`correos_adicionales,telefonos_adicionales,tipo_documento,numero_documento` — plus `propietario_principal` (API ADR-0036, `si|no`, empty = no; one
`Propietario` row per unit) — and the values are
`Apartamento|Casa|Local`, `Propietario|Arrendatario`, `si|no` and `CC|CE|NIT|Pasaporte`. The seven new
columns hold lists, several values per cell separated by `/` (a vehicle is `PLATE` or `PLATE (Model)`).
On a reused unit, annexes in the file **replace** the current ones (warning `AnnexesReplaced`); on an
existing user, additional contacts are **merged** (cap 5) and the document is only filled when empty.
The API's
`ApartmentImportVocabulary` translates them on the way in and everything past it stays English. Matching
ignores case, accents and space/hyphen-for-underscore, and the original English names still load as
aliases, so the downloadable template is the contract worth teaching, not the only one accepted.

Report codes are translated in `apartment-import.models.ts`; the server's English `description` is the
fallback for an unknown code, and is additionally shown for the file-level codes whose wording names
the offending unit or rows (`DETAILED_CODES`). Note the import **never sends the welcome message** — the copy says so,
because it is not configurable.

**Apartments — the account statement.** Each apartment carries an optional `accountStatement`
`{ overdueBalance, isOverdue, updatedAtUtc }` (API ADR-0025); `null` means "never loaded", which is **not**
the same as a zeroed one. The two figures are **independent on purpose** — a unit with a balance can be
exempted and a settled one can stay flagged — so the UI never derives `isOverdue` from the balance.
It is set two ways:

- **Manually**, from the apartment detail: an *Estado de cuenta* card plus an *Actualizar* dialog →
  `PUT /apartments/{id}/account-statement` (`apartments.edit`), which replaces the current statement.
- **In bulk**, `features/apartments/account-statement-import/` at
  `/apartments/account-statements/import[/:importId]`, reached from the list header. Same three-step
  wizard, polling and report categories as the apartment import, over
  `/apartments/account-statement-imports` (`POST`, `GET {id}`, `POST {id}/confirm`) and
  `TenantFilePurpose = 'AccountStatementImport'`. The rules are the **opposite** of the apartment import:
  it only **updates** units (an unknown unit is a *row* error), the same unit twice is a *file* error, and
  an already-loaded unit is a *warning* ("will be replaced") rather than silence. The apply is one
  transaction — all or nothing.

The CSV is Spanish again: `torre` (optional) + `apto` (the unit is that pair — the old combined
`apartamento` column, `A-101`, fails at the header with `HeaderLegacyApartment`), `en_mora`
(`si|no`, blank = `no`), `saldo_en_mora` (any sign — a negative balance is a credit, API ADR-0025
amendment; blank = 0, required only when `en_mora` is `si`), and the optional `valor_administracion` (≥ 0;
blank keeps the unit's fee, a different one replaces it with an `AdministrationFeeReplaced` warning, an
invalid one rejects the whole row). Amounts are read
with Colombian separators (`450.000,50`). The list's **"Descargar reporte"** (`GET /apartments/export`,
`apartments.view`, the list's current filters, unpaged) returns exactly this header in the `;` es-CO
dialect, so a downloaded report is a pre-filled file to edit and re-upload; the static template matches it. Gating: the three load endpoints need only `apartments.edit`, but the CSV goes
up through the generic file ticket, which needs `tenant.info` — so the route and button ask for **both**
(`ACCOUNT_STATEMENT_IMPORT_PERMISSIONS`) rather than let a role with only `apartments.edit` 403 after
picking a file.

### Rich text in policy fields

An amenity's **Reglas de uso** and **Servicios adicionales** are free text the resident reads on the
booking page. They used to be `<textarea>`s rendered with interpolation, which collapses every line
break: a list of rules arrived as one paragraph. They are now edited with `shared/ui/rich-text-editor`
— a Quill instance cut down to **bold, italic, bulleted list, numbered list, link and clear
formatting**, and nothing else. No headings, colors or images: the text lands inside a card on a
phone, and the API caps the field at 2 000 characters, which markup also spends.

What is stored is **not** Quill's own markup but a small dialect defined in `shared/ui/rich-text/`:
`<p> <br> <strong> <em> <ul> <ol> <li> <a>`, no attributes but a scheme-checked `href`. The
normalization runs on the way in *and* on the way out, for two reasons:

- **Quill 2 marks bullets as `<ol><li data-list="bullet">`.** That needs `quill.snow.css` to look
  like a bullet list, and the resident's page must render with nothing but Tabler. `copyList` rebuilds
  those as real `<ul>`s, splitting one source list into several when the kinds alternate.
- **Text pasted from Word is hostile to a phone.** Word writes every space as a
  non-breaking one and every list marker as a glyph plus a tab. A non-breaking space may not be
  wrapped at, so a pasted rule becomes one unbreakable word: the browser pushes it to its own line
  (leaving the bullet alone above it) and then breaks it mid-word at the card's edge. `collapse`
  turns every whitespace run — `\u00A0` and tabs included — into one ordinary space, and a paragraph
  that merely *starts* with a bullet glyph becomes a real `<li>`. Only unambiguous glyphs count:
  `-` and `*` open too many Spanish sentences. The editor normalizes the same way at paste time
  (a Quill clipboard matcher), so the admin sees the real result while pasting.
- **The field already holds plain text** written before the editor existed. `richTextToHtml` detects
  it and turns its line breaks into paragraphs, so an old value renders right, loads into the editor
  right, and is upgraded the next time the area is saved.

Rendering is `[innerHTML]="value | richText"` with the `RichTextPipe` — never `bypassSecurityTrust*`,
so Angular's sanitizer still runs over the result. The pipe is also where `target="_blank"` and
`rel="noopener noreferrer"` are added to links: attributes worth having at render time but not worth
spending characters on in storage.

> **Outside this repo:** `dominodo.domi` feeds both fields into its `AmenityFactSheet` as plain text
> for the WhatsApp agent. Markup stored here reaches that prompt verbatim, so the fact sheet should
> strip tags before using them.

- **`core/`**: single instances and cross-cutting concerns; no business UI. The tenant and authz stores
  live here because they are set once and read everywhere.
- **`layout/`**: the top-navbar chrome, kept separate from features. Branding is pulled from `TenantStore`;
  nav items are filtered by `PermissionStore`/features so users only see what they can use.
- **`shared/ui/`**: reusable Tabler-based pieces; the generic paged `DataTable` is the notable one
  (ported 1:1 from `admin` — copy it rather than reinvent).
- **`features/*`**: one isolated, lazy-loaded domain each; `data-access` decouples data from presentation.

---

## 6. Routing

Everything is lazy. Login lives in a **blank** layout (no shell), branded from `TenantStore`. All other
routes hang off the `ShellComponent` (top navbar) and are protected by `authGuard` + `tenantMemberGuard`;
individual modules add a `permissionGuard('requests.view' | 'announcements.view' | …)`. The shell
defaults to `/requests` (the portal's primary job). The `400 Tenant.Unknown` bootstrap failure
short-circuits routing entirely — `tenantResolvedGuard` sends it to `/conjunto-no-encontrado` (§4.3).

**Tabbed pages get a URL per tab.** "Mi Conjunto" is the reference: `/tenant-info/contact`,
`/tenant-info/theme`, `/tenant-info/settings`, with `/tenant-info` redirecting to the first. The
section is a **route param** (`:section`), not three sibling routes, because Angular reuses the
component when only a param changes — the tabs stay mounted, so an unsaved draft survives a jump to
another tab. A small `canActivate` rejects an unknown section instead of silently showing the
default under a lying URL. Copy this shape for the next tabbed page.

A tab that is a **CRUD sub-feature** rather than a single form branches out of `:section` instead:
`/tenant-info/amenities` and `/tenant-info/knowledge-resources` each own a wrapper component that
repeats only the page chrome (header + `TenantInfoNavComponent`) around a `<router-outlet>` holding
list / `new` / `:id/edit`. There is nothing to preserve across a tab switch there, and the three
views are genuinely different pages. The tab bar itself is one list — `MI_CONJUNTO_NAV_TABS` in
`tenant-info-tabs.ts` — filtered by permission + tenant feature, so both kinds of tab render the
same way.

---

## 7. Feature patterns

Reference implementations that new features should mirror — the same CRUD template `admin` uses, so the
`domi-new-module` skill (see §11) applies here almost verbatim.

**Authentication.** `LoginComponent` (reactive phone + password) → `AuthService.login()`, which decodes
the JWT and stores the session in `AuthStore` (signals). Immediately after, it loads `GET /auth/current`
into `PermissionStore` + `AuthStore` (so the nav renders correctly and the header shows the real name/role)
and enters the portal. On a hard refresh, `authBootstrap` re-runs the same load for the rehydrated session. The login screen reads the
tenant name/logo/loginText from `TenantStore` for branding. `tenantInterceptor` adds `X-Tenant` on every
request; `authInterceptor` attaches the Bearer token (except `/auth/login`, `/auth/refresh`);
`errorInterceptor` attempts a single refresh-and-retry on 401 and maps `ProblemDetails` to Spanish messages
(by error code, §3).

**PQRS (Requests)** — the primary module. A **list** with server-side filters (status / type / priority /
category / free-text search) using the shared `DataTable`, and a **detail/manage page** at
`/requests/:id` that bundles the operations an administrator needs in one view:
- edit request fields (`PUT /requests/{id}`),
- advance the lifecycle status with an optional note (`PUT /requests/{id}/status`) — honoring the
  domain's state machine (`New → InReview → InProgress → Resolved → Closed`, plus `Rejected`/`Cancelled`/
  `Reopened`),
- post to the **timeline** (`RequestUpdate`: `Progress`/`Comment`/`Evidence`/`Resolution`, with an
  `isInternal` toggle for staff-only notes) — this is how an admin "responds",
- add a participant (`POST /requests/{id}/participants`) via an ng-bootstrap `NgbTypeahead` that searches
  the tenant's memberships server-side.

Because this portal is single-tenant, there is **no tenant filter and no slug-resolution dance** on the
detail page (contrast `admin`'s cross-tenant requests) — the `X-Tenant` header is already set globally.

**Announcements.** ✅ *Implemented* (list + detail + edit; no create — out of the initial scope). Fields
per the domain model (§3.4): `title`, `body`, free-form `category`, numeric `priority` (0 = highest),
`audienceType` (`AllTenant`/`ByTower`/`ByApartments`) with an `audienceFilter`, and `expiresAtUtc`. Notes:

- **List filters are `status` + `category` only** (plus paging) — these are the *only* filters
  `GET /announcements` exposes. There is **no** free-text search, priority, or audience filter; do not add
  UI for filters the API can't honor.
- **"Is it active?" is derived, never stored/edited.** An announcement is *Activo* (visible to residents)
  iff `status === 'Published'` **and** (`expiresAtUtc` is null or in the future). The derived display
  states — `Activo` / `Borrador` / `Expirado` / `Archivado` — come from one helper
  (`data-access/announcement-status.util.ts`, `getDisplayState`) reused by the list, detail and edit
  views (badge in the list "Estado" column and in the detail/edit headers).
- Status transitions `Draft → Published → Archived` are **actions** (`PUT …/publish`, `PUT …/archive`) on
  the detail view, not form fields. Publishing triggers resident notifications server-side, so it is
  behind an ng-bootstrap confirm modal. **Permission codes** (matching the API catalog exactly):
  list/detail need `announcements.view`; edit **and** publish/archive all need `announcements.edit`
  (there is no separate publish/archive code); create would need `announcements.create`. The server
  remains authoritative on every write.

The `DataTable` is generic and presentational: columns declared as data (value + optional badge/link
functions), server-side pagination via `PagedResult`, and it renders loading/error/empty states itself.

### 7.1 Adding your first module (on-ramp)

The scaffold is built so a module is a mechanical, `admin`-style exercise. To add e.g. PQRS:

1. Create `features/requests/` with `data-access/` (a service holding `items`/`paging`/`loading`/`error`
   signals + Observable writes, DTOs typed exactly as Swagger returns) and its list/detail components.
2. Add `requests.routes.ts` and register it as a **child of the shell** in `app.routes.ts`, guarded by
   `permissionGuard('requests.view')`.
3. Add its nav entry to `navItems` in `layout/navbar/navbar.component.ts` (it already filters by
   `PermissionStore.has` + `TenantStore.hasFeature`) — see the worked example in that file's class doc.
4. Register any new `<tabler-icon>` names in `app.config.ts` (`provideTablerIcons`).
5. Reuse `shared/ui/` (`DataTable`, `PageHeader`, `EmptyState`, `Spinner`) and `toMessage` from
   `core/http/problem-details.ts` for `ProblemDetails` field mapping.

The optional `nodo-new-module` skill (§11) automates exactly this.

---

## 8. Authorization in the client (how permissions shape the UI)

The JWT carries no permissions and no tenant. The client's picture of "what can this admin do here" comes
entirely from `GET /auth/current` (§3.1), cached in `PermissionStore`:

- **Navbar** items are filtered by `PermissionStore.has('…')` **and** `TenantStore.hasFeature('…')`.
- **Route guards**: `permissionGuard('requests.view')` etc. redirect to a "sin acceso" page when missing.
- **In-page affordances** (buttons like "Publicar", "Cambiar estado") are hidden/disabled by permission.
- **The server is still authoritative.** The UI is a convenience; a `403 ProblemDetails` is handled
  gracefully everywhere (surfaced, not swallowed). Never rely on hiding a button for security.

---

## 9. Conventions

Same as `dominodo.admin` — keep them identical so the skill and reviews transfer:

- **Standalone** components, `OnPush`, `inject()` (not constructor DI).
- Native `@if` / `@for` (no `*ngIf` / `*ngFor`). **Functional** guards/interceptors.
- kebab-case filenames; `.component.ts` / `.service.ts` / `.store.ts` / `.guard.ts` suffixes.
- DTOs typed **exactly** as the API returns them (camelCase); not renamed.
- **UI copy in Spanish**; code, identifiers, comments, and docs in **English**.
- List state lives in the `data-access` service as **signals** (`items`/`paging`/`loading`/`error`);
  write operations return **Observables** the component subscribes to and manages locally.
- Extend shared components (e.g. `DataTable`) only in a **backward-compatible** way (new inputs optional,
  defaults preserved).
- **Every `<tabler-icon name="x">` must have its `IconX` registered in `app.config.ts`** — unregistered
  icons render blank.

---

## 10. Verification

Following `admin`'s stance: **no unit tests, no automated test suite** — this is a deliberate, standing
decision by the owner. Do **not** write `.spec.ts` files, unit tests, integration tests, or add a test
runner (karma/jasmine/vitest/etc.) unless the owner explicitly asks. Verification is **manual** and every
change must `npm run build` with no type errors (Tabler Sass `@import` deprecation warnings are expected). A meaningful manual pass exercises the **tenant dimension**
explicitly, which `admin` cannot:

1. **Bootstrap:** load with `defaultTenantSlug` set → correct name/logo/colors on the login screen;
   unset the override and hit a real subdomain → same; hit an unknown slug → "conjunto not found" page.
2. **Header:** confirm every XHR carries `X-Tenant` (including `/auth/login` and `/tenant/current`).
3. **Auth:** login happy path + rejected credentials; a user with no membership in this tenant → 403 →
   "sin acceso" screen.
4. **Permissions:** a user missing `announcements.*` does not see the Announcements nav item and is
   redirected off its routes.
5. **Feature module** CRUD end-to-end, guard redirects, and `ProblemDetails` error mapping.

---

## 11. Recommended skills (for future feature work)

These are the Claude Code skills worth authoring in `.claude/skills/` once the scaffold exists. They are
described here (per the "docs only" scope) so the guidance is captured; create the files when you start
building modules. The first two are the payoff of keeping Nodo aligned with `admin`.

1. **`nodo-new-module`** ✅ *authored* (`.claude/skills/nodo-new-module/SKILL.md`) — *scaffold a CRUD feature
   module.* A near-clone of `dominodo.admin`'s `domi-new-module` skill, adapted to Nodo's single-tenant reality. Same interactive contract-gathering
   (identity, operations, endpoints/DTOs, list filters, form rules), same Roles-style reference pattern
   (data-access signals + Observable writes, `DataTable` list, one create/edit form, `ProblemDetails`
   mapping, icon registration). **Adaptations:** no tenant filter/slug-resolution in components (the header
   is global); gate the new nav item by `PermissionStore` + `TenantStore.features`; add a
   `permissionGuard` to its routes. Reuse `admin`'s `domi-new-module/SKILL.md` as the base.

2. **`nodo-request-workflow`** — *PQRS-specific helper.* Encodes the `Request` lifecycle state machine and
   the `RequestUpdate` timeline semantics so status-transition UIs and "respond" flows are built
   consistently (valid transitions, internal-vs-public updates, participant management). PQRS is the
   portal's core module and has non-trivial rules worth codifying.

3. **`nodo-verify`** — *the manual verification checklist as a runnable skill.* Boots the API + `npm start`,
   walks the tenant-dimension checks in §10 (bootstrap under override vs subdomain, header presence,
   no-membership 403, permission-gated nav), and reports. Compensates for the no-tests policy.

4. **`nodo-api-contract`** — *sync client DTOs with Swagger.* Fetches `/swagger/v1/swagger.json`, diffs it
   against a feature's `data-access/*.models.ts`, and flags drift (renamed fields, new enums, changed
   nullability). Useful because DTOs are hand-typed to match the API exactly.

> Skills are optional accelerators, not architecture. Author them lazily — write `nodo-new-module` first
> (it pays back on module two), and the rest when the corresponding pain shows up.

---

## 12. Setup (done — foundation scaffold shipped)

The scaffold described in this doc has been built. For reference, it was created with:

```bash
ng new dominodo-nodo --style=scss --routing --ssr=false --directory .
npm i @tabler/core@^1.4 @ng-bootstrap/ng-bootstrap@^19 @popperjs/core angular-tabler-icons@^3.26 jwt-decode@^4
```

- `npm start` → dev server on **`http://localhost:4201`** (4201, not 4200, to avoid clashing with `admin`).
- `app.config.ts` wires the router, `HttpClient` with the **three** interceptors (tenant → auth → error),
  the icons provider, and the **`provideAppInitializer` tenant bootstrap** (§4.3).
- `styles.scss` (Tabler + overrides) registered in `angular.json`; `environment.development.ts` sets
  `apiBaseUrl`, `baseDomain`, `defaultTenantSlug` (dev override), and `ignoredHosts`.
- The Tabler **top-navbar** layout is the base for `layout/` (not the sidebar layout).
- A repo-root `.npmrc` sets `legacy-peer-deps=true`; Tabler v1 Sass `@import` deprecation warnings are
  expected and originate in Tabler.

**Still open (TODO, non-blocking):** confirm the prod `baseDomain` (placeholder `nodo.dominodo.com`) and a
real dev `defaultTenantSlug` (placeholder `demo`); both live in `src/environments/`.

---

## 13. Relationship to `dominodo.admin` (at a glance)

| Aspect | `dominodo.admin` (SuperAdmin) | `dominodo.nodo` (tenant admin) |
| --- | --- | --- |
| Tenant scope | **Cross-tenant**; picks tenant per action | **Single tenant**, fixed by domain |
| `X-Tenant` header | Only on tenant-scoped calls | **Every** call |
| Tenant chosen via | `?tenant=` query / dropdowns | **Domain/subdomain**, never in UI |
| Entry gate | `superAdminGuard` (role includes `SuperAdmin`) | `tenantMemberGuard` + per-module `permissionGuard` |
| Branding | Static (platform) | **Per-tenant**, loaded at bootstrap |
| Layout | Sidebar | **Top navbar** |
| Modules | Roles, Users, Tenants, Settings, Notifications, Requests, Announcements (all cross-tenant) | Auth, PQRS, Announcements (this tenant only) |

Everything not in this table is intentionally the same. When in doubt, do what `admin` does.
