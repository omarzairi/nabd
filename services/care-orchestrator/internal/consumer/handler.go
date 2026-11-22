// Package consumer is the inbound messaging adapter of the orchestrator: it turns the events of
// `nabd.telemetry.alerts.v1` into workflow starts and the commands of `nabd.care.commands.v1` into
// Temporal signals.
//
// Patterns: Idempotent Consumer [MS-IDEMPOTENT-CONSUMER] (de-duplication on `ce_id`, and durably on
// the workflow id), Dead Letter Channel [EIP] after bounded retries, tolerant reader.
package consumer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/kafka"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

const (
	// Group is the Kafka consumer group and the DLQ suffix of this service.
	Group = "care-orchestrator"
	// TopicAlerts carries `alert.raised` (and `alert.acknowledged`, ignored here).
	TopicAlerts = "nabd.telemetry.alerts.v1"
	// TopicCommands carries the physicians' commands issued by the dashboard.
	TopicCommands = "nabd.care.commands.v1"

	// TypeAlertRaised starts the emergency-care process (when ruling R10 says so).
	TypeAlertRaised = "tn.nabd.telemetry.alert.raised.v1"
	// TypeAcknowledge becomes the `acknowledge` signal.
	TypeAcknowledge = "tn.nabd.care.intervention.acknowledge.v1"
	// TypeFalseAlarm becomes the `falseAlarm` signal.
	TypeFalseAlarm = "tn.nabd.care.intervention.false-alarm.v1"

	// DefaultMaxAlertAge is the default staleness limit of an alert.
	DefaultMaxAlertAge = 24 * time.Hour

	headerID   = "ce_id"
	headerType = "ce_type"
)

// ErrWorkflowNotFound is returned by the gateway when a signal targets an intervention that does
// not exist or is already closed.
var ErrWorkflowNotFound = errors.New("workflow not found or already closed")

// WorkflowGateway is the port to the workflow engine.
type WorkflowGateway interface {
	// StartEmergencyCare starts EmergencyCareWorkflow with workflow id = alert id. It returns
	// false, nil when a workflow already exists for this alert (start exactly once).
	StartEmergencyCare(ctx context.Context, in workflow.Input) (started bool, err error)
	Acknowledge(ctx context.Context, interventionID string, ack workflow.Acknowledgement) error
	DeclareFalseAlarm(ctx context.Context, interventionID string, fa workflow.FalseAlarm) error
}

// Config tunes the handler.
type Config struct {
	StartRule         domain.StartRule
	EscalationTimeout time.Duration
	BriefingTimeout   time.Duration
	// MaxAlertAge is the oldest `raisedAt` that still starts a process (default 24 h). A new
	// consumer group reads from the earliest offset and Temporal forgets closed workflows after
	// the namespace retention: an old alert replayed after that must not look like a new emergency.
	MaxAlertAge time.Duration
	// Now is the clock (default time.Now).
	Now func() time.Time
	// MaxAttempts bounds the processing attempts before the dead letter channel (default 3).
	MaxAttempts int
	// Backoff is the initial delay between attempts, doubled each time (default 500 ms).
	Backoff time.Duration
}

// Handler processes one record at a time.
type Handler struct {
	cfg     Config
	gateway WorkflowGateway
	dlq     kafka.Producer
	logger  *slog.Logger
	seen    *recentIDs
}

