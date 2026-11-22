using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using PatientPortal.Api.Http;
using PatientPortal.Domain.Application;

namespace PatientPortal.Tests.Api;

/// <summary>Concurrency failures that escaped every retry are a conflict for the client (409), not a server fault (500).</summary>
public sealed class ExceptionMappingTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<(int Status, string Code)> HandleAsync(Exception exception)
    {
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Post;
        context.Request.Path = "/api/v1/emergencies";
        context.Response.Body = new MemoryStream();
        var handled = await new PortalExceptionHandler(NullLogger<PortalExceptionHandler>.Instance).TryHandleAsync(context, exception, Ct);

        Assert.True(handled);
        context.Response.Body.Position = 0;
        using var problem = await JsonDocument.ParseAsync(context.Response.Body, cancellationToken: Ct);
        return (context.Response.StatusCode, problem.RootElement.GetProperty("code").GetString()!);
    }

    public static TheoryData<string> SerializationFailures => [PostgresErrorCodes.DeadlockDetected, PostgresErrorCodes.SerializationFailure];

    [Fact]
    public async Task An_unresolved_concurrency_conflict_is_409()
    {
        var (status, code) = await HandleAsync(new ConcurrencyConflictException(["Ambulance"], new DbUpdateConcurrencyException()));

        Assert.Equal(StatusCodes.Status409Conflict, status);
        Assert.Equal(ProblemCodes.ConcurrentModification, code);
    }

    [Theory]
    [MemberData(nameof(SerializationFailures))]
    public async Task A_postgres_deadlock_or_serialization_failure_is_409(string sqlState)
    {
        var postgres = new PostgresException("conflict", "ERROR", "ERROR", sqlState);

        var (direct, _) = await HandleAsync(postgres);
        var (wrapped, code) = await HandleAsync(new DbUpdateException("save failed", postgres));

        Assert.Equal(StatusCodes.Status409Conflict, direct);
        Assert.Equal(StatusCodes.Status409Conflict, wrapped);
        Assert.Equal(ProblemCodes.ConcurrentModification, code);
    }

    [Fact]
    public async Task Other_database_errors_stay_500()
    {
        var postgres = new PostgresException("disk full", "ERROR", "ERROR", PostgresErrorCodes.DiskFull);

        var (status, code) = await HandleAsync(new DbUpdateException("save failed", postgres));

        Assert.Equal(StatusCodes.Status500InternalServerError, status);
        Assert.Equal(ProblemCodes.InternalError, code);
    }
}
