package activities_test

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/testsuite"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// stubCoverage is an in-memory CoverageGateway.
type stubCoverage struct {
	result activities.CoverageResult
	err    error
	calls  int
}

func (s *stubCoverage) GetPatientContext(context.Context, string) (*domain.PatientContext, error) {
	return nil, s.err
}

func (s *stubCoverage) CheckCoverage(context.Context, activities.CoverageInput) (activities.CoverageResult, error) {
	s.calls++
	return s.result, s.err
}

func (s *stubCoverage) IssueCareSheet(context.Context, activities.CareSheetInput) (activities.CareSheetResult, error) {
	return activities.CareSheetResult{}, s.err
}

func activityEnv(t *testing.T, a *activities.Activities) *testsuite.TestActivityEnvironment {
	t.Helper()
	var suite testsuite.WorkflowTestSuite
	env := suite.NewTestActivityEnvironment()
	env.RegisterActivity(a)
	return env
}

func TestCheckCoverage_ReturnsTheBusinessOutcome(t *testing.T) {
	coverage := &stubCoverage{result: activities.CoverageResult{Status: domain.CoverageClosed, ClosureReason: "CARD_EXPIRED"}}
	a := &activities.Activities{Coverage: coverage}

	value, err := activityEnv(t, a).ExecuteActivity(a.CheckCoverage, activities.CoverageInput{PatientID: "p", CareDate: "2026-11-17"})
	require.NoError(t, err)

	var got activities.CoverageResult
	require.NoError(t, value.Get(&got))
	assert.Equal(t, coverage.result, got)
}

func TestTechnicalFailure_StaysRetryable(t *testing.T) {
	a := &activities.Activities{Coverage: &stubCoverage{err: errors.New("rpc error: code = Unavailable")}}

	_, err := activityEnv(t, a).ExecuteActivity(a.CheckCoverage, activities.CoverageInput{})

	require.Error(t, err)
	var appErr *temporal.ApplicationError
	require.ErrorAs(t, err, &appErr)
	assert.False(t, appErr.NonRetryable(), "the activity retry policy retries technical failures")
}

func TestPermanentFailure_BecomesANonRetryableApplicationError(t *testing.T) {
	a := &activities.Activities{Coverage: &stubCoverage{err: activities.Permanent(errors.New("patient_id: UUID attendu"))}}

	_, err := activityEnv(t, a).ExecuteActivity(a.CheckCoverage, activities.CoverageInput{})

	var appErr *temporal.ApplicationError
	require.ErrorAs(t, err, &appErr)
	assert.True(t, appErr.NonRetryable())
	assert.Equal(t, activities.ErrTypePermanent, appErr.Type())
	assert.Contains(t, appErr.Error(), "UUID attendu")
}

func TestPermanent_NilStaysNil(t *testing.T) {
	assert.NoError(t, activities.Permanent(nil))
}
