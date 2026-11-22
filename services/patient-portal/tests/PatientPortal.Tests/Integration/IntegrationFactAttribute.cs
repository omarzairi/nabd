namespace PatientPortal.Tests.Integration;

/// <summary>
/// A test that needs real infrastructure (Testcontainers: PostgreSQL, Kafka). Tagged <c>Category=Integration</c> by
/// its class and skipped unless <c>NABD_RUN_INTEGRATION=1</c>, so the default local run never starts a container
/// (container phase only, ruling R13).
/// </summary>
public sealed class IntegrationFactAttribute : FactAttribute
{
    public const string EnvironmentVariable = "NABD_RUN_INTEGRATION";

    public IntegrationFactAttribute(
        [System.Runtime.CompilerServices.CallerFilePath] string? sourceFilePath = null,
        [System.Runtime.CompilerServices.CallerLineNumber] int sourceLineNumber = -1)
        : base(sourceFilePath, sourceLineNumber)
    {
        if (Environment.GetEnvironmentVariable(EnvironmentVariable) != "1")
        {
            Skip = $"Integration test (Testcontainers): set {EnvironmentVariable}=1 in the container phase.";
        }
    }
}
