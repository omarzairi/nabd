import type { GraphQLResolveInfo, GraphQLScalarType, GraphQLScalarTypeConfig } from 'graphql';
import type { PatientRecord, AlertRecord, AnomalyRecord, InterventionRecord, SheetRecord, StepStateRecord, News2Record, VitalObservationRecord, CoverageView, DeviceView, VitalsUpdateEvent, PatientConnectionView, PatientEdgeView } from '../domain/model.js';
import type { CareHistoryBucketRecord } from '../domain/care-history.js';
import type { GraphQLContext } from '../resolvers/context.js';
export type Maybe<T> = T | null;
export type InputMaybe<T> = Maybe<T>;
export type Omit<T, K extends keyof T> = Pick<T, Exclude<keyof T, K>>;
export type RequireFields<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: NonNullable<T[P]> };
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string; }
  String: { input: string; output: string; }
  Boolean: { input: boolean; output: boolean; }
  Int: { input: number; output: number; }
  Float: { input: number; output: number; }
  /** Date civile ISO 8601, ex. `2026-11-17`. */
  Date: { input: string; output: string; }
  /** Date et heure ISO 8601 en UTC, ex. `2026-11-17T10:20:42Z`. */
  DateTime: { input: string; output: string; }
  /**
   * Montant en millimes (TND × 1000), entier signé sur 64 bits **sérialisé en chaîne décimale** (ex. `"3250000"`).
   * Utilisé pour les montants agrégés, qui peuvent dépasser la borne du type `Int` (32 bits).
   */
  Millimes: { input: bigint; output: bigint; }
};

export type AcknowledgeInterventionPayload = {
  __typename?: 'AcknowledgeInterventionPayload';
  intervention: Intervention;
};

/**
 * Pré-alerte IA (événement `tn.nabd.ai.anomaly.detected.v1`) : signal faible issu de la détection d'anomalies en flux
 * (apprentissage non supervisé). Affichée sur le tableau de bord, elle n'est **jamais décisionnelle** : elle ne lève
 * aucune alerte et ne déclenche aucune intervention.
 */
export type AiAnomaly = {
  __typename?: 'AiAnomaly';
  /** Toujours faux : une pré-alerte IA n'est jamais décisionnelle. */
  decisional: Scalars['Boolean']['output'];
  detectedAt: Scalars['DateTime']['output'];
  /** Nom et version du détecteur, ex. `half-space-trees/1`. */
  detector: Scalars['String']['output'];
  /** Capteur d'origine, le cas échéant. */
  deviceId?: Maybe<Scalars['String']['output']>;
  /** Explication lisible en français. */
  explanation?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  patientId: Scalars['ID']['output'];
  /** Score d'anomalie normalisé de 0 à 1 (1 = très anormal). */
  score: Scalars['Float']['output'];
  severity: AnomalySeverity;
  /** Constantes impliquées dans l'anomalie. */
  vitalTypes: Array<VitalType>;
  /** Fin de la fenêtre d'observation analysée. */
  windowEnd: Scalars['DateTime']['output'];
  /** Début de la fenêtre d'observation analysée. */
  windowStart: Scalars['DateTime']['output'];
};

/** Alerte clinique (FHIR Flag / DetectedIssue). */
export type Alert = {
  __typename?: 'Alert';
  acknowledgedAt?: Maybe<Scalars['DateTime']['output']>;
  /** Compte du soignant ayant acquitté. */
  acknowledgedBy?: Maybe<Scalars['String']['output']>;
  /** Mesures ayant déclenché l'alerte. */
  evidence: Array<VitalObservation>;
  id: Scalars['ID']['output'];
  /** Intervention déclenchée par cette alerte, le cas échéant. */
  intervention?: Maybe<Intervention>;
  /** Message lisible, ex. « NEWS2 = 9 (risque élevé) ». */
  message: Scalars['String']['output'];
  news2?: Maybe<News2Assessment>;
  patient: Patient;
  patientId: Scalars['ID']['output'];
  raisedAt: Scalars['DateTime']['output'];
  risk: RiskLevel;
  status: AlertStatus;
  type: AlertType;
};

/** Cycle de vie d'une alerte. */
export type AlertStatus =
  | 'ACKNOWLEDGED'
  | 'ACTIVE'
  | 'RESOLVED';

/** Type d'alerte clinique (règles déterministes du service de télémétrie). */
export type AlertType =
  | 'BRADYCARDIA'
  | 'FALL'
  | 'HYPOXEMIA'
  | 'NEWS2_THRESHOLD'
  | 'RESPIRATORY_DISTRESS'
  | 'SUSPECTED_CARDIAC_EVENT'
  | 'TACHYCARDIA';

/** Sévérité d'une pré-alerte IA (mêmes valeurs que l'événement `tn.nabd.ai.anomaly.detected.v1`). */
export type AnomalySeverity =
  /** Écart léger par rapport au profil habituel du patient. */
  | 'INFO'
  /** Écart à surveiller. */
  | 'WATCH';

/** Décision APCI (affection prise en charge à 100 % hors plafond). */
export type ApciDecision = {
  __typename?: 'ApciDecision';
  /** Code APCI : 1 à 24. */
  apciCode: Scalars['Int']['output'];
  decisionNumber: Scalars['String']['output'];
  durationMonths: Scalars['Int']['output'];
  icd10Code: Scalars['String']['output'];
  label: Scalars['String']['output'];
  startDate: Scalars['Date']['output'];
};

/** Rendez-vous (source : portail patient). */
export type Appointment = {
  __typename?: 'Appointment';
  end: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  mode: ConsultationMode;
  /** Nom du praticien. */
  practitioner?: Maybe<Scalars['String']['output']>;
  reason?: Maybe<Scalars['String']['output']>;
  start: Scalars['DateTime']['output'];
  status: AppointmentStatus;
  type: AppointmentType;
};

/** État d'un rendez-vous. */
export type AppointmentStatus =
  | 'BOOKED'
  | 'CANCELLED'
  | 'COMPLETED';

/** ROUTINE : réservé par le patient ou un soignant ; EMERGENCY : réservé par l'orchestrateur. */
export type AppointmentType =
  | 'EMERGENCY'
  | 'ROUTINE';

/** Statut de facturation de la feuille de soins émise à la clôture. */
export type BillingStatus =
  | 'ACCEPTED'
  | 'REJECTED'
  /** « À régulariser » : soins d'urgence dispensés sans droits ouverts. */
  | 'TO_REGULARIZE';

/** Origine de la fiche d'intervention (mêmes valeurs que `generatedBy` de l'API du copilote IA). */
export type BriefingSource =
  /** Synthèse générée par le modèle de langage (toujours validée par un médecin). */
  | 'LLM'
  /** Repli déterministe par règles (IA indisponible, délai dépassé ou désactivée). */
  | 'RULES';

/** Agrégat de l'historique de soins sur une période. */
export type CareHistoryBucket = {
  __typename?: 'CareHistoryBucket';
  alerts: Scalars['Int']['output'];
  appointments: Scalars['Int']['output'];
  /** Moyenne du score NEWS2 sur la période ; `null` sans mesure. */
  averageNews2?: Maybe<Scalars['Float']['output']>;
  /** Feuilles de soins liquidées sur la période. */
  careSheets: Scalars['Int']['output'];
  /** Part prise en charge par la CNAM sur la période (agrégat : scalaire `Millimes`, 64 bits). */
  cnamShareMillimes: Scalars['Millimes']['output'];
  interventions: Scalars['Int']['output'];
  /** Score NEWS2 maximal sur la période ; `null` sans mesure. */
  maxNews2?: Maybe<Scalars['Int']['output']>;
  /** Dernier jour de la période (inclus). */
  periodEnd: Scalars['Date']['output'];
  /** Premier jour de la période. */
  periodStart: Scalars['Date']['output'];
  /** Montant total facturé sur la période (agrégat : scalaire `Millimes`, 64 bits). */
  totalMillimes: Scalars['Millimes']['output'];
};

