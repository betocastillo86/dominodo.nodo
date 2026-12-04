import type { ProblemDetails } from './problem-details';

/**
 * Spanish copy for a ProblemDetails, chosen by its code. A function receives the
 * whole problem for the few codes whose English `detail` carries a number worth
 * keeping (a limit, a capacity); everything else is a plain sentence.
 */
export type ApiErrorMessage = string | ((problem: ProblemDetails) => string);

/**
 * Every error code `dominodo.api` can return, mapped to the Spanish sentence the
 * portal shows.
 *
 * The API puts the CODE in ProblemDetails' `title` and an English sentence in
 * `detail` (`ErrorResults.ToProblem`), so the code is what we key on and the
 * `detail` is never shown — UI copy is Spanish. `toMessage` reads this table;
 * a code missing from it falls back to a generic sentence by HTTP status (and
 * logs a warning in dev), so a new API code shows something sensible but still
 * belongs here.
 *
 * Kept in sync with the API by `npm run check:error-codes`, which scans
 * `../dominodo.api/src` and lists the codes missing from this table. Feature
 * mappers (`reservation-errors.ts`, `reservation-action-errors.ts`) override a
 * code only when their audience needs different words; this is the default.
 *
 * Grouped by the code's prefix, alphabetically, one key per code.
 */
