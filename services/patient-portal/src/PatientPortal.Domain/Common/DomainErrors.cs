namespace PatientPortal.Domain.Common;

/// <summary>Stable, machine-readable error codes (problem+json <c>code</c> member of the OpenAPI contract).</summary>
public static class DomainErrorCodes
{
    public const string SlotUnavailable = "SLOT_UNAVAILABLE";
    public const string SlotModeMismatch = "SLOT_MODE_MISMATCH";
    public const string AppointmentNotModifiable = "APPOINTMENT_NOT_MODIFIABLE";
    public const string AppointmentNotCancellable = "APPOINTMENT_NOT_CANCELLABLE";
    public const string NoAmbulanceAvailable = "NO_AMBULANCE_AVAILABLE";
    public const string DispatchNotCancellable = "DISPATCH_NOT_CANCELLABLE";
    public const string PickupAddressUnknown = "PICKUP_ADDRESS_UNKNOWN";
}

/// <summary>A business rule forbids the operation in the current state of the resource (HTTP 409).</summary>
public sealed class BusinessRuleException : Exception
{
    public BusinessRuleException(string code, string message)
        : base(message) => Code = code;

    public BusinessRuleException(string code, string message, Exception innerException)
        : base(message, innerException) => Code = code;

    public BusinessRuleException()
    {
        Code = string.Empty;
    }

    public BusinessRuleException(string message)
        : base(message) => Code = string.Empty;

    public BusinessRuleException(string message, Exception innerException)
        : base(message, innerException) => Code = string.Empty;

    /// <summary>Stable error code, e.g. <c>SLOT_UNAVAILABLE</c>.</summary>
    public string Code { get; }
}

/// <summary>One invalid field: JSON path in the request (e.g. <c>address.postalCode</c>) and a French message.</summary>
public sealed record FieldError(string Field, string Message);

/// <summary>Domain-level validation failure (HTTP 400 <c>VALIDATION_ERROR</c>).</summary>
public sealed class DomainValidationException : Exception
{
    public DomainValidationException(IReadOnlyList<FieldError> errors)
        : base("Un ou plusieurs champs sont invalides.") => Errors = errors;

    public DomainValidationException()
        : this([])
    {
    }

    public DomainValidationException(string message)
        : base(message) => Errors = [];

    public DomainValidationException(string message, Exception innerException)
        : base(message, innerException) => Errors = [];

    public IReadOnlyList<FieldError> Errors { get; }
}
