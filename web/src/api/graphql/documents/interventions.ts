import { graphql } from '../generated';

export const InterventionFields = graphql(`
  fragment InterventionFields on Intervention {
    id
    alertId
    status
    currentStep
    routingDecision
    coverageStatus
    billingStatus
    ambulanceDispatchId
    appointmentId
    careSheetNumber
    escalated
    acknowledgedBy
    acknowledgedAt
    acknowledgementNote
    falseAlarmReason
    startedAt
    completedAt
    patient {
      id
      fullName
      age
      sex
      service
    }
    alert {
      id
      type
      risk
      message
      raisedAt
    }
    steps {
      step
      status
      startedAt
      completedAt
      detail
    }
    sheet {
      summary
      source
      model
      recommendations
      allergies
      currentTreatments
      generatedAt
      publishedAt
      findings {
        statement
        sourceRef
      }
    }
  }
`);

export const InterventionListQuery = graphql(`
  query InterventionList($status: InterventionStatus) {
    interventions(status: $status) {
      ...InterventionFields
    }
  }
`);

export const InterventionQuery = graphql(`
  query Intervention($id: ID!) {
    intervention(id: $id) {
      ...InterventionFields
    }
  }
`);

/** Every step change of the Temporal workflow reaches the browser through this SSE subscription. */
export const InterventionUpdatedSubscription = graphql(`
  subscription InterventionUpdated($id: ID) {
    interventionUpdated(id: $id) {
      ...InterventionFields
    }
  }
`);

export const AcknowledgeInterventionMutation = graphql(`
  mutation AcknowledgeIntervention($id: ID!, $note: String) {
    acknowledgeIntervention(id: $id, note: $note) {
      intervention {
        ...InterventionFields
      }
    }
  }
`);

export const MarkFalseAlarmMutation = graphql(`
  mutation MarkFalseAlarm($id: ID!, $reason: String!) {
    markFalseAlarm(id: $id, reason: $reason) {
      intervention {
        ...InterventionFields
      }
    }
  }
`);
