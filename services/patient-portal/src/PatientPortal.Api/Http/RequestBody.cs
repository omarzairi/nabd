using System.Text.Json;
using Microsoft.Net.Http.Headers;
using PatientPortal.Api.Contract;
using PatientPortal.Domain.Common;

namespace PatientPortal.Api.Http;

/// <summary>Reads a JSON request body and validates it against a component schema of the contract.</summary>
public static class RequestBody
{
    public const string Json = "application/json";
    public const string MergePatchJson = "application/merge-patch+json";

    public static async Task<JsonElement> ReadAsync(HttpContext http, ContractSchemas contract, string schemaName, string mediaType = Json)
    {
        ArgumentNullException.ThrowIfNull(http);
        ArgumentNullException.ThrowIfNull(contract);
        if (!MediaTypeHeaderValue.TryParse(http.Request.ContentType, out var contentType)
            || !string.Equals(contentType.MediaType.Value, mediaType, StringComparison.OrdinalIgnoreCase))
        {
            throw new HttpProblemException(
                StatusCodes.Status415UnsupportedMediaType,
                ProblemCodes.UnsupportedMediaType,
                $"Le corps de la requête doit être de type {mediaType}.");
        }

        JsonElement body;
        try
        {
            using var document = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: http.RequestAborted);
            body = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            throw new RequestValidationException("body", "doit être un document JSON valide");
        }

        var errors = contract.Validate(schemaName, body);
        return errors.Count == 0 ? body : throw new RequestValidationException(errors);
    }

    public static string? OptionalString(this JsonElement body, string name) =>
        body.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    public static string RequiredString(this JsonElement body, string name) =>
        body.OptionalString(name) ?? throw new RequestValidationException([new FieldError(name, "est obligatoire")]);
}
