using PatientPortal.Domain.Application;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>UUIDv7 (RFC 9562): time-ordered identifiers, index-friendly in PostgreSQL.</summary>
public sealed class UuidV7Generator(TimeProvider clock) : IIdGenerator
{
    public Guid NewId() => Guid.CreateVersion7(clock.GetUtcNow());
}