/** Granularité d'agrégation de l'historique de soins. */
export type CareHistoryGranularity =
  | 'DAY'
  | 'MONTH'
  | 'WEEK';

/** Filière de soins CNAM : PUBLIC (carte bleue), PRIVATE (carte jaune, médecin de famille), REIMBURSEMENT (carte verte). */
export type CarePathway =
  | 'PRIVATE'
  | 'PUBLIC'
  | 'REIMBURSEMENT';

/** Service hospitalier qui suit le patient. */
export type ClinicalService =
  | 'CARDIOLOGY'
  | 'EMERGENCY'
  | 'ENDOCRINOLOGY'
  | 'GERIATRICS'
  | 'PNEUMOLOGY';

/** Motif de fermeture des droits CNAM (statut CLOSED). */
export type ClosureReason =
  /** Affiliation suspendue. */
  | 'AFFILIATION_SUSPENDED'
  /** Carte de soins expirée. */
  | 'CARD_EXPIRED'
  /** Cotisations insuffisantes. */
  | 'INSUFFICIENT_CONTRIBUTIONS'
  /** Autre motif. */
  | 'OTHER'
  /** Radiation. */
  | 'STRUCK_OFF';

/** Pathologie ou antécédent (FHIR Condition). */
export type Condition = {
  __typename?: 'Condition';
  /** Vrai si la pathologie fait l'objet d'une APCI accordée. */
  apci: Scalars['Boolean']['output'];
  /** Code APCI (1 à 24) le cas échéant. */
  apciCode?: Maybe<Scalars['Int']['output']>;
  /** Code CIM-10, ex. `I50.9`. */
  icd10Code: Scalars['String']['output'];
  label: Scalars['String']['output'];
};

/** Modalité de consultation. */
export type ConsultationMode =
  | 'IN_PERSON'
  | 'TELECONSULTATION';

/** Couverture CNAM du patient (FHIR Coverage / CoverageEligibilityResponse). */
export type Coverage = {
  __typename?: 'Coverage';
  activeApci: Array<ApciDecision>;
  /** Absent pour la filière publique. */
  ceiling?: Maybe<CoverageCeiling>;
  checkedAt: Scalars['DateTime']['output'];
  /** Motif de fermeture des droits (statut CLOSED). */
  closureReason?: Maybe<ClosureReason>;
  fiscalYear?: Maybe<Scalars['Int']['output']>;
  pathway?: Maybe<CarePathway>;
  status: CoverageStatus;
};

/**
 * Plafond annuel CNAM des soins ambulatoires. Montants en millimes de type `Int` (32 bits signés, soit au plus
 * 2 147 483,647 TND) : ce sont des valeurs par assuré, bornées par le barème (1 350 TND + majorations).
 */
export type CoverageCeiling = {
  __typename?: 'CoverageCeiling';
  ceilingMillimes: Scalars['Int']['output'];
  consumedMillimes: Scalars['Int']['output'];
  remainingMillimes: Scalars['Int']['output'];
};

/** Résultat de la vérification de couverture CNAM. */
export type CoverageStatus =
  /** Droits fermés ou carte de soins expirée : l'urgence est poursuivie, facturation « à régulariser ». */
  | 'CLOSED'
  /** Droits ouverts. */
  | 'COVERED'
  /** Assuré inconnu, ou CNAM injoignable après épuisement des tentatives : l'urgence est poursuivie. */
  | 'UNKNOWN';

/** Capteur IoT apparié (FHIR Device). */
export type Device = {
  __typename?: 'Device';
  capabilities: Array<VitalType>;
  firmwareVersion?: Maybe<Scalars['String']['output']>;
  /** Identifiant, ex. `NBD-DEV-0001`. */
  id: Scalars['ID']['output'];
  /** Dernière réception de données. */
  lastSeenAt?: Maybe<Scalars['DateTime']['output']>;
  model: Scalars['String']['output'];
  online: Scalars['Boolean']['output'];
};

/** Codes d'erreur renvoyés dans `errors[].extensions.code`. */
export type ErrorCode =
  /** Argument invalide. */
  | 'BAD_USER_INPUT'
  /** L'opération n'est pas permise dans l'état courant (ex. intervention déjà clôturée). */
  | 'CONFLICT'
  /** Rôle insuffisant pour l'opération ou le champ. */
  | 'FORBIDDEN'
  /** Erreur interne. */
  | 'INTERNAL_SERVER_ERROR'
  /** Ressource introuvable. */
  | 'NOT_FOUND'
  /** Document non persisté refusé (en production, seuls les documents persistés sont acceptés). */
  | 'PERSISTED_QUERY_NOT_FOUND'
  /** Requête trop profonde ou trop coûteuse. */
  | 'QUERY_TOO_COMPLEX'
  /** Jeton absent, expiré ou invalide. */
  | 'UNAUTHENTICATED'
  /** Un service amont (portail, télémétrie, médiation CNAM) est indisponible ; données partielles possibles. */
  | 'UPSTREAM_UNAVAILABLE';

/** Intervention d'urgence orchestrée (saga Temporal `EmergencyCareWorkflow`). */
export type Intervention = {
  __typename?: 'Intervention';
  acknowledgedAt?: Maybe<Scalars['DateTime']['output']>;
  acknowledgedBy?: Maybe<Scalars['String']['output']>;
  acknowledgementNote?: Maybe<Scalars['String']['output']>;
  alert?: Maybe<Alert>;
  alertId: Scalars['ID']['output'];
  /** Envoi d'ambulance associé (identifiant du portail). */
  ambulanceDispatchId?: Maybe<Scalars['ID']['output']>;
  /** Rendez-vous d'urgence associé (identifiant du portail). */
  appointmentId?: Maybe<Scalars['ID']['output']>;
  billingStatus?: Maybe<BillingStatus>;
  /** Numéro de la feuille de soins certifiée, ex. `BS-2026-000101`. */
  careSheetNumber?: Maybe<Scalars['String']['output']>;
  completedAt?: Maybe<Scalars['DateTime']['output']>;
  coverageStatus?: Maybe<CoverageStatus>;
  /** Étape active — à surligner sur le diagramme BPMN. */
  currentStep: InterventionStep;
  escalated: Scalars['Boolean']['output'];
  falseAlarmReason?: Maybe<Scalars['String']['output']>;
  /** Identifiant de l'intervention (égal à l'identifiant de l'alerte déclenchante en v1). */
  id: Scalars['ID']['output'];
  patient: Patient;
  routingDecision?: Maybe<RoutingDecision>;
  sheet?: Maybe<InterventionSheet>;
  startedAt: Scalars['DateTime']['output'];
  status: InterventionStatus;
  /** Historique des étapes, dans l'ordre d'exécution. */
  steps: Array<InterventionStepState>;
};

/** Fiche d'intervention d'urgence — aide à la décision, validée par le médecin (jamais décisionnelle seule). */
export type InterventionSheet = {
  __typename?: 'InterventionSheet';
  allergies: Array<Scalars['String']['output']>;
  currentTreatments: Array<Scalars['String']['output']>;
  /** Constats, chacun rattaché à sa donnée source. */
  findings: Array<SheetFinding>;
  generatedAt: Scalars['DateTime']['output'];
  /** Modèle de langage utilisé (source LLM). */
  model?: Maybe<Scalars['String']['output']>;
  publishedAt: Scalars['DateTime']['output'];
  recommendations: Array<Scalars['String']['output']>;
  source: BriefingSource;
  /** Synthèse en français. */
  summary: Scalars['String']['output'];
};

