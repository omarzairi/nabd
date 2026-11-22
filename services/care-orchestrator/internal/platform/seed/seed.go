// Package seed reads the shared reference data (contracts/seed/seed-data.yaml) the orchestrator
// depends on: the start rule (ruling R10), the escalation delay and the acts billed when an
// intervention is closed. The service only READS this file; it owns no persistent state besides
// the Temporal workflow history.
package seed

import (
	"errors"
	"fmt"
	"os"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// DefaultPath is the location of the reference data inside the container image.
const DefaultPath = "/app/seed/seed-data.yaml"

// Act is an act of the CNAM act catalogue, in the vocabulary of the reference data (SOAP names).
type Act struct {
	Code           string  `yaml:"code"`
	Label          string  `yaml:"label"`
	PrestationType string  `yaml:"prestationType"`
	KeyLetter      string  `yaml:"keyLetter"`
	Coefficient    float64 `yaml:"coefficient"`
	TariffMillimes int64   `yaml:"tariffMillimes"`
}

// Reference is the subset of the reference data used by the orchestrator.
type Reference struct {
	StartRule         domain.StartRule
	EscalationTimeout time.Duration
	// ProviderCode is the CNAM provider code of the hospital that bills the emergency care.
	ProviderCode string
	// CareSheetActs lists, per routing decision, the acts billed at closure.
	CareSheetActs map[domain.RoutingDecision][]Act
}

type document struct {
	Cnam struct {
		ReferenceTables struct {
			ActCatalogue                []Act `yaml:"actCatalogue"`
			EmergencyCareSheetTemplates struct {
				ProviderCode         string   `yaml:"providerCode"`
				Ambulance            []string `yaml:"AMBULANCE"`
				EmergencyAppointment []string `yaml:"EMERGENCY_APPOINTMENT"`
			} `yaml:"emergencyCareSheetTemplates"`
		} `yaml:"referenceTables"`
	} `yaml:"cnam"`
	Clinical struct {
		Orchestration struct {
			StartWorkflowWhen struct {
				Risks      []domain.RiskLevel `yaml:"risks"`
				AlertTypes []domain.AlertType `yaml:"alertTypes"`
			} `yaml:"startWorkflowWhen"`
			AcknowledgementTimeoutSeconds int `yaml:"acknowledgementTimeoutSeconds"`
		} `yaml:"orchestration"`
	} `yaml:"clinical"`
}

// Load reads and validates the reference data. A missing or incomplete file is a startup error:
// the orchestrator must never guess when to start an emergency process.
func Load(path string) (Reference, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return Reference{}, fmt.Errorf("read reference data: %w", err)
	}
	var doc document
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return Reference{}, fmt.Errorf("parse reference data %s: %w", path, err)
	}

	orchestration := doc.Clinical.Orchestration
	if len(orchestration.StartWorkflowWhen.Risks) == 0 && len(orchestration.StartWorkflowWhen.AlertTypes) == 0 {
		return Reference{}, errors.New("reference data: clinical.orchestration.startWorkflowWhen is empty")
	}
	tables := doc.Cnam.ReferenceTables
	if tables.EmergencyCareSheetTemplates.ProviderCode == "" {
		return Reference{}, errors.New("reference data: cnam.referenceTables.emergencyCareSheetTemplates.providerCode is missing")
	}

	catalogue := make(map[string]Act, len(tables.ActCatalogue))
	for _, act := range tables.ActCatalogue {
		catalogue[act.Code] = act
	}
	resolve := func(codes []string) ([]Act, error) {
		if len(codes) == 0 {
			return nil, errors.New("reference data: empty emergency care sheet template")
		}
		acts := make([]Act, 0, len(codes))
		for _, code := range codes {
			act, ok := catalogue[code]
			if !ok {
				return nil, fmt.Errorf("reference data: act %q of the emergency template is not in actCatalogue", code)
			}
			acts = append(acts, act)
		}
		return acts, nil
	}
	ambulance, err := resolve(tables.EmergencyCareSheetTemplates.Ambulance)
	if err != nil {
		return Reference{}, err
	}
	appointment, err := resolve(tables.EmergencyCareSheetTemplates.EmergencyAppointment)
	if err != nil {
		return Reference{}, err
	}

	ref := Reference{
		StartRule: domain.StartRule{
			Risks:      orchestration.StartWorkflowWhen.Risks,
			AlertTypes: orchestration.StartWorkflowWhen.AlertTypes,
		},
		EscalationTimeout: time.Duration(orchestration.AcknowledgementTimeoutSeconds) * time.Second,
		ProviderCode:      tables.EmergencyCareSheetTemplates.ProviderCode,
		CareSheetActs: map[domain.RoutingDecision][]Act{
			domain.RoutingAmbulance:            ambulance,
			domain.RoutingEmergencyAppointment: appointment,
		},
	}
	return ref, nil
}
