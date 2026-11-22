namespace PatientPortal.Tests.Support;

/// <summary>Locates the shared contracts in the repository (tests read them from the repo path, never a copy).</summary>
public static class TestPaths
{
    public static string RepoRoot { get; } = FindRepoRoot();

    public static string SeedData => Path.Combine(RepoRoot, "contracts", "seed", "seed-data.yaml");

    public static string OpenApiContract => Path.Combine(RepoRoot, "contracts", "openapi", "patient-portal.v1.yaml");

    public static string JsonSchema(string fileName) => Path.Combine(RepoRoot, "contracts", "jsonschema", fileName);

    private static string FindRepoRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "contracts", "seed", "seed-data.yaml")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Repository root (with contracts/seed/seed-data.yaml) not found.");
    }
}