/** Contenu de la fiche d'intervention. */
export type InterventionSheetInput = {
  allergies: Array<Scalars['String']['input']>;
  currentTreatments: Array<Scalars['String']['input']>;
  findings: Array<SheetFindingInput>;
  generatedAt: Scalars['DateTime']['input'];
  model?: InputMaybe<Scalars['String']['input']>;
  recommendations: Array<Scalars['String']['input']>;
  source: BriefingSource;
  summary: Scalars['String']['input'];
};

/** État global d'une intervention. */
export type InterventionStatus =
  /** En attente de l'acquittement d'un médecin. */
  | 'AWAITING_ACK'
  /** Terminée (feuille de soins émise). */
  | 'COMPLETED'
  /** Escaladée à un second médecin faute d'acquittement dans le délai. */
  | 'ESCALATED'
  /** Échec technique définitif. */
  | 'FAILED'
  /** Close comme fausse alerte (compensations exécutées). */
  | 'FALSE_ALARM'
  /** Étapes automatiques en cours. */
  | 'IN_PROGRESS';

/**
 * Étapes du processus « prise en charge d'une urgence à domicile ». Liste canonique définie une seule fois dans
 * `contracts/jsonschema/common.schema.json#/definitions/InterventionStep` ; ces valeurs sont aussi les identifiants
 * des éléments du diagramme BPMN (`emergency-care.bpmn`) et la valeur du champ `step` de l'événement
 * `intervention.step.changed`.
 */
export type InterventionStep =
  /** Fiche d'intervention enrichie par IA (ou repli déterministe). */
  | 'AI_BRIEFING'
  /** Envoi d'une ambulance (risque élevé, chute avec immobilité). */
  | 'AMBULANCE_DISPATCH'
  /** Attente de l'acquittement médical (minuterie d'escalade active). */
  | 'AWAITING_ACK'
  /** Feuille de soins certifiée émise par la CNAM. */
  | 'CARE_SHEET_ISSUED'
  /** Compensations en cours (annulation ambulance / libération du créneau). */
  | 'COMPENSATING'
  /** Processus terminé. */
  | 'COMPLETED'
  /** Vérification des droits CNAM. */
  | 'COVERAGE_CHECK'
  /** Réservation d'une téléconsultation d'urgence (risque moyen). */
  | 'EMERGENCY_APPOINTMENT'
  /** Escalade : un second médecin est notifié. */
  | 'ESCALATED'
  /** Fausse alerte confirmée par le médecin. */
  | 'FALSE_ALARM'
  /** Lecture du dossier patient certifié (DPI) via la médiation CNAM. */
  | 'PATIENT_CONTEXT'
  /** Décision d'orientation par règles explicites. */
  | 'ROUTING_DECISION'
  /** Fiche publiée sur le tableau de bord. */
  | 'SHEET_PUBLISHED'
  /** Alerte reçue, workflow démarré. */
  | 'TRIGGERED';

/** État d'une étape du processus pour une intervention donnée. */
export type InterventionStepState = {
  __typename?: 'InterventionStepState';
  completedAt?: Maybe<Scalars['DateTime']['output']>;
  /** Précision lisible, ex. « Ambulance AMB-01 dépêchée, arrivée estimée 8 min ». */
  detail?: Maybe<Scalars['String']['output']>;
  startedAt?: Maybe<Scalars['DateTime']['output']>;
  status: StepStatus;
  step: InterventionStep;
};

export type MarkFalseAlarmPayload = {
  __typename?: 'MarkFalseAlarmPayload';
  intervention: Intervention;
};

/** Ligne de traitement en cours (FHIR MedicationRequest). */
export type MedicationLine = {
  __typename?: 'MedicationLine';
  atcCode?: Maybe<Scalars['String']['output']>;
  brandName: Scalars['String']['output'];
  category: MedicineCategory;
  /** CODE_PCT (fictif dans le jeu de données). */
  codePct: Scalars['String']['output'];
  /** Dénomination commune internationale. */
  dci: Scalars['String']['output'];
  dosage: Scalars['String']['output'];
  prescribedAt: Scalars['DateTime']['output'];
  /** Nom du prescripteur. */
  prescriber?: Maybe<Scalars['String']['output']>;
};

/** Classe CNAM d'un médicament : V vital (100 %), E essentiel (85 %), I intermédiaire (40 %), NOT_REIMBURSABLE hors régime de base. */
export type MedicineCategory =
  | 'E'
  | 'I'
  | 'NOT_REIMBURSABLE'
  | 'V';

export type Mutation = {
  __typename?: 'Mutation';
  /**
   * Acquittement médical d'une intervention. Émet la commande `intervention.acknowledge` (Kafka) qui signale le
   * workflow. Erreur CONFLICT si l'intervention est déjà close.
   */
  acknowledgeIntervention: AcknowledgeInterventionPayload;
  /**
   * Déclare une fausse alerte. Émet la commande `intervention.false-alarm` ; l'orchestrateur exécute les
   * compensations (annulation de l'ambulance, libération du créneau).
   */
  markFalseAlarm: MarkFalseAlarmPayload;
  /**
   * Publie la fiche d'intervention (étape SHEET_PUBLISHED). Réservé au compte de service de l'orchestrateur
   * (`svc-orchestrator`). Idempotent sur `interventionId` : une republication remplace la fiche.
   */
  publishInterventionSheet: PublishInterventionSheetPayload;
};


export type MutationAcknowledgeInterventionArgs = {
  id: Scalars['ID']['input'];
  note?: InputMaybe<Scalars['String']['input']>;
};


export type MutationMarkFalseAlarmArgs = {
  id: Scalars['ID']['input'];
  reason: Scalars['String']['input'];
};


export type MutationPublishInterventionSheetArgs = {
  input: PublishInterventionSheetInput;
};

/** Score NEWS2 et sa décomposition (FHIR RiskAssessment). */
export type News2Assessment = {
  __typename?: 'News2Assessment';
  /** Faux si certains paramètres manquaient (score partiel, non décisionnel). */
  complete: Scalars['Boolean']['output'];
  components: Array<News2Component>;
  computedAt: Scalars['DateTime']['output'];
  /** Fréquence minimale de surveillance recommandée (RCP), ex. « continue », « toutes les heures ». */
  monitoringFrequency: Scalars['String']['output'];
  /** Paramètre isolé à 3 points (« score rouge »), le cas échéant. */
  redParameter?: Maybe<News2Parameter>;
  risk: RiskLevel;
  spo2Scale: Spo2Scale;
  /** Score total : 0 à 20. */
  total: Scalars['Int']['output'];
};

/** Contribution d'un paramètre au score NEWS2. */
export type News2Component = {
  __typename?: 'News2Component';
  parameter: News2Parameter;
  /** Points : 0 à 3. */
  points: Scalars['Int']['output'];
  value: Scalars['Float']['output'];
};

/** Paramètre entrant dans le score NEWS2. */
export type News2Parameter =
  | 'CONSCIOUSNESS'
  | 'PULSE'
  | 'RESPIRATORY_RATE'
  | 'SPO2'
  | 'SUPPLEMENTAL_OXYGEN'
  | 'SYSTOLIC_BP'
  | 'TEMPERATURE';

