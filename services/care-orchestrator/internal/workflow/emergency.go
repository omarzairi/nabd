// Package workflow holds EmergencyCareWorkflow, the durable execution of the business process
// "prise en charge automatisée d'une urgence à domicile" (design spec §7), modelled in BPMN 2.0 in
// docs/architecture/diagrams/emergency-care.bpmn.
//
// Patterns: Process Manager / orchestrated Saga [MS-SAGA] with compensations in reverse order —
// triggered only by an explicit clinical decision (falseAlarm), never by a technical failure —,
// human-in-the-loop with an escalation timer, graceful degradation (AI fallback, coverage UNKNOWN).
//
// The workflow code is deterministic: every side effect goes through an activity, time comes from
// workflow.Now, and every decision is a pure function of internal/domain.
package workflow

import (
	"fmt"
	"time"

	"go.temporal.io/sdk/log"
	"go.temporal.io/sdk/temporal"
	wf "go.temporal.io/sdk/workflow"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

const (
	// Name is the registered workflow type.
	Name = "EmergencyCareWorkflow"
	// TaskQueue is the default task queue of the process.
	TaskQueue = "emergency-care"
	// QueryCurrentStep returns the active step (a BPMN element id) as a string.
	QueryCurrentStep = "currentStep"
	// SignalAcknowledge carries the physician's acknowledgement (Acknowledgement payload).
	SignalAcknowledge = "acknowledge"
	// SignalFalseAlarm carries a false-alarm declaration (FalseAlarm payload).
	SignalFalseAlarm = "falseAlarm"

	// DefaultEscalationTimeout is the demo escalation delay (seed: acknowledgementTimeoutSeconds).
	DefaultEscalationTimeout = 2 * time.Minute
	// DefaultBriefingTimeout bounds the AI briefing (the copilot bounds itself to 8 s).
	DefaultBriefingTimeout = 10 * time.Second

	// CoverageMaxAttempts is the number of CheckCoverage attempts before the workflow records
	// UNKNOWN and goes on (ruling R11).
	CoverageMaxAttempts = 4
	// outboxCapacity bounds the event outbox (a full process emits about 25 events).
	outboxCapacity = 256
	// outboxDrainTimeout is the longest a closing workflow waits for its events to be published.
	outboxDrainTimeout = 30 * time.Second

	// CareStepWindow is how long the dispatch / booking is retried before the intervention is
	// flagged for a manual action (ruling R16).
	CareStepWindow = 15 * time.Minute

	// PublishSheetMaxAttempts is the number of publication attempts before the step is degraded.
	PublishSheetMaxAttempts = 6
)

// Input starts an emergency-care process.
type Input struct {
	Alert domain.Alert
	// EscalationTimeout is the acknowledgement delay before escalation (default 2 minutes).
	EscalationTimeout time.Duration
	// BriefingTimeout bounds the AI briefing activity (default 10 seconds).
	BriefingTimeout time.Duration
}

// Acknowledgement is the payload of the `acknowledge` signal.
type Acknowledgement struct {
	AcknowledgedBy string
	Note           string
	AcknowledgedAt time.Time
}

// FalseAlarm is the payload of the `falseAlarm` signal.
type FalseAlarm struct {
	DeclaredBy string
	Reason     string
	DeclaredAt time.Time
}

// Result is the outcome of the process.
type Result struct {
	Outcome             domain.Outcome
	RoutingDecision     domain.RoutingDecision
	CoverageStatus      domain.CoverageStatus
	BillingStatus       domain.BillingStatus
	CareSheetNumber     string
	AmbulanceDispatchID string
	AppointmentID       string
	BriefingSource      domain.BriefingSource
	AcknowledgedBy      string
	Escalated           bool
	Compensations       []domain.Compensation
	// CareNotOrganised is true when neither the ambulance nor the appointment could be booked
	// automatically: the physician was told that a manual action is required (ruling R16).
	CareNotOrganised bool
}

// compensation is one registered undo action of the saga.
type compensation struct {
	step domain.Step
	name domain.Compensation
	run  func(ctx wf.Context, reason string) error
}

// process is the state of one workflow execution.
type process struct {
	ctx    wf.Context
	in     Input
	logger log.Logger

	interventionID string
	startedAt      time.Time
	currentStep    domain.Step
	previousStep   domain.Step
	status         domain.InterventionStatus
	sequence       int

	// Event outbox (ruling R17): see startOutbox.
	pubCtx  wf.Context
	outbox  wf.Channel
	pending int

	patient       *domain.PatientContext
	sheet         domain.Sheet
	compensations []compensation
	result        Result
}

// EmergencyCareWorkflow orchestrates the emergency-care saga. The workflow id is the alert id, so
// one alert starts exactly one process.
func EmergencyCareWorkflow(ctx wf.Context, in Input) (Result, error) {
	if in.EscalationTimeout <= 0 {
		in.EscalationTimeout = DefaultEscalationTimeout
	}
	if in.BriefingTimeout <= 0 {
		in.BriefingTimeout = DefaultBriefingTimeout
	}
	p := &process{
		ctx:            ctx,
		in:             in,
		logger:         wf.GetLogger(ctx),
		interventionID: wf.GetInfo(ctx).WorkflowExecution.ID,
		startedAt:      wf.Now(ctx),
		currentStep:    domain.StepTriggered,
		status:         domain.StatusInProgress,
		result:         Result{Compensations: []domain.Compensation{}},
	}
	if err := wf.SetQueryHandler(ctx, QueryCurrentStep, func() (string, error) {
		return string(p.currentStep), nil
	}); err != nil {
		return Result{}, fmt.Errorf("register query %s: %w", QueryCurrentStep, err)
	}
	p.startOutbox()
	return p.run()
}

func (p *process) run() (Result, error) {
	alert := p.in.Alert
	p.emit(domain.StepTriggered, domain.StepStatusCompleted, alert.Message, map[string]any{
		"alertType": string(alert.Type), "risk": string(alert.Risk),
	})

	// Every step degrades gracefully on a technical failure and never stops the emergency
	// (rulings R11, R14, R16). The only thing that stops the process is its cancellation, checked
	// after each step: a cancellation is never mistaken for a degradable failure.
	steps := []func(){
		p.readPatientContext, p.checkCoverage, p.decideRouting, p.route, p.generateBriefing, p.publishSheet,
	}
	for _, step := range steps {
		step()
		if p.cancelled() {
			return p.abort()
		}
	}

	falseAlarm := p.awaitAcknowledgement()
	if p.cancelled() {
		return p.abort()
	}
	if falseAlarm != nil {
		return p.closeAsFalseAlarm(*falseAlarm)
	}

	p.issueCareSheet()
	if p.cancelled() {
		return p.abort()
	}
	return p.complete()
}

// cancelled tells whether the workflow has been cancelled.
func (p *process) cancelled() bool {
	return p.ctx.Err() != nil
}

// --- steps -------------------------------------------------------------------------------------

// readPatientContext — step PATIENT_CONTEXT. The certified record enriches the sheet; it is never
// a precondition of the emergency response.
func (p *process) readPatientContext() {
	p.emit(domain.StepPatientContext, domain.StepStatusStarted, "", nil)
	ctx := wf.WithActivityOptions(p.ctx, hubOptions(4))
	var patient *domain.PatientContext
	err := wf.ExecuteActivity(ctx, acts.GetPatientContext, activities.PatientContextInput{PatientID: p.in.Alert.PatientID}).Get(ctx, &patient)
	if err != nil {
		if p.cancelled() {
			return
		}
		p.logger.Warn("patient record unavailable, continuing without clinical context", "error", err)
		p.emit(domain.StepPatientContext, domain.StepStatusFailed, "Dossier patient certifié indisponible : poursuite sans contexte clinique", nil)
		return
	}
	p.patient = patient
	p.emit(domain.StepPatientContext, domain.StepStatusCompleted, "Dossier patient certifié lu", nil)
}

// checkCoverage — step COVERAGE_CHECK (ruling R11). UNAVAILABLE / DEADLINE_EXCEEDED are retried by
// the activity retry policy; once exhausted the workflow itself records UNKNOWN and goes on.
// An emergency is never refused: CLOSED and UNKNOWN only mark the billing "to regularise".
func (p *process) checkCoverage() {
	p.emit(domain.StepCoverageCheck, domain.StepStatusStarted, "", nil)
	ctx := wf.WithActivityOptions(p.ctx, hubOptions(CoverageMaxAttempts))
	var res activities.CoverageResult
	err := wf.ExecuteActivity(ctx, acts.CheckCoverage, activities.CoverageInput{
		PatientID: p.in.Alert.PatientID, CareDate: p.careDate(),
	}).Get(ctx, &res)

	if err != nil && p.cancelled() {
		return
	}

	stepStatus, detail := domain.StepStatusCompleted, "Droits CNAM ouverts"
	switch {
	case err != nil:
		p.logger.Warn("coverage check exhausted its retries, recording UNKNOWN and continuing", "error", err)
		res = activities.CoverageResult{Status: domain.CoverageUnknown}
		stepStatus = domain.StepStatusFailed
		detail = "CNAM injoignable : couverture inconnue, urgence poursuivie (facturation à régulariser)"
	case res.Status == domain.CoverageClosed:
		detail = "Droits CNAM fermés : urgence poursuivie (facturation à régulariser)"
	case res.Status != domain.CoverageCovered:
		res.Status = domain.CoverageUnknown
		detail = "Assuré inconnu de la CNAM : urgence poursuivie (facturation à régulariser)"
	}

	p.result.CoverageStatus = res.Status
	attrs := map[string]any{"coverageStatus": string(res.Status)}
	if billing, known := domain.BillingForCoverage(res.Status); known {
		p.result.BillingStatus = billing
		attrs["billingStatus"] = string(billing)
	}
	if res.ClosureReason != "" {
		attrs["closureReason"] = res.ClosureReason
	}
	p.emit(domain.StepCoverageCheck, stepStatus, detail, attrs)
}

// decideRouting — step ROUTING_DECISION: explicit, deterministic rules (no AI in the decision path).
func (p *process) decideRouting() {
	p.result.RoutingDecision = domain.DecideRouting(p.in.Alert)
	detail := "Orientation : téléconsultation d'urgence"
	if p.result.RoutingDecision == domain.RoutingAmbulance {
		detail = "Orientation : envoi d'une ambulance"
	}
	p.emit(domain.StepRoutingDecision, domain.StepStatusCompleted, detail, map[string]any{
		"routingDecision": string(p.result.RoutingDecision),
	})
}

// route — steps AMBULANCE_DISPATCH / EMERGENCY_APPOINTMENT. Each successful booking registers its
// compensation (saga).
//
// Ruling R16: organising care is retried DURABLY (unlimited attempts within 15 minutes, safe
// thanks to the Idempotency-Key). If it still cannot be organised — window exhausted or permanent
// refusal by the portal — the emergency is NOT abandoned: the process goes on, flagged "prise en
// charge non organisée — action manuelle requise", so that the physician is informed through the
// sheet and the escalation timer still runs.
func (p *process) route() {
	alert := p.in.Alert
	ctx := wf.WithActivityOptions(p.ctx, portalOptions())

	if p.result.RoutingDecision == domain.RoutingAmbulance {
		step := domain.StepAmbulanceDispatch
		p.emit(step, domain.StepStatusStarted, "", nil)
		var res activities.DispatchResult
		err := wf.ExecuteActivity(ctx, acts.DispatchAmbulance, activities.DispatchInput{
			InterventionID: p.interventionID, AlertID: alert.AlertID, PatientID: alert.PatientID,
			Priority: domain.PriorityFor(alert.Risk), Reason: alert.Message,
			IdempotencyKey: domain.IdempotencyKey(p.interventionID, step),
		}).Get(ctx, &res)
		if err != nil {
			if p.cancelled() {
				return
			}
			p.careNotOrganised(step, err)
			return
		}
		p.result.AmbulanceDispatchID = res.DispatchID
		p.compensations = append(p.compensations, compensation{
			step: step, name: domain.CompensationAmbulanceCancelled,
			run: func(ctx wf.Context, reason string) error {
				return wf.ExecuteActivity(ctx, acts.CancelAmbulanceDispatch,
					activities.CancelDispatchInput{DispatchID: res.DispatchID, Reason: reason}).Get(ctx, nil)
			},
		})
		p.emit(step, domain.StepStatusCompleted,
			fmt.Sprintf("Ambulance %s dépêchée, arrivée estimée %d min", res.AmbulanceID, res.ETAMinutes),
			map[string]any{
				"routingDecision": string(domain.RoutingAmbulance), "dispatchId": res.DispatchID,
				"ambulanceId": res.AmbulanceID, "etaMinutes": res.ETAMinutes,
			})
		return
	}

	step := domain.StepEmergencyAppointment
	p.emit(step, domain.StepStatusStarted, "", nil)
	var res activities.AppointmentResult
	err := wf.ExecuteActivity(ctx, acts.BookEmergencyAppointment, activities.AppointmentInput{
		InterventionID: p.interventionID, AlertID: alert.AlertID, PatientID: alert.PatientID,
		Specialty: domain.SpecialtyFor(alert.Type), Reason: alert.Message,
		IdempotencyKey: domain.IdempotencyKey(p.interventionID, step),
	}).Get(ctx, &res)
	if err != nil {
		if p.cancelled() {
			return
		}
		p.careNotOrganised(step, err)
		return
	}
	p.result.AppointmentID = res.AppointmentID
	p.compensations = append(p.compensations, compensation{
		step: step, name: domain.CompensationAppointmentReleased,
		run: func(ctx wf.Context, reason string) error {
			return wf.ExecuteActivity(ctx, acts.CancelAppointment,
				activities.CancelAppointmentInput{AppointmentID: res.AppointmentID, Reason: reason}).Get(ctx, nil)
		},
	})
	p.emit(step, domain.StepStatusCompleted, "Téléconsultation d'urgence réservée", map[string]any{
		"routingDecision": string(domain.RoutingEmergencyAppointment), "appointmentId": res.AppointmentID,
	})
}

// careNotOrganised records that the care step could not be completed automatically and flags the
// intervention for a manual action (ruling R16).
func (p *process) careNotOrganised(step domain.Step, cause error) {
	p.logger.Error("care could not be organised automatically, manual action required", "step", string(step), "error", cause)
	p.result.CareNotOrganised = true
	p.emit(step, domain.StepStatusFailed, careNotOrganisedNotice(p.result.RoutingDecision), map[string]any{
		"routingDecision": string(p.result.RoutingDecision), "manualActionRequired": true,
	})
}

// careNotOrganisedNotice is the warning shown to the physician (step event, sheet summary and
// first recommendation) when the platform could not organise the care by itself.
func careNotOrganisedNotice(routing domain.RoutingDecision) string {
	what := "la téléconsultation d'urgence n'a pas pu être réservée"
	if routing == domain.RoutingAmbulance {
		what = "l'ambulance n'a pas pu être dépêchée"
	}
	return "PRISE EN CHARGE NON ORGANISÉE — action manuelle requise : " + what + " automatiquement."
}

// generateBriefing — step AI_BRIEFING. The AI call is bounded by a short timeout and never
// retried; on any failure the deterministic fallback sheet is used (graceful degradation).
func (p *process) generateBriefing() {
	p.emit(domain.StepAIBriefing, domain.StepStatusStarted, "", nil)
	ctx := wf.WithActivityOptions(p.ctx, wf.ActivityOptions{
		StartToCloseTimeout:    p.in.BriefingTimeout,
		ScheduleToCloseTimeout: p.in.BriefingTimeout + 5*time.Second,
		RetryPolicy:            &temporal.RetryPolicy{MaximumAttempts: 1},
	})
	var sheet domain.Sheet
	err := wf.ExecuteActivity(ctx, acts.GenerateBriefing, activities.BriefingInput{
		InterventionID: p.interventionID, PatientID: p.in.Alert.PatientID, Alert: p.in.Alert,
		Patient: p.patient, Coverage: p.result.CoverageStatus, Routing: p.result.RoutingDecision,
	}).Get(ctx, &sheet)

	detail := "Fiche d'intervention générée par l'IA"
	if err != nil {
		if p.cancelled() {
			return
		}
		p.logger.Warn("AI briefing unavailable, using the deterministic fallback sheet", "error", err)
		sheet = domain.FallbackSheet(p.in.Alert, p.patient, p.result.CoverageStatus, p.result.RoutingDecision, wf.Now(p.ctx))
		detail = "IA indisponible : fiche de repli déterministe (règles)"
	}
	if sheet.GeneratedAt.IsZero() {
		sheet.GeneratedAt = wf.Now(p.ctx)
	}
	if p.result.CareNotOrganised {
		// The contracts have no dedicated field: the warning leads the summary and the
		// recommendations, whatever produced the sheet (AI or rules).
		notice := careNotOrganisedNotice(p.result.RoutingDecision)
		sheet.Summary = notice + " " + sheet.Summary
		sheet.Recommendations = append([]string{notice}, sheet.Recommendations...)
	}
	p.sheet = sheet
	p.result.BriefingSource = sheet.Source
	p.emit(domain.StepAIBriefing, domain.StepStatusCompleted, detail, map[string]any{
		"briefingSource": string(sheet.Source),
	})
}

// publishSheet — step SHEET_PUBLISHED (GraphQL mutation publishInterventionSheet).
//
// Ruling R14 (patient safety): publication is a NON-care step. When it still fails after its
// retries the step is reported as degraded and the process goes on — the ambulance or the
// appointment already organised is never undone for a technical reason, and the physician can
// still acknowledge (or the escalation timer still fires).
func (p *process) publishSheet() {
	step := domain.StepSheetPublished
	p.emit(step, domain.StepStatusStarted, "", nil)
	ctx := wf.WithActivityOptions(p.ctx, wf.ActivityOptions{
		StartToCloseTimeout: 5 * time.Second,
		RetryPolicy:         retry(500*time.Millisecond, 5*time.Second, PublishSheetMaxAttempts),
	})
	err := wf.ExecuteActivity(ctx, acts.PublishSheet, activities.PublishSheetInput{
		InterventionID: p.interventionID, AlertID: p.in.Alert.AlertID, PatientID: p.in.Alert.PatientID,
		Routing: p.result.RoutingDecision, Coverage: p.result.CoverageStatus,
		DispatchID: p.result.AmbulanceDispatchID, AppointmentID: p.result.AppointmentID, Sheet: p.sheet,
	}).Get(ctx, nil)
	if err != nil {
		if p.cancelled() {
			return
		}
		p.logger.Error("intervention sheet not published, continuing in degraded mode (care is never undone)", "error", err)
		p.emit(step, domain.StepStatusFailed,
			"Fiche non publiée sur le tableau de bord : prise en charge maintenue, acquittement toujours attendu",
			map[string]any{"degraded": true, "briefingSource": string(p.sheet.Source)})
		return
	}
	p.emit(step, domain.StepStatusCompleted, "Fiche publiée sur le tableau de bord", map[string]any{
		"briefingSource": string(p.sheet.Source),
	})
}

// awaitAcknowledgement — step AWAITING_ACK (human in the loop). It waits for the `acknowledge`
// signal; a NON-interrupting escalation timer publishes ESCALATED and the wait goes on; the
// `falseAlarm` signal interrupts the wait and is returned to the caller.
func (p *process) awaitAcknowledgement() *FalseAlarm {
	p.status = domain.StatusAwaitingAck
	p.emit(domain.StepAwaitingAck, domain.StepStatusStarted, "En attente de l'acquittement médical", map[string]any{
		"escalationTimeoutSeconds": int(p.in.EscalationTimeout / time.Second),
	})

	ackCh := wf.GetSignalChannel(p.ctx, SignalAcknowledge)
	falseAlarmCh := wf.GetSignalChannel(p.ctx, SignalFalseAlarm)
	timerCtx, cancelTimer := wf.WithCancel(p.ctx)
	defer cancelTimer()
	timer := wf.NewTimer(timerCtx, p.in.EscalationTimeout)

	for {
		var (
			ack        *Acknowledgement
			falseAlarm *FalseAlarm
			timedOut   bool
			cancelled  bool
		)
		selector := wf.NewSelector(p.ctx)
		selector.AddReceive(ackCh, func(c wf.ReceiveChannel, _ bool) {
			ack = &Acknowledgement{}
			c.Receive(p.ctx, ack)
		})
		selector.AddReceive(falseAlarmCh, func(c wf.ReceiveChannel, _ bool) {
			falseAlarm = &FalseAlarm{}
			c.Receive(p.ctx, falseAlarm)
		})
		selector.AddReceive(p.ctx.Done(), func(wf.ReceiveChannel, bool) { cancelled = true })
		if !p.result.Escalated {
			selector.AddFuture(timer, func(f wf.Future) { timedOut = f.Get(p.ctx, nil) == nil })
		}
		selector.Select(p.ctx)

		switch {
		case cancelled:
			return nil
		case falseAlarm != nil:
			return falseAlarm
		case ack != nil:
			p.result.AcknowledgedBy = ack.AcknowledgedBy
			p.status = domain.StatusInProgress
			p.emit(domain.StepAwaitingAck, domain.StepStatusCompleted, "Intervention acquittée par le médecin", map[string]any{
				"acknowledgedBy": ack.AcknowledgedBy,
			})
			return nil
		case timedOut:
			p.result.Escalated = true
			p.status = domain.StatusEscalated
			// Non-interrupting boundary event: the ESCALATED event is published but the active
			// step (query currentStep) stays AWAITING_ACK — the physician is still awaited.
			p.notify(domain.StepEscalated, domain.StepStatusCompleted,
				"Aucun acquittement dans le délai imparti : un second médecin est notifié", map[string]any{
					"escalationTimeoutSeconds": int(p.in.EscalationTimeout / time.Second),
				})
		}
	}
}

// issueCareSheet — step CARE_SHEET_ISSUED. Care has been delivered and acknowledged at this point:
// a failure to issue the sheet is never compensated; the intervention is closed "to regularise".
func (p *process) issueCareSheet() {
	step := domain.StepCareSheetIssued
	if p.result.CareNotOrganised {
		// The platform delivered neither transport nor consultation: there is nothing to bill.
		p.emit(step, domain.StepStatusSkipped, "Aucune prise en charge organisée par la plateforme : pas de feuille de soins", nil)
		return
	}
	p.emit(step, domain.StepStatusStarted, "", nil)
	ctx := wf.WithActivityOptions(p.ctx, wf.ActivityOptions{
		StartToCloseTimeout: 15 * time.Second,
		RetryPolicy:         retryPermanentAware(time.Second, 30*time.Second, 8),
	})
	var res activities.CareSheetResult
	err := wf.ExecuteActivity(ctx, acts.IssueCareSheet, activities.CareSheetInput{
		InterventionID: p.interventionID, PatientID: p.in.Alert.PatientID,
		CareDate: p.careDate(), Routing: p.result.RoutingDecision,
		Coverage: p.result.CoverageStatus, ExpectedBilling: p.result.BillingStatus,
	}).Get(ctx, &res)
	if err != nil {
		if p.cancelled() {
			return
		}
		p.logger.Error("care sheet could not be issued, closing the intervention to regularise", "error", err)
		p.result.BillingStatus = domain.BillingToRegularize
		p.emit(step, domain.StepStatusFailed, "Feuille de soins non émise : facturation à régulariser manuellement", map[string]any{
			"billingStatus": string(domain.BillingToRegularize),
		})
		return
	}
	p.result.CareSheetNumber = res.Number
	p.result.BillingStatus = res.BillingStatus
	attrs := map[string]any{"billingStatus": string(res.BillingStatus), "signatureVerified": res.SignatureVerified}
	detail := "Feuille de soins à régulariser (assuré inconnu de la CNAM)"
	if res.Number != "" {
		attrs["careSheetNumber"] = res.Number
		detail = fmt.Sprintf("Feuille de soins %s émise", res.Number)
	}
	p.emit(step, domain.StepStatusCompleted, detail, attrs)
}

// --- endings -----------------------------------------------------------------------------------

func (p *process) complete() (Result, error) {
	p.logLateSignals()
	p.result.Outcome = domain.OutcomeCompleted
	p.status = domain.StatusCompleted
	p.emit(domain.StepCompleted, domain.StepStatusCompleted, "Prise en charge terminée", nil)
	p.publishCompleted()
	return p.result, nil
}

// closeAsFalseAlarm runs the compensations in reverse order, then ends in FALSE_ALARM.
func (p *process) closeAsFalseAlarm(fa FalseAlarm) (Result, error) {
	reason := "Fausse alerte"
	if fa.Reason != "" {
		reason += " : " + fa.Reason
	}
	p.compensate(reason)
	p.logLateSignals()
	p.result.Outcome = domain.OutcomeFalseAlarm
	p.status = domain.StatusFalseAlarm
	p.emit(domain.StepFalseAlarm, domain.StepStatusCompleted, "Fausse alerte confirmée par le médecin", map[string]any{
		"declaredBy": fa.DeclaredBy,
	})
	p.publishCompleted()
	return p.result, nil
}

// logLateSignals reports the signals that arrived after the physician's decision had been taken
// (e.g. a falseAlarm sent while the care sheet was being issued, or a second acknowledgement).
// They are not applied — one decision closes an intervention — but they are never dropped
// silently.
func (p *process) logLateSignals() {
	for _, name := range []string{SignalAcknowledge, SignalFalseAlarm} {
		ch := wf.GetSignalChannel(p.ctx, name)
		for {
			var payload map[string]any
			if !ch.ReceiveAsync(&payload) {
				break
			}
			p.logger.Warn("signal received after the decision was taken, ignored", "signal", name)
		}
	}
}

// abort ends a CANCELLED workflow: the active step is reported FAILED, the closure is announced
// (outcome FAILED — the event contract has no "cancelled" outcome) and the workflow returns the
// cancellation error, so that Temporal records it as Canceled, not Failed.
//
// Ruling R14 (patient safety): a cancellation NEVER triggers compensations. Care that was
// dispatched stays dispatched; only the physician's falseAlarm decision cancels an ambulance or
// releases an appointment (see closeAsFalseAlarm).
func (p *process) abort() (Result, error) {
	cause := p.ctx.Err()
	p.logger.Warn("emergency-care process cancelled", "step", string(p.currentStep))
	p.result.Outcome = domain.OutcomeFailed
	p.status = domain.StatusFailed
	p.emit(p.currentStep, domain.StepStatusFailed, "Processus de prise en charge annulé", map[string]any{"cancelled": true})
	p.publishCompleted()
	return p.result, cause
}

// compensate undoes the registered bookings in REVERSE order (saga). It is called ONLY on the
// physician's falseAlarm decision (ruling R14). A compensation that still fails after its retries
// is reported and does not prevent the others from running.
func (p *process) compensate(reason string) {
	if len(p.compensations) == 0 {
		return
	}
	p.emit(domain.StepCompensating, domain.StepStatusStarted, reason, nil)
	// A false alarm is a clinical decision already taken: its compensations run in the
	// disconnected context, so that a cancellation arriving meanwhile cannot interrupt them.
	ctx := wf.WithActivityOptions(p.pubCtx, wf.ActivityOptions{
		StartToCloseTimeout: 10 * time.Second,
		RetryPolicy:         retryPermanentAware(time.Second, 30*time.Second, 10),
	})
	failed := 0
	for i := len(p.compensations) - 1; i >= 0; i-- {
		c := p.compensations[i]
		if err := c.run(ctx, reason); err != nil {
			failed++
			p.logger.Error("compensation failed", "compensation", string(c.name), "error", err)
			p.emit(c.step, domain.StepStatusFailed, "Compensation en échec : intervention manuelle requise", map[string]any{
				"compensation": string(c.name),
			})
			continue
		}
		p.result.Compensations = append(p.result.Compensations, c.name)
		p.emit(c.step, domain.StepStatusCompensated, "", map[string]any{"compensation": string(c.name)})
	}
	p.compensations = nil
	status := domain.StepStatusCompleted
	if failed > 0 {
		status = domain.StepStatusFailed
	}
	p.emit(domain.StepCompensating, status, "", map[string]any{
		"compensated": len(p.result.Compensations), "failed": failed,
	})
}

// --- events ------------------------------------------------------------------------------------

// outboxItem is one event waiting for publication.
type outboxItem struct {
	Step      *domain.StepChanged
	Completed *domain.Completed
}

// startOutbox starts the ordered event outbox (ruling R17). Events are appended to a workflow
// channel and published, one at a time and in emission order, by a single workflow coroutine. The
// care path NEVER awaits a publication: a slow or failing event bus cannot delay the ambulance.
// Everything stays deterministic (workflow channel + workflow coroutine, no goroutine).
//
// The publisher runs in a disconnected context so that the last events are still delivered when
// the workflow is cancelled.
func (p *process) startOutbox() {
	p.pubCtx, _ = wf.NewDisconnectedContext(p.ctx)
	p.outbox = wf.NewBufferedChannel(p.pubCtx, outboxCapacity)
	wf.Go(p.pubCtx, func(ctx wf.Context) {
		ctx = wf.WithActivityOptions(ctx, eventOptions())
		for {
			var item outboxItem
			if more := p.outbox.Receive(ctx, &item); !more {
				return
			}
			switch {
			case item.Step != nil:
				if err := wf.ExecuteActivity(ctx, acts.PublishStepChanged, *item.Step).Get(ctx, nil); err != nil {
					// The event bus is the failing part: log (the workflow history remains the
					// source of truth) and move on to the next event.
					p.logger.Warn("step event not published", "step", string(item.Step.Step),
						"stepStatus", string(item.Step.StepStatus), "sequence", item.Step.Sequence, "error", err)
				}
			case item.Completed != nil:
				if err := wf.ExecuteActivity(ctx, acts.PublishCompleted, *item.Completed).Get(ctx, nil); err != nil {
					p.logger.Warn("completion event not published", "outcome", string(item.Completed.Outcome), "error", err)
				}
			}
			p.pending--
		}
	})
}

func (p *process) enqueue(item outboxItem) {
	if !p.outbox.SendAsync(item) {
		p.logger.Error("event outbox full, event dropped", "capacity", outboxCapacity)
		return
	}
	p.pending++
}

// drainOutbox waits until every queued event has been handed to the event bus, for at most
// outboxDrainTimeout: closing an intervention is never held hostage by the bus.
func (p *process) drainOutbox() {
	delivered, err := wf.AwaitWithTimeout(p.pubCtx, outboxDrainTimeout, func() bool { return p.pending == 0 })
	if err != nil || !delivered {
		p.logger.Warn("event outbox not fully delivered before completion", "undelivered", p.pending)
	}
}

// emit moves the process to the given step and queues `intervention.step.changed` (the step id
// is the BPMN element id). It returns immediately: publication happens in the outbox coroutine.
func (p *process) emit(step domain.Step, stepStatus domain.StepStatus, detail string, attrs map[string]any) {
	if step != p.currentStep {
		p.previousStep = p.currentStep
		p.currentStep = step
	}
	p.queueStepEvent(step, p.previousStep, stepStatus, detail, attrs)
}

// notify queues a step event WITHOUT moving the active step. It is used for the escalation, a
// non-interrupting boundary event of AWAITING_ACK: the `currentStep` query keeps reporting the
// step the process is really waiting on.
func (p *process) notify(step domain.Step, stepStatus domain.StepStatus, detail string, attrs map[string]any) {
	p.queueStepEvent(step, p.currentStep, stepStatus, detail, attrs)
}

func (p *process) queueStepEvent(step, previous domain.Step, stepStatus domain.StepStatus, detail string, attrs map[string]any) {
	event := domain.StepChanged{
		InterventionID: p.interventionID,
		AlertID:        p.in.Alert.AlertID,
		PatientID:      p.in.Alert.PatientID,
		Step:           step,
		StepStatus:     stepStatus,
		Status:         p.status,
		Detail:         detail,
		Attributes:     attrs,
		OccurredAt:     wf.Now(p.ctx),
	}
	event.PreviousStep = previous
	p.sequence++
	event.Sequence = p.sequence
	p.enqueue(outboxItem{Step: &event})
}

// publishCompleted queues `intervention.completed` after the step events, then waits — for a
// bounded time — for the outbox to be delivered before the workflow closes.
func (p *process) publishCompleted() {
	now := wf.Now(p.ctx)
	p.sequence++
	event := domain.Completed{
		InterventionID:      p.interventionID,
		AlertID:             p.in.Alert.AlertID,
		PatientID:           p.in.Alert.PatientID,
		Outcome:             p.result.Outcome,
		RoutingDecision:     p.result.RoutingDecision,
		CoverageStatus:      p.result.CoverageStatus,
		BillingStatus:       p.result.BillingStatus,
		CareSheetNumber:     p.result.CareSheetNumber,
		AmbulanceDispatchID: p.result.AmbulanceDispatchID,
		AppointmentID:       p.result.AppointmentID,
		AcknowledgedBy:      p.result.AcknowledgedBy,
		Escalated:           p.result.Escalated,
		Compensations:       p.result.Compensations,
		StartedAt:           p.startedAt,
		CompletedAt:         now,
		DurationMs:          now.Sub(p.startedAt).Milliseconds(),
		Sequence:            p.sequence,
	}
	p.enqueue(outboxItem{Completed: &event})
	p.drainOutbox()
}

// careDate is the civil date of care (date of the alert, UTC).
func (p *process) careDate() string {
	return p.in.Alert.RaisedAt.UTC().Format(time.DateOnly)
}

// --- activity options --------------------------------------------------------------------------

// acts is only used to reference the activity methods by name.
var acts *activities.Activities

func retry(initial, maxInterval time.Duration, attempts int32) *temporal.RetryPolicy {
	return &temporal.RetryPolicy{
		InitialInterval:    initial,
		BackoffCoefficient: 2,
		MaximumInterval:    maxInterval,
		MaximumAttempts:    attempts,
	}
}

// retryPermanentAware retries technical failures only: permanent (business / validation) errors
// are not retried.
func retryPermanentAware(initial, maxInterval time.Duration, attempts int32) *temporal.RetryPolicy {
	policy := retry(initial, maxInterval, attempts)
	policy.NonRetryableErrorTypes = []string{activities.ErrTypePermanent}
	return policy
}

// hubOptions are the options of the integration-hub calls made BEFORE routing: bounded retries,
// then the process degrades gracefully instead of delaying the emergency response.
func hubOptions(attempts int32) wf.ActivityOptions {
	return wf.ActivityOptions{
		StartToCloseTimeout: 10 * time.Second,
		RetryPolicy:         retryPermanentAware(time.Second, 8*time.Second, attempts),
	}
}

// portalOptions are the options of the care steps (ruling R16): unlimited attempts within
// CareStepWindow, at most 30 s apart; only a permanent refusal stops the retries. Retrying is
// safe thanks to the Idempotency-Key.
func portalOptions() wf.ActivityOptions {
	return wf.ActivityOptions{
		StartToCloseTimeout:    10 * time.Second,
		ScheduleToCloseTimeout: CareStepWindow,
		RetryPolicy:            retryPermanentAware(time.Second, 30*time.Second, 0),
	}
}

// eventOptions bound one publication: 3 short attempts. They run in the outbox coroutine, off
// the care path.
func eventOptions() wf.ActivityOptions {
	return wf.ActivityOptions{
		StartToCloseTimeout: 5 * time.Second,
		RetryPolicy:         retry(200*time.Millisecond, 2*time.Second, 3),
	}
}
