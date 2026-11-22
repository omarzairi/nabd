using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Infrastructure.Idempotency;

/// <summary>What the store knows about an <c>Idempotency-Key</c> when a request arrives.</summary>
public enum IdempotencyOutcome
{
    /// <summary>First use of the key: process the request.</summary>
    New,

    /// <summary>Same key, same request: return the stored response.</summary>
    Replay,

    /// <summary>Same key, different request: 422.</summary>
    Mismatch,

    /// <summary>The original request is still being processed: 409.</summary>
    InProgress,
}

/// <summary>The response a creating request produced, stored for replays.</summary>
public sealed record StoredResponse(int StatusCode, string ContentType, string Body, string? Location, string? ETag);

/// <summary>
/// One request under an idempotency key. For <see cref="IdempotencyOutcome.New"/>, the session holds the database
/// transaction in which the business change, its outbox rows and the stored response all commit together.
/// </summary>
public interface IIdempotencySession : IAsyncDisposable
{
    IdempotencyOutcome Outcome { get; }

    IdempotencyRecord? Existing { get; }

    /// <summary>Stores the response and commits the transaction (business change included).</summary>
    Task CompleteAsync(StoredResponse response, CancellationToken cancellationToken);
}

/// <summary>Driven port of the idempotency filter (draft-ietf-httpapi-idempotency-key-header).</summary>
public interface IIdempotencyStore
{
    Task<IIdempotencySession> BeginAsync(string scope, string key, string fingerprint, CancellationToken cancellationToken);
}

/// <summary>EF Core implementation: records live 24 h; PostgreSQL advisory locks detect an in-flight original.</summary>
public sealed class EfIdempotencyStore(PortalDbContext db, TimeProvider clock) : IIdempotencyStore
{
    public static readonly TimeSpan Retention = TimeSpan.FromHours(24);

    public async Task<IIdempotencySession> BeginAsync(string scope, string key, string fingerprint, CancellationToken cancellationToken)
    {
        // SQLite serialises write transactions (BEGIN IMMEDIATE); PostgreSQL runs them concurrently, hence the lock.
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        try
        {
            if (db.Database.IsNpgsql())
            {
                var lockKey = LockKey(scope, key);
                var acquired = await db.Database
                    .SqlQuery<bool>($"SELECT pg_try_advisory_xact_lock({lockKey}) AS \"Value\"")
                    .SingleAsync(cancellationToken);
                if (!acquired)
                {
                    return new Session(db, transaction, IdempotencyOutcome.InProgress, null, scope, key, fingerprint, clock);
                }
            }

            var now = clock.UtcNow();
            var existing = await db.IdempotencyRecords.AsNoTracking()
                .FirstOrDefaultAsync(r => r.Scope == scope && r.Key == key, cancellationToken);
            if (existing is not null && existing.ExpiresAt > now)
            {
                var outcome = existing.Fingerprint == fingerprint ? IdempotencyOutcome.Replay : IdempotencyOutcome.Mismatch;
                return new Session(db, transaction, outcome, existing, scope, key, fingerprint, clock);
            }

            if (existing is not null)
            {
                await db.IdempotencyRecords.Where(r => r.Scope == scope && r.Key == key).ExecuteDeleteAsync(cancellationToken);
            }

            return new Session(db, transaction, IdempotencyOutcome.New, null, scope, key, fingerprint, clock);
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    /// <summary>64-bit advisory lock id derived from the scoped key.</summary>
    internal static long LockKey(string scope, string key) =>
        BitConverter.ToInt64(SHA256.HashData(Encoding.UTF8.GetBytes($"{scope}\n{key}")), 0);

    private sealed class Session(
        PortalDbContext db,
        IDbContextTransaction transaction,
        IdempotencyOutcome outcome,
        IdempotencyRecord? existing,
        string scope,
        string key,
        string fingerprint,
        TimeProvider clock) : IIdempotencySession
    {
        private bool _completed;

        public IdempotencyOutcome Outcome => outcome;

        public IdempotencyRecord? Existing => existing;

        public async Task CompleteAsync(StoredResponse response, CancellationToken cancellationToken)
        {
            ArgumentNullException.ThrowIfNull(response);
            if (outcome != IdempotencyOutcome.New)
            {
                throw new InvalidOperationException("Only a new request can be completed.");
            }

            var now = clock.UtcNow();
            db.IdempotencyRecords.Add(new IdempotencyRecord
            {
                Scope = scope,
                Key = key,
                Fingerprint = fingerprint,
                StatusCode = response.StatusCode,
                ContentType = response.ContentType,
                Body = response.Body,
                Location = response.Location,
                ETag = response.ETag,
                CreatedAt = now,
                ExpiresAt = now + Retention,
            });
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            _completed = true;
        }

        public async ValueTask DisposeAsync()
        {
            if (!_completed)
            {
                // Failure or non-2xx outcome: nothing of this request is kept, so the client may retry with the same key.
                try
                {
                    await transaction.RollbackAsync();
                }
                catch (Exception ex) when (ex is System.Data.Common.DbException or InvalidOperationException)
                {
                    // The connection is already broken: the server discards the open transaction by itself.
                }

                db.ChangeTracker.Clear();
            }

            await transaction.DisposeAsync();
        }
    }
}