/** Informations de pagination (Relay Cursor Connections). */
export type PageInfo = {
  __typename?: 'PageInfo';
  endCursor?: Maybe<Scalars['String']['output']>;
  hasNextPage: Scalars['Boolean']['output'];
  hasPreviousPage: Scalars['Boolean']['output'];
  startCursor?: Maybe<Scalars['String']['output']>;
};

/** Vue 360° d'un patient, résolue en une seule requête. */
export type Patient = {
  __typename?: 'Patient';
  /** Âge en années révolues. */
  age: Scalars['Int']['output'];
  /**
   * Pré-alertes IA récentes (détection d'anomalies en flux), de la plus récente à la plus ancienne. Signal faible
   * affiché à titre indicatif, jamais décisionnel. `first` est limité à 50.
   */
  aiAnomalies: Array<AiAnomaly>;
  /** Alertes récentes, de la plus récente à la plus ancienne. */
  alerts: Array<Alert>;
  birthDate: Scalars['Date']['output'];
  /** Identifiant unique CNAM (donnée sensible, masquée pour les infirmiers). */
  cnamIdentifier?: Maybe<Scalars['String']['output']>;
  /** Pathologies suivies (CIM-10), avec indication d'APCI. */
  conditions: Array<Condition>;
  /** Couverture CNAM (source : médiation CNAM) ; `null` si le service amont est indisponible. */
  coverage?: Maybe<Coverage>;
  /** Traitement en cours (lignes des ordonnances actives). */
  currentTreatment: Array<MedicationLine>;
  /** Capteurs appariés au patient. */
  devices: Array<Device>;
  familyName: Scalars['String']['output'];
  /** Prénom et nom. */
  fullName: Scalars['String']['output'];
  givenName: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  /** Interventions d'urgence du patient. */
  interventions: Array<Intervention>;
  /** Dernière valeur connue de chaque constante. */
  latestVitals: Array<VitalObservation>;
  /** Score NEWS2 courant ; `null` si aucune mesure récente. */
  news2?: Maybe<News2Assessment>;
  /** Niveau de risque courant (bande NEWS2) ; `null` si inconnu. */
  riskLevel?: Maybe<RiskLevel>;
  service: ClinicalService;
  sex: Sex;
  /** Échelle SpO2 NEWS2 applicable au patient. */
  spo2Scale: Spo2Scale;
  /** Prochains rendez-vous. */
  upcomingAppointments: Array<Appointment>;
};


/** Vue 360° d'un patient, résolue en une seule requête. */
export type PatientAiAnomaliesArgs = {
  first?: InputMaybe<Scalars['Int']['input']>;
};


/** Vue 360° d'un patient, résolue en une seule requête. */
export type PatientAlertsArgs = {
  first?: InputMaybe<Scalars['Int']['input']>;
  status?: InputMaybe<AlertStatus>;
};


/** Vue 360° d'un patient, résolue en une seule requête. */
export type PatientInterventionsArgs = {
  status?: InputMaybe<InterventionStatus>;
};


/** Vue 360° d'un patient, résolue en une seule requête. */
export type PatientUpcomingAppointmentsArgs = {
  first?: InputMaybe<Scalars['Int']['input']>;
};

/** Connexion paginée de patients (Relay Cursor Connections). */
export type PatientConnection = {
  __typename?: 'PatientConnection';
  edges: Array<PatientEdge>;
  pageInfo: PageInfo;
  /** Nombre total de patients correspondant au filtre. */
  totalCount: Scalars['Int']['output'];
};

/** Arête de la connexion `patients`. */
export type PatientEdge = {
  __typename?: 'PatientEdge';
  cursor: Scalars['String']['output'];
  node: Patient;
};

/** Filtre dynamique de la liste des patients ; les critères se cumulent (ET). */
export type PatientFilter = {
  /** Recherche dans les pathologies : code CIM-10 (préfixe) ou libellé. */
  pathology?: InputMaybe<Scalars['String']['input']>;
  riskLevel?: InputMaybe<RiskLevel>;
  /** Recherche plein texte sur le nom et le prénom. */
  search?: InputMaybe<Scalars['String']['input']>;
  service?: InputMaybe<ClinicalService>;
};

/** Publication d'une fiche d'intervention par l'orchestrateur. */
export type PublishInterventionSheetInput = {
  alertId: Scalars['ID']['input'];
  ambulanceDispatchId?: InputMaybe<Scalars['ID']['input']>;
  appointmentId?: InputMaybe<Scalars['ID']['input']>;
  coverageStatus: CoverageStatus;
  interventionId: Scalars['ID']['input'];
  patientId: Scalars['ID']['input'];
  routingDecision: RoutingDecision;
  sheet: InterventionSheetInput;
};

export type PublishInterventionSheetPayload = {
  __typename?: 'PublishInterventionSheetPayload';
  intervention: Intervention;
};

export type Query = {
  __typename?: 'Query';
  /** Historique de soins d'un patient agrégé à la demande par jour, semaine ou mois. Par défaut : les 12 derniers mois. */
  careHistory: Array<CareHistoryBucket>;
  /** Une intervention et l'étape courante de son processus ; `null` si inconnue. */
  intervention?: Maybe<Intervention>;
  /** Interventions d'urgence, des plus récentes aux plus anciennes, filtrables par état. */
  interventions: Array<Intervention>;
  /** Vue 360° d'un patient en une seule requête ; `null` si inconnu. */
  patient?: Maybe<Patient>;
  /**
   * Liste filtrée et paginée des patients (Relay Cursor Connections) : `first` éléments après le curseur `after`.
   * `first` est limité à 100.
   */
  patients: PatientConnection;
};


export type QueryCareHistoryArgs = {
  from?: InputMaybe<Scalars['Date']['input']>;
  groupBy: CareHistoryGranularity;
  patientId: Scalars['ID']['input'];
  to?: InputMaybe<Scalars['Date']['input']>;
};


export type QueryInterventionArgs = {
  id: Scalars['ID']['input'];
};


export type QueryInterventionsArgs = {
  status?: InputMaybe<InterventionStatus>;
};


export type QueryPatientArgs = {
  id: Scalars['ID']['input'];
};


export type QueryPatientsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<PatientFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
};

/**
 * Risque clinique NEWS2 (Royal College of Physicians, 2017) : LOW = score 0–4 ; LOW_MEDIUM = un paramètre isolé à
 * 3 points ; MEDIUM = score 5–6 ; HIGH = score ≥ 7.
 */
export type RiskLevel =
  | 'HIGH'
  | 'LOW'
  | 'LOW_MEDIUM'
  | 'MEDIUM';

/** Rôles applicatifs (rôles du realm Keycloak `nabd`). */
export type Role =
  /** Administrateur de la plateforme (rôle Keycloak `admin`). */
  | 'ADMIN'
  /** Infirmier ou infirmière (rôle Keycloak `infirmier`). */
  | 'INFIRMIER'
  /** Médecin (rôle Keycloak `medecin`). */
  | 'MEDECIN'
  /** Compte de service (rôle Keycloak `service`), ex. `svc-orchestrator`. */
  | 'SERVICE';

/** Orientation décidée par l'orchestrateur. */
export type RoutingDecision =
  | 'AMBULANCE'
  | 'EMERGENCY_APPOINTMENT';

/** Sexe administratif. */
export type Sex =
  | 'FEMALE'
  | 'MALE';

/** Affirmation de la fiche d'intervention, rattachée à sa donnée source (traçabilité). */
export type SheetFinding = {
  __typename?: 'SheetFinding';
  /** Référence de la donnée source, ex. `vitals.SPO2`, `record.allergies[0]`, `coverage.status`. */
  sourceRef: Scalars['String']['output'];
  statement: Scalars['String']['output'];
};

