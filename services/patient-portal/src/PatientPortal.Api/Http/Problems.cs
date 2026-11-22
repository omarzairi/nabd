using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.Extensions;
using PatientPortal.Domain.Common;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Http;

/// <summary>RFC 9457 problem document, with the Nabd extensions <c>code</c>, <c>traceId</c> and <c>errors</c> (contract <c>Problem</c>).</summary>
public sealed record ProblemDocument(
    string Type,
    string Title,
    int Status,
    string? Detail,
    string? Instance,
    string Code,
    string? TraceId,
    [property: JsonPropertyName("errors")] IReadOnlyList<FieldError>? Errors);

/// <summary>Stable problem codes of the HTTP layer (the domain ones live in <see cref="DomainErrorCodes"/>).</summary>
public static class ProblemCodes
{
    public const string ValidationError = "VALIDATION_ERROR";
    public const string IdempotencyKeyMissing = "IDEMPOTENCY_KEY_MISSING";
    public const string IdempotencyKeyReused = "IDEMPOTENCY_KEY_REUSED";
    public const string IdempotencyRequestInProgress = "IDEMPOTENCY_REQUEST_IN_PROGRESS";
    public const string Unauthenticated = "UNAUTHENTICATED";
    public const string Forbidden = "FORBIDDEN";
    public const string NotFound = "NOT_FOUND";
    public const string MethodNotAllowed = "METHOD_NOT_ALLOWED";
    public const string UnsupportedMediaType = "UNSUPPORTED_MEDIA_TYPE";
    public const string PayloadTooLarge = "PAYLOAD_TOO_LARGE";
    public const string PreconditionFailed = "PRECONDITION_FAILED";
    public const string PreconditionRequired = "PRECONDITION_REQUIRED";
    public const string RateLimited = "RATE_LIMITED";
    public const string ConcurrentModification = "CONCURRENT_MODIFICATION";
    public const string InternalError = "INTERNAL_ERROR";
}

/// <summary>Builds and writes <c>application/problem+json</c> responses (contract: every error uses this format).</summary>
public static class Problems
{
    public const string ContentType = "application/problem+json";
    private const string TypeBase = "https://nabd.tn/problems/";

    private static readonly Dictionary<string, string> Titles = new(StringComparer.Ordinal)
    {
        [ProblemCodes.ValidationError] = "Requête invalide",
        [ProblemCodes.IdempotencyKeyMissing] = "Clé d'idempotence manquante",
        [ProblemCodes.IdempotencyKeyReused] = "Clé d'idempotence réutilisée",
        [ProblemCodes.IdempotencyRequestInProgress] = "Requête en cours de traitement",
        [ProblemCodes.Unauthenticated] = "Authentification requise",
        [ProblemCodes.Forbidden] = "Accès refusé",
        [ProblemCodes.NotFound] = "Ressource introuvable",
        [ProblemCodes.MethodNotAllowed] = "Méthode non autorisée",
        [ProblemCodes.UnsupportedMediaType] = "Type de contenu non pris en charge",
        [ProblemCodes.PayloadTooLarge] = "Requête trop volumineuse",
        [ProblemCodes.PreconditionFailed] = "Version périmée",
        [ProblemCodes.PreconditionRequired] = "Précondition requise",
        [ProblemCodes.RateLimited] = "Trop de requêtes",
        [ProblemCodes.ConcurrentModification] = "Modification concurrente",
        [ProblemCodes.InternalError] = "Erreur interne",
        [DomainErrorCodes.SlotUnavailable] = "Créneau indisponible",
        [DomainErrorCodes.SlotModeMismatch] = "Modalité incompatible avec le créneau",
        [DomainErrorCodes.AppointmentNotModifiable] = "Rendez-vous non modifiable",
        [DomainErrorCodes.AppointmentNotCancellable] = "Rendez-vous non annulable",
        [DomainErrorCodes.NoAmbulanceAvailable] = "Aucune ambulance disponible",
        [DomainErrorCodes.DispatchNotCancellable] = "Envoi non annulable",
        [DomainErrorCodes.PickupAddressUnknown] = "Adresse de prise en charge inconnue",
    };

    /// <summary>Problem type URI derived from the code: <c>SLOT_UNAVAILABLE</c> → <c>https://nabd.tn/problems/slot-unavailable</c>.</summary>
    public static string TypeOf(string code) => TypeBase + code.ToLowerInvariant().Replace('_', '-');

    public static ProblemDocument Create(HttpContext http, int status, string code, string detail, IReadOnlyList<FieldError>? errors = null)
    {
        ArgumentNullException.ThrowIfNull(http);
        return new ProblemDocument(
            TypeOf(code),
            Titles.GetValueOrDefault(code, "Erreur"),
            status,
            detail,
            UriHelper.BuildRelative(http.Request.PathBase, http.Request.Path),
            code,
            Activity.Current?.TraceId.ToHexString(),
            errors is { Count: > 0 } ? errors : null);
    }

    public static IResult Result(HttpContext http, int status, string code, string detail, IReadOnlyList<FieldError>? errors = null) =>
        Results.Json(Create(http, status, code, detail, errors), PortalJson.Options, ContentType, status);

    public static Task WriteAsync(HttpContext http, int status, string code, string detail, IReadOnlyList<FieldError>? errors = null)
    {
        ArgumentNullException.ThrowIfNull(http);
        http.Response.StatusCode = status;
        http.Response.ContentType = ContentType;
        return JsonSerializer.SerializeAsync(http.Response.Body, Create(http, status, code, detail, errors), PortalJson.Options, http.RequestAborted);
    }

    public static IResult Validation(HttpContext http, IReadOnlyList<FieldError> errors) =>
        Result(http, StatusCodes.Status400BadRequest, ProblemCodes.ValidationError, "Un ou plusieurs champs sont invalides.", errors);
}

/// <summary>Request rejected at the HTTP edge (malformed parameter, body not matching the contract schema).</summary>
public sealed class RequestValidationException : Exception
{
    public RequestValidationException(IReadOnlyList<FieldError> errors)
        : base("Un ou plusieurs champs sont invalides.") => Errors = errors;

    public RequestValidationException(string field, string message)
        : this([new FieldError(field, message)])
    {
    }

    public RequestValidationException()
        : this([])
    {
    }

    public RequestValidationException(string message, Exception innerException)
        : base(message, innerException) => Errors = [];

    public IReadOnlyList<FieldError> Errors { get; }
}

/// <summary>An HTTP-level refusal carrying its own status and code (415, 428…).</summary>
public sealed class HttpProblemException : Exception
{
    public HttpProblemException(int status, string code, string detail)
        : base(detail)
    {
        Status = status;
        Code = code;
    }

    public HttpProblemException()
    {
        Code = ProblemCodes.InternalError;
    }

    public HttpProblemException(string message)
        : base(message) => Code = ProblemCodes.InternalError;

    public HttpProblemException(string message, Exception innerException)
        : base(message, innerException) => Code = ProblemCodes.InternalError;

    public int Status { get; } = StatusCodes.Status500InternalServerError;

    public string Code { get; }
}
