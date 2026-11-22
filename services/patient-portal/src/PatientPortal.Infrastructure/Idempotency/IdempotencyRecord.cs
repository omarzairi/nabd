namespace PatientPortal.Infrastructure.Idempotency;

/// <summary>
/// Stored response of a creating <c>POST</c>, keyed by (caller, <c>Idempotency-Key</c>). Written in the same
/// transaction as the resource it created; replayed verbatim for 24 h.
/// </summary>
public sealed class IdempotencyRecord
{
    /// <summary>Caller scope (JWT <c>sub</c>): one client can never replay another client's key.</summary>
    public required string Scope { get; set; }

    public required string Key { get; set; }

    /// <summary>SHA-256 of method, path and canonical body: same key + different request → 422.</summary>
    public required string Fingerprint { get; set; }

    public int StatusCode { get; set; }

    public required string ContentType { get; set; }

    public required string Body { get; set; }

    public string? Location { get; set; }

    public string? ETag { get; set; }

    public DateTime CreatedAt { get; set; }

    public DateTime ExpiresAt { get; set; }
}
