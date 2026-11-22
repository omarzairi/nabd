using PatientPortal.Api;

var builder = WebApplication.CreateBuilder(args);
builder.AddPortal();

var app = builder.Build();
app.UsePortal();
app.MapGet("/health/live", () => Results.Ok(new { status = "UP" }));

await app.InitializeAsync(app.Lifetime.ApplicationStopping);
await app.RunAsync();

/// <summary>Entry point marker for <c>WebApplicationFactory</c> in the tests.</summary>
public partial class Program;