// NewHandler builds the handler.
func NewHandler(cfg Config, gateway WorkflowGateway, dlq kafka.Producer, logger *slog.Logger) *Handler {
	if cfg.MaxAttempts <= 0 {
		cfg.MaxAttempts = 3
	}
	if cfg.Backoff <= 0 {
		cfg.Backoff = 500 * time.Millisecond
	}
	if cfg.MaxAlertAge <= 0 {
		cfg.MaxAlertAge = DefaultMaxAlertAge
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Handler{cfg: cfg, gateway: gateway, dlq: dlq, logger: logger, seen: newRecentIDs(10_000)}
}

// permanentError marks a message that can never be processed (poison message).
type permanentError struct{ err error }

func (e *permanentError) Error() string { return e.err.Error() }
func (e *permanentError) Unwrap() error { return e.err }

func permanent(format string, args ...any) error {
	return &permanentError{err: fmt.Errorf(format, args...)}
}

// Handle processes a record. It returns nil when the record is done with — processed, ignored,
// de-duplicated or parked in the dead letter channel — so that its offset can be committed. It
// returns an error only when the record could be neither processed nor parked: the caller must
// then NOT commit, and the record is redelivered (at-least-once).
func (h *Handler) Handle(ctx context.Context, record kafka.Record) error {
	eventID := record.Headers[headerID]
	if eventID != "" && h.seen.contains(eventID) {
		h.logger.InfoContext(ctx, "duplicate event ignored", "ce_id", eventID, "topic", record.Topic)
		return nil
	}

	attempts, err := h.processWithRetry(ctx, record)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err() // shutting down: leave the record uncommitted
		}
		if dlqErr := h.deadLetter(ctx, record, err, attempts); dlqErr != nil {
			return fmt.Errorf("dead letter channel unavailable (%w) after: %w", dlqErr, err)
		}
	}
	if eventID != "" {
		h.seen.add(eventID)
	}
	return nil
}

func (h *Handler) processWithRetry(ctx context.Context, record kafka.Record) (int, error) {
	backoff := h.cfg.Backoff
	for attempt := 1; ; attempt++ {
		err := h.process(ctx, record)
		if err == nil {
			return attempt, nil
		}
		var poison *permanentError
		if errors.As(err, &poison) || attempt >= h.cfg.MaxAttempts {
			return attempt, err
		}
		h.logger.WarnContext(ctx, "event processing failed, retrying",
			"topic", record.Topic, "ce_id", record.Headers[headerID], "attempt", attempt, "error", err.Error())
		select {
		case <-ctx.Done():
			return attempt, ctx.Err()
		case <-time.After(backoff):
		}
		backoff *= 2
	}
}

func (h *Handler) process(ctx context.Context, record kafka.Record) error {
	if record.Headers[headerID] == "" || record.Headers[headerType] == "" {
		return permanent("CloudEvents headers ce_id / ce_type are missing")
	}
	switch record.Headers[headerType] {
	case TypeAlertRaised:
		return h.onAlertRaised(ctx, record)
	case TypeAcknowledge:
		return h.onAcknowledge(ctx, record)
	case TypeFalseAlarm:
		return h.onFalseAlarm(ctx, record)
	default:
		// Tolerant reader: event types this service does not act on are consumed without effect.
		return nil
	}
}

func (h *Handler) onAlertRaised(ctx context.Context, record kafka.Record) error {
	var alert domain.Alert
	if err := json.Unmarshal(record.Value, &alert); err != nil {
		return permanent("alert.raised: invalid JSON payload: %w", err)
	}
	if err := alert.Validate(); err != nil {
		return permanent("alert.raised: invalid payload: %w", err)
	}
	if !h.cfg.StartRule.ShouldStart(alert) {
		h.logger.InfoContext(ctx, "alert below the start threshold, dashboard only",
			"alert_id", alert.AlertID, "risk", string(alert.Risk), "alert_type", string(alert.Type))
		return nil
	}

	if age := h.cfg.Now().Sub(alert.RaisedAt); age > h.cfg.MaxAlertAge {
		// Not a poison message: the alert was valid, it is simply too old to be an emergency.
		h.logger.WarnContext(ctx, "stale alert ignored: raised too long ago to start an emergency process",
			"alert_id", alert.AlertID, "raised_at", alert.RaisedAt.UTC().Format(time.RFC3339),
			"age", age.Round(time.Second).String(), "max_age", h.cfg.MaxAlertAge.String())
		return nil
	}

	started, err := h.gateway.StartEmergencyCare(ctx, workflow.Input{
		Alert:             alert,
		EscalationTimeout: h.cfg.EscalationTimeout,
		BriefingTimeout:   h.cfg.BriefingTimeout,
	})
	if err != nil {
		return fmt.Errorf("start emergency-care workflow: %w", err)
	}
	if started {
		h.logger.InfoContext(ctx, "emergency-care workflow started",
			"alert_id", alert.AlertID, "risk", string(alert.Risk), "alert_type", string(alert.Type))
	} else {
		// Exactly-once start: the workflow id is the alert id, a replayed alert is a no-op.
		h.logger.InfoContext(ctx, "emergency-care workflow already started for this alert", "alert_id", alert.AlertID)
	}
	return nil
}

