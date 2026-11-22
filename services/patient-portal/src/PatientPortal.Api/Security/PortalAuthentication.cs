using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using PatientPortal.Api.Http;

namespace PatientPortal.Api.Security;

/// <summary>JWT settings read from the compose variables (<c>KEYCLOAK_*</c>), with local defaults.</summary>
public sealed record AuthSettings(string Issuer, string JwksUrl, string Audience, string? TestSigningKey)
{
    public const string TestingEnvironment = "Testing";

    public static AuthSettings From(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        return new AuthSettings(
            configuration["KEYCLOAK_ISSUER"] ?? "http://localhost:8000/auth/realms/nabd",
            configuration["KEYCLOAK_JWKS_URL"] ?? "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs",
            configuration["KEYCLOAK_AUDIENCE"] ?? "nabd-api",
            configuration["Auth:TestSigningKey"]);
    }

    /// <summary>Ruling R4: a shared test key is acceptable only for tests, never in a deployed environment.</summary>
    public void EnsureAllowedIn(IHostEnvironment environment)
    {
        ArgumentNullException.ThrowIfNull(environment);
        if (TestSigningKey is not null && !environment.IsEnvironment(TestingEnvironment))
        {
            throw new InvalidOperationException("Auth:TestSigningKey is only allowed in the Testing environment.");
        }
    }
}

/// <summary>
/// Defence in depth (design spec §9, zero trust): the portal re-validates every JWT — signature (Keycloak JWKS),
/// issuer, audience <c>nabd-api</c>, lifetime — even behind the gateway.
/// </summary>
public static class PortalAuthentication
{
    public const string JwksHttpClient = "keycloak-jwks";

    public static IServiceCollection AddPortalAuthentication(this IServiceCollection services)
    {
        services.AddSingleton(sp => AuthSettings.From(sp.GetRequiredService<IConfiguration>()));

        // Outbound call to Keycloak's JWKS endpoint: timeouts, retries with jittered back-off, circuit breaker.
        services.AddHttpClient(JwksHttpClient)
            .AddStandardResilienceHandler(options =>
            {
                options.AttemptTimeout.Timeout = TimeSpan.FromSeconds(2);
                options.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(8);
                options.Retry.MaxRetryAttempts = 2;
            });

        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
        services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
            .Configure<AuthSettings, IHostEnvironment, IHttpClientFactory>((options, settings, environment, httpClients) =>
            {
                settings.EnsureAllowedIn(environment);
                options.MapInboundClaims = false;
                options.RequireHttpsMetadata = false;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidIssuer = settings.Issuer,
                    ValidAudience = settings.Audience,
                    ValidateIssuer = true,
                    ValidateAudience = true,
                    ValidateLifetime = true,
                    ValidateIssuerSigningKey = true,
                    ClockSkew = TimeSpan.FromSeconds(30),
                    NameClaimType = PortalClaims.PreferredUsername,
                    RoleClaimType = PortalClaims.Role,
                };

                if (settings.TestSigningKey is not null)
                {
                    options.TokenValidationParameters.IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(settings.TestSigningKey));
                }
                else
                {
                    // Keys come from KEYCLOAK_JWKS_URL (internal network) while the issuer is the public URL: a JWKS-only
                    // configuration manager avoids OIDC discovery on an address the container cannot reach.
                    options.ConfigurationManager = new ConfigurationManager<OpenIdConnectConfiguration>(
                        settings.JwksUrl,
                        new JwksConfigurationRetriever(settings.Issuer),
                        new HttpDocumentRetriever(httpClients.CreateClient(JwksHttpClient)) { RequireHttps = false });
                }

                options.Events = new JwtBearerEvents
                {
                    OnTokenValidated = context =>
                    {
                        if (context.Principal?.Identity is ClaimsIdentity identity)
                        {
                            PortalClaims.AddRealmRoles(identity);
                        }

                        return Task.CompletedTask;
                    },
                    OnChallenge = async context =>
                    {
                        context.HandleResponse();
                        context.Response.Headers.WWWAuthenticate = "Bearer";
                        await Problems.WriteAsync(
                            context.HttpContext, StatusCodes.Status401Unauthorized, ProblemCodes.Unauthenticated,
                            "Le jeton d'accès est absent, expiré ou invalide.");
                    },
                    OnForbidden = context => Problems.WriteAsync(
                        context.HttpContext, StatusCodes.Status403Forbidden, ProblemCodes.Forbidden,
                        "Votre rôle ne permet pas cette opération."),
                };
            });

        return services;
    }
}

/// <summary>Builds an OIDC configuration from a bare JWKS document (issuer fixed by configuration).</summary>
internal sealed class JwksConfigurationRetriever(string issuer) : IConfigurationRetriever<OpenIdConnectConfiguration>
{
    public async Task<OpenIdConnectConfiguration> GetConfigurationAsync(string address, IDocumentRetriever retriever, CancellationToken cancel)
    {
        ArgumentNullException.ThrowIfNull(retriever);
        var keySet = new JsonWebKeySet(await retriever.GetDocumentAsync(address, cancel));
        var configuration = new OpenIdConnectConfiguration { Issuer = issuer, JwksUri = address, JsonWebKeySet = keySet };
        foreach (var key in keySet.GetSigningKeys())
        {
            configuration.SigningKeys.Add(key);
        }

        return configuration;
    }
}