/** Affirmation rattachée à sa donnée source. */
export type SheetFindingInput = {
  sourceRef: Scalars['String']['input'];
  statement: Scalars['String']['input'];
};

/** Échelle SpO2 du NEWS2 : SCALE_1 (cas général) ou SCALE_2 (insuffisance respiratoire hypercapnique, ex. BPCO). */
export type Spo2Scale =
  | 'SCALE_1'
  | 'SCALE_2';

/** État d'avancement d'une étape. */
export type StepStatus =
  | 'COMPENSATED'
  | 'COMPLETED'
  | 'FAILED'
  | 'PENDING'
  | 'SKIPPED'
  | 'STARTED';

export type Subscription = {
  __typename?: 'Subscription';
  /** Alertes levées en temps réel ; toutes, ou celles d'un patient. */
  alertRaised: Alert;
  /** Pré-alertes IA (non décisionnelles) en temps réel ; toutes, ou celles d'un patient. */
  anomalyDetected: AiAnomaly;
  /** Changements d'une intervention (étape, statut, fiche) ; toutes, ou une seule. */
  interventionUpdated: Intervention;
  /** Constantes d'un patient en temps réel. */
  vitalsUpdated: VitalsUpdate;
};


export type SubscriptionAlertRaisedArgs = {
  patientId?: InputMaybe<Scalars['ID']['input']>;
};


export type SubscriptionAnomalyDetectedArgs = {
  patientId?: InputMaybe<Scalars['ID']['input']>;
};


export type SubscriptionInterventionUpdatedArgs = {
  id?: InputMaybe<Scalars['ID']['input']>;
};


export type SubscriptionVitalsUpdatedArgs = {
  patientId: Scalars['ID']['input'];
};

/** Mesure d'une constante vitale (FHIR Observation, profil vital-signs). */
export type VitalObservation = {
  __typename?: 'VitalObservation';
  /** Capteur d'origine, ex. `NBD-DEV-0001`. */
  deviceId?: Maybe<Scalars['String']['output']>;
  effectiveAt: Scalars['DateTime']['output'];
  /** Code LOINC, ex. `8867-4`. */
  loincCode: Scalars['String']['output'];
  /** Points NEWS2 attribués à cette mesure (0 à 3), si le paramètre entre dans le score. */
  news2Points?: Maybe<Scalars['Int']['output']>;
  type: VitalType;
  /** Unité UCUM : `/min`, `%`, `mm[Hg]`, `Cel`, `mg/dL`. */
  unit: Scalars['String']['output'];
  value: Scalars['Float']['output'];
};

/** Nature d'une constante vitale (codes LOINC : voir `VitalObservation.loincCode`). */
export type VitalType =
  /** Glycémie capillaire — LOINC 41653-7, mg/dL. */
  | 'BLOOD_GLUCOSE'
  /** Pression artérielle diastolique — LOINC 8462-4, mm[Hg]. */
  | 'DIASTOLIC_BP'
  /** Fréquence cardiaque — LOINC 8867-4, /min. */
  | 'HEART_RATE'
  /** Fréquence respiratoire — LOINC 9279-1, /min. */
  | 'RESPIRATORY_RATE'
  /** Saturation en oxygène — LOINC 59408-5, %. */
  | 'SPO2'
  /** Pression artérielle systolique — LOINC 8480-6, mm[Hg]. */
  | 'SYSTOLIC_BP'
  /** Température corporelle — LOINC 8310-5, Cel. */
  | 'TEMPERATURE';

/** Mise à jour des constantes d'un patient (abonnement). */
export type VitalsUpdate = {
  __typename?: 'VitalsUpdate';
  news2?: Maybe<News2Assessment>;
  observations: Array<VitalObservation>;
  patientId: Scalars['ID']['output'];
};



export type ResolverTypeWrapper<T> = Promise<T> | T;


export type ResolverWithResolve<TResult, TParent, TContext, TArgs> = {
  resolve: ResolverFn<TResult, TParent, TContext, TArgs>;
};
export type Resolver<TResult, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> = ResolverFn<TResult, TParent, TContext, TArgs> | ResolverWithResolve<TResult, TParent, TContext, TArgs>;

export type ResolverFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => Promise<TResult> | TResult;

export type SubscriptionSubscribeFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => AsyncIterable<TResult> | Promise<AsyncIterable<TResult>>;

export type SubscriptionResolveFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => TResult | Promise<TResult>;

export interface SubscriptionSubscriberObject<TResult, TKey extends string, TParent, TContext, TArgs> {
  subscribe: SubscriptionSubscribeFn<{ [key in TKey]: TResult }, TParent, TContext, TArgs>;
  resolve?: SubscriptionResolveFn<TResult, { [key in TKey]: TResult }, TContext, TArgs>;
}

export interface SubscriptionResolverObject<TResult, TParent, TContext, TArgs> {
  subscribe: SubscriptionSubscribeFn<any, TParent, TContext, TArgs>;
  resolve: SubscriptionResolveFn<TResult, any, TContext, TArgs>;
}

export type SubscriptionObject<TResult, TKey extends string, TParent, TContext, TArgs> =
  | SubscriptionSubscriberObject<TResult, TKey, TParent, TContext, TArgs>
  | SubscriptionResolverObject<TResult, TParent, TContext, TArgs>;

export type SubscriptionResolver<TResult, TKey extends string, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> =
  | ((...args: any[]) => SubscriptionObject<TResult, TKey, TParent, TContext, TArgs>)
  | SubscriptionObject<TResult, TKey, TParent, TContext, TArgs>;

export type TypeResolveFn<TTypes, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>> = (
  parent: TParent,
  context: TContext,
  info: GraphQLResolveInfo
) => Maybe<TTypes> | Promise<Maybe<TTypes>>;

export type IsTypeOfResolverFn<T = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>> = (obj: T, context: TContext, info: GraphQLResolveInfo) => boolean | Promise<boolean>;

export type NextResolverFn<T> = () => Promise<T>;

