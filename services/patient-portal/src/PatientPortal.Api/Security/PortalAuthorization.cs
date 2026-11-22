using Microsoft.AspNetCore.Authorization;
using PatientPortal.Domain.Application;

namespace PatientPortal.Api.Security;

/// <summary>Service accounts allowed on the emergency resources (contract tag <c>Urgences</c>).</summary>
public sealed class EmergencyAccessOptions
{
    /// <summary>Comma-separated client ids (<c>Portal__Emergency__AllowedClients</c>).</summary>
    public string AllowedClients { get; set; } = "svc-orchestrator";

    public bool IsAllowed(string client) =>
        AllowedClients.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Contains(client, StringComparer.Ordinal);
}

/// <summary>
/// Operation-level authorization = the contract's <c>x-required-roles</c>. Resource-level rules (a patient only
/// reaches their own data) are enforced by the application core (<see cref="Actor"/>).
/// </summary>
public static class PortalAuthorization
{
    public static readonly string[] AllRoles = [Actor.PatientRole, Actor.MedecinRole, Actor.InfirmierRole, Actor.AdminRole, Actor.ServiceRole];
    public static readonly string[] CareRoles = [Actor.PatientRole, Actor.MedecinRole, Actor.InfirmierRole, Actor.AdminRole];

    /// <summary>Requires one of <paramref name="roles"/>.</summary>
    public static TBuilder RequireRoles<TBuilder>(this TBuilder builder, params string[] roles)
        where TBuilder : IEndpointConventionBuilder =>
        builder.RequireAuthorization(policy => policy.RequireAuthenticatedUser().RequireRole(roles));

    /// <summary>
    /// Emergency operations: one of <paramref name="roles"/>, and a caller whose access comes from the <c>service</c>
    /// role must be an allowed client (<c>azp</c> = <c>svc-orchestrator</c> by default).
    /// </summary>
    public static TBuilder RequireEmergencyAccess<TBuilder>(this TBuilder builder, params string[] roles)
        where TBuilder : IEndpointConventionBuilder =>
        builder.RequireAuthorization(policy => policy
            .RequireAuthenticatedUser()
            .RequireRole(roles)
            .AddRequirements(new EmergencyClientRequirement(roles)));
}

/// <summary>Requirement checked by <see cref="EmergencyClientHandler"/>.</summary>
public sealed class EmergencyClientRequirement(IReadOnlyCollection<string> roles) : IAuthorizationRequirement
{
    public IReadOnlyCollection<string> Roles { get; } = roles;
}

/// <summary>A non-service role among the allowed ones grants access; otherwise the service client must be allowed.</summary>
public sealed class EmergencyClientHandler(Microsoft.Extensions.Options.IOptions<EmergencyAccessOptions> options)
    : AuthorizationHandler<EmergencyClientRequirement>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext context, EmergencyClientRequirement requirement)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(requirement);
        var grantedByHumanRole = requirement.Roles.Any(role => role != Actor.ServiceRole && context.User.IsInRole(role));
        var client = PortalClaims.ClientOf(context.User);
        if (grantedByHumanRole || (client is not null && options.Value.IsAllowed(client)))
        {
            context.Succeed(requirement);
        }

        return Task.CompletedTask;
    }
}
