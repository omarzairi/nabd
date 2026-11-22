using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Primitives;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Http;

/// <summary>
/// Strict parsing of path, query and header parameters against the contract schemas (UUID, RFC 3339 date-time,
/// enums, bounds). Anything else is a <c>400 VALIDATION_ERROR</c> naming the parameter.
/// </summary>
public static partial class RequestParsing
{
    public const int DefaultLimit = 20;
    public const int MaxLimit = 100;

    /// <summary>Canonical UUID text (8-4-4-4-12), as JSON Schema <c>format: uuid</c> requires.</summary>
    public static Guid Uuid(string? value, string field) =>
        value is { Length: 36 } && Guid.TryParseExact(value, "D", out var id)
            ? id
            : throw new RequestValidationException(field, "doit être un UUID");

    public static Guid? OptionalUuid(string? value, string field) => value is null ? null : Uuid(value, field);

    /// <summary>RFC 3339 date-time (<c>2026-11-17T09:30:00Z</c>), converted to UTC.</summary>
    public static DateTime DateTime(string? value, string field)
    {
        if (value is not null && Rfc3339().Match(value) is { Success: true } match)
        {
            // .NET parses at most 7 fractional digits: extra precision is dropped, not rejected.
            var fraction = match.Groups["fraction"].Value;
            var normalized = fraction.Length > 8 ? value.Replace(fraction, fraction[..8], StringComparison.Ordinal) : value;
            if (DateTimeOffset.TryParse(normalized, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var instant))
            {
                return instant.UtcDateTime;
            }
        }

        throw new RequestValidationException(field, "doit être une date-heure ISO 8601 (ex. 2026-11-17T09:30:00Z)");
    }

    public static DateTime? OptionalDateTime(StringValues values, string field) =>
        OnlyOne(values, field) is { } value ? DateTime(value, field) : null;

    public static TEnum Enum<TEnum>(string? value, string field)
        where TEnum : struct, Enum =>
        ContractNames<TEnum>.TryParse(value, out var parsed)
            ? parsed.Value
            : throw new RequestValidationException(field, $"doit valoir l'une des valeurs : {string.Join(", ", ContractNames<TEnum>.AllNames)}");

    public static TEnum? OptionalEnum<TEnum>(StringValues values, string field)
        where TEnum : struct, Enum =>
        OnlyOne(values, field) is { } value ? Enum<TEnum>(value, field) : null;

    /// <summary><c>limit</c>: integer 1..100, default 20.</summary>
    public static int Limit(StringValues values)
    {
        var value = OnlyOne(values, "limit");
        if (value is null)
        {
            return DefaultLimit;
        }

        return int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var limit) && limit is >= 1 and <= MaxLimit
            ? limit
            : throw new RequestValidationException("limit", $"doit être un entier compris entre 1 et {MaxLimit}");
    }

    /// <summary>At most one occurrence of a query parameter.</summary>
    public static string? OnlyOne(StringValues values, string field) => values.Count switch
    {
        0 => null,
        1 => values[0],
        _ => throw new RequestValidationException(field, "ne doit apparaître qu'une fois"),
    };

    [GeneratedRegex(
        @"^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?<fraction>\.\d+)?([Zz]|[+-]\d{2}:\d{2})$",
        RegexOptions.CultureInvariant,
        matchTimeoutMilliseconds: 100)]
    private static partial Regex Rfc3339();
}