export const API_ERROR_MESSAGES: Record<string, ApiErrorMessage> = {
  // ── Cross-cutting ──────────────────────────────────────────────────────────
  'Validation.Failed': 'Algunos datos no son válidos. Revisa el formulario e inténtalo de nuevo.',
  'RateLimit.Exceeded': 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
  'Handoff.InvalidTicket':
    'Este enlace ya no es válido. Es posible que haya expirado o que ya se haya usado.',
  'Handoff.OutOfScope': 'Este enlace no permite realizar esta acción.',

  // ── Auth / users ───────────────────────────────────────────────────────────
  'Auth.AccountNotActive': 'Tu cuenta no está activa. Comunícate con la administración.',
  // Login and change-password share the code; only the English detail tells them apart.
  'Auth.InvalidCredentials': (p) =>
    /current password/i.test(p.detail ?? '')
      ? 'La contraseña actual es incorrecta.'
      : 'El teléfono o la contraseña son incorrectos.',
  'Auth.InvalidRefreshToken': 'Tu sesión expiró. Inicia sesión nuevamente.',
  'Auth.UserNotFound': 'Tu usuario ya no existe. Inicia sesión nuevamente.',
  'Email.Invalid': 'El correo electrónico no es válido.',
  'Gateway.IdentityNotResolvable': 'No pudimos identificar al usuario.',
  'Gateway.InvalidCredential': 'La credencial de integración no es válida.',
  'Gateway.InvalidRefreshToken': 'Tu sesión expiró. Inicia sesión nuevamente.',
  'Gateway.UserNotFound': 'No pudimos identificar al usuario.',
  'Otp.Expired': 'El código de verificación expiró. Solicita uno nuevo.',
  'Otp.Invalid': 'El código de verificación no es válido.',
  'Otp.NotFound': 'No hay un código de verificación activo para este teléfono. Solicita uno nuevo.',
  'Otp.TooManyAttempts': 'Demasiados intentos con el código de verificación. Solicita uno nuevo.',
  'PasswordReset.Expired': 'El enlace de recuperación expiró. Solicita uno nuevo.',
  'PasswordReset.InvalidToken': 'El enlace de recuperación no es válido o ya se usó.',
  'Phone.Invalid': 'El teléfono no tiene un formato válido (por ejemplo, +573001234567).',
  'Phone.Required': 'El teléfono es obligatorio.',
  'User.AlreadyActive': 'El usuario ya está activo.',
  'User.DocumentIncomplete': 'El tipo y el número de documento van juntos: completa ambos o deja ambos vacíos.',
  'User.DocumentNumberTooLong': (p) => tooLong('El número de documento', p),
  'User.DocumentTypeInvalid': 'Tipo de documento no reconocido. Usa CC, CE, NIT o Pasaporte.',
  'User.EmailAlreadyRegistered': 'Ya existe un usuario con este correo electrónico.',
  'User.EmailTaken': 'Este correo electrónico ya pertenece a otro usuario.',
  'User.FirstNameRequired': 'El nombre es obligatorio.',
  'User.FirstNameTooLong': (p) => tooLong('El nombre', p),
  'User.LastNameRequired': 'El apellido es obligatorio.',
  'User.LastNameTooLong': (p) => tooLong('El apellido', p),
  'User.NotFound': 'El usuario no existe.',
  'User.PasswordHashRequired': 'La contraseña es obligatoria.',
  'User.PasswordNotSet': 'La cuenta aún no tiene contraseña. Usa la opción de recuperar contraseña.',
  'User.PhoneAlreadyRegistered': 'Ya existe un usuario con este teléfono.',
  'User.PhoneAlreadyVerified': 'El teléfono ya está verificado.',
  'User.TooManyAdditionalEmails': (p) => tooMany('correos adicionales', p),
  'User.TooManyAdditionalPhones': (p) => tooMany('celulares adicionales', p),

  // ── Memberships, roles, invitations ────────────────────────────────────────
  'Invitation.AlreadyAccepted': 'Esta persona ya aceptó una invitación a este conjunto.',
  'Invitation.AlreadyPending': 'Ya existe una invitación activa para esta persona.',
  'Invitation.EmailRequired': 'Para invitar a alguien que no está registrado se necesita su correo.',
  'Invitation.NotPending': 'Solo se puede renovar una invitación pendiente.',
  'Membership.AlreadyExists': 'Este usuario ya pertenece a este conjunto.',
  'Membership.AlreadySuspended': 'La membresía ya está suspendida.',
  'Membership.ApartmentNotFound': 'El apartamento no existe en este conjunto.',
  'Membership.FirstNameRequired': 'Para registrar a un residente por teléfono se necesita su nombre.',
  'Membership.NoEmail': 'La persona no tiene correo registrado; indica uno.',
  'Membership.NotActive': 'Solo se puede suspender una membresía activa.',
  'Membership.NotFound': 'No hay una membresía por aceptar en este conjunto.',
  'Membership.NotInvited': 'Solo se puede aceptar una membresía invitada.',
  'Membership.NotSuspended': 'Solo se puede readmitir una membresía suspendida.',
  'Membership.RelationInvalid': 'La relación debe ser Propietario o Arrendatario.',
  'Membership.RelationRequired': 'La relación con el apartamento es obligatoria.',
  'Membership.RoleNotFound': 'El rol no existe.',
  'Membership.RoleNotTenantScoped': 'Ese rol no se puede asignar dentro de un conjunto.',
  'Membership.TenantRequired': 'Falta el conjunto.',
  'Membership.UserRequired': 'El usuario es obligatorio.',
  'Role.InvalidPermissions': 'Uno o más permisos no existen.',
  'Role.NameAlreadyExists': 'Ya existe un rol con este nombre.',
  'Role.NameRequired': 'El nombre del rol es obligatorio.',
  'Role.NotFound': 'El rol no existe.',
  'Role.SystemImmutable': 'Los roles del sistema no se pueden modificar.',

  // ── Tenant ─────────────────────────────────────────────────────────────────
  'Branding.LogoKeyMismatch': 'El logo no corresponde a los archivos de este conjunto. Súbelo de nuevo.',
  'SeedTenantDefaults.TenantRequired': 'Falta el conjunto.',
  'SystemSetting.AlreadyExists': 'Ya existe una configuración con esta clave.',
  'SystemSetting.KeyRequired': 'La clave de la configuración es obligatoria.',
  'SystemSetting.NotFound': 'La configuración no existe.',
  'SystemSetting.ValueRequired': 'El valor de la configuración es obligatorio.',
  'Tenant.AlreadyActive': 'El conjunto ya está activo.',
  'Tenant.AlreadyOnboarding': 'El conjunto ya está en proceso de alistamiento.',
  'Tenant.AlreadySuspended': 'El conjunto ya está suspendido.',
  'Tenant.Inactive': 'Este conjunto no está activo.',
  'Tenant.InvalidSlug': 'El identificador solo puede tener minúsculas, números y guiones.',
  'Tenant.InvalidStatus': 'El estado del conjunto no es válido.',
  'Tenant.NameRequired': 'El nombre del conjunto es obligatorio.',
  'Tenant.NotFound': 'El conjunto no existe.',
  'Tenant.Required': 'No se pudo identificar el conjunto.',
  'Tenant.SlugAlreadyExists': 'Ya existe un conjunto con este identificador.',
  'Tenant.Unknown': 'El conjunto no existe.',
  'TenantFile.ContentTypeNotAllowed': 'Este tipo de archivo no está permitido aquí.',
  'TenantFile.UnknownPurpose': 'Este tipo de carga de archivo no está soportado.',

  // ── Apartments, residents, account statements ──────────────────────────────
  'AccountStatement.BalanceNegative': 'El saldo actual no puede ser negativo.',
  'Apartment.AdministrationFeeNegative': 'El valor de administración no puede ser negativo.',
  'Apartment.AlreadyExists': 'Ya existe un apartamento con esa torre y ese número.',
  'Apartment.AnnexSeparatorNotAllowed': 'Los anexos no pueden contener el carácter «|».',
  'Apartment.NotAMember': 'No eres miembro activo de este conjunto.',
  'Apartment.NotFound': 'El apartamento no existe.',
  'Apartment.NumberInvalid': 'El número del apartamento debe ser un entero entre 1 y 32767.',
  // Annex codes built by interpolation (`Apartment.{ParkingSpot|StorageUnit}…`) are invisible to
  // `check:error-codes`; keep them in step with `ApartmentAnnexes.NormalizeLabels` by hand.
  'Apartment.ParkingSpotRequired': 'Hay un parqueadero sin número.',
  'Apartment.ParkingSpotTooLong': (p) => tooLong('Cada parqueadero', p),
  'Apartment.StorageUnitRequired': 'Hay un depósito sin número.',
  'Apartment.StorageUnitTooLong': (p) => tooLong('Cada depósito', p),
  'Apartment.TenantRequired': 'Falta el conjunto.',
  'Apartment.TooManyParkingSpots': (p) => tooMany('parqueaderos', p),
  'Apartment.TooManyStorageUnits': (p) => tooMany('depósitos', p),
  'Apartment.TooManyVehicles': (p) => tooMany('vehículos', p),
  'Apartment.TowerNotAllowed': (p) => {
    const tower = /'([^']*)'/.exec(p.detail ?? '')?.[1];
    return tower
      ? `La torre «${tower}» no está registrada en el conjunto.`
      : 'La torre no está registrada en el conjunto.';
  },
  'Apartment.VehicleModelTooLong': (p) => tooLong('El modelo del vehículo', p),
  'Apartment.VehiclePlateRequired': 'Todos los vehículos necesitan placa.',
  'Apartment.VehiclePlateTooLong': (p) => tooLong('La placa', p),
  'ApartmentResident.AlreadyAssigned': 'Esta persona ya es residente activo de este apartamento.',
  'ApartmentResident.AlreadyEnded': 'Esta residencia ya terminó.',
  'ApartmentResident.NotActive': 'Solo una residencia activa puede ser la del propietario principal.',
  'ApartmentResident.NotAnOwner': 'Solo un propietario puede ser el propietario principal.',
  'ApartmentResident.NotFound': 'La residencia no existe en este apartamento.',
  'ApartmentResident.UserRequired': 'El residente es obligatorio.',
  'Residency.NotLivingHere': 'No figuras como residente activo de este conjunto.',
  'Residency.NotLivingInApartment': 'No figuras como residente activo de ese apartamento.',

  // ── Bulk imports (apartments + account statements share the wording) ──────
  ...importMessages('ApartmentImport'),
  'ApartmentImport.ApartmentRequired': 'El apartamento es obligatorio.',
  'ApartmentImport.FileEmpty': 'El archivo tiene encabezado pero ninguna fila de datos.',
  'ApartmentImport.HeaderInvalid':
    'La primera fila del archivo debe ser el encabezado con las columnas obligatorias.',
  'ApartmentImport.HeaderAdministrationFeeMoved':
    'La columna «valor_administracion» ya no va en esta carga: quítala y cárgala con la carga de estados de cuenta.',
  'ApartmentImport.PhoneRequired': 'Cada fila de residente necesita un teléfono.',
  'ApartmentImport.VehicleInvalid':
    'Un vehículo no tiene el formato esperado. Usa PLACA o PLACA (Modelo), separados por /.',
  ...importMessages('AccountStatementImport'),
  'AccountStatementImport.FileEmpty': 'El archivo está vacío.',
  'AccountStatementImport.HeaderInvalid':
    'La primera fila del archivo debe ser el encabezado con las columnas esperadas.',
  'AccountStatementImport.HeaderLegacyApartment':
    'La columna «apartamento» ya no se usa: separa la unidad en las columnas «torre» y «apto».',

  // ── Requests (PQRS) ────────────────────────────────────────────────────────
  'Request.ApartmentAmbiguous':
    'El residente vive en más de un apartamento; indica a cuál corresponde la solicitud.',
  'Request.ApartmentNotFound': 'El apartamento indicado no existe.',
  'Request.AssigneeRequired': 'El responsable es obligatorio.',
  'Request.AuthorRequired': 'El autor es obligatorio.',
  'Request.CategoryRequired': 'La categoría es obligatoria.',
  'Request.DescriptionRequired': 'La descripción es obligatoria.',
  'Request.FeatureDisabled': 'Este conjunto no tiene habilitadas las solicitudes (PQRS).',
  'Request.Forbidden': 'No tienes permiso para actualizar esta solicitud.',
  'Request.InvalidTransition':
    'La solicitud no puede pasar a ese estado desde el estado actual. Actualiza la página.',
  'Request.NotAMember': 'No eres miembro activo de este conjunto.',
  'Request.NotAResidentOfApartment': 'La persona no es residente activa de ese apartamento.',
  'Request.NotFound': 'La solicitud no existe.',
  'Request.NotResolved': 'Solo se puede cerrar automáticamente una solicitud resuelta.',
  'Request.ReporterRequired': 'Quien reporta es obligatorio.',
  'Request.SameStatus': 'La solicitud ya está en ese estado.',
  'Request.TenantRequired': 'Falta el conjunto.',
  'Request.Terminal': 'Una solicitud cerrada no se puede modificar.',
  'Request.TitleRequired': 'El título es obligatorio.',
  ...attachmentMessages('RequestAttachment'),
  'RequestAttachment.KeyMismatch': 'El archivo no corresponde a esta solicitud. Súbelo de nuevo.',
  'RequestAttachment.NotFound': 'El adjunto no existe.',
  'RequestAttachment.NotUploaded': 'La imagen no terminó de subirse. Adjúntala de nuevo.',
  'RequestAttachment.TooLarge': 'La imagen no puede superar los 5 MB.',
  'RequestAttachment.UpdateNotFound': 'La actualización indicada no pertenece a esta solicitud.',
  'RequestCategory.AlreadyActive': 'La categoría ya está activa.',
  'RequestCategory.AlreadyInactive': 'La categoría ya está inactiva.',
  'RequestCategory.CodeRequired': 'El código de la categoría es obligatorio.',
  'RequestCategory.CodeTaken': 'Ya existe una categoría con ese código.',
  'RequestCategory.DescriptionRequired': 'La descripción de la categoría es obligatoria.',
  'RequestCategory.Inactive': 'La categoría seleccionada no está activa.',
  'RequestCategory.NameRequired': 'El nombre de la categoría es obligatorio.',
  'RequestCategory.NotFound': 'La categoría no existe.',
  'RequestParticipant.AlreadyParticipant': 'Esta persona ya participa en la solicitud.',
  'RequestParticipant.UserRequired': 'El participante es obligatorio.',

  // ── Announcements ──────────────────────────────────────────────────────────
  'Announcement.AlreadyArchived': 'El comunicado ya está archivado.',
  'Announcement.Archived': 'Un comunicado archivado no se puede editar.',
  'Announcement.BodyRequired': 'El contenido es obligatorio.',
  'Announcement.CategoryRequired': 'La categoría es obligatoria.',
  'Announcement.FeatureDisabled': 'Este conjunto no tiene habilitados los comunicados.',
  'Announcement.Forbidden': 'No tienes permiso para ver los comunicados de este conjunto.',
  'Announcement.NotDraft': 'Solo se puede publicar un comunicado en borrador.',
  'Announcement.NotFound': 'El comunicado no existe.',
  'Announcement.TenantRequired': 'Falta el conjunto.',
  'Announcement.TitleRequired': 'El título es obligatorio.',

  // ── Knowledge resources ────────────────────────────────────────────────────
  'KnowledgeResource.Archived': 'Un recurso archivado no se puede editar.',
  'KnowledgeResource.BodyRequired': 'El contenido es obligatorio.',
  'KnowledgeResource.Forbidden': 'No tienes permiso para ver los recursos de este conjunto.',
  'KnowledgeResource.InvalidTransition':
    'El recurso no puede pasar a ese estado desde el estado actual. Actualiza la página.',
  'KnowledgeResource.NotFound': 'El recurso no existe.',
  'KnowledgeResource.TenantRequired': 'Falta el conjunto.',
  'KnowledgeResource.TitleRequired': 'El título es obligatorio.',

  // ── Amenities (social areas) + their reservation policy ────────────────────
  'Amenity.DuplicatePhotoKey': 'Hay fotos repetidas.',
  'Amenity.FeatureDisabled': 'Este conjunto no tiene habilitadas las áreas sociales.',
  'Amenity.Forbidden': 'No tienes permiso para ver las áreas sociales de este conjunto.',
  'Amenity.MaxAttendeesPerReservationExceedsOccupancy':
    'El máximo de personas por reserva no puede superar el aforo máximo del área.',
  'Amenity.MaxOccupancyInvalid': 'El aforo máximo debe ser mayor que cero.',
  'Amenity.NameRequired': 'El nombre es obligatorio.',
  'Amenity.NameTooLong': (p) => tooLong('El nombre', p),
  'Amenity.NotFound': 'El área social no existe.',
  'Amenity.PhotoKeyInvalid': 'Una de las fotos no corresponde a este conjunto. Súbela de nuevo.',
  'Amenity.PhotoKeyRequired': 'Una de las fotos está vacía. Súbela de nuevo.',
  'Amenity.PhotoRequired': 'Agrega al menos una foto.',
  'Amenity.PolicyRequired': 'Las reglas de reserva son obligatorias.',
  'Amenity.TenantRequired': 'Falta el conjunto.',
  'Amenity.TooManyPhotos': (p) => {
    const max = firstNumber(p);
    return max ? `Un área social puede tener máximo ${max} fotos.` : 'El área social tiene demasiadas fotos.';
  },
  // Administrative blocks (API ADR-0031).
  'AmenityBlock.ActorRequired': 'No pudimos identificar quién cancela el bloqueo. Inicia sesión nuevamente.',
  'AmenityBlock.AlreadyCancelled': 'Este bloqueo ya está cancelado. Actualiza el listado.',
  'AmenityBlock.AmenityRequired': 'Selecciona el área social.',
  // The reservation codes travel only in the English detail (`Error` carries no metadata), so they
  // are lifted from it: without them the administrator cannot tell which bookings to cancel.
  'AmenityBlock.ConflictsWithReservations': (p) => {
    const codes = (p.detail ?? '').match(/\bR\d{3,7}\b/g);
    return codes?.length
      ? `Hay reservas pendientes o confirmadas en ese rango: ${codes.join(', ')}. Cancélalas primero y vuelve a intentarlo.`
      : 'Hay reservas pendientes o confirmadas en ese rango. Cancélalas primero y vuelve a intentarlo.';
  },
  'AmenityBlock.EndsInPast': 'El bloqueo debe terminar en el futuro.',
  'AmenityBlock.InvalidRange': 'El fin del bloqueo debe ser posterior a su inicio.',
  'AmenityBlock.NotFound': 'El bloqueo no existe. Actualiza el listado.',
  'AmenityBlock.NotesTooLong': (p) => tooLong('Las notas', p),
  'AmenityBlock.TenantRequired': 'Falta el conjunto.',
  'AmenityBlock.TitleRequired': 'El título es obligatorio.',
  'AmenityBlock.TitleTooLong': (p) => tooLong('El título', p),
  'AmenityPhoto.ContentTypeNotAllowed':'Este tipo de archivo no está permitido para fotos.',
  'AmenityPhoto.Forbidden': 'No tienes permiso para subir fotos de áreas sociales.',
  'ReservationPolicy.AdditionalServicesTooLong': (p) => tooLong('Los servicios adicionales', p),
  'ReservationPolicy.CancelBeforeTotalDaysInvalid': (p) => {
    const max = firstNumber(p);
    return max
      ? `El plazo de cancelación debe estar entre 0 y ${max} días.`
      : 'El plazo de cancelación no es válido.';
  },
  'ReservationPolicy.DayOfWeekInvalid': 'Uno de los horarios tiene un día de la semana no válido.',
  'ReservationPolicy.MaxAttendeesPerReservationInvalid':
    'El máximo de personas por reserva debe ser mayor que cero.',
  'ReservationPolicy.MaxHoursInvalid': 'La duración máxima no puede ser menor que la mínima.',
  'ReservationPolicy.MaxPerDayPerApartmentInvalid':
    'El límite diario de reservas por apartamento debe ser mayor que cero.',
  'ReservationPolicy.MinHoursInvalid': 'La duración mínima debe ser de al menos una hora.',
  'ReservationPolicy.PaymentProofExpiryHoursInvalid':
    'El plazo para enviar el comprobante de pago debe ser mayor que cero horas.',
  'ReservationPolicy.PendingExpiryHoursInvalid':
    'El plazo de vencimiento de las reservas pendientes debe ser mayor que cero horas.',
  'ReservationPolicy.PriceInvalid': 'El precio debe ser mayor que cero.',
  'ReservationPolicy.PriceRequired': 'Indica el precio, porque el área exige pago.',
  'ReservationPolicy.SlotInvalid': 'Un horario no puede abrir y cerrar a la misma hora.',
  'ReservationPolicy.SlotsOverlap': 'Hay dos horarios que se cruzan, dentro de un día o con el día siguiente.',
  'ReservationPolicy.UsageRulesTooLong': (p) => tooLong('Las reglas de uso', p),

  // ── Reservations ───────────────────────────────────────────────────────────
  'Reservation.ActorRequired': 'Falta quién realiza la acción.',
  'Reservation.AlreadyStarted': 'La reserva ya empezó, así que no se puede modificar.',
  'Reservation.AmenityNotAvailable': 'El área social está temporalmente fuera de servicio.',
  'Reservation.AmenityNotFound': 'El área social no existe.',
  'Reservation.AmenityRequired': 'El área social es obligatoria.',
  'Reservation.AmountInvalid': 'El valor pagado no puede ser negativo.',
  'Reservation.ApartmentAmbiguous':
    'La persona vive en más de un apartamento; indica a nombre de cuál es la reserva.',
  'Reservation.ApartmentDailyLimitReached': (p) => {
    const max = firstNumber(p);
    return max
      ? `El apartamento ya alcanzó el máximo de ${max} reserva(s) diaria(s) para esta área.`
      : 'El apartamento ya alcanzó el máximo de reservas diarias para esta área.';
  },
  'Reservation.ApartmentNotFound': 'El apartamento no existe.',
  'Reservation.ApartmentOverdue':
    'El apartamento tiene saldo en mora y esta área social solo se puede reservar estando al día.',
  'Reservation.ApartmentRequired': 'El apartamento es obligatorio.',
  'Reservation.AttendeesExceedCapacity': (p) => {
    const max = firstNumber(p);
    return max
      ? `El número de asistentes supera el aforo del área (${max} personas).`
      : 'El número de asistentes supera el aforo del área.';
  },
  'Reservation.AttendeesExceedPerReservationLimit': (p) => {
    const max = firstNumber(p);
    return max
      ? `Esta área permite máximo ${max} persona(s) por reserva.`
      : 'El número de asistentes supera el máximo de personas por reserva del área.';
  },
  'Reservation.AttendeesRequired': 'Indica cuántas personas asistirán.',
  'Reservation.BeneficiaryNotResident':
    'La persona elegida no es residente activa de ese apartamento.',
  'Reservation.CancellationWindowClosed': (p) => {
    const days = firstNumber(p);
    return days
      ? `Una reserva confirmada solo se puede cancelar con al menos ${days} día(s) de anticipación.`
      : 'Ya pasó el plazo de cancelación que exige el área para esta reserva.';
  },
  'Reservation.CodeRequired': 'El código de la reserva es obligatorio.',
  'Reservation.CommentTooLong': (p) => tooLong('El comentario', p),
  'Reservation.DayAlreadyBooked': 'Esta área ya tiene una reserva ese día.',
  'Reservation.DeadlineNotReached': 'Todavía no ha vencido ningún plazo de esta reserva.',
  'Reservation.DurationNotWholeHours': 'La reserva debe durar un número exacto de horas.',
  'Reservation.DurationTooLong': (p) => {
    const max = firstNumber(p);
    return max ? `La reserva no puede durar más de ${max} hora(s).` : 'La reserva es demasiado larga.';
  },
  'Reservation.DurationTooShort': (p) => {
    const min = firstNumber(p);
    return min ? `La reserva debe durar al menos ${min} hora(s).` : 'La reserva es demasiado corta.';
  },
  'Reservation.FeatureDisabled': 'Este conjunto no tiene habilitadas las reservas de áreas sociales.',
  'Reservation.Forbidden': 'No tienes permiso para realizar esta acción sobre la reserva.',
  'Reservation.NoResidency': 'No figuras como residente activo de este conjunto.',
  'Reservation.NotAMember': 'No eres miembro activo de este conjunto.',
  'Reservation.NotAResident': 'No figuras como residente activo de ese apartamento.',
  'Reservation.NotCancellable': 'Solo se puede cancelar una reserva pendiente o confirmada.',
  'Reservation.NotFound': 'La reserva no existe.',
  'Reservation.NotPending': 'Esta reserva ya no está pendiente. Actualiza la página.',
  'Reservation.NotReschedulable': 'Solo se puede reprogramar una reserva pendiente o confirmada.',
  'Reservation.OnBehalfNotAllowed':
    'Solo la administración puede reservar a nombre de otro residente.',
  'Reservation.OutsideOpeningHours': 'El horario elegido está por fuera del horario de atención del área.',
  'Reservation.ProofsNotAllowed':
    'Solo se pueden adjuntar comprobantes a una reserva pendiente o confirmada.',
  'Reservation.ReasonRequired': 'Escribe el motivo.',
  'Reservation.ReasonTooLong': (p) => tooLong('El motivo', p),
  'Reservation.SlotBlocked': 'La administración bloqueó el área en ese horario. Elige otro.',
  'Reservation.SlotTaken': 'Ese horario ya está reservado. Elige otro.',
  'Reservation.StartInPast': 'Ese horario ya pasó. Elige uno más adelante.',
  'Reservation.StartNotOnTheHour': 'La reserva debe empezar en una hora en punto.',
  'Reservation.TenantRequired': 'Falta el conjunto.',
  'Reservation.TooManyPaymentProofs': (p) => {
    const max = firstNumber(p);
    return max
      ? `Una reserva puede tener máximo ${max} comprobantes de pago.`
      : 'La reserva ya tiene el máximo de comprobantes de pago.';
  },
  'Reservation.UserRequired': 'El titular de la reserva es obligatorio.',
  'Reservation.WindowInvalid': 'La reserva debe terminar después de empezar.',
  ...attachmentMessages('ReservationPaymentProof'),
  'ReservationPaymentProof.KeyMismatch': 'El archivo no corresponde a esta reserva. Súbelo de nuevo.',
  'ReservationPaymentProof.NotFound': 'El comprobante de pago no existe.',

  // ── Community events + registrations ───────────────────────────────────────
  'CommunityEvent.CapacityBelowRegistered': 'El cupo no puede quedar por debajo de las personas ya inscritas.',
  'CommunityEvent.CapacityInvalid': 'El cupo debe ser de al menos 1 persona.',
  'CommunityEvent.DescriptionRequired': 'La descripción del evento es obligatoria.',
  'CommunityEvent.DetailsRequired': 'Faltan los datos del evento.',
  'CommunityEvent.DurationInvalid': 'La duración debe ser un número entero de horas dentro del rango permitido.',
  'CommunityEvent.FeatureDisabled': 'Este conjunto no tiene habilitados los eventos.',
  'CommunityEvent.Forbidden': 'No tienes permiso para ver este evento.',
  'CommunityEvent.HasActiveRegistrations':
    'El evento tiene inscripciones pendientes o confirmadas. Cancélalas o recházalas antes de eliminarlo.',
  'CommunityEvent.ImageKeyInvalid': 'La imagen no es válida. Súbela de nuevo.',
  'CommunityEvent.MaxPeoplePerApartmentBelowRegistered':
    'El máximo por apartamento no puede quedar por debajo de las personas que ya inscribió un apartamento.',
  'CommunityEvent.MaxPeoplePerApartmentInvalid': 'El máximo por apartamento debe ser de al menos 1 persona.',
  'CommunityEvent.NameRequired': 'El nombre del evento es obligatorio.',
  'CommunityEvent.NameTooLong': (p) => {
    const max = firstNumber(p);
    return max
      ? `El nombre no puede superar los ${max} caracteres.`
      : 'El nombre del evento es demasiado largo.';
  },
  'CommunityEvent.NotAMember': 'No eres miembro activo de este conjunto.',
  'CommunityEvent.NotFound': 'El evento no existe.',
  'CommunityEvent.PaymentRequiresConfirmation': 'Un evento con costo debe requerir confirmación.',
  'CommunityEvent.PlaceRequired': 'El lugar del evento es obligatorio.',
  'CommunityEvent.PriceInvalid': 'Un precio no puede ser negativo.',
  'CommunityEvent.PriceRequired': 'Un evento con costo necesita el precio para residentes y para invitados.',
  'CommunityEvent.RegistrationClosesAfterStart': 'Las inscripciones no pueden cerrar después de que empiece el evento.',
  'CommunityEvent.StartRequired': 'La fecha de inicio es obligatoria.',
  'CommunityEvent.TenantRequired': 'Falta el conjunto.',
  'CommunityEventImage.ContentTypeNotAllowed': 'Solo puedes subir imágenes PNG, JPG o WebP.',
  'CommunityEventImage.Forbidden': 'No tienes permiso para subir imágenes de eventos.',
  'EventRegistration.ActorRequired': 'No pudimos identificar quién realiza la acción.',
  'EventRegistration.ApartmentAlreadyRegistered':
    'Ese apartamento ya tiene una inscripción vigente en este evento. Edítala para sumar personas.',
  'EventRegistration.ApartmentAmbiguous': 'Indica el apartamento: la persona vive en más de uno.',
  'EventRegistration.ApartmentNotFound': 'El apartamento no existe.',
  'EventRegistration.ApartmentRequired': 'El apartamento es obligatorio.',
  'EventRegistration.AttendeeNameRequired': 'Cada asistente debe tener un nombre.',
  'EventRegistration.AttendeeNameTooLong': (p) => {
    const max = firstNumber(p);
    return max
      ? `El nombre de un asistente no puede superar los ${max} caracteres.`
      : 'El nombre de un asistente es demasiado largo.';
  },
  'EventRegistration.AttendeesRequired': 'Agrega al menos un asistente.',
  'EventRegistration.BeneficiaryNotResident': 'Esta persona no vive en el apartamento. Solo quien vive ahí puede ser titular.',
  'EventRegistration.BeneficiaryRequired':
    'Elige el residente que queda como titular: debe vivir en el apartamento.',
  'EventRegistration.CapacityExceeded': (p) => {
    const left = firstNumber(p);
    return left !== null && left !== undefined
      ? `No hay cupo suficiente: quedan ${left} lugar(es) para este evento.`
      : 'No hay cupo suficiente para este evento.';
  },
  'EventRegistration.CommentTooLong': (p) => {
    const max = firstNumber(p);
    return max
      ? `El comentario no puede superar los ${max} caracteres.`
      : 'El comentario es demasiado largo.';
  },
  'EventRegistration.EventNotAvailable': 'El evento no está disponible: está deshabilitado.',
  'EventRegistration.EventNotFound': 'El evento no existe.',
  'EventRegistration.EventRequired': 'El evento es obligatorio.',
  'EventRegistration.FeatureDisabled': 'Este conjunto no tiene habilitados los eventos.',
  'EventRegistration.Forbidden': 'No tienes permiso para realizar esta acción sobre la inscripción.',
  'EventRegistration.MaxPeoplePerApartmentExceeded': (p) => {
    const max = firstNumber(p);
    return max
      ? `Un apartamento puede inscribir máximo ${max} personas en este evento.`
      : 'Superaste el máximo de personas por apartamento de este evento.';
  },
  'EventRegistration.NoResidency': 'No figuras como residente activo de este conjunto.',
  'EventRegistration.NotAMember': 'No eres miembro activo de este conjunto.',
  'EventRegistration.NotAResident': 'No figuras como residente activo de ese apartamento.',
  'EventRegistration.NotCancellable': 'Solo se puede cancelar una inscripción pendiente o confirmada.',
  'EventRegistration.NotEditable': 'Solo se puede editar una inscripción pendiente o confirmada.',
  'EventRegistration.NotFound': 'La inscripción no existe.',
  'EventRegistration.NotPending': 'Solo se puede confirmar o rechazar una inscripción pendiente.',
  'EventRegistration.OnBehalfNotAllowed': 'No tienes permiso para inscribir a nombre de otro residente.',
  'EventRegistration.RegistrationClosed': 'Las inscripciones de este evento ya cerraron.',
  'EventRegistration.TenantRequired': 'Falta el conjunto.',
  'EventRegistration.TooManyAttendees': (p) => {
    const max = firstNumber(p);
    return max
      ? `Una inscripción no puede tener más de ${max} asistentes.`
      : 'La inscripción tiene demasiados asistentes.';
  },
  'EventRegistration.UserRequired': 'El titular de la inscripción es obligatorio.',

  // ── Deliveries, visits, listings ───────────────────────────────────────────
  'Delivery.ApartmentRequired': 'El apartamento de destino es obligatorio.',
  'Delivery.FeatureDisabled': 'Este conjunto no tiene habilitada la gestión de paquetes.',
  'Delivery.InvalidTransition': 'El paquete no se puede notificar en su estado actual.',
  'Delivery.NotFound': 'El paquete no existe.',
  'Delivery.RegistrarRequired': 'Falta quién registra el paquete.',
  'Delivery.TenantRequired': 'Falta el conjunto.',
  'Delivery.Terminal': 'Un paquete entregado o devuelto no se puede modificar.',
  'Listing.ApartmentNotFound': 'El apartamento indicado no existe.',
  'Listing.ApartmentRequired': 'El apartamento es obligatorio.',
  'Listing.AreaInvalid': 'El área debe ser mayor que cero.',
  'Listing.BedroomsInvalid': 'El número de habitaciones no puede ser negativo.',
  'Listing.ContactRequired': 'El teléfono de contacto es obligatorio.',
  'Listing.CreatorRequired': 'Falta quién crea el anuncio.',
  'Listing.DescriptionRequired': 'La descripción es obligatoria.',
  'Listing.Forbidden': 'No tienes permiso para editar este anuncio.',
  'Listing.NotFound': 'El anuncio no existe.',
  'Listing.PriceInvalid': 'El precio debe ser mayor que cero.',
  'Listing.TenantRequired': 'Falta el conjunto.',
  'Visit.AlreadyUsed': 'Esta visita ya fue usada y no admite más ingresos.',
  'Visit.ApartmentAmbiguous': 'Vives en más de un apartamento; indica cuál.',
  'Visit.ApartmentNotFound': 'El apartamento indicado no existe.',
  'Visit.CompanyNameRequired': 'El nombre de la empresa es obligatorio en un domicilio.',
  'Visit.Disabled': 'Esta visita está deshabilitada y no admite ingresos.',
  'Visit.HasEntries': 'Una visita con ingresos registrados no se puede eliminar.',
  'Visit.InvalidKind': 'El tipo de visita no es válido.',
  'Visit.InvalidRange': 'La fecha de inicio no puede ser posterior a la de fin.',
  'Visit.NotAMember': 'No eres miembro activo de este conjunto.',
  'Visit.NotFrequent': 'Solo una visita frecuente se puede habilitar o deshabilitar.',
  'Visit.NotValidToday': 'Esta visita no es válida para hoy.',
  'Visit.RangeTooLong': 'Una visita frecuente puede durar un año como máximo.',
  'Visit.SingleDayRequired': 'Una visita de una vez o un domicilio vale por un solo día.',
  'Visit.ValidFromInPast': 'Una visita no puede empezar antes de hoy.',
  'Visit.VehiclePlateTooLong': (p) => tooLong('La placa', p),
  'Visit.VisitorDocumentRequired': 'El documento del visitante es obligatorio.',
  'Visit.WalkInKindNotAllowed': 'Un ingreso sin aviso solo puede ser de una vez o un domicilio.',
  'Visit.ApartmentRequired': 'El apartamento de destino es obligatorio.',
  'Visit.FeatureDisabled': 'Este conjunto no tiene habilitado el registro de visitas.',
  'Visit.NotFound': 'La visita no existe.',
  'Visit.RegistrarRequired': 'Falta quién registra la visita.',
  'Visit.TenantRequired': 'Falta el conjunto.',
  'Visit.VisitorNameRequired': 'El nombre del visitante es obligatorio.',
  'VisitPhoto.ContentTypeNotAllowed': 'Solo puedes subir imágenes JPG, PNG o WEBP.',
  'VisitPhoto.Forbidden': 'No tienes permiso para subir fotos de visitantes.',
  'VisitPhoto.KeyMismatch': 'La foto no pertenece a este conjunto. Súbela de nuevo.',

  // ── Notifications, devices, Domi chat ──────────────────────────────────────
  'Chat.ConversationNotFound': 'La conversación no existe.',
  'Chat.InvalidPhone': 'El número de teléfono no es válido.',
  'Chat.MediaRejected': 'Domi no aceptó el archivo. Revisa su tipo y tamaño.',
  'Chat.NoConversation': 'No hay una conversación para ese número de teléfono.',
  'Chat.UpstreamUnavailable': 'Domi no está disponible en este momento. Inténtalo de nuevo más tarde.',
  'ChatFeedback.TenantForbidden': 'No tienes permiso para ver las conversaciones de este conjunto.',
  'DeviceRegistration.NotFound': 'El dispositivo no existe.',
  'DeviceRegistration.TokenRequired': 'Falta el identificador del dispositivo.',
  'DeviceRegistration.UserRequired': 'El usuario es obligatorio.',
  'EmailMessage.RecipientRequired': 'El correo del destinatario es obligatorio.',
  'InAppMessage.NotFound': 'La notificación no existe.',
  'InAppMessage.RecipientRequired': 'El destinatario es obligatorio.',
  'InAppMessage.TenantRequired': 'Falta el conjunto.',
  'InAppMessage.TitleRequired': 'El título es obligatorio.',
  'Notification.RecipientNotFound': 'El destinatario no existe.',
  'NotificationTemplate.NotFound': 'La plantilla de notificación no existe.',
  'NotificationTemplate.UnknownWhatsAppVariable':
    'La plantilla usa una variable que no está disponible para este tipo de notificación.',
  'NotificationTemplate.WhatsAppTextReadOnly':
    'El texto de WhatsApp no se puede editar mientras la plantilla esté aprobada.',
  'PushMessage.RecipientRequired': 'El destinatario es obligatorio.',
  'PushMessage.TenantRequired': 'Falta el conjunto.',
  'WhatsAppMessage.BodyRequired': 'El mensaje es obligatorio.',
  'WhatsAppMessage.RecipientRequired': 'El teléfono del destinatario es obligatorio.',
};

