using System.Text.RegularExpressions;
using PatientPortal.Domain.Common;

namespace PatientPortal.Domain.Patients;

/// <summary>Postal address (contract <c>Address</c>; FHIR <c>Address</c>, country TN).</summary>
public sealed record Address(string Line, string City, string? PostalCode, string? Governorate)
{
    internal void Validate(string prefix, List<FieldError> errors)
    {
        ContactRules.RequireText(Line, 200, $"{prefix}.line", errors);
        ContactRules.RequireText(City, 100, $"{prefix}.city", errors);
        if (PostalCode is not null && !ContactRules.PostalCode().IsMatch(PostalCode))
        {
            errors.Add(new FieldError($"{prefix}.postalCode", "doit comporter 4 chiffres"));
        }

        if (Governorate is not null && Governorate.Length > 100)
        {
            errors.Add(new FieldError($"{prefix}.governorate", "ne doit pas dépasser 100 caractères"));
        }
    }
}

/// <summary>Person to contact in an emergency (contract <c>EmergencyContact</c>).</summary>
public sealed record EmergencyContact(string Name, string? Relationship, string Phone)
{
    internal void Validate(string prefix, List<FieldError> errors)
    {
        ContactRules.RequireText(Name, 150, $"{prefix}.name", errors);
        if (Relationship is not null && Relationship.Length > 50)
        {
            errors.Add(new FieldError($"{prefix}.relationship", "ne doit pas dépasser 50 caractères"));
        }

        ContactRules.CheckPhone(Phone, $"{prefix}.phone", errors);
    }
}

/// <summary>
/// The only part of a patient profile the patient may change (contract <c>PatientPatch</c>): coordinates, never the
/// identity nor the CNAM identifier.
/// </summary>
public sealed record ContactDetails(
    string? Phone,
    string? Email,
    Address? Address,
    EmergencyContact? EmergencyContact,
    string? PreferredLanguage)
{
    public static readonly IReadOnlySet<string> Languages = new HashSet<string>(StringComparer.Ordinal) { "fr", "ar", "en" };

    /// <summary>Validates every field and throws <see cref="DomainValidationException"/> listing all violations.</summary>
    public void EnsureValid()
    {
        var errors = new List<FieldError>();
        if (Phone is not null)
        {
            ContactRules.CheckPhone(Phone, "phone", errors);
        }

        if (Email is not null && !ContactRules.Email().IsMatch(Email))
        {
            errors.Add(new FieldError("email", "doit être une adresse électronique valide"));
        }

        Address?.Validate("address", errors);
        EmergencyContact?.Validate("emergencyContact", errors);
        if (PreferredLanguage is not null && !Languages.Contains(PreferredLanguage))
        {
            errors.Add(new FieldError("preferredLanguage", "doit valoir fr, ar ou en"));
        }

        if (errors.Count > 0)
        {
            throw new DomainValidationException(errors);
        }
    }
}

internal static partial class ContactRules
{
    [GeneratedRegex(@"^\+[1-9][0-9]{7,14}$", RegexOptions.CultureInvariant)]
    internal static partial Regex Phone();

    [GeneratedRegex(@"^[0-9]{4}$", RegexOptions.CultureInvariant)]
    internal static partial Regex PostalCode();

    // Pragmatic e-mail shape (local@domain.tld); the contract's `format: email` is checked again at the HTTP edge.
    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.CultureInvariant)]
    internal static partial Regex Email();

    internal static void CheckPhone(string value, string field, List<FieldError> errors)
    {
        if (!Phone().IsMatch(value))
        {
            errors.Add(new FieldError(field, "doit être un numéro au format E.164 (ex. +21620000001)"));
        }
    }

    internal static void RequireText(string? value, int maxLength, string field, List<FieldError> errors)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            errors.Add(new FieldError(field, "est obligatoire"));
        }
        else if (value.Length > maxLength)
        {
            errors.Add(new FieldError(field, $"ne doit pas dépasser {maxLength} caractères"));
        }
    }
}