export type DirectiveResolverFn<TResult = Record<PropertyKey, never>, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> = (
  next: NextResolverFn<TResult>,
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => TResult | Promise<TResult>;





/** Mapping between all available schema types and the resolvers types */
export type ResolversTypes = {
  AcknowledgeInterventionPayload: ResolverTypeWrapper<Omit<AcknowledgeInterventionPayload, 'intervention'> & { intervention: ResolversTypes['Intervention'] }>;
  AiAnomaly: ResolverTypeWrapper<AnomalyRecord>;
  Alert: ResolverTypeWrapper<AlertRecord>;
  AlertStatus: AlertStatus;
  AlertType: AlertType;
  AnomalySeverity: AnomalySeverity;
  ApciDecision: ResolverTypeWrapper<ApciDecision>;
  Appointment: ResolverTypeWrapper<Appointment>;
  AppointmentStatus: AppointmentStatus;
  AppointmentType: AppointmentType;
  BillingStatus: BillingStatus;
  Boolean: ResolverTypeWrapper<Scalars['Boolean']['output']>;
  BriefingSource: BriefingSource;
  CareHistoryBucket: ResolverTypeWrapper<CareHistoryBucketRecord>;
  CareHistoryGranularity: CareHistoryGranularity;
  CarePathway: CarePathway;
  ClinicalService: ClinicalService;
  ClosureReason: ClosureReason;
  Condition: ResolverTypeWrapper<Condition>;
  ConsultationMode: ConsultationMode;
  Coverage: ResolverTypeWrapper<CoverageView>;
  CoverageCeiling: ResolverTypeWrapper<CoverageCeiling>;
  CoverageStatus: CoverageStatus;
  Date: ResolverTypeWrapper<Scalars['Date']['output']>;
  DateTime: ResolverTypeWrapper<Scalars['DateTime']['output']>;
  Device: ResolverTypeWrapper<DeviceView>;
  ErrorCode: ErrorCode;
  Float: ResolverTypeWrapper<Scalars['Float']['output']>;
  ID: ResolverTypeWrapper<Scalars['ID']['output']>;
  Int: ResolverTypeWrapper<Scalars['Int']['output']>;
  Intervention: ResolverTypeWrapper<InterventionRecord>;
  InterventionSheet: ResolverTypeWrapper<SheetRecord>;
  InterventionSheetInput: InterventionSheetInput;
  InterventionStatus: InterventionStatus;
  InterventionStep: InterventionStep;
  InterventionStepState: ResolverTypeWrapper<StepStateRecord>;
  MarkFalseAlarmPayload: ResolverTypeWrapper<Omit<MarkFalseAlarmPayload, 'intervention'> & { intervention: ResolversTypes['Intervention'] }>;
  MedicationLine: ResolverTypeWrapper<MedicationLine>;
  MedicineCategory: MedicineCategory;
  Millimes: ResolverTypeWrapper<Scalars['Millimes']['output']>;
  Mutation: ResolverTypeWrapper<Record<PropertyKey, never>>;
  News2Assessment: ResolverTypeWrapper<News2Record>;
  News2Component: ResolverTypeWrapper<News2Component>;
  News2Parameter: News2Parameter;
  PageInfo: ResolverTypeWrapper<PageInfo>;
  Patient: ResolverTypeWrapper<PatientRecord>;
  PatientConnection: ResolverTypeWrapper<PatientConnectionView>;
  PatientEdge: ResolverTypeWrapper<PatientEdgeView>;
  PatientFilter: PatientFilter;
  PublishInterventionSheetInput: PublishInterventionSheetInput;
  PublishInterventionSheetPayload: ResolverTypeWrapper<Omit<PublishInterventionSheetPayload, 'intervention'> & { intervention: ResolversTypes['Intervention'] }>;
  Query: ResolverTypeWrapper<Record<PropertyKey, never>>;
  RiskLevel: RiskLevel;
  Role: Role;
  RoutingDecision: RoutingDecision;
  Sex: Sex;
  SheetFinding: ResolverTypeWrapper<SheetFinding>;
  SheetFindingInput: SheetFindingInput;
  Spo2Scale: Spo2Scale;
  StepStatus: StepStatus;
  String: ResolverTypeWrapper<Scalars['String']['output']>;
  Subscription: ResolverTypeWrapper<Record<PropertyKey, never>>;
  VitalObservation: ResolverTypeWrapper<VitalObservationRecord>;
  VitalType: VitalType;
  VitalsUpdate: ResolverTypeWrapper<VitalsUpdateEvent>;
};

/** Mapping between all available schema types and the resolvers parents */
export type ResolversParentTypes = {
  AcknowledgeInterventionPayload: Omit<AcknowledgeInterventionPayload, 'intervention'> & { intervention: ResolversParentTypes['Intervention'] };
  AiAnomaly: AnomalyRecord;
  Alert: AlertRecord;
  ApciDecision: ApciDecision;
  Appointment: Appointment;
  Boolean: Scalars['Boolean']['output'];
  CareHistoryBucket: CareHistoryBucketRecord;
  Condition: Condition;
  Coverage: CoverageView;
  CoverageCeiling: CoverageCeiling;
  Date: Scalars['Date']['output'];
  DateTime: Scalars['DateTime']['output'];
  Device: DeviceView;
  Float: Scalars['Float']['output'];
  ID: Scalars['ID']['output'];
  Int: Scalars['Int']['output'];
  Intervention: InterventionRecord;
  InterventionSheet: SheetRecord;
  InterventionSheetInput: InterventionSheetInput;
  InterventionStepState: StepStateRecord;
  MarkFalseAlarmPayload: Omit<MarkFalseAlarmPayload, 'intervention'> & { intervention: ResolversParentTypes['Intervention'] };
  MedicationLine: MedicationLine;
  Millimes: Scalars['Millimes']['output'];
  Mutation: Record<PropertyKey, never>;
  News2Assessment: News2Record;
  News2Component: News2Component;
  PageInfo: PageInfo;
  Patient: PatientRecord;
  PatientConnection: PatientConnectionView;
  PatientEdge: PatientEdgeView;
  PatientFilter: PatientFilter;
  PublishInterventionSheetInput: PublishInterventionSheetInput;
  PublishInterventionSheetPayload: Omit<PublishInterventionSheetPayload, 'intervention'> & { intervention: ResolversParentTypes['Intervention'] };
  Query: Record<PropertyKey, never>;
  SheetFinding: SheetFinding;
  SheetFindingInput: SheetFindingInput;
  String: Scalars['String']['output'];
  Subscription: Record<PropertyKey, never>;
  VitalObservation: VitalObservationRecord;
  VitalsUpdate: VitalsUpdateEvent;
};

export type AuthDirectiveArgs = {
  roles: Array<Role>;
};

export type AuthDirectiveResolver<Result, Parent, ContextType = GraphQLContext, Args = AuthDirectiveArgs> = DirectiveResolverFn<Result, Parent, ContextType, Args>;

export type AcknowledgeInterventionPayloadResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['AcknowledgeInterventionPayload'] = ResolversParentTypes['AcknowledgeInterventionPayload']> = {
  intervention?: Resolver<ResolversTypes['Intervention'], ParentType, ContextType>;
};

export type AiAnomalyResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['AiAnomaly'] = ResolversParentTypes['AiAnomaly']> = {
  decisional?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  detectedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  detector?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  deviceId?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  explanation?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  patientId?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  score?: Resolver<ResolversTypes['Float'], ParentType, ContextType>;
  severity?: Resolver<ResolversTypes['AnomalySeverity'], ParentType, ContextType>;
  vitalTypes?: Resolver<Array<ResolversTypes['VitalType']>, ParentType, ContextType>;
  windowEnd?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  windowStart?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
};

export type AlertResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Alert'] = ResolversParentTypes['Alert']> = {
  acknowledgedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  acknowledgedBy?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  evidence?: Resolver<Array<ResolversTypes['VitalObservation']>, ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  intervention?: Resolver<Maybe<ResolversTypes['Intervention']>, ParentType, ContextType>;
  message?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  news2?: Resolver<Maybe<ResolversTypes['News2Assessment']>, ParentType, ContextType>;
  patient?: Resolver<ResolversTypes['Patient'], ParentType, ContextType>;
  patientId?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  raisedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  risk?: Resolver<ResolversTypes['RiskLevel'], ParentType, ContextType>;
  status?: Resolver<ResolversTypes['AlertStatus'], ParentType, ContextType>;
  type?: Resolver<ResolversTypes['AlertType'], ParentType, ContextType>;
};

export type ApciDecisionResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['ApciDecision'] = ResolversParentTypes['ApciDecision']> = {
  apciCode?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  decisionNumber?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  durationMonths?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  icd10Code?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  label?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  startDate?: Resolver<ResolversTypes['Date'], ParentType, ContextType>;
};

export type AppointmentResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Appointment'] = ResolversParentTypes['Appointment']> = {
  end?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  mode?: Resolver<ResolversTypes['ConsultationMode'], ParentType, ContextType>;
  practitioner?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  reason?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  start?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  status?: Resolver<ResolversTypes['AppointmentStatus'], ParentType, ContextType>;
  type?: Resolver<ResolversTypes['AppointmentType'], ParentType, ContextType>;
};

