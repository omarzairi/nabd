// Command care-orchestrator runs the business-process orchestrator of Nabd (S6): one binary that
// hosts the Temporal worker of EmergencyCareWorkflow, the Kafka consumers that start and signal
// it, and the HTTP health probes.
//
// Usage:
//
//	care-orchestrator                  run the service
//	care-orchestrator healthcheck URL  probe URL and exit 0 when it answers 200 (container healthcheck)
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/google.golang.org/grpc/otelgrpc"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.temporal.io/sdk/client"
	temporalotel "go.temporal.io/sdk/contrib/opentelemetry"
	"go.temporal.io/sdk/interceptor"
	temporallog "go.temporal.io/sdk/log"
	"go.temporal.io/sdk/worker"
	sdkworkflow "go.temporal.io/sdk/workflow"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/ai"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/coverage"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/dashboard"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/portal"
	"github.com/nabd/platform/services/care-orchestrator/internal/consumer"
	"github.com/nabd/platform/services/care-orchestrator/internal/events"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/config"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/health"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/kafka"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/logging"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/seed"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/telemetry"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		if len(os.Args) < 3 {
			fmt.Fprintln(os.Stderr, "usage: care-orchestrator healthcheck <url>")
			os.Exit(2)
		}
		if err := health.Probe(context.Background(), os.Args[2]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}

	cfg, err := config.Load()
	logger := logging.New(os.Stdout, cfg.ServiceName, cfg.LogLevel)
	if err != nil {
		logger.Error("invalid configuration", "error", err.Error())
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, cfg, logger); err != nil {
		logger.Error("care-orchestrator stopped on error", "error", err.Error())
		os.Exit(1)
	}
	logger.Info("care-orchestrator stopped")
}

