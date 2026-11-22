import { graphql } from '../generated';

export const News2Fields = graphql(`
  fragment News2Fields on News2Assessment {
    total
    risk
    spo2Scale
    redParameter
    complete
    monitoringFrequency
    computedAt
    components {
      parameter
      value
      points
    }
  }
`);

export const AlertFields = graphql(`
  fragment AlertFields on Alert {
    id
    patientId
    type
    risk
    status
    message
    raisedAt
    acknowledgedAt
    acknowledgedBy
    patient {
      id
      fullName
      service
    }
    intervention {
      id
      status
    }
  }
`);

/** Dynamic filtering + Relay cursor pagination. */
export const PatientListQuery = graphql(`
  query PatientList($filter: PatientFilter, $first: Int!, $after: String) {
    patients(filter: $filter, first: $first, after: $after) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        cursor
        node {
          id
          fullName
          age
          sex
          service
          riskLevel
          news2 {
            total
            risk
            complete
          }
          conditions {
            icd10Code
            label
            apci
          }
        }
      }
    }
  }
`);

/**
 * The 360° view of a patient in ONE request. `cnamIdentifier` and `coverage` are restricted to physicians
 * (field-level authorization), so nurses do not ask for them at all.
 */
export const Patient360Query = graphql(`
  query Patient360($id: ID!, $withSensitive: Boolean!) {
    patient(id: $id) {
      id
      fullName
      givenName
      familyName
      birthDate
      age
      sex
      service
      spo2Scale
      riskLevel
      cnamIdentifier @include(if: $withSensitive)
      conditions {
        icd10Code
        label
        apci
        apciCode
      }
      latestVitals {
        type
        value
        unit
        effectiveAt
        news2Points
      }
      news2 {
        ...News2Fields
      }
      alerts(first: 8) {
        ...AlertFields
      }
      aiAnomalies(first: 5) {
        id
        severity
        score
        vitalTypes
        explanation
        decisional
        detectedAt
      }
      currentTreatment {
        codePct
        brandName
        dci
        category
        dosage
        prescribedAt
        prescriber
      }
      coverage @include(if: $withSensitive) {
        status
        pathway
        closureReason
        fiscalYear
        checkedAt
        ceiling {
          ceilingMillimes
          consumedMillimes
          remainingMillimes
        }
        activeApci {
          decisionNumber
          apciCode
          label
        }
      }
      interventions {
        id
        status
        currentStep
        startedAt
        routingDecision
      }
      upcomingAppointments(first: 3) {
        id
        start
        mode
        type
        practitioner
        reason
      }
      devices {
        id
        model
        online
        lastSeenAt
      }
    }
  }
`);

export const AlertRaisedSubscription = graphql(`
  subscription AlertRaised($patientId: ID) {
    alertRaised(patientId: $patientId) {
      ...AlertFields
    }
  }
`);