/** The import lifecycle codes both bulk imports share, under their own prefix. */
function importMessages(prefix: string): Record<string, ApiErrorMessage> {
  return {
    [`${prefix}.Expired`]: 'La validación de esta carga expiró. Sube el archivo de nuevo.',
    [`${prefix}.FileKeyRequired`]: 'Falta el archivo. Súbelo de nuevo.',
    [`${prefix}.FileTooLarge`]: (p) => {
      const bytes = firstNumber(p);
      return bytes
        ? `El archivo supera el límite de ${formatMegabytes(bytes)}.`
        : 'El archivo es demasiado grande.';
    },
    [`${prefix}.FileUnreadable`]:
      'No pudimos leer el archivo como CSV. Verifica que esté guardado en formato CSV.',
    [`${prefix}.InvalidFileKey`]: 'El archivo no corresponde a esta carga. Súbelo de nuevo.',
    [`${prefix}.InvalidProgress`]: 'El progreso reportado de la carga no es válido.',
    [`${prefix}.NotApplying`]: 'Esta carga no se está aplicando. Actualiza la página.',
    [`${prefix}.NotFound`]: 'La carga no existe.',
    [`${prefix}.NotValidated`]: 'Solo se puede confirmar una carga ya validada. Actualiza la página.',
    [`${prefix}.NotValidating`]: 'Esta carga ya no se puede rechazar. Actualiza la página.',
    [`${prefix}.TenantRequired`]: 'Falta el conjunto.',
  };
}

