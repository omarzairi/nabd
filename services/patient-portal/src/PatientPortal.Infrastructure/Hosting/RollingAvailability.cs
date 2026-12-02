using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Infrastructure.Hosting;

/// <summary>Rolling availability of regular slots (configuration section <c>Portal:Availability</c>).</summary>
public sealed class RollingAvailabilityOptions
{
    /// <summary>Generate slots at all (off: only the seed's slots and on-demand emergency slots exist).</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Days ahead, today included, kept supplied with free regular slots.</summary>
    public int HorizonDays { get; set; } = 14;

    /// <summary>Hours between two runs; the first run happens at start-up.</summary>
    public int PeriodHours { get; set; } = 6;

    /// <summary>Time zone of the weekly template (Tunisia: UTC+1, no daylight saving time).</summary>
    public string TimeZone { get; set; } = "Africa/Tunis";
}

/// <summary>
/// Keeps every practitioner bookable: the seed's regular slots are relative to the day the database was loaded and
/// run out after a few days. A weekly template in local time — Monday to Friday 09:00–12:00 and 14:00–16:00,
/// Saturday 09:00–12:00, every 30 minutes — fills the horizon. Practitioners who accept teleconsultation alternate
/// in-person and teleconsultation slots; the others get in-person slots only.
/// Idempotent and safe with several replicas: a candidate overlapping any existing slot of the practitioner
/// (whatever its status: booked, blocked, emergency-reserved) is skipped, existing slots are never modified, and a
/// slot's id is derived from (practitioner, start), so a concurrent duplicate hits the primary key.
/// </summary>
public sealed class SlotAvailabilityGenerator(
    PortalDbContext db, RollingAvailabilityOptions options, TimeProvider clock, ILogger<SlotAvailabilityGenerator> logger)
{
    public const int SlotMinutes = 30;

    private static readonly TimeOnly[] WeekdayStarts = Every30Minutes(new(9, 0), new(12, 0))
        .Concat(Every30Minutes(new(14, 0), new(16, 0))).ToArray();

    private static readonly TimeOnly[] SaturdayStarts = Every30Minutes(new(9, 0), new(12, 0)).ToArray();

    /// <summary>Creates the missing free slots over the horizon; returns how many were created.</summary>
    public async Task<int> EnsureAsync(CancellationToken cancellationToken)
    {
        var zone = ResolveZone(options.TimeZone, logger);
        var now = clock.UtcNow();
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(now, zone));
        var horizonEnd = now.AddDays(options.HorizonDays + 1);
        var practitioners = await db.Practitioners.AsNoTracking()
            .Select(p => new { p.Id, p.AcceptsTeleconsultation })
            .ToListAsync(cancellationToken);

        var created = 0;
        foreach (var practitioner in practitioners)
        {
            var existing = await db.Slots.AsNoTracking()
                .Where(s => s.PractitionerId == practitioner.Id && s.End > now && s.Start < horizonEnd)
                .Select(s => new { s.Start, s.End })
                .ToListAsync(cancellationToken);

            var added = new List<Slot>();
            for (var day = 0; day < options.HorizonDays; day++)
            {
                var date = today.AddDays(day);
                var starts = date.DayOfWeek switch
                {
                    DayOfWeek.Sunday => [],
                    DayOfWeek.Saturday => SaturdayStarts,
                    _ => WeekdayStarts,
                };
                for (var index = 0; index < starts.Length; index++)
                {
                    var start = TimeZoneInfo.ConvertTimeToUtc(date.ToDateTime(starts[index]), zone);
                    var end = start.AddMinutes(SlotMinutes);
                    if (start <= now || existing.Any(s => s.Start < end && start < s.End))
                    {
                        continue;
                    }
                    var mode = practitioner.AcceptsTeleconsultation && index % 2 == 1
                        ? ConsultationMode.Teleconsultation
                        : ConsultationMode.InPerson;
                    added.Add(Slot.Create(SlotId(practitioner.Id, start), practitioner.Id, start, SlotMinutes, mode,
                        emergencyReserved: false));
                }
            }

            if (added.Count == 0)
            {
                continue;
            }
            db.Slots.AddRange(added);
            try
            {
                await db.SaveChangesAsync(cancellationToken);
                created += added.Count;
            }
            catch (DbUpdateException ex)
            {
                // Another replica created the same slots first (same ids): its run covers this practitioner.
                logger.LogInformation(ex, "Slots of practitioner {PractitionerId} already being created elsewhere", practitioner.Id);
            }
            finally
            {
                db.ChangeTracker.Clear();
            }
        }
        return created;
    }

    /// <summary>Name-based id (SHA-256, RFC 9562 version 8 layout) of the regular slot of a practitioner at an instant.</summary>
    public static Guid SlotId(Guid practitionerId, DateTime startUtc)
    {
        Span<byte> name = stackalloc byte[24];
        practitionerId.TryWriteBytes(name[..16], bigEndian: true, out _);
        BitConverter.TryWriteBytes(name[16..], startUtc.Ticks);
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(name, hash);
        hash[6] = (byte)((hash[6] & 0x0F) | 0x80);
        hash[8] = (byte)((hash[8] & 0x3F) | 0x80);
        return new Guid(hash[..16], bigEndian: true);
    }

    private static TimeZoneInfo ResolveZone(string id, ILogger logger)
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(id);
        }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            // Image without tzdata: Tunisia has kept UTC+1 all year since 2009.
            logger.LogWarning("Time zone {TimeZone} not found, using UTC+01:00", id);
            return TimeZoneInfo.CreateCustomTimeZone(id, TimeSpan.FromHours(1), id, id);
        }
    }

    private static IEnumerable<TimeOnly> Every30Minutes(TimeOnly from, TimeOnly until)
    {
        for (var t = from; t < until; t = t.AddMinutes(SlotMinutes))
        {
            yield return t;
        }
    }
}

/// <summary>Runs <see cref="SlotAvailabilityGenerator"/> at start-up, then every <c>PeriodHours</c>.</summary>
public sealed class RollingAvailabilityService(
    IServiceScopeFactory scopes, RollingAvailabilityOptions options, TimeProvider clock, ILogger<RollingAvailabilityService> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Enabled)
        {
            return;
        }
        using var timer = new PeriodicTimer(TimeSpan.FromHours(options.PeriodHours), clock);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var created = await scope.ServiceProvider.GetRequiredService<SlotAvailabilityGenerator>().EnsureAsync(stoppingToken);
                logger.LogInformation("Regular slots created over the next {HorizonDays} days: {Created}", options.HorizonDays, created);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Rolling availability run failed");
            }
        }
        while (await AmbulanceMissionSimulatorService.NextTickAsync(timer, stoppingToken));
    }
}

public static class RollingAvailabilityServiceCollectionExtensions
{
    public static IServiceCollection AddPortalRollingAvailability(this IServiceCollection services)
    {
        services.AddSingleton(sp =>
        {
            var options = new RollingAvailabilityOptions();
            sp.GetRequiredService<IConfiguration>().GetSection("Portal:Availability").Bind(options);
            return options;
        });
        services.AddScoped<SlotAvailabilityGenerator>();
        services.AddHostedService<RollingAvailabilityService>();
        return services;
    }
}