export type CareHistoryBucketResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['CareHistoryBucket'] = ResolversParentTypes['CareHistoryBucket']> = {
  alerts?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  appointments?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  averageNews2?: Resolver<Maybe<ResolversTypes['Float']>, ParentType, ContextType>;
  careSheets?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  cnamShareMillimes?: Resolver<ResolversTypes['Millimes'], ParentType, ContextType>;
  interventions?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  maxNews2?: Resolver<Maybe<ResolversTypes['Int']>, ParentType, ContextType>;
  periodEnd?: Resolver<ResolversTypes['Date'], ParentType, ContextType>;
  periodStart?: Resolver<ResolversTypes['Date'], ParentType, ContextType>;
  totalMillimes?: Resolver<ResolversTypes['Millimes'], ParentType, ContextType>;
};

export type ConditionResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Condition'] = ResolversParentTypes['Condition']> = {
  apci?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  apciCode?: Resolver<Maybe<ResolversTypes['Int']>, ParentType, ContextType>;
  icd10Code?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  label?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type CoverageResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Coverage'] = ResolversParentTypes['Coverage']> = {
  activeApci?: Resolver<Array<ResolversTypes['ApciDecision']>, ParentType, ContextType>;
  ceiling?: Resolver<Maybe<ResolversTypes['CoverageCeiling']>, ParentType, ContextType>;
  checkedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  closureReason?: Resolver<Maybe<ResolversTypes['ClosureReason']>, ParentType, ContextType>;
  fiscalYear?: Resolver<Maybe<ResolversTypes['Int']>, ParentType, ContextType>;
  pathway?: Resolver<Maybe<ResolversTypes['CarePathway']>, ParentType, ContextType>;
  status?: Resolver<ResolversTypes['CoverageStatus'], ParentType, ContextType>;
};

export type CoverageCeilingResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['CoverageCeiling'] = ResolversParentTypes['CoverageCeiling']> = {
  ceilingMillimes?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  consumedMillimes?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  remainingMillimes?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export interface DateScalarConfig extends GraphQLScalarTypeConfig<ResolversTypes['Date'], any> {
  name: 'Date';
}

export interface DateTimeScalarConfig extends GraphQLScalarTypeConfig<ResolversTypes['DateTime'], any> {
  name: 'DateTime';
}

export type DeviceResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Device'] = ResolversParentTypes['Device']> = {
  capabilities?: Resolver<Array<ResolversTypes['VitalType']>, ParentType, ContextType>;
  firmwareVersion?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  lastSeenAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  model?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  online?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
};

export type InterventionResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Intervention'] = ResolversParentTypes['Intervention']> = {
  acknowledgedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  acknowledgedBy?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  acknowledgementNote?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  alert?: Resolver<Maybe<ResolversTypes['Alert']>, ParentType, ContextType>;
  alertId?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  ambulanceDispatchId?: Resolver<Maybe<ResolversTypes['ID']>, ParentType, ContextType>;
  appointmentId?: Resolver<Maybe<ResolversTypes['ID']>, ParentType, ContextType>;
  billingStatus?: Resolver<Maybe<ResolversTypes['BillingStatus']>, ParentType, ContextType>;
  careSheetNumber?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  completedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  coverageStatus?: Resolver<Maybe<ResolversTypes['CoverageStatus']>, ParentType, ContextType>;
  currentStep?: Resolver<ResolversTypes['InterventionStep'], ParentType, ContextType>;
  escalated?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  falseAlarmReason?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  patient?: Resolver<ResolversTypes['Patient'], ParentType, ContextType>;
  routingDecision?: Resolver<Maybe<ResolversTypes['RoutingDecision']>, ParentType, ContextType>;
  sheet?: Resolver<Maybe<ResolversTypes['InterventionSheet']>, ParentType, ContextType>;
  startedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  status?: Resolver<ResolversTypes['InterventionStatus'], ParentType, ContextType>;
  steps?: Resolver<Array<ResolversTypes['InterventionStepState']>, ParentType, ContextType>;
};

export type InterventionSheetResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['InterventionSheet'] = ResolversParentTypes['InterventionSheet']> = {
  allergies?: Resolver<Array<ResolversTypes['String']>, ParentType, ContextType>;
  currentTreatments?: Resolver<Array<ResolversTypes['String']>, ParentType, ContextType>;
  findings?: Resolver<Array<ResolversTypes['SheetFinding']>, ParentType, ContextType>;
  generatedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  model?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  publishedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  recommendations?: Resolver<Array<ResolversTypes['String']>, ParentType, ContextType>;
  source?: Resolver<ResolversTypes['BriefingSource'], ParentType, ContextType>;
  summary?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type InterventionStepStateResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['InterventionStepState'] = ResolversParentTypes['InterventionStepState']> = {
  completedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  detail?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  startedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  status?: Resolver<ResolversTypes['StepStatus'], ParentType, ContextType>;
  step?: Resolver<ResolversTypes['InterventionStep'], ParentType, ContextType>;
};

export type MarkFalseAlarmPayloadResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['MarkFalseAlarmPayload'] = ResolversParentTypes['MarkFalseAlarmPayload']> = {
  intervention?: Resolver<ResolversTypes['Intervention'], ParentType, ContextType>;
};

export type MedicationLineResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['MedicationLine'] = ResolversParentTypes['MedicationLine']> = {
  atcCode?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  brandName?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  category?: Resolver<ResolversTypes['MedicineCategory'], ParentType, ContextType>;
  codePct?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  dci?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  dosage?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  prescribedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  prescriber?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
};

export interface MillimesScalarConfig extends GraphQLScalarTypeConfig<ResolversTypes['Millimes'], any> {
  name: 'Millimes';
}

export type MutationResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Mutation'] = ResolversParentTypes['Mutation']> = {
  acknowledgeIntervention?: Resolver<ResolversTypes['AcknowledgeInterventionPayload'], ParentType, ContextType, RequireFields<MutationAcknowledgeInterventionArgs, 'id'>>;
  markFalseAlarm?: Resolver<ResolversTypes['MarkFalseAlarmPayload'], ParentType, ContextType, RequireFields<MutationMarkFalseAlarmArgs, 'id' | 'reason'>>;
  publishInterventionSheet?: Resolver<ResolversTypes['PublishInterventionSheetPayload'], ParentType, ContextType, RequireFields<MutationPublishInterventionSheetArgs, 'input'>>;
};

