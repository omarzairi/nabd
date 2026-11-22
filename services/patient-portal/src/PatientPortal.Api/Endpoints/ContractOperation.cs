namespace PatientPortal.Api.Endpoints;

/// <summary>
/// Endpoint metadata linking a route to its contract operation (<c>operationId</c>) and documented success status;
/// the contract-conformance test compares it with <c>contracts/openapi/patient-portal.v1.yaml</c>.
/// </summary>
public sealed record ContractOperation(string OperationId, int SuccessStatus);

public static class ContractOperationExtensions
{
    public static RouteHandlerBuilder Implements(this RouteHandlerBuilder builder, string operationId, int successStatus = StatusCodes.Status200OK)
    {
        ArgumentNullException.ThrowIfNull(builder);
        return builder.WithName(operationId).WithMetadata(new ContractOperation(operationId, successStatus));
    }
}
