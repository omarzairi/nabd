// Command telemetry is the S4 service of Nabd: real-time IoT ingestion over gRPC (DeviceGateway), NEWS2 and fall
// rule engine, alerts published to Kafka, live monitoring APIs.
//
//	telemetry                    run the service
//	telemetry healthcheck <url>  probe <url> (container health check, distroless image without curl)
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
	"syscall"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/contrib/instrumentation/google.golang.org/grpc/otelgrpc"
	"google.golang.org/grpc"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/auth"
	"github.com/nabd/platform/services/telemetry/internal/httpapi"
	"github.com/nabd/platform/services/telemetry/internal/kafka"
	"github.com/nabd/platform/services/telemetry/internal/platform"
	"github.com/nabd/platform/services/telemetry/internal/store"
	"github.com/nabd/platform/services/telemetry/internal/stream"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "healthcheck" {
		if err := httpapi.Probe(os.Args[2]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	cfg := platform.LoadConfig()
	log := platform.NewLogger(os.Stdout, cfg.ServiceName, cfg.LogLevel)
	slog.SetDefault(log)
	if err := run(cfg, log); err != nil {
		log.Error("telemetry stopped on error", "error", err.Error())
		os.Exit(1)
	}
}

func newID() string { return uuid.Must(uuid.NewV7()).String() }

// discard is the publisher used when no Kafka bootstrap is configured (local runs): vitals batches are dropped and
// the outbox relay is not started, so alert events stay pending instead of being lost.
type discard struct{}

func (discard) Publish(context.Context, []app.OutboxEvent) error {
	return errors.New("kafka not configured")
}
func (discard) PublishVitalsBatch(context.Context, app.VitalsBatch) {}
func (discard) Ping(context.Context) error                          { return errors.New("kafka not configured") }

func openStore(ctx context.Context, cfg platform.Config, log *slog.Logger) (app.Store, func(), error) {
	if cfg.DatabaseURL == "" {
		log.Warn("DATABASE_URL not set: in-memory store (data lost on restart, local runs only)")
		return store.NewMemory(), func() {}, nil
	}
	pg, err := store.OpenPostgres(ctx, cfg.DatabaseURL)
	if err != nil {
		return nil, nil, err
	}
	// The database may still be starting: retry the migrations with backoff for up to one minute.
	delay := 500 * time.Millisecond
	deadline := time.Now().Add(time.Minute)
	for {
		err = pg.Migrate(ctx)
		if err == nil || time.Now().After(deadline) || ctx.Err() != nil {
			break
		}
		log.Warn("database not ready, retrying migrations", "error", err.Error(), "retry_in", delay.String())
		time.Sleep(delay)
		delay = min(delay*2, 8*time.Second)
	}
	if err != nil {
		pg.Close()
		return nil, nil, fmt.Errorf("migrations: %w", err)
	}
	return pg, pg.Close, nil
}

func run(cfg platform.Config, log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	tel, err := platform.SetupOTel(ctx, cfg, log)
	if err != nil {
		return fmt.Errorf("opentelemetry: %w", err)
	}
	metrics, err := platform.NewMetrics(tel.MeterProvider)
	if err != nil {
		return err
	}

	ingestCfg := app.DefaultIngestConfig()
	seed, err := platform.LoadSeed(cfg.SeedDataPath, &ingestCfg)
	if err != nil {
		return err
	}
	log.Info("seed data loaded", "devices", len(seed.Profiles))

	st, closeStore, err := openStore(ctx, cfg, log)
	if err != nil {
		return err
	}
	defer closeStore()

	var pub app.Publisher = discard{}
	var producer *kafka.Producer
	if len(cfg.KafkaBootstrap) > 0 {
		if producer, err = kafka.NewProducer(cfg.KafkaBootstrap, log); err != nil {
			return err
		}
		pub = producer
	} else {
		log.Warn("KAFKA_BOOTSTRAP not set: events stay in the outbox, vitals batches are not published")
	}

	verifier, err := auth.NewJWKSVerifier(ctx, cfg.JWKSURL, cfg.Issuer, cfg.Audience)
	if err != nil {
		return err
	}

	events := kafka.Events{NewID: newID}
	relay := app.NewOutboxRelay(st, pub, log, 500*time.Millisecond)
	batcher := app.NewBatcher(pub, newID, time.Now, cfg.BatchInterval, log)
	ingest := app.NewIngestor(ingestCfg, app.IngestorDeps{
		Store: st, Events: events, Clock: time.Now, NewID: newID, Log: log, Metrics: metrics, Profiles: seed.Profiles,
		Batcher: batcher, Notify: relay.Notify,
	})
	alerts := app.NewAlertService(st, events, time.Now, log, ingest.Alerts, relay.Notify)
	monitoring := app.NewMonitoringService(st, ingest, time.Now)

	shutdown := make(chan struct{})
	srv, err := stream.NewServer(stream.ServerDeps{
		Ingestor: ingest, Alerts: alerts, Monitoring: monitoring, Verifier: verifier, DeviceClients: cfg.DeviceClientIDs,
		Log: log, Shutdown: shutdown, Options: []grpc.ServerOption{grpc.StatsHandler(otelgrpc.NewServerHandler())},
	})
	if err != nil {
		return err
	}
	httpSrv := &http.Server{
		Addr: ":" + cfg.HTTPPort, ReadHeaderTimeout: 5 * time.Second,
		Handler: httpapi.Handler([]httpapi.Check{
			{Name: "database", Required: true, Probe: st.Ping},
			{Name: "kafka", Probe: pub.Ping},
		}, tel.Registry),
	}

	bg, cancelBG := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelBG()
	if producer != nil {
		go relay.Run(bg)
	}
	batcherDone := make(chan struct{})
	go func() { batcher.Run(bg); close(batcherDone) }()
	go retention(bg, st, cfg.VitalsRetention, log)

	lis, err := net.Listen("tcp", ":"+cfg.GRPCPort)
	if err != nil {
		return err
	}
	errs := make(chan error, 2)
	go func() { errs <- srv.GRPC.Serve(lis) }()
	go func() {
		if err := httpSrv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			errs <- err
		}
	}()
	log.Info("telemetry started", "grpc_port", cfg.GRPCPort, "http_port", cfg.HTTPPort)

	select {
	case <-ctx.Done():
		log.Info("shutdown requested")
	case err := <-errs:
		log.Error("server failure, shutting down", "error", err.Error())
	}

	// Graceful shutdown: stop advertising, end the streams (devices reconnect), drain, flush.
	stopCtx, cancelStop := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancelStop()
	srv.Health.Shutdown() // every service NOT_SERVING
	close(shutdown)
	stopped := make(chan struct{})
	go func() { srv.GRPC.GracefulStop(); close(stopped) }()
	select {
	case <-stopped:
	case <-stopCtx.Done():
		srv.GRPC.Stop()
	}
	_ = httpSrv.Shutdown(stopCtx)
	cancelBG()
	<-batcherDone
	if producer != nil {
		if err := relay.Drain(stopCtx); err != nil {
			log.Warn("outbox not fully drained at shutdown (published at next start)", "error", err.Error())
		}
		producer.Close(stopCtx)
	}
	if err := tel.Shutdown(stopCtx); err != nil {
		log.Debug("opentelemetry shutdown", "error", err.Error())
	}
	log.Info("telemetry stopped")
	return nil
}

// retention purges old vitals and published outbox events every 10 minutes.
func retention(ctx context.Context, st app.Store, keep time.Duration, log *slog.Logger) {
	t := time.NewTicker(10 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if n, err := st.PurgeVitals(ctx, time.Now().Add(-keep)); err != nil {
				log.Warn("vitals retention failed", "error", err.Error())
			} else if n > 0 {
				log.Info("old vitals purged", "rows", n)
			}
			if _, err := st.PurgePublishedEvents(ctx, time.Now().Add(-7*24*time.Hour)); err != nil {
				log.Warn("outbox retention failed", "error", err.Error())
			}
		}
	}
}
