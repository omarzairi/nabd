package domain_test

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

func cardiacAlert() domain.Alert {
	a := validAlert()
	a.News2 = &domain.News2Score{
		Total: 9, Risk: domain.RiskHigh, Spo2Scale: "SCALE_1", RedParameter: "PULSE", Complete: true,
		Components: []domain.News2Component{
			{Parameter: "RESPIRATORY_RATE", Value: 24, Points: 2},
			{Parameter: "SPO2", Value: 93, Points: 2},
			{Parameter: "SUPPLEMENTAL_OXYGEN", Value: 0, Points: 0},
			{Parameter: "SYSTOLIC_BP", Value: 95, Points: 2},
			{Parameter: "PULSE", Value: 132, Points: 3},
			{Parameter: "CONSCIOUSNESS", Value: 0, Points: 0},
			{Parameter: "TEMPERATURE", Value: 37.2, Points: 0},
		},
	}
	return a
}

func cardiacContext() *domain.PatientContext {
	return &domain.PatientContext{
		BirthDate: "1959-03-12",
		Sex:       domain.SexMale,
		Conditions: []domain.Condition{
			{ICD10Code: "I50.9", Label: "Insuffisance cardiaque", APCI: true},
		},
		Allergies:  []domain.Allergy{{Substance: "Pénicilline", Severity: "SEVERE", Reaction: "Éruption cutanée généralisée"}},
		Treatments: []domain.Treatment{{DCI: "Bisoprolol", ATCCode: "C07AB07", Dosage: "1 comprimé le matin"}},
	}
}

func TestFallbackSheet_IsDeterministicAndSourcedFromRules(t *testing.T) {
	at := time.Date(2026, 11, 17, 10, 20, 39, 0, time.UTC)

	sheet := domain.FallbackSheet(cardiacAlert(), cardiacContext(), domain.CoverageCovered, domain.RoutingAmbulance, at)
	again := domain.FallbackSheet(cardiacAlert(), cardiacContext(), domain.CoverageCovered, domain.RoutingAmbulance, at)

	assert.Equal(t, sheet, again, "same input, same sheet")
	assert.Equal(t, domain.BriefingRules, sheet.Source)
	assert.Empty(t, sheet.Model)
	assert.Equal(t, at, sheet.GeneratedAt)
	assert.True(t, strings.HasPrefix(sheet.Summary, "Alerte : suspicion d'événement cardiaque, risque élevé."), sheet.Summary)
	assert.NotContains(t, sheet.Summary, "SUSPECTED_CARDIAC_EVENT", "French text for physicians: no raw enum")
	assert.Contains(t, sheet.Summary, "NEWS2 = 9")
	assert.Contains(t, sheet.Summary, "ambulance")

	require.Len(t, sheet.Findings, 4, "one finding per NEWS2 component that scored points")
	assert.Equal(t, "news2.components.PULSE", sheet.Findings[0].SourceRef, "highest-scoring parameter first")
	assert.Contains(t, sheet.Findings[0].Statement, "132")
	for _, f := range sheet.Findings {
		assert.True(t, strings.HasPrefix(f.SourceRef, "news2.components."), "every finding cites its source")
	}

	assert.NotEmpty(t, sheet.Recommendations)
	assert.Equal(t, []string{"Pénicilline (sévère)"}, sheet.Allergies)
	assert.Equal(t, []string{"Bisoprolol — 1 comprimé le matin"}, sheet.CurrentTreatments)
	assert.Equal(t, "Droits CNAM ouverts.", sheet.CoverageNote)
}

func TestFallbackSheet_ClosedRightsAreFlaggedToRegularize(t *testing.T) {
	sheet := domain.FallbackSheet(cardiacAlert(), cardiacContext(), domain.CoverageClosed, domain.RoutingAmbulance, time.Unix(0, 0).UTC())
	assert.Contains(t, sheet.CoverageNote, "à régulariser")
}

func TestFallbackSheet_WithoutPatientContextOrNews2StillProducesASheet(t *testing.T) {
	a := validAlert()
	a.Type = domain.AlertFall
	a.Fall = &domain.FallDetail{ImpactG: 4.2, ImmobilitySeconds: 30}

	sheet := domain.FallbackSheet(a, nil, domain.CoverageUnknown, domain.RoutingAmbulance, time.Unix(0, 0).UTC())

	assert.NotEmpty(t, sheet.Summary)
	require.Len(t, sheet.Findings, 1)
	assert.Equal(t, "alert.fall", sheet.Findings[0].SourceRef)
	assert.NotNil(t, sheet.Allergies, "lists are never nil: the GraphQL input requires arrays")
	assert.NotNil(t, sheet.CurrentTreatments)
	assert.NotEmpty(t, sheet.Recommendations)
	assert.Contains(t, sheet.CoverageNote, "à régulariser")
}

func TestFallbackSheet_NeverLeaksIdentity(t *testing.T) {
	sheet := domain.FallbackSheet(cardiacAlert(), cardiacContext(), domain.CoverageCovered, domain.RoutingAmbulance, time.Unix(0, 0).UTC())
	assert.NotContains(t, sheet.Summary, cardiacAlert().PatientID)
}
