using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using PatientPortal.Infrastructure.Outbox;

namespace PatientPortal.Infrastructure.Messaging;

public static class MessagingServiceCollectionExtensions
{
    /// <summary>Local default: compose publishes Kafka for host tools on 127.0.0.1:9094; compose sets <c>KAFKA_BOOTSTRAP=kafka:9092</c>.</summary>
    public const string DefaultBootstrapServers = "localhost:9094";

    /// <summary>Transactional outbox relay + Kafka publisher (<c>KAFKA_BOOTSTRAP</c>, <c>Portal__Outbox__*</c>).</summary>
    public static IServiceCollection AddPortalMessaging(this IServiceCollection services)
    {
        services.AddSingleton(sp =>
        {
            var options = new OutboxOptions();
            sp.GetRequiredService<IConfiguration>().GetSection("Portal:Outbox").Bind(options);
            return options;
        });
        services.AddSingleton<IEventPublisher>(sp => new KafkaEventPublisher(
            sp.GetRequiredService<IConfiguration>()["KAFKA_BOOTSTRAP"] ?? DefaultBootstrapServers,
            sp.GetRequiredService<ILogger<KafkaEventPublisher>>()));
        services.AddScoped<OutboxProcessor>();
        services.AddHostedService<OutboxRelayService>();
        services.AddHostedService<OutboxJanitorService>();
        return services;
    }
}
