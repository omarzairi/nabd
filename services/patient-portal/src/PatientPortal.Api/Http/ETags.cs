using System.Globalization;
using PatientPortal.Domain.Application;

namespace PatientPortal.Api.Http;

/// <summary>Strong entity tags <c>"N"</c> where N is the aggregate version (FHIR <c>meta.versionId</c>).</summary>
public static class ETags
{
    public static string Format(int version) => $"\"{version.ToString(CultureInfo.InvariantCulture)}\"";

    /// <summary>
    /// Reads <c>If-Match</c>: missing → <c>428</c>; otherwise a precondition using strong comparison (RFC 9110 §13.1.1):
    /// <c>*</c> matches any version, weak or unknown tags match none (→ <c>412</c> later).
    /// </summary>
    public static VersionPrecondition RequireIfMatch(HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var header = request.Headers.IfMatch;
        if (header.Count == 0 || header.All(string.IsNullOrWhiteSpace))
        {
            throw new HttpProblemException(
                StatusCodes.Status428PreconditionRequired,
                ProblemCodes.PreconditionRequired,
                "L'en-tête If-Match est obligatoire pour modifier cette ressource.");
        }

        var versions = new List<int>();
        foreach (var tag in header.SelectMany(v => v!.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)))
        {
            if (tag == "*")
            {
                return VersionPrecondition.Any;
            }

            if (tag.Length > 2 && tag[0] == '"' && tag[^1] == '"'
                && int.TryParse(tag.AsSpan(1, tag.Length - 2), NumberStyles.None, CultureInfo.InvariantCulture, out var version))
            {
                versions.Add(version);
            }
        }

        return VersionPrecondition.Of(versions);
    }
}
