namespace PatientPortal.Domain.Application;

/// <summary>
/// Optimistic-concurrency precondition decoded from <c>If-Match</c> (RFC 9110 §13.1.1, strong comparison):
/// <c>*</c> matches any version, a list matches any of its versions, weak or foreign tags match nothing.
/// </summary>
public sealed class VersionPrecondition
{
    private readonly HashSet<int> _versions;
    private readonly bool _any;

    private VersionPrecondition(bool any, IEnumerable<int> versions)
    {
        _any = any;
        _versions = [.. versions];
    }

    public static VersionPrecondition Any { get; } = new(true, []);

    public static VersionPrecondition Of(params IEnumerable<int> versions) => new(false, versions);

    public bool Matches(int version) => _any || _versions.Contains(version);
}
