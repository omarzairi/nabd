using PatientPortal.Api.Contract;
using Scalar.AspNetCore;

namespace PatientPortal.Api.Endpoints;

/// <summary>Contract-first documentation: the OpenAPI file of contracts/ served as is, rendered by Scalar at <c>/docs</c>.</summary>
public static class DocumentationEndpoints
{
    public const string DocumentName = "patient-portal.v1";

    public static WebApplication MapDocumentation(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        app.MapGet($"/openapi/{DocumentName}.yaml", (ContractSchemas contract) =>
                Results.File(contract.FilePath, "application/yaml; charset=utf-8"))
            .AllowAnonymous()
            .ExcludeFromDescription();

        app.MapScalarApiReference("/docs", options => options
                .WithTitle("Nabd — API du portail patient")
                .WithOpenApiRoutePattern("/openapi/{documentName}.yaml")
                .AddDocument(DocumentName))
            .AllowAnonymous();
        return app;
    }
}
