using System.Text;
using Confluent.Kafka;
using Microsoft.Extensions.Logging.Abstractions;
using PatientPortal.Infrastructure.Messaging;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Tests.Support;
using Testcontainers.Kafka;

namespace PatientPortal.Tests.Integration;

/// <summary>Outbox message → real Kafka broker: binary CloudEvent headers, key = patientId, bare JSON value.</summary>
[Trait("Category", "Integration")]
public sealed class KafkaPublishingTests : IAsyncLifetime
{
    private readonly KafkaContainer _kafka = new KafkaBuilder("apache/kafka:4.4.0").Build();

    public async ValueTask InitializeAsync()
    {
        if (Environment.GetEnvironmentVariable(IntegrationFactAttribute.EnvironmentVariable) == "1")
        {
            await _kafka.StartAsync();
        }
    }

    public async ValueTask DisposeAsync() => await _kafka.DisposeAsync();

    [IntegrationFact]
    public async Task An_outbox_message_is_published_as_a_binary_cloudevent()
    {
        var message = new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Topic = OutboxMessageFactory.AppointmentsTopic,
            MessageKey = SeedIds.Leila.ToString(),
            Type = OutboxMessageFactory.AppointmentBookedType,
            Source = OutboxMessageFactory.Source,
            Subject = SeedIds.Leila.ToString(),
            OccurredAt = DateTime.UtcNow,
            ContentType = "application/json",
            Payload = """{"appointmentId":"0190a000-0000-7000-8003-000000000004"}""",
            TraceParent = "00-7b2e4c1d9a8f4e6b8c3d2a1f0e9d8c7b-53995c3f42cd8ad8-01",
            CorrelationId = Guid.CreateVersion7().ToString(),
        };
        using (var publisher = new KafkaEventPublisher(_kafka.GetBootstrapAddress(), NullLogger<KafkaEventPublisher>.Instance))
        {
            await publisher.PublishAsync(message, TestContext.Current.CancellationToken);
        }

        using var consumer = new ConsumerBuilder<string, byte[]>(new ConsumerConfig
        {
            BootstrapServers = _kafka.GetBootstrapAddress(),
            GroupId = "portal-test",
            AutoOffsetReset = AutoOffsetReset.Earliest,
        }).Build();
        consumer.Subscribe(OutboxMessageFactory.AppointmentsTopic);
        var record = consumer.Consume(TimeSpan.FromSeconds(30));

        Assert.NotNull(record);
        Assert.Equal(message.MessageKey, record.Message.Key);
        Assert.Equal(message.Payload, Encoding.UTF8.GetString(record.Message.Value));
        string Header(string name) => Encoding.UTF8.GetString(record.Message.Headers.GetLastBytes(name));
        Assert.Equal("1.0", Header("ce_specversion"));
        Assert.Equal(message.Id.ToString(), Header("ce_id"));
        Assert.Equal(OutboxMessageFactory.AppointmentBookedType, Header("ce_type"));
        Assert.Equal(message.CorrelationId, Header("correlationid"));
        Assert.StartsWith("00-7b2e4c1d9a8f4e6b8c3d2a1f0e9d8c7b-", Header("traceparent"), StringComparison.Ordinal);
    }
}
