using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Json.Schema;
using PatientPortal.Domain.Common;

namespace PatientPortal.Api.Contract;

/// <summary>
/// The OpenAPI contract loaded at startup. Request bodies are validated against the contract's own component
/// schemas (OpenAPI 3.1 schemas are JSON Schema 2020-12), with format assertion: the contract stays the single source
/// of truth for what the API accepts.
/// </summary>
public sealed partial class ContractSchemas
{
    private const string Dialect202012 = "https://json-schema.org/draft/2020-12/schema";
    private const string ComponentRefPrefix = "#/components/schemas/";

    private static readonly EvaluationOptions Evaluation = new()
    {
        OutputFormat = OutputFormat.List,
        RequireFormatValidation = true,
    };

    private readonly JsonObject _componentSchemas;
    private readonly ConcurrentDictionary<string, JsonSchema> _schemas = new(StringComparer.Ordinal);

    private ContractSchemas(JsonObject document, string path)
    {
        Document = document;
        FilePath = path;
        _componentSchemas = document["components"]?["schemas"] as JsonObject
            ?? throw new InvalidOperationException("The OpenAPI contract has no components.schemas.");
    }

    /// <summary>The whole OpenAPI document as JSON.</summary>
    public JsonObject Document { get; }

    /// <summary>Path of the contract file (served as is at <c>/openapi/patient-portal.v1.yaml</c>).</summary>
    public string FilePath { get; }

    public static ContractSchemas Load(string path) =>
        new(YamlJson.Load(path) as JsonObject ?? throw new InvalidOperationException($"{path} is not an OpenAPI document."), path);

    /// <summary>Validates <paramref name="instance"/> against <c>components.schemas.{schemaName}</c>; returns field errors in French.</summary>
    public IReadOnlyList<FieldError> Validate(string schemaName, JsonElement instance)
    {
        var results = _schemas.GetOrAdd(schemaName, Build).Evaluate(instance, Evaluation);
        if (results.IsValid)
        {
            return [];
        }

        var errors = new List<FieldError>();
        foreach (var detail in results.Details ?? [])
        {
            if (detail.Errors is null)
            {
                continue;
            }

            var location = Field(detail.InstanceLocation.ToString());
            foreach (var (keyword, message) in detail.Errors)
            {
                errors.AddRange(Translate(keyword, message, location));
            }
        }

        if (errors.Count == 0)
        {
            errors.Add(new FieldError("body", "ne respecte pas le schéma du contrat"));
        }

        // "oneOf" mismatches repeat the precise errors of their branches: keep one message per field.
        return errors.GroupBy(e => e.Field, StringComparer.Ordinal).Select(g => g.First()).ToList();
    }

    private JsonSchema Build(string schemaName)
    {
        if (!_componentSchemas.ContainsKey(schemaName))
        {
            throw new ArgumentException($"Unknown contract schema '{schemaName}'.", nameof(schemaName));
        }

        var definitions = (JsonObject)_componentSchemas.DeepClone();
        RewriteRefs(definitions);
        var root = new JsonObject
        {
            ["$schema"] = Dialect202012,
            ["$id"] = $"https://nabd.tn/contracts/patient-portal.v1/{schemaName}",
            ["$defs"] = definitions,
            ["$ref"] = $"#/$defs/{schemaName}",
        };
        return JsonSchema.FromText(root.ToJsonString(), new BuildOptions { SchemaRegistry = new SchemaRegistry() });
    }

    private static void RewriteRefs(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                if (obj["$ref"] is JsonValue reference && reference.GetValue<string>() is { } target && target.StartsWith(ComponentRefPrefix, StringComparison.Ordinal))
                {
                    obj["$ref"] = "#/$defs/" + target[ComponentRefPrefix.Length..];
                }

                foreach (var (_, child) in obj.ToList())
                {
                    RewriteRefs(child);
                }

                break;
            case JsonArray array:
                foreach (var child in array)
                {
                    RewriteRefs(child);
                }

                break;
        }
    }

    private static string Field(string pointer) =>
        pointer.Length <= 1 ? string.Empty : pointer.TrimStart('/').Replace('/', '.').Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal);

    private static IEnumerable<FieldError> Translate(string keyword, string message, string field)
    {
        string At(string name) => field.Length == 0 ? name : $"{field}.{name}";
        var where = field.Length == 0 ? "body" : field;
        switch (keyword)
        {
            case "required":
                var missing = QuotedNames().Matches(message).Select(m => m.Groups[1].Value).ToList();
                foreach (var name in missing.Count > 0 ? missing : ["body"])
                {
                    yield return new FieldError(At(name), "est obligatoire");
                }

                break;
            case "false":
            case "additionalProperties":
                yield return new FieldError(where, "champ non autorisé par le contrat");
                break;
            case "type":
                yield return new FieldError(where, "type de valeur invalide");
                break;
            case "format":
            case "pattern":
                yield return new FieldError(where, "format invalide");
                break;
            case "minLength":
                yield return new FieldError(where, "trop court");
                break;
            case "maxLength":
                yield return new FieldError(where, "trop long");
                break;
            case "enum":
            case "const":
                yield return new FieldError(where, "valeur non autorisée");
                break;
            case "minimum":
            case "maximum":
            case "exclusiveMinimum":
            case "exclusiveMaximum":
                yield return new FieldError(where, "valeur hors limites");
                break;
            case "minProperties":
                yield return new FieldError(where, "au moins un champ est requis");
                break;
            case "minItems":
            case "maxItems":
                yield return new FieldError(where, "nombre d'éléments invalide");
                break;
            case "oneOf":
            case "anyOf":
            case "allOf":
            case "$ref":
                break;
            default:
                yield return new FieldError(where, "valeur invalide");
                break;
        }
    }

    [GeneratedRegex("\"([^\"]+)\"", RegexOptions.CultureInvariant)]
    private static partial Regex QuotedNames();
}
