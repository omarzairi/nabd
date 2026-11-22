using System.Security.Claims;
using System.Text;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace PatientPortal.Tests.Support;

/// <summary>A caller of the API, as Keycloak would describe it in an access token.</summary>
public sealed record TestUser(string Subject, string[] Roles, Guid? PatientId = null, string? ClientId = null, string? Username = null)
{
    public static TestUser Patient(Guid patientId, string username = "patient") =>
        new($"user-{patientId:N}", ["patient"], patientId, "nabd-web", username);

    public static TestUser Medecin => new("user-dr-belhadj", ["medecin"], null, "nabd-web", "dr.belhadj");

    public static TestUser Infirmier => new("user-inf-ayari", ["infirmier"], null, "nabd-web", "inf.ayari");

    public static TestUser Admin => new("user-admin", ["admin"], null, "nabd-web", "admin.nabd");

    public static TestUser Service(string clientId) => new($"sa-{clientId}", ["service"], null, clientId, $"service-account-{clientId}");

    public static TestUser Orchestrator => Service("svc-orchestrator");
}

/// <summary>Mints HS256 tokens with the Testing-only signing key (ruling R4).</summary>
public static class TestTokens
{
    public const string SigningKey = "nabd-portal-testing-only-signing-key-0123456789";
    public const string Issuer = "http://localhost:8000/auth/realms/nabd";
    public const string Audience = "nabd-api";

    public static string For(TestUser user, string? audience = null, DateTime? expires = null, string signingKey = SigningKey)
    {
        ArgumentNullException.ThrowIfNull(user);
        var claims = new Dictionary<string, object>
        {
            ["sub"] = user.Subject,
            ["realm_access"] = new Dictionary<string, object> { ["roles"] = user.Roles },
        };
        if (user.PatientId is { } patientId)
        {
            claims["patient_id"] = patientId.ToString();
        }

        if (user.ClientId is not null)
        {
            claims["azp"] = user.ClientId;
        }

        if (user.Username is not null)
        {
            claims["preferred_username"] = user.Username;
        }

        var now = DateTime.UtcNow;
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = audience ?? Audience,
            IssuedAt = now.AddMinutes(-1),
            NotBefore = now.AddMinutes(-1),
            Expires = expires ?? now.AddMinutes(5),
            Claims = claims,
            Subject = new ClaimsIdentity(),
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(signingKey)), SecurityAlgorithms.HmacSha256),
        });
    }
}
