using Npgsql;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>Recognises the PostgreSQL failures that mean "another transaction won the race", wherever EF Core wraps them.</summary>
public static class DatabaseConflicts
{
    /// <summary>
    /// True for a deadlock (<c>40P01</c>) or a serialization failure (<c>40001</c>) anywhere in the exception chain:
    /// the transaction was rolled back because of a concurrent one, so the request may simply be retried.
    /// </summary>
    public static bool IsSerializationFailure(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is PostgresException { SqlState: PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure })
            {
                return true;
            }
        }

        return false;
    }
}
