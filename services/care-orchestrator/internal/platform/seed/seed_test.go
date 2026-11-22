package seed_test

import (
	"encoding/json"
	"encoding/xml"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/seed"
)

// repoRoot is the repository root seen from this package directory.
const repoRoot = "../../../../.."

func TestLoad_ReadsOrchestrationRulesFromTheSharedReferenceData(t *testing.T) {
	ref, err := seed.Load(filepath.Join(repoRoot, "contracts/seed/seed-data.yaml"))
	require.NoError(t, err)

	assert.ElementsMatch(t, []domain.RiskLevel{domain.RiskMedium, domain.RiskHigh}, ref.StartRule.Risks)
	assert.ElementsMatch(t, []domain.AlertType{domain.AlertFall, domain.AlertSuspectedCardiacEvent}, ref.StartRule.AlertTypes)
	assert.Equal(t, 2*time.Minute, ref.EscalationTimeout)
	assert.Equal(t, "CNV-ETB-0001", ref.ProviderCode)

	ambulance := ref.CareSheetActs[domain.RoutingAmbulance]
	require.Len(t, ambulance, 3)
	assert.Equal(t, seed.Act{
		Code: "TRANSPORT-AMB", Label: "Transport sanitaire médicalisé (forfait)",
		PrestationType: "TRANSPORT_SANITAIRE", KeyLetter: "FORFAIT", Coefficient: 1, TariffMillimes: 60000,
	}, ambulance[0])
	assert.Equal(t, "CS-URG", ambulance[1].Code)
	assert.Equal(t, "ECG", ambulance[2].Code)

	appointment := ref.CareSheetActs[domain.RoutingEmergencyAppointment]
	require.Len(t, appointment, 2)
	assert.Equal(t, "CS-URG", appointment[0].Code)
	assert.EqualValues(t, 45000, appointment[0].TariffMillimes)
}

func TestLoad_FailsOnMissingFileOrIncompleteRules(t *testing.T) {
	_, err := seed.Load(filepath.Join(t.TempDir(), "absent.yaml"))
	require.Error(t, err)

	incomplete := filepath.Join(t.TempDir(), "seed.yaml")
	require.NoError(t, os.WriteFile(incomplete, []byte("clinical:\n  orchestration: {}\n"), 0o600))
	_, err = seed.Load(incomplete)
	assert.ErrorContains(t, err, "startWorkflowWhen")
}

// The step ids published in `intervention.step.changed` MUST be, at the same time, the canonical
// InterventionStep values of the contracts and element ids of the BPMN model: the web client
// highlights the active step by id.
func TestCanonicalSteps_MatchContractEnumAndBpmnElementIds(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(repoRoot, "contracts/jsonschema/common.schema.json"))
	require.NoError(t, err)
	var schema struct {
		Definitions struct {
			InterventionStep struct {
				Enum []string `json:"enum"`
			} `json:"InterventionStep"`
		} `json:"definitions"`
	}
	require.NoError(t, json.Unmarshal(raw, &schema))

	steps := make([]string, 0, len(domain.AllSteps()))
	for _, s := range domain.AllSteps() {
		steps = append(steps, string(s))
	}
	assert.Equal(t, schema.Definitions.InterventionStep.Enum, steps, "domain steps = contract enum, same order")

	bpmn, err := os.Open(filepath.Join(repoRoot, "docs/architecture/diagrams/emergency-care.bpmn"))
	require.NoError(t, err)
	defer bpmn.Close()
	ids := map[string]bool{}
	decoder := xml.NewDecoder(bpmn)
	for {
		token, err := decoder.Token()
		if err != nil {
			break
		}
		if start, ok := token.(xml.StartElement); ok && start.Name.Space == "http://www.omg.org/spec/BPMN/20100524/MODEL" {
			for _, attr := range start.Attr {
				if attr.Name.Local == "id" {
					ids[attr.Value] = true
				}
			}
		}
	}
	for _, step := range steps {
		assert.True(t, ids[step], "BPMN model has no element with id %q", step)
	}
}