func run(ctx context.Context, cfg config.Config, logger *slog.Logger) error {
	shutdownTelemetry, err := telemetry.Setup(ctx, cfg.ServiceName, cfg.OTelDisabled, logger)
	if err != nil {
		return fmt.Errorf("opentelemetry: %w", err)
	}
	defer flush(shutdownTelemetry)

	reference, err := seed.Load(cfg.SeedDataPath)
	if err != nil {
		return err
	}
	escalation := reference.EscalationTimeout
	if cfg.EscalationTimeout > 0 {
		escalation = cfg.EscalationTimeout
	}

	// --- outbound adapters ---------------------------------------------------------------------
	// One service identity (svc-orchestrator, client credentials) for every outbound call; the
	// token is cached until it expires.
	tokens := auth.NewClientCredentials(auth.Config{
		TokenURL: cfg.KeycloakTokenURL, ClientID: cfg.KeycloakClientID, ClientSecret: cfg.KeycloakClientSecret,
	}, &http.Client{Timeout: 5 * time.Second})
	// Explicit timeout on every outbound HTTP call; the activity deadline (context) bounds it further.
	httpClient := &http.Client{
		Timeout:   30 * time.Second,
		Transport: &auth.Transport{Source: tokens, Base: otelhttp.NewTransport(http.DefaultTransport)},
	}

	hubConn, err := grpc.NewClient(cfg.CoverageGRPCAddress,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithPerRPCCredentials(auth.PerRPC{Source: tokens}),
		grpc.WithStatsHandler(otelgrpc.NewClientHandler()),
		grpc.WithUnaryInterceptor(auth.InvalidateOnUnauthenticated(tokens)),
	)
	if err != nil {
		return fmt.Errorf("coverage gRPC client: %w", err)
	}
	defer hubConn.Close()
	coverageClient, err := coverage.New(hubConn, reference)
	if err != nil {
		return fmt.Errorf("coverage adapter: %w", err)
	}
	portalClient, err := portal.New(cfg.PortalBaseURL, httpClient)
	if err != nil {
		return err
	}
	aiClient, err := ai.New(cfg.AICopilotURL, httpClient, cfg.PseudonymSalt)
	if err != nil {
		return err
	}
	producer, err := kafka.NewProducer(cfg.KafkaBootstrap)
	if err != nil {
		return err
	}
	defer producer.Close()

	// --- Temporal: lazy client (the service starts even if Temporal is not up yet) -------------
	tracing, err := temporalotel.NewTracingInterceptor(temporalotel.TracerOptions{Tracer: otel.Tracer(cfg.ServiceName)})
	if err != nil {
		return fmt.Errorf("temporal tracing interceptor: %w", err)
	}
	temporalClient, err := client.NewLazyClient(client.Options{
		HostPort:     cfg.TemporalAddress,
		Namespace:    cfg.TemporalNamespace,
		Logger:       temporallog.NewStructuredLogger(logger.With("component", "temporal")),
		Interceptors: []interceptor.ClientInterceptor{tracing},
		MetricsHandler: temporalotel.NewMetricsHandler(temporalotel.MetricsHandlerOptions{
			Meter: otel.Meter(cfg.ServiceName),
		}),
	})
	if err != nil {
		return fmt.Errorf("temporal client: %w", err)
	}
	defer temporalClient.Close()

	temporalWorker := worker.New(temporalClient, cfg.TemporalTaskQueue, worker.Options{})
	temporalWorker.RegisterWorkflowWithOptions(workflow.EmergencyCareWorkflow, sdkworkflow.RegisterOptions{Name: workflow.Name})
	temporalWorker.RegisterActivity(&activities.Activities{
		Coverage:  coverageClient,
		Portal:    portalClient,
		Briefing:  aiClient,
		Dashboard: dashboard.New(cfg.DashboardGraphQLURL, httpClient),
		Events:    events.NewPublisher(producer),
	})

	// --- probes ----------------------------------------------------------------------------------
	var workerStarted atomic.Bool
	probes := health.NewHandler(2 * time.Second)
	probes.Register("temporal", func(ctx context.Context) error {
		if !workerStarted.Load() {
			return errors.New("temporal worker not started")
		}
		_, err := temporalClient.CheckHealth(ctx, &client.CheckHealthRequest{})
		return err
	})
	server := &http.Server{
		Addr:              net.JoinHostPort("", strconv.Itoa(cfg.HTTPPort)),
		Handler:           probes.Routes(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	serverErr := make(chan error, 1)
	go func() {
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErr <- fmt.Errorf("health server: %w", err)
		}
	}()
	logger.Info("care-orchestrator starting",
		"http_port", cfg.HTTPPort, "temporal_address", cfg.TemporalAddress, "temporal_namespace", cfg.TemporalNamespace,
		"task_queue", cfg.TemporalTaskQueue, "escalation_timeout", escalation.String())

	// --- worker + consumers ----------------------------------------------------------------------
	var background sync.WaitGroup
	background.Add(1)
	go func() {
		defer background.Done()
		if !startWorker(ctx, temporalWorker, logger) {
			return
		}
		workerStarted.Store(true)
		defer temporalWorker.Stop()

		handler := consumer.NewHandler(consumer.Config{
			StartRule:         reference.StartRule,
			EscalationTimeout: escalation,
			BriefingTimeout:   cfg.BriefingTimeout,
			MaxAlertAge:       cfg.AlertMaxAge,
		}, consumer.NewTemporalGateway(temporalClient, cfg.TemporalTaskQueue), producer, logger)

		kafkaConsumer, err := kafka.NewConsumer(cfg.KafkaBootstrap, consumer.Group,
			[]string{consumer.TopicAlerts, consumer.TopicCommands}, logger)
		if err != nil {
			logger.Error("kafka consumer could not be created", "error", err.Error())
			return
		}
		defer kafkaConsumer.Close()
		logger.Info("consuming alerts and commands", "topics", consumer.TopicAlerts+","+consumer.TopicCommands, "group", consumer.Group)
		_ = kafkaConsumer.Run(ctx, func(ctx context.Context, record kafka.Record) error {
			// Continue the trace of the producer and tag logs with the business correlation id.
			ctx = kafka.ExtractTrace(ctx, record.Headers)
			ctx = logging.WithCorrelationID(ctx, record.Headers["correlationid"])
			ctx, span := otel.Tracer(cfg.ServiceName).Start(ctx, "consume "+record.Topic)
			defer span.End()
			return handler.Handle(ctx, record)
		})
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutdown signal received, stopping gracefully")
	case err = <-serverErr:
	}

	// Graceful shutdown: stop consuming, let the worker finish its running tasks, then the probes.
	background.Wait()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if shutdownErr := server.Shutdown(shutdownCtx); shutdownErr != nil {
		logger.Warn("health server shutdown", "error", shutdownErr.Error())
	}
	return err
}

// startWorker starts the Temporal worker, retrying with a capped backoff while Temporal (or the
// namespace) is not available yet. It returns false when ctx is cancelled first.
func startWorker(ctx context.Context, w worker.Worker, logger *slog.Logger) bool {
	backoff := time.Second
	for {
		err := w.Start()
		if err == nil {
			logger.Info("temporal worker started")
			return true
		}
		logger.Warn("temporal not reachable yet, retrying", "error", err.Error(), "retry_in", backoff.String())
		select {
		case <-ctx.Done():
			return false
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 15*time.Second)
	}
}

func flush(shutdown telemetry.Shutdown) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = shutdown(ctx)
}
