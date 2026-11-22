using System.Buffers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using PatientPortal.Api.Security;
using PatientPortal.Domain.Common;
using PatientPortal.Infrastructure.Idempotency;

namespace PatientPortal.Api.Http;

/// <summary>
/// <i>Idempotent Receiver</i> for the creating <c>POST</c>s (contract: <c>Idempotency-Key</c> required).
/// Missing key → 400; same key + same request → the stored 201 replayed verbatim; same key + different request → 422;
/// original still running → 409. The handler runs inside the store's transaction, so the created resource, its
/// outbox event and the stored response commit atomically — a retry can never create a second resource.
/// </summary>
public sealed class IdempotencyFilter(IIdempotencyStore store) : IEndpointFilter
{
    public const string HeaderName = "Idempotency-Key";
    private const int MaxKeyLength = 255;

    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(next);
        var http = context.HttpContext;
        var values = http.Request.Headers[HeaderName];
        if (values.Count == 0 || string.IsNullOrEmpty(values[0]))
        {
            return Problems.Result(http, StatusCodes.Status400BadRequest, ProblemCodes.IdempotencyKeyMissing,
                "L'en-tête Idempotency-Key est obligatoire pour cette opération.");
        }

        var key = values[0]!;
        if (values.Count > 1 || key.Length > MaxKeyLength)
        {
            return Problems.Validation(http, [new FieldError(HeaderName, $"doit contenir entre 1 et {MaxKeyLength} caractères")]);
        }

        var fingerprint = await FingerprintAsync(http.Request);
        await using var session = await store.BeginAsync(http.Actor().Subject, key, fingerprint, http.RequestAborted);
        switch (session.Outcome)
        {
            case IdempotencyOutcome.InProgress:
                return Problems.Result(http, StatusCodes.Status409Conflict, ProblemCodes.IdempotencyRequestInProgress,
                    "Une requête portant la même clé d'idempotence est en cours de traitement.");
            case IdempotencyOutcome.Mismatch:
                return Problems.Result(http, StatusCodes.Status422UnprocessableEntity, ProblemCodes.IdempotencyKeyReused,
                    "Cette clé d'idempotence a déjà servi pour une requête dont le contenu est différent.");
            case IdempotencyOutcome.Replay:
                return CreatedResource.Replay(session.Existing!);
        }

        var result = await next(context);
        if (result is CreatedResource created)
        {
            await session.CompleteAsync(created.ToStoredResponse(), http.RequestAborted);
        }

        // Any other outcome (problem result or exception) rolls the whole transaction back when the session is disposed.
        return result;
    }

    /// <summary>SHA-256 of method, path and the canonical JSON body (minified, object members sorted).</summary>
    internal static async Task<string> FingerprintAsync(HttpRequest request)
    {
        request.EnableBuffering();
        string body;
        using (var reader = new StreamReader(request.Body, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, leaveOpen: true))
        {
            body = await reader.ReadToEndAsync(request.HttpContext.RequestAborted);
        }

        request.Body.Position = 0;
        string canonical;
        try
        {
            canonical = CanonicalJson(body);
        }
        catch (JsonException)
        {
            canonical = body;
        }

        var material = $"{request.Method}\n{request.Path}\n{canonical}";
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(material)));
    }

    /// <summary>
    /// Canonical form of a JSON document: no insignificant whitespace and object members in ordinal order, so two
    /// bodies that mean the same thing (a client re-serialising its retry) get the same fingerprint. Array order is
    /// significant and kept.
    /// </summary>
    internal static string CanonicalJson(string json)
    {
        using var document = JsonDocument.Parse(json);
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            WriteCanonical(writer, document.RootElement);
        }

        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    private static void WriteCanonical(Utf8JsonWriter writer, JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var member in element.EnumerateObject().OrderBy(m => m.Name, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(member.Name);
                    WriteCanonical(writer, member.Value);
                }

                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in element.EnumerateArray())
                {
                    WriteCanonical(writer, item);
                }

                writer.WriteEndArray();
                break;
            default:
                element.WriteTo(writer);
                break;
        }
    }
}
