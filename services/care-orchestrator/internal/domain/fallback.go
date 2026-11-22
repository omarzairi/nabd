package domain

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

var riskLabels = map[RiskLevel]string{
	RiskLow:       "risque faible",
	RiskLowMedium: "risque faible à moyen",
	RiskMedium:    "risque moyen",
	RiskHigh:      "risque élevé",
}

// alertLabels gives the French label of each alert type (the sheet is read by physicians: no raw
// enum value in the text).
var alertLabels = map[AlertType]string{
	AlertTachycardia:           "tachycardie",
	AlertBradycardia:           "bradycardie",
	AlertHypoxemia:             "hypoxémie",
	AlertRespiratoryDistress:   "détresse respiratoire",
	AlertFall:                  "chute",
	AlertSuspectedCardiacEvent: "suspicion d'événement cardiaque",
	AlertNews2Threshold:        "seuil NEWS2 dépassé",
}

var routingLabels = map[RoutingDecision]string{
	RoutingAmbulance:            "ambulance",
	RoutingEmergencyAppointment: "téléconsultation d'urgence",
}

// news2Labels gives, per NEWS2 parameter, the French label and the unit used in findings.
var news2Labels = map[string]struct{ label, unit string }{
	"RESPIRATORY_RATE":    {"Fréquence respiratoire", "/min"},
	"SPO2":                {"SpO2", " %"},
	"SUPPLEMENTAL_OXYGEN": {"Oxygénothérapie", ""},
	"SYSTOLIC_BP":         {"Pression systolique", " mmHg"},
	"PULSE":               {"Fréquence cardiaque", "/min"},
	"CONSCIOUSNESS":       {"Conscience altérée", ""},
	"TEMPERATURE":         {"Température", " °C"},
}

var severityLabels = map[string]string{"MILD": "légère", "MODERATE": "modérée", "SEVERE": "sévère"}

// FallbackSheet builds the DETERMINISTIC intervention sheet used when the AI copilot is
// unavailable, too slow or cannot be called (design spec §7.5, §8.1). It only restates data the
// rules already produced — it never interprets — and every finding cites its source. The caller
// supplies the generation instant (workflow time) so that the result is replay-safe.
func FallbackSheet(alert Alert, patient *PatientContext, coverage CoverageStatus, routing RoutingDecision, at time.Time) Sheet {
	sheet := Sheet{
		Source:            BriefingRules,
		Findings:          []Finding{},
		Recommendations:   []string{},
		Allergies:         []string{},
		CurrentTreatments: []string{},
		GeneratedAt:       at,
	}

	alertLabel, ok := alertLabels[alert.Type]
	if !ok {
		alertLabel = "alerte clinique"
	}
	summary := fmt.Sprintf("Alerte : %s, %s.", alertLabel, riskLabels[alert.Risk])
	if alert.News2 != nil {
		summary += fmt.Sprintf(" NEWS2 = %d", alert.News2.Total)
		if red, ok := news2Labels[alert.News2.RedParameter]; ok {
			summary += fmt.Sprintf(" (paramètre à 3 points : %s)", strings.ToLower(red.label))
		}
		summary += "."
		sheet.Findings = append(sheet.Findings, news2Findings(*alert.News2)...)
	}
	if alert.Fall != nil {
		sheet.Findings = append(sheet.Findings, Finding{
			Statement: fmt.Sprintf("Chute détectée : impact de %s g, immobilité de %d s.",
				formatNumber(alert.Fall.ImpactG), alert.Fall.ImmobilitySeconds),
			SourceRef: "alert.fall",
		})
	}
	summary += fmt.Sprintf(" Orientation : %s.", routingLabels[routing])
	sheet.Summary = summary

	sheet.Recommendations = append(sheet.Recommendations, recommendation(alert))
	if routing == RoutingAmbulance {
		sheet.Recommendations = append(sheet.Recommendations, "Surveillance continue des constantes pendant le transport.")
	}

	if patient != nil {
		for _, a := range patient.Allergies {
			entry := a.Substance
			if label, ok := severityLabels[a.Severity]; ok {
				entry += " (" + label + ")"
			}
			sheet.Allergies = append(sheet.Allergies, entry)
		}
		for _, t := range patient.Treatments {
			entry := t.DCI
			if t.Dosage != "" {
				entry += " — " + t.Dosage
			}
			sheet.CurrentTreatments = append(sheet.CurrentTreatments, entry)
		}
	} else {
		sheet.Recommendations = append(sheet.Recommendations,
			"Dossier patient certifié indisponible : vérifier allergies et traitements auprès du patient.")
	}

	sheet.CoverageNote = coverageNote(coverage)
	return sheet
}

// news2Findings lists the parameters that scored points, highest first (stable order).
func news2Findings(score News2Score) []Finding {
	scored := make([]News2Component, 0, len(score.Components))
	for _, c := range score.Components {
		if c.Points > 0 {
			scored = append(scored, c)
		}
	}
	slices.SortStableFunc(scored, func(a, b News2Component) int { return b.Points - a.Points })

	findings := make([]Finding, 0, len(scored))
	for _, c := range scored {
		meta, ok := news2Labels[c.Parameter]
		if !ok {
			meta.label = c.Parameter
		}
		statement := meta.label
		// Boolean parameters (oxygen, consciousness) have no meaningful numeric value to print.
		if c.Parameter != "SUPPLEMENTAL_OXYGEN" && c.Parameter != "CONSCIOUSNESS" {
			statement += " " + formatNumber(c.Value) + meta.unit
		}
		plural := "s"
		if c.Points == 1 {
			plural = ""
		}
		findings = append(findings, Finding{
			Statement: fmt.Sprintf("%s (%d point%s NEWS2).", statement, c.Points, plural),
			SourceRef: "news2.components." + c.Parameter,
		})
	}
	return findings
}

func recommendation(alert Alert) string {
	switch {
	case alert.Type == AlertFall:
		return "Chute confirmée : évaluation médicale sur place, rechercher un traumatisme."
	case alert.Risk == RiskHigh:
		return "Réponse d'urgence (NEWS2 ≥ 7 ou paramètre critique) ; surveillance continue."
	case alert.Risk == RiskMedium:
		return "Évaluation médicale rapide (NEWS2 5–6) ; surveillance rapprochée."
	default:
		return "Évaluation médicale ; surveillance rapprochée."
	}
}

func coverageNote(coverage CoverageStatus) string {
	switch coverage {
	case CoverageCovered:
		return "Droits CNAM ouverts."
	case CoverageClosed:
		return "Droits CNAM fermés : urgence prise en charge, facturation à régulariser."
	default:
		return "Couverture CNAM non confirmée : urgence prise en charge, facturation à régulariser."
	}
}

// formatNumber prints a measurement without a trailing ".0" and with a French decimal comma.
func formatNumber(v float64) string {
	return strings.Replace(strconv.FormatFloat(v, 'f', -1, 64), ".", ",", 1)
}
