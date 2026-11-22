using System.Buffers.Text;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Extensions;
using PatientPortal.Domain.Application;

namespace PatientPortal.Api.Http;

/// <summary>
/// Opaque cursor pagination: the cursor is base64url(<c>{"o":offset}</c>) — the shape of the contract example
/// <c>eyJvIjoyMH0</c> — and the next page is advertised in <c>nextCursor</c> and a <c>Link: rel="next"</c> header (RFC 8288).
/// </summary>
public static class Paging
{
    private const int MaxOffset = 1_000_000;

    public static string Encode(int offset) =>
        Base64Url.EncodeToString(Encoding.UTF8.GetBytes($$"""{"o":{{offset}}}"""));

    public static PageRequest Read(HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var limit = RequestParsing.Limit(request.Query["limit"]);
        var cursor = RequestParsing.OnlyOne(request.Query["cursor"], "cursor");
        return new PageRequest(cursor is null ? 0 : Decode(cursor), limit);
    }

    public static int Decode(string cursor)
    {
        ArgumentNullException.ThrowIfNull(cursor);
        try
        {
            if (cursor.Length is > 0 and <= 512)
            {
                using var json = JsonDocument.Parse(Base64Url.DecodeFromChars(cursor));
                if (json.RootElement.ValueKind == JsonValueKind.Object
                    && json.RootElement.TryGetProperty("o", out var offset)
                    && offset.TryGetInt32(out var value)
                    && value is >= 0 and <= MaxOffset)
                {
                    return value;
                }
            }
        }
        catch (Exception ex) when (ex is FormatException or JsonException)
        {
            // Fall through: any undecodable cursor is a client error.
        }

        throw new RequestValidationException("cursor", "curseur invalide ou expiré");
    }

    /// <summary>Writes the <c>Link</c> header and returns <c>nextCursor</c> (<c>null</c> on the last page).</summary>
    public static string? Next<T>(HttpContext http, PageRequest request, Page<T> page)
    {
        ArgumentNullException.ThrowIfNull(http);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(page);
        if (!page.HasMore)
        {
            return null;
        }

        var cursor = Encode(request.Offset + request.Limit);
        var query = new QueryBuilder();
        foreach (var (key, values) in http.Request.Query.Where(q => q.Key is not ("cursor" or "limit")))
        {
            foreach (var value in values)
            {
                query.Add(key, value ?? string.Empty);
            }
        }

        query.Add("cursor", cursor);
        query.Add("limit", request.Limit.ToString(System.Globalization.CultureInfo.InvariantCulture));
        http.Response.Headers.Link = $"<{http.Request.PathBase}{http.Request.Path}{query.ToQueryString()}>; rel=\"next\"";
        return cursor;
    }
}
