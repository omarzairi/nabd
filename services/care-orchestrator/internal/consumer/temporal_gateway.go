package consumer

import (
	"context"
	"errors"
	"fmt"

	enumspb "go.temporal.io/api/enums/v1"
	"go.temporal.io/api/serviceerror"
	"go.temporal.io/sdk/client"

	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

// TemporalGateway implements WorkflowGateway with the Temporal client.
type TemporalGateway struct {
	client    client.Client
	taskQueue string
}

var _ WorkflowGateway = (*TemporalGateway)(nil)

// NewTemporalGateway builds the gateway.
func NewTemporalGateway(c client.Client, taskQueue string) *TemporalGateway {
	return &TemporalGateway{client: c, taskQueue: taskQueue}
}

// StartEmergencyCare starts EmergencyCareWorkflow EXACTLY ONCE per alert: the workflow id is the
// alert id, a running workflow with this id makes the start fail (conflict policy FAIL) and a
// closed one is never restarted (reuse policy REJECT_DUPLICATE). "Already started" is reported as
// started = false and is a success for the idempotent consumer.
func (g *TemporalGateway) StartEmergencyCare(ctx context.Context, in workflow.Input) (bool, error) {
	_, err := g.client.ExecuteWorkflow(ctx, client.StartWorkflowOptions{
		ID:                                       in.Alert.AlertID,
		TaskQueue:                                g.taskQueue,
		WorkflowIDReusePolicy:                    enumspb.WORKFLOW_ID_REUSE_POLICY_REJECT_DUPLICATE,
		WorkflowIDConflictPolicy:                 enumspb.WORKFLOW_ID_CONFLICT_POLICY_FAIL,
		WorkflowExecutionErrorWhenAlreadyStarted: true,
	}, workflow.Name, in)
	if err != nil {
		var already *serviceerror.WorkflowExecutionAlreadyStarted
		if errors.As(err, &already) {
			return false, nil
		}
		return false, fmt.Errorf("temporal start %s: %w", workflow.Name, err)
	}
	return true, nil
}

// Acknowledge sends the `acknowledge` signal to the intervention's workflow.
func (g *TemporalGateway) Acknowledge(ctx context.Context, interventionID string, ack workflow.Acknowledgement) error {
	return g.signal(ctx, interventionID, workflow.SignalAcknowledge, ack)
}

// DeclareFalseAlarm sends the `falseAlarm` signal to the intervention's workflow.
func (g *TemporalGateway) DeclareFalseAlarm(ctx context.Context, interventionID string, fa workflow.FalseAlarm) error {
	return g.signal(ctx, interventionID, workflow.SignalFalseAlarm, fa)
}

func (g *TemporalGateway) signal(ctx context.Context, workflowID, name string, payload any) error {
	err := g.client.SignalWorkflow(ctx, workflowID, "", name, payload)
	if err == nil {
		return nil
	}
	var notFound *serviceerror.NotFound
	if errors.As(err, &notFound) {
		return fmt.Errorf("%w: %s", ErrWorkflowNotFound, workflowID)
	}
	return fmt.Errorf("temporal signal %s: %w", name, err)
}
