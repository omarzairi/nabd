using System.Globalization;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using PatientPortal.Api.Contract;
using PatientPortal.Api.Endpoints;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Contract;

/// <summary>
/// Contract conformance (brief step 5): the routes of the running application are exactly the operations of
/// contracts/openapi/patient-portal.v1.yaml — same path, method, operationId and documented success status.
/// </summary>
public sealed class OpenApiConformanceTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private const string BasePath = "/api/v1";
    private static readonly string[] Methods = ["get", "put", "post", "delete", "patch"];

    private static IReadOnlyList<(string Method, string Path, string OperationId, int Success)> ContractOperations()
    {
        var document = ContractSchemas.Load(TestPaths.OpenApiContract).Document;
        var operations = new List<(string, string, string, int)>();
        foreach (var (path, item) in document["paths"]!.AsObject())
        {
            foreach (var method in Methods.Where(m => item![m] is not null))
            {
                var operation = item![method]!;
                var success = operation["responses"]!.AsObject()
                    .Select(r => int.TryParse(r.Key, NumberStyles.None, CultureInfo.InvariantCulture, out var code) ? code : 0)
                    .Where(code => code is >= 200 and < 300)
                    .Min();
                operations.Add((method.ToUpperInvariant(), BasePath + path, operation["operationId"]!.GetValue<string>(), success));
            }
        }

        return operations;
    }

    private IReadOnlyList<(string Method, string Path, ContractOperation? Operation)> ApplicationRoutes()
    {
        _ = factory.CreateClient(); // starts the host
        return factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.StartsWith(BasePath, StringComparison.Ordinal) == true)
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
                .Select(method => (method, e.RoutePattern.RawText!, e.Metadata.GetMetadata<ContractOperation>())))
            .ToList();
    }

    [Fact]
    public void The_contract_declares_the_fourteen_operations_of_the_design_spec()
    {
        Assert.Equal(14, ContractOperations().Count);
    }

    [Fact]
    public void Every_contract_operation_is_mapped_with_its_documented_success_status()
    {
        var routes = ApplicationRoutes();

        foreach (var (method, path, operationId, success) in ContractOperations())
        {
            var route = routes.SingleOrDefault(r => r.Method == method && r.Path == path);
            Assert.True(route.Path is not null, $"{method} {path} ({operationId}) is not mapped");
            Assert.NotNull(route.Operation);
            Assert.Equal(operationId, route.Operation.OperationId);
            Assert.Equal(success, route.Operation.SuccessStatus);
        }
    }

    [Fact]
    public void No_undocumented_operation_is_exposed_under_the_api_base_path()
    {
        var documented = ContractOperations().Select(o => (o.Method, o.Path)).ToHashSet();

        var undocumented = ApplicationRoutes().Where(r => !documented.Contains((r.Method, r.Path))).ToList();

        Assert.Empty(undocumented);
    }

    [Fact]
    public void Every_creating_post_requires_an_idempotency_key_in_the_contract()
    {
        var document = ContractSchemas.Load(TestPaths.OpenApiContract).Document;
        var creating = ContractOperations().Where(o => o is { Method: "POST", Success: 201 }).ToList();

        Assert.Equal(["bookAppointment", "bookEmergencyAppointment", "dispatchAmbulance"], creating.Select(o => o.OperationId).Order(StringComparer.Ordinal));
        foreach (var (_, path, _, _) in creating)
        {
            var parameters = document["paths"]![path[BasePath.Length..]]!["post"]!["parameters"]!.AsArray();
            Assert.Contains(parameters, p => p!["$ref"]?.GetValue<string>() == "#/components/parameters/IdempotencyKey");
        }
    }

    [Fact]
    public async Task The_contract_file_itself_is_served()
    {
        var response = await factory.ClientFor(null).GetPathAsync("/openapi/patient-portal.v1.yaml");
        var text = await response.BodyAsync();

        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(await File.ReadAllTextAsync(TestPaths.OpenApiContract, TestContext.Current.CancellationToken), text);
        Assert.StartsWith("openapi: 3.1.0", text, StringComparison.Ordinal);
    }
}