/** The upload-metadata codes request attachments and payment proofs share. */
function attachmentMessages(prefix: string): Record<string, ApiErrorMessage> {
  return {
    [`${prefix}.ContentTypeNotAllowed`]:
      'Este tipo de archivo no está permitido. Solo se aceptan imágenes y documentos.',
    [`${prefix}.ContentTypeRequired`]: 'Falta el tipo de archivo.',
    [`${prefix}.FileNameRequired`]: 'Falta el nombre del archivo.',
    [`${prefix}.StorageKeyRequired`]: 'Falta el archivo. Súbelo de nuevo.',
    [`${prefix}.UploaderRequired`]: 'Falta quién sube el archivo.',
  };
}

/** The first integer in the English `detail` — the limit the API interpolated. */
function firstNumber(problem: ProblemDetails): number | null {
  const match = /\d+/.exec(problem.detail ?? '');
  return match ? Number(match[0]) : null;
}

function tooLong(subject: string, problem: ProblemDetails): string {
  const max = firstNumber(problem);
  return max ? `${subject}: máximo ${max} caracteres.` : `${subject}: el texto es demasiado largo.`;
}

function tooMany(items: string, problem: ProblemDetails): string {
  const max = firstNumber(problem);
  return max ? `Máximo ${max} ${items}.` : `Hay demasiados ${items}.`;
}

function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}
