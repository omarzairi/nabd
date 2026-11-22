var builder = WebApplication.CreateBuilder(args);

var app = builder.Build();

app.MapGet("/health/live", () => Results.Ok(new { status = "UP" }));

await app.RunAsync();

/// <summary>Entry point marker for <c>WebApplicationFactory</c> in the tests.</summary>
public partial class Program;
