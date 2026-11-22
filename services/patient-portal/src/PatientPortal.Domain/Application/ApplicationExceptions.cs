namespace PatientPortal.Domain.Application;

/// <summary>The resource does not exist (HTTP 404 <c>NOT_FOUND</c>).</summary>
public sealed class NotFoundException : Exception
{
    public NotFoundException(string resourceLabel, string id)
        : base($"Aucun {resourceLabel} ne porte l'identifiant {id}.")
    {
    }

    public NotFoundException()
    {
    }

    public NotFoundException(string message)
        : base(message)
    {
    }

    public NotFoundException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

/// <summary>The caller may use the operation but not on this resource (HTTP 403 <c>FORBIDDEN</c>, OWASP API1).</summary>
public sealed class ForbiddenException : Exception
{
    public ForbiddenException()
    {
    }

    public ForbiddenException(string message)
        : base(message)
    {
    }

    public ForbiddenException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

/// <summary>The <c>If-Match</c> version is stale (HTTP 412 <c>PRECONDITION_FAILED</c>).</summary>
public sealed class PreconditionFailedException : Exception
{
    public PreconditionFailedException()
        : base("La ressource a été modifiée depuis votre dernière lecture ; relisez-la puis réessayez.")
    {
    }

    public PreconditionFailedException(string message)
        : base(message)
    {
    }

    public PreconditionFailedException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

/// <summary>
/// Raised by the unit of work when the database refuses a commit because another transaction changed the same rows
/// first (row version mismatch or unique-constraint violation). The use case decides what it means.
/// </summary>
public sealed class ConcurrencyConflictException : Exception
{
    public ConcurrencyConflictException(IReadOnlyCollection<string> entityNames, Exception innerException)
        : base($"Concurrent modification of: {string.Join(", ", entityNames)}.", innerException) => EntityNames = entityNames;

    public ConcurrencyConflictException()
    {
        EntityNames = [];
    }

    public ConcurrencyConflictException(string message)
        : base(message) => EntityNames = [];

    public ConcurrencyConflictException(string message, Exception innerException)
        : base(message, innerException) => EntityNames = [];

    /// <summary>CLR type names of the conflicting entities (e.g. <c>Slot</c>, <c>Appointment</c>).</summary>
    public IReadOnlyCollection<string> EntityNames { get; }

    public bool Involves(string entityName) => EntityNames.Contains(entityName, StringComparer.Ordinal);
}
