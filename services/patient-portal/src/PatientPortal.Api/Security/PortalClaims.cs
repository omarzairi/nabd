using System.Security.Claims;
using System.Text.Json;
using PatientPortal.Domain.Application;

namespace PatientPortal.Api.Security;

/// <summary>Keycloak claims used by the portal (design spec §9, realm <c>nabd</c>).</summary>
public static class PortalClaims
{
    public const string Subject = "sub";
    public const string RealmAccess = "realm_access";
    public const string Role = "role";
    public const string PatientId = "patient_id";
    public const string AuthorizedParty = "azp";
    public const string ClientId = "client_id";
    public const string PreferredUsername = "preferred_username";

    private const string ServiceAccountPrefix = "service-account-";

    /// <summary>Flattens <c>realm_access.roles</c> (a JSON object claim) into <c>role</c> claims.</summary>
    public static void AddRealmRoles(ClaimsIdentity identity)
    {
        ArgumentNullException.ThrowIfNull(identity);
        foreach (var claim in identity.FindAll(RealmAccess).ToList())
        {
            try
            {
                using var json = JsonDocument.Parse(claim.Value);
                if (json.RootElement.ValueKind == JsonValueKind.Object
                    && json.RootElement.TryGetProperty("roles", out var roles)
                    && roles.ValueKind == JsonValueKind.Array)
                {
                    foreach (var role in roles.EnumerateArray().Where(r => r.ValueKind == JsonValueKind.String))
                    {
                        identity.AddClaim(new Claim(Role, role.GetString()!));
                    }
                }
            }
            catch (JsonException)
            {
                // A malformed realm_access grants no role.
            }
        }
    }

    /// <summary>Client id of a service account (<c>azp</c>, else <c>client_id</c>).</summary>
    public static string? ClientOf(ClaimsPrincipal user)
    {
        ArgumentNullException.ThrowIfNull(user);
        return user.FindFirst(AuthorizedParty)?.Value ?? user.FindFirst(ClientId)?.Value;
    }

    public static Actor ToActor(ClaimsPrincipal user)
    {
        ArgumentNullException.ThrowIfNull(user);
        var username = user.FindFirst(PreferredUsername)?.Value;
        if (username is not null && username.StartsWith(ServiceAccountPrefix, StringComparison.Ordinal))
        {
            username = null; // service accounts are identified by their client id
        }

        var clientId = ClientOf(user);
        return new Actor(
            user.FindFirst(Subject)?.Value ?? clientId ?? "anonymous",
            user.FindAll(Role).Select(c => c.Value).ToHashSet(StringComparer.Ordinal),
            Guid.TryParse(user.FindFirst(PatientId)?.Value, out var patientId) ? patientId : null,
            clientId,
            username);
    }
}

public static class HttpContextActorExtensions
{
    public static Actor Actor(this HttpContext http)
    {
        ArgumentNullException.ThrowIfNull(http);
        return PortalClaims.ToActor(http.User);
    }
}