type acknowledgeCommand struct {
	InterventionID string    `json:"interventionId"`
	AcknowledgedBy string    `json:"acknowledgedBy"`
	Note           string    `json:"note"`
	AcknowledgedAt time.Time `json:"acknowledgedAt"`
}

func (h *Handler) onAcknowledge(ctx context.Context, record kafka.Record) error {
	var cmd acknowledgeCommand
	if err := json.Unmarshal(record.Value, &cmd); err != nil {
		return permanent("intervention.acknowledge: invalid JSON payload: %w", err)
	}
	if _, err := uuid.Parse(cmd.InterventionID); err != nil || cmd.AcknowledgedBy == "" {
		return permanent("intervention.acknowledge: interventionId (UUID) and acknowledgedBy are required")
	}
	err := h.gateway.Acknowledge(ctx, cmd.InterventionID, workflow.Acknowledgement{
		AcknowledgedBy: cmd.AcknowledgedBy, Note: cmd.Note, AcknowledgedAt: cmd.AcknowledgedAt,
	})
	return h.signalOutcome(ctx, "acknowledge", cmd.InterventionID, err)
}

type falseAlarmCommand struct {
	InterventionID string    `json:"interventionId"`
	DeclaredBy     string    `json:"declaredBy"`
	Reason         string    `json:"reason"`
	DeclaredAt     time.Time `json:"declaredAt"`
}

func (h *Handler) onFalseAlarm(ctx context.Context, record kafka.Record) error {
	var cmd falseAlarmCommand
	if err := json.Unmarshal(record.Value, &cmd); err != nil {
		return permanent("intervention.false-alarm: invalid JSON payload: %w", err)
	}
	if _, err := uuid.Parse(cmd.InterventionID); err != nil || cmd.DeclaredBy == "" || cmd.Reason == "" {
		return permanent("intervention.false-alarm: interventionId (UUID), declaredBy and reason are required")
	}
	err := h.gateway.DeclareFalseAlarm(ctx, cmd.InterventionID, workflow.FalseAlarm{
		DeclaredBy: cmd.DeclaredBy, Reason: cmd.Reason, DeclaredAt: cmd.DeclaredAt,
	})
	return h.signalOutcome(ctx, "falseAlarm", cmd.InterventionID, err)
}

func (h *Handler) signalOutcome(ctx context.Context, signal, interventionID string, err error) error {
	switch {
	case err == nil:
		h.logger.InfoContext(ctx, "command forwarded as a workflow signal", "signal", signal, "intervention_id", interventionID)
		return nil
	case errors.Is(err, ErrWorkflowNotFound):
		// A command for an intervention that is unknown or already closed changes nothing.
		h.logger.WarnContext(ctx, "command dropped: intervention unknown or already closed",
			"signal", signal, "intervention_id", interventionID)
		return nil
	default:
		return fmt.Errorf("signal %s: %w", signal, err)
	}
}

// deadLetter parks the original record — value, key and headers untouched — on
// `<topic>.dlq.care-orchestrator`, completed with the `dlq_*` headers of the event contract.
func (h *Handler) deadLetter(ctx context.Context, record kafka.Record, cause error, attempts int) error {
	headers := make(map[string]string, len(record.Headers)+5)
	for key, value := range record.Headers {
		headers[key] = value
	}
	headers["dlq_original_topic"] = record.Topic
	headers["dlq_consumer"] = Group
	headers["dlq_reason"] = cause.Error()
	headers["dlq_attempts"] = strconv.Itoa(attempts)
	headers["dlq_failed_at"] = time.Now().UTC().Format(time.RFC3339)

	dead := kafka.Record{Topic: record.Topic + ".dlq." + Group, Key: record.Key, Value: record.Value, Headers: headers}
	if err := h.dlq.Produce(ctx, dead); err != nil {
		return err
	}
	h.logger.ErrorContext(ctx, "event moved to the dead letter channel",
		"topic", record.Topic, "dlq_topic", dead.Topic, "ce_id", record.Headers[headerID],
		"attempts", attempts, "error", cause.Error())
	return nil
}
