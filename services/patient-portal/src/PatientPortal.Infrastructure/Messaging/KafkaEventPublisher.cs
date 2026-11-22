using System.Diagnostics;
using System.Text;
using Confluent.Kafka;
using Microsoft.Extensions.Logging;
using PatientPortal.Infrastructure.Outbox;

namespace PatientPortal.Infrastructure.Messaging;

/// <summary>
/// Kafka adapter of <see cref="IEventPublisher"/> (Confluent.Kafka): idempotent producer, <c>acks=all</c>, key =
/// patientId, CloudEvents binary headers. A producer span continues the trace of the request that wrote the event.
/// The producer is created lazily: a broker that is down at startup only delays publication.
/// </summary>
public sealed class KafkaEventPublisher : IEventPublisher, IDisposable
{
    public const string ActivitySourceName = "PatientPortal.Messaging";

    private static readonly ActivitySource Source = new(ActivitySourceName);
    private readonly Lazy<IProducer<string, byte[]>> _producer;

    public KafkaEventPublisher(string bootstrapServers, ILogger<KafkaEventPublisher> logger)
    {
        _producer = new Lazy<IProducer<string, byte[]>>(() => new ProducerBuilder<string, byte[]>(new ProducerConfig
            {
                BootstrapServers = bootstrapServers,
                ClientId = "patient-portal",
                EnableIdempotence = true,
                Acks = Acks.All,
                MessageTimeoutMs = 15_000,
                LingerMs = 5,
            })
            .SetErrorHandler((_, error) => logger.LogWarning("Kafka producer error {Code}: {Reason}", error.Code, error.Reason))
            .Build());
    }

    public async Task PublishAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(message);
        ActivityContext.TryParse(message.TraceParent, null, out var parent);
        using var activity = Source.StartActivity($"{message.Topic} publish", ActivityKind.Producer, parent);
        activity?.SetTag("messaging.system", "kafka");
        activity?.SetTag("messaging.operation.type", "send");
        activity?.SetTag("messaging.destination.name", message.Topic);
        activity?.SetTag("messaging.message.id", message.Id.ToString());
        activity?.SetTag("cloudevents.event_type", message.Type);

        var headers = new Headers();
        foreach (var (name, value) in CloudEventHeaders.For(message, TraceParentOf(activity)))
        {
            headers.Add(name, Encoding.UTF8.GetBytes(value));
        }

        await _producer.Value.ProduceAsync(
            message.Topic,
            new Message<string, byte[]>
            {
                Key = message.MessageKey,
                Value = Encoding.UTF8.GetBytes(message.Payload),
                Headers = headers,
                Timestamp = new Timestamp(message.OccurredAt),
            },
            cancellationToken);
    }

    public void Dispose()
    {
        if (_producer.IsValueCreated)
        {
            // Graceful shutdown: deliver what is in flight (the outbox keeps anything that is not acknowledged).
            _producer.Value.Flush(TimeSpan.FromSeconds(5));
            _producer.Value.Dispose();
        }
    }

    private static string? TraceParentOf(Activity? activity) =>
        activity is null
            ? null
            : $"00-{activity.TraceId.ToHexString()}-{activity.SpanId.ToHexString()}-{(activity.Recorded ? "01" : "00")}";
}
