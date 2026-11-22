using System.Collections.Frozen;
using System.Diagnostics.CodeAnalysis;
using System.Text.Json;

namespace PatientPortal.Infrastructure.Serialization;

/// <summary>
/// Maps a C# enum to the spelling used by the contracts (<c>InPerson</c> ⇄ <c>IN_PERSON</c>), the same rule as the
/// JSON serializer (<see cref="JsonNamingPolicy.SnakeCaseUpper"/>). Used for JSON, query parameters and database columns.
/// </summary>
#pragma warning disable CA1000 // A per-enum static cache is exactly what a generic static class is for.
public static class ContractNames<TEnum>
    where TEnum : struct, Enum
{
    private static readonly FrozenDictionary<TEnum, string> Names =
        Enum.GetValues<TEnum>().ToFrozenDictionary(v => v, v => JsonNamingPolicy.SnakeCaseUpper.ConvertName(v.ToString()));

    private static readonly FrozenDictionary<string, TEnum> Values =
        Names.ToFrozenDictionary(kv => kv.Value, kv => kv.Key, StringComparer.Ordinal);

    public static IReadOnlyCollection<string> AllNames => Values.Keys;

    public static string ToName(TEnum value) => Names[value];

    public static TEnum Parse(string name) =>
        Values.TryGetValue(name, out var value)
            ? value
            : throw new FormatException($"'{name}' is not a valid {typeof(TEnum).Name}.");

    public static bool TryParse(string? name, [NotNullWhen(true)] out TEnum? value)
    {
        if (name is not null && Values.TryGetValue(name, out var found))
        {
            value = found;
            return true;
        }

        value = null;
        return false;
    }
}
