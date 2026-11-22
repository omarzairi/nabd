package consumer_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	enumspb "go.temporal.io/api/enums/v1"
	"go.temporal.io/api/serviceerror"
	"go.temporal.io/sdk/client"
	"go.temporal.io/sdk/mocks"

	"github.com/nabd/platform/services/care-orchestrator/internal/consumer"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

func gatewayInput() workflow.Input {
	return workflow.Input{
		Alert:             domain.Alert{AlertID: alertID, PatientID: patientID, Type: domain.AlertFall, Risk: domain.RiskHigh},
		EscalationTimeout: 2 * time.Minute,
	}
}

func TestTemporalGateway_StartUsesAlertIDAsWorkflowIDAndRejectsDuplicates(t *testing.T) {
	temporal := &mocks.Client{}
	var options client.StartWorkflowOptions
	temporal.On("ExecuteWorkflow", mock.Anything, mock.Anything, workflow.Name, gatewayInput()).
		Run(func(args mock.Arguments) { options = args.Get(1).(client.StartWorkflowOptions) }).
		Return(&mocks.WorkflowRun{}, nil)

	started, err := consumer.NewTemporalGateway(temporal, "emergency-care").StartEmergencyCare(context.Background(), gatewayInput())
	require.NoError(t, err)

	assert.True(t, started)
	assert.Equal(t, alertID, options.ID, "workflow id = alertId: one alert, one process")
	assert.Equal(t, "emergency-care", options.TaskQueue)
	assert.Equal(t, enumspb.WORKFLOW_ID_REUSE_POLICY_REJECT_DUPLICATE, options.WorkflowIDReusePolicy,
		"even a closed workflow of the same alert is never restarted")
	assert.Equal(t, enumspb.WORKFLOW_ID_CONFLICT_POLICY_FAIL, options.WorkflowIDConflictPolicy)
	assert.True(t, options.WorkflowExecutionErrorWhenAlreadyStarted)
}

func TestTemporalGateway_AlreadyStartedIsNotAnError(t *testing.T) {
	temporal := &mocks.Client{}
	temporal.On("ExecuteWorkflow", mock.Anything, mock.Anything, workflow.Name, mock.Anything).
		Return(nil, serviceerror.NewWorkflowExecutionAlreadyStarted("already started", "req", "run"))

	started, err := consumer.NewTemporalGateway(temporal, "emergency-care").StartEmergencyCare(context.Background(), gatewayInput())

	require.NoError(t, err)
	assert.False(t, started)
}

func TestTemporalGateway_StartFailureIsReturnedForRetry(t *testing.T) {
	temporal := &mocks.Client{}
	temporal.On("ExecuteWorkflow", mock.Anything, mock.Anything, workflow.Name, mock.Anything).
		Return(nil, serviceerror.NewUnavailable("temporal indisponible"))

	_, err := consumer.NewTemporalGateway(temporal, "emergency-care").StartEmergencyCare(context.Background(), gatewayInput())
	assert.Error(t, err)
}

func TestTemporalGateway_CommandsBecomeSignalsOnTheInterventionWorkflow(t *testing.T) {
	temporal := &mocks.Client{}
	ack := workflow.Acknowledgement{AcknowledgedBy: "dr.belhadj"}
	fa := workflow.FalseAlarm{DeclaredBy: "dr.belhadj", Reason: "Capteur déplacé"}
	temporal.On("SignalWorkflow", mock.Anything, alertID, "", workflow.SignalAcknowledge, ack).Return(nil).Once()
	temporal.On("SignalWorkflow", mock.Anything, alertID, "", workflow.SignalFalseAlarm, fa).Return(nil).Once()
	gateway := consumer.NewTemporalGateway(temporal, "emergency-care")

	require.NoError(t, gateway.Acknowledge(context.Background(), alertID, ack))
	require.NoError(t, gateway.DeclareFalseAlarm(context.Background(), alertID, fa))
	temporal.AssertExpectations(t)
}

func TestTemporalGateway_SignalToUnknownWorkflowIsErrWorkflowNotFound(t *testing.T) {
	temporal := &mocks.Client{}
	temporal.On("SignalWorkflow", mock.Anything, alertID, "", workflow.SignalAcknowledge, mock.Anything).
		Return(serviceerror.NewNotFound("workflow execution already completed"))

	err := consumer.NewTemporalGateway(temporal, "emergency-care").Acknowledge(context.Background(), alertID, workflow.Acknowledgement{})

	assert.True(t, errors.Is(err, consumer.ErrWorkflowNotFound))
}
