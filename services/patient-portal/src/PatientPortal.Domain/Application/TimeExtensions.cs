namespace PatientPortal.Domain.Application;

/// <summary>Timestamps are kept at millisecond precision so that SQLite, PostgreSQL and JSON round-trip identically.</summary>
public static class TimeExtensions
{
    public static DateTime TruncateToMilliseconds(this DateTime value) =>
        new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), DateTimeKind.Utc);

    public static DateTime UtcNow(this TimeProvider clock)
    {
        ArgumentNullException.ThrowIfNull(clock);
        return clock.GetUtcNow().UtcDateTime.TruncateToMilliseconds();
    }
}
