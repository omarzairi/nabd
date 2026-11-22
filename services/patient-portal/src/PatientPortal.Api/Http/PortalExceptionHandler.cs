using Microsoft.AspNetCore.Diagnostics;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Common;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Api.Http;

/// <summary>Maps application and domain exceptions to problem+json (RFC 9457), never leaking internals.</summary>
public sealed class PortalExceptionHandler(ILogger<PortalExceptionHandler> logger) : IExceptionHandler
{
    private const string ConcurrentModificationDetail =
        "La ressource a été modifiée en même temps par une autre requête. Relisez-la puis réessayez.";

    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        if (httpContext.Response.HasStarted)
        {
            return false;
        }

        var (status, code, detail, errors) = exception switch
        {
            RequestValidationException e => (400, ProblemCodes.ValidationError, e.Message, e.Errors),
            DomainValidationException e => (400, ProblemCodes.ValidationError, e.Message, e.Errors),
            HttpProblemException e => (e.Status, e.Code, e.Message, null),
            BadHttpRequestException { StatusCode: StatusCodes.Status413PayloadTooLarge } =>
                (413, ProblemCodes.PayloadTooLarge, "Le corps de la requête dépasse la taille autorisée.", null),
            BadHttpRequestException => (400, ProblemCodes.ValidationError, "La requête est mal formée.", (IReadOnlyList<FieldError>?)null),
            NotFoundException e => (404, ProblemCodes.NotFound, e.Message, null),
            ForbiddenException e => (403, ProblemCodes.Forbidden, e.Message, null),
            PreconditionFailedException e => (412, ProblemCodes.PreconditionFailed, e.Message, null),
            BusinessRuleException e => (409, e.Code, e.Message, null),

            // A race the use case could not resolve (retries exhausted) or a PostgreSQL deadlock / serialization
            // failure: the client's request is valid and may be retried, it is a conflict, not a server fault.
            ConcurrencyConflictException => (409, ProblemCodes.ConcurrentModification, ConcurrentModificationDetail, null),
            _ when DatabaseConflicts.IsSerializationFailure(exception) =>
                (409, ProblemCodes.ConcurrentModification, ConcurrentModificationDetail, null),
            _ => (500, ProblemCodes.InternalError, "Une erreur inattendue est survenue.", null),
        };

        if (status == StatusCodes.Status500InternalServerError)
        {
            logger.LogError(exception, "Unhandled error on {Method} {Path}", httpContext.Request.Method, httpContext.Request.Path);
        }

        await Problems.WriteAsync(httpContext, status, code, detail, errors);
        return true;
    }
}
