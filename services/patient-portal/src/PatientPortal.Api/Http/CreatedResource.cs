using System.Text.Json;
using PatientPortal.Infrastructure.Idempotency;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Http;

/// <summary>
/// <c>201 Created</c> with <c>Location</c>, optional <c>ETag</c> and a pre-serialised JSON body: exactly what the
/// idempotency store keeps, so a replay is byte-for-byte the original response.
/// </summary>
public sealed class CreatedResource(string location, string? etag, string json) : IResult, IStatusCodeHttpResult
{
    private const string JsonContentType = "application/json; charset=utf-8";

    public int? StatusCode => StatusCodes.Status201Created;

    public string Location { get; } = location;

    public string? ETag { get; } = etag;

    public string Json { get; } = json;

    public static CreatedResource Of<T>(string location, string? etag, T body) =>
        new(location, etag, JsonSerializer.Serialize(body, PortalJson.Options));

    public static CreatedResource Replay(IdempotencyRecord record)
    {
        ArgumentNullException.ThrowIfNull(record);
        return new CreatedResource(record.Location ?? string.Empty, record.ETag, record.Body);
    }

    public StoredResponse ToStoredResponse() => new(StatusCodes.Status201Created, JsonContentType, Json, Location, ETag);

    public async Task ExecuteAsync(HttpContext httpContext)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        httpContext.Response.StatusCode = StatusCodes.Status201Created;
        httpContext.Response.Headers.Location = Location;
        if (ETag is not null)
        {
            httpContext.Response.Headers.ETag = ETag;
        }

        httpContext.Response.ContentType = JsonContentType;
        await httpContext.Response.WriteAsync(Json, httpContext.RequestAborted);
    }
}
