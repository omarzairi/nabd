using Microsoft.Extensions.Hosting.Internal;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Tests.Infrastructure;

/// <summary>SQLite has no migrations, no row locks and no partial-index semantics of PostgreSQL: tests only.</summary>
public sealed class DatabaseSettingsTests
{
    private static HostingEnvironment Environment(string name) => new() { EnvironmentName = name };

    [Theory]
    [InlineData("Production")]
    [InlineData("Development")]
    [InlineData("Staging")]
    public void The_sqlite_provider_is_refused_outside_the_testing_environment(string environment)
    {
        var settings = new DatabaseSettings(DatabaseProvider.Sqlite, "Data Source=portal.db");

        var error = Assert.Throws<InvalidOperationException>(() => settings.EnsureAllowedIn(Environment(environment)));

        Assert.Contains("Testing", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void The_sqlite_provider_is_allowed_in_testing_and_postgres_everywhere()
    {
        new DatabaseSettings(DatabaseProvider.Sqlite, "Data Source=:memory:").EnsureAllowedIn(Environment("Testing"));
        new DatabaseSettings(DatabaseProvider.Postgres, DatabaseSettings.DefaultConnectionString).EnsureAllowedIn(Environment("Production"));
    }
}
