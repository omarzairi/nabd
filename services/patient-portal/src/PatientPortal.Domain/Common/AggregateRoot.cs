using PatientPortal.Domain.Events;

namespace PatientPortal.Domain.Common;

/// <summary>
/// DDD aggregate root: records the domain events it raises (collected into the transactional outbox at commit time)
/// and carries a monotonically increasing <see cref="Version"/> used as optimistic-concurrency token and HTTP ETag
/// (FHIR <c>meta.versionId</c>, see contracts/fhir/mapping-portal.md).
/// </summary>
public abstract class AggregateRoot
{
    private readonly List<IDomainEvent> _domainEvents = [];

    /// <summary>Version of the aggregate; starts at 1 and increases on every state change.</summary>
    public int Version { get; protected set; } = 1;

    /// <summary>Events raised since the aggregate was loaded, not yet written to the outbox.</summary>
    public IReadOnlyList<IDomainEvent> DomainEvents => _domainEvents;

    public void ClearDomainEvents() => _domainEvents.Clear();

    protected void Raise(IDomainEvent domainEvent) => _domainEvents.Add(domainEvent);

    /// <summary>Marks a state change: the next version becomes the new ETag.</summary>
    protected void BumpVersion() => Version++;
}