export type News2AssessmentResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['News2Assessment'] = ResolversParentTypes['News2Assessment']> = {
  complete?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  components?: Resolver<Array<ResolversTypes['News2Component']>, ParentType, ContextType>;
  computedAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  monitoringFrequency?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  redParameter?: Resolver<Maybe<ResolversTypes['News2Parameter']>, ParentType, ContextType>;
  risk?: Resolver<ResolversTypes['RiskLevel'], ParentType, ContextType>;
  spo2Scale?: Resolver<ResolversTypes['Spo2Scale'], ParentType, ContextType>;
  total?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export type News2ComponentResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['News2Component'] = ResolversParentTypes['News2Component']> = {
  parameter?: Resolver<ResolversTypes['News2Parameter'], ParentType, ContextType>;
  points?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  value?: Resolver<ResolversTypes['Float'], ParentType, ContextType>;
};

export type PageInfoResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['PageInfo'] = ResolversParentTypes['PageInfo']> = {
  endCursor?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  hasNextPage?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  hasPreviousPage?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  startCursor?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
};

export type PatientResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Patient'] = ResolversParentTypes['Patient']> = {
  age?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  aiAnomalies?: Resolver<Array<ResolversTypes['AiAnomaly']>, ParentType, ContextType, RequireFields<PatientAiAnomaliesArgs, 'first'>>;
  alerts?: Resolver<Array<ResolversTypes['Alert']>, ParentType, ContextType, RequireFields<PatientAlertsArgs, 'first'>>;
  birthDate?: Resolver<ResolversTypes['Date'], ParentType, ContextType>;
  cnamIdentifier?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  conditions?: Resolver<Array<ResolversTypes['Condition']>, ParentType, ContextType>;
  coverage?: Resolver<Maybe<ResolversTypes['Coverage']>, ParentType, ContextType>;
  currentTreatment?: Resolver<Array<ResolversTypes['MedicationLine']>, ParentType, ContextType>;
  devices?: Resolver<Array<ResolversTypes['Device']>, ParentType, ContextType>;
  familyName?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  fullName?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  givenName?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  interventions?: Resolver<Array<ResolversTypes['Intervention']>, ParentType, ContextType, Partial<PatientInterventionsArgs>>;
  latestVitals?: Resolver<Array<ResolversTypes['VitalObservation']>, ParentType, ContextType>;
  news2?: Resolver<Maybe<ResolversTypes['News2Assessment']>, ParentType, ContextType>;
  riskLevel?: Resolver<Maybe<ResolversTypes['RiskLevel']>, ParentType, ContextType>;
  service?: Resolver<ResolversTypes['ClinicalService'], ParentType, ContextType>;
  sex?: Resolver<ResolversTypes['Sex'], ParentType, ContextType>;
  spo2Scale?: Resolver<ResolversTypes['Spo2Scale'], ParentType, ContextType>;
  upcomingAppointments?: Resolver<Array<ResolversTypes['Appointment']>, ParentType, ContextType, RequireFields<PatientUpcomingAppointmentsArgs, 'first'>>;
};

export type PatientConnectionResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['PatientConnection'] = ResolversParentTypes['PatientConnection']> = {
  edges?: Resolver<Array<ResolversTypes['PatientEdge']>, ParentType, ContextType>;
  pageInfo?: Resolver<ResolversTypes['PageInfo'], ParentType, ContextType>;
  totalCount?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export type PatientEdgeResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['PatientEdge'] = ResolversParentTypes['PatientEdge']> = {
  cursor?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  node?: Resolver<ResolversTypes['Patient'], ParentType, ContextType>;
};

export type PublishInterventionSheetPayloadResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['PublishInterventionSheetPayload'] = ResolversParentTypes['PublishInterventionSheetPayload']> = {
  intervention?: Resolver<ResolversTypes['Intervention'], ParentType, ContextType>;
};

export type QueryResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Query'] = ResolversParentTypes['Query']> = {
  careHistory?: Resolver<Array<ResolversTypes['CareHistoryBucket']>, ParentType, ContextType, RequireFields<QueryCareHistoryArgs, 'groupBy' | 'patientId'>>;
  intervention?: Resolver<Maybe<ResolversTypes['Intervention']>, ParentType, ContextType, RequireFields<QueryInterventionArgs, 'id'>>;
  interventions?: Resolver<Array<ResolversTypes['Intervention']>, ParentType, ContextType, Partial<QueryInterventionsArgs>>;
  patient?: Resolver<Maybe<ResolversTypes['Patient']>, ParentType, ContextType, RequireFields<QueryPatientArgs, 'id'>>;
  patients?: Resolver<ResolversTypes['PatientConnection'], ParentType, ContextType, RequireFields<QueryPatientsArgs, 'first'>>;
};

export type SheetFindingResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['SheetFinding'] = ResolversParentTypes['SheetFinding']> = {
  sourceRef?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  statement?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type SubscriptionResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['Subscription'] = ResolversParentTypes['Subscription']> = {
  alertRaised?: SubscriptionResolver<ResolversTypes['Alert'], "alertRaised", ParentType, ContextType, Partial<SubscriptionAlertRaisedArgs>>;
  anomalyDetected?: SubscriptionResolver<ResolversTypes['AiAnomaly'], "anomalyDetected", ParentType, ContextType, Partial<SubscriptionAnomalyDetectedArgs>>;
  interventionUpdated?: SubscriptionResolver<ResolversTypes['Intervention'], "interventionUpdated", ParentType, ContextType, Partial<SubscriptionInterventionUpdatedArgs>>;
  vitalsUpdated?: SubscriptionResolver<ResolversTypes['VitalsUpdate'], "vitalsUpdated", ParentType, ContextType, RequireFields<SubscriptionVitalsUpdatedArgs, 'patientId'>>;
};

export type VitalObservationResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['VitalObservation'] = ResolversParentTypes['VitalObservation']> = {
  deviceId?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  effectiveAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  loincCode?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  news2Points?: Resolver<Maybe<ResolversTypes['Int']>, ParentType, ContextType>;
  type?: Resolver<ResolversTypes['VitalType'], ParentType, ContextType>;
  unit?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  value?: Resolver<ResolversTypes['Float'], ParentType, ContextType>;
};

export type VitalsUpdateResolvers<ContextType = GraphQLContext, ParentType extends ResolversParentTypes['VitalsUpdate'] = ResolversParentTypes['VitalsUpdate']> = {
  news2?: Resolver<Maybe<ResolversTypes['News2Assessment']>, ParentType, ContextType>;
  observations?: Resolver<Array<ResolversTypes['VitalObservation']>, ParentType, ContextType>;
  patientId?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
};

export type Resolvers<ContextType = GraphQLContext> = {
  AcknowledgeInterventionPayload?: AcknowledgeInterventionPayloadResolvers<ContextType>;
  AiAnomaly?: AiAnomalyResolvers<ContextType>;
  Alert?: AlertResolvers<ContextType>;
  ApciDecision?: ApciDecisionResolvers<ContextType>;
  Appointment?: AppointmentResolvers<ContextType>;
  CareHistoryBucket?: CareHistoryBucketResolvers<ContextType>;
  Condition?: ConditionResolvers<ContextType>;
  Coverage?: CoverageResolvers<ContextType>;
  CoverageCeiling?: CoverageCeilingResolvers<ContextType>;
  Date?: GraphQLScalarType;
  DateTime?: GraphQLScalarType;
  Device?: DeviceResolvers<ContextType>;
  Intervention?: InterventionResolvers<ContextType>;
  InterventionSheet?: InterventionSheetResolvers<ContextType>;
  InterventionStepState?: InterventionStepStateResolvers<ContextType>;
  MarkFalseAlarmPayload?: MarkFalseAlarmPayloadResolvers<ContextType>;
  MedicationLine?: MedicationLineResolvers<ContextType>;
  Millimes?: GraphQLScalarType;
  Mutation?: MutationResolvers<ContextType>;
  News2Assessment?: News2AssessmentResolvers<ContextType>;
  News2Component?: News2ComponentResolvers<ContextType>;
  PageInfo?: PageInfoResolvers<ContextType>;
  Patient?: PatientResolvers<ContextType>;
  PatientConnection?: PatientConnectionResolvers<ContextType>;
  PatientEdge?: PatientEdgeResolvers<ContextType>;
  PublishInterventionSheetPayload?: PublishInterventionSheetPayloadResolvers<ContextType>;
  Query?: QueryResolvers<ContextType>;
  SheetFinding?: SheetFindingResolvers<ContextType>;
  Subscription?: SubscriptionResolvers<ContextType>;
  VitalObservation?: VitalObservationResolvers<ContextType>;
  VitalsUpdate?: VitalsUpdateResolvers<ContextType>;
};

export type DirectiveResolvers<ContextType = GraphQLContext> = {
  auth?: AuthDirectiveResolver<any, any, ContextType>;
};
