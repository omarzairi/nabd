// Vérifie la cohérence TRANSVERSALE des contrats de Nabd :
//   1. énumérations partagées identiques entre Protobuf (préfixe Buf retiré), GraphQL, JSON Schema, OpenAPI et XSD ;
//   2. liste canonique des étapes d'intervention (JSON Schema) reprise à l'identique par le schéma GraphQL ;
//   3. codes d'erreur SOAP de la spécification (§6.1) présents dans le XSD et tous traduits dans coverage.proto ;
//   4. topics Kafka et types CloudEvents de l'AsyncAPI conformes à la spécification (§6.6) ;
//   5. tout identifiant de démonstration cité dans un contrat ou un exemple existe dans le jeu de données.
// Usage : node contracts/scripts/check-consistency.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { buildSchema, isEnumType } from 'graphql';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const errors = [];
let checks = 0;

const same = (label, sets) => {
  checks += 1;
  const [[firstName, first], ...rest] = Object.entries(sets);
  for (const [name, values] of rest) {
    if (!values) {
      errors.push(`${label} : énumération absente de ${name}`);
    } else if (JSON.stringify([...values].sort()) !== JSON.stringify([...first].sort())) {
      errors.push(`${label} : ${name} [${[...values].join(', ')}] ≠ ${firstName} [${[...first].join(', ')}]`);
    }
  }
};

// --- Lecture des contrats ----------------------------------------------------------------------------------
const protoEnums = (path) => {
  const result = {};
  for (const [, name, body] of read(path).matchAll(/^enum (\w+) \{([\s\S]*?)^\}/gm)) {
    const prefix = `${name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}_`;
    result[name] = [...body.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*\d+;/gm)]
      .map((m) => m[1])
      .filter((v) => !v.endsWith('_UNSPECIFIED'))
      .map((v) => (v.startsWith(prefix) ? v.slice(prefix.length) : v));
  }
  return result;
};
const telemetry = protoEnums('proto/nabd/telemetry/v1/telemetry.proto');
const coverage = protoEnums('proto/nabd/coverage/v1/coverage.proto');

const gqlSchema = buildSchema(read('graphql/clinical-dashboard.graphql'));
const gql = (name) => {
  const type = gqlSchema.getType(name);
  return isEnumType(type) ? type.getValues().map((v) => v.name) : undefined;
};

const common = JSON.parse(read('jsonschema/common.schema.json')).definitions;
const json = (name) => common[name]?.enum;

const openapi = parse(read('openapi/patient-portal.v1.yaml'));
const oas = (name) => openapi.components.schemas[name]?.enum;

const oasOf = (file) => {
  const doc = parse(read(`openapi/${file}`));
  return (name) => doc.components.schemas[name]?.enum;
};
const ai = oasOf('ai-copilot.v1.yaml');
const simulator = oasOf('device-simulator.v1.yaml');
const hub = oasOf('integration-hub.v1.yaml');

const xsdText = read('wsdl/cnam.xsd');
const xsd = (name) => {
  const match = xsdText.match(new RegExp(`<xs:simpleType name="${name}">([\\s\\S]*?)</xs:simpleType>`));
  return match ? [...match[1].matchAll(/<xs:enumeration value="([^"]+)"/g)].map((m) => m[1]) : undefined;
};

// --- 1. Énumérations partagées -----------------------------------------------------------------------------
same('AlertType', { proto: telemetry.AlertType, graphql: gql('AlertType'), jsonschema: json('AlertType'), 'ai-copilot': ai('AlertType') });
same('RiskLevel', { proto: telemetry.RiskLevel, graphql: gql('RiskLevel'), jsonschema: json('RiskLevel'), 'ai-copilot': ai('RiskLevel') });
same('VitalType', { proto: telemetry.VitalType, graphql: gql('VitalType'), jsonschema: json('VitalType'), 'ai-copilot': ai('VitalType'), simulator: simulator('VitalType') });
same('News2Parameter', { proto: telemetry.News2Parameter, graphql: gql('News2Parameter'), jsonschema: json('News2Parameter'), 'ai-copilot': ai('News2Parameter') });
same('Spo2Scale', { proto: telemetry.Spo2Scale, graphql: gql('Spo2Scale'), jsonschema: json('Spo2Scale'), 'ai-copilot': ai('Spo2Scale') });
same('AlertStatus', { proto: telemetry.AlertStatus, graphql: gql('AlertStatus') });
same('CoverageStatus', { proto: coverage.CoverageStatus, graphql: gql('CoverageStatus'), jsonschema: json('CoverageStatus'), 'ai-copilot': ai('CoverageStatus') });
same('BillingStatus', { proto: coverage.BillingStatus, graphql: gql('BillingStatus'), jsonschema: json('BillingStatus') });
same('CarePathway', { proto: coverage.CarePathway, graphql: gql('CarePathway') });
same('StepStatus', { jsonschema: json('StepStatus'), graphql: gql('StepStatus') });
same('InterventionStatus', { jsonschema: json('InterventionStatus'), graphql: gql('InterventionStatus') });
same('RoutingDecision', { jsonschema: json('RoutingDecision'), graphql: gql('RoutingDecision'), 'ai-copilot': ai('RoutingDecision') });
same('ConsultationMode', { openapi: oas('ConsultationMode'), jsonschema: json('ConsultationMode') });
same('AppointmentType', { openapi: oas('AppointmentType'), jsonschema: json('AppointmentType') });
same('DispatchPriority', { openapi: oas('DispatchPriority'), jsonschema: json('DispatchPriority') });
same('ClinicalService', { openapi: oas('ClinicalService'), graphql: gql('ClinicalService'), 'ai-copilot': ai('ClinicalService') });
same('Sex', { openapi: oas('Sex'), graphql: gql('Sex') });
same('MedicineCategory', { proto: coverage.MedicineCategory, openapi: oas('MedicineCategory'), graphql: gql('MedicineCategory') });
same('ClosureReason', { proto: coverage.ClosureReason, graphql: gql('ClosureReason') });
same('BriefingSource', { 'ai-copilot': ai('GeneratedBy'), graphql: gql('BriefingSource') });
same('AppointmentStatus', { openapi: oas('AppointmentStatus'), graphql: gql('AppointmentStatus') });
same('AppointmentType (GraphQL)', { openapi: oas('AppointmentType'), graphql: gql('AppointmentType') });
same('ConsultationMode (GraphQL)', { openapi: oas('ConsultationMode'), graphql: gql('ConsultationMode') });
same('AnomalySeverity', {
  jsonschema: JSON.parse(read('jsonschema/ai.anomaly.detected.v1.schema.json')).properties.severity.enum,
  graphql: gql('AnomalySeverity'),
});

// Correspondance en nombre des énumérations SOAP (français) et gRPC couverture (anglais).
const sizes = [
  ['TypePrestation', 'PrestationType'],
  ['LettreCle', 'KeyLetter'],
  ['Filiere', 'CarePathway'],
  ['Qualite', 'BeneficiaryRole'],
  ['CategorieMedicament', 'MedicineCategory'],
  ['StatutDecisionAPCI', 'ApciStatus'],
  ['StatutFeuilleDeSoins', 'BillingStatus'],
  ['SeveriteAllergie', 'AllergySeverity'],
];
// MotifFermeture (4 valeurs) + la faute CARTE_EXPIREE = ClosureReason (5 valeurs).
checks += 1;
if (xsd('MotifFermeture')?.length + 1 !== coverage.ClosureReason?.length || !coverage.ClosureReason.includes('CARD_EXPIRED')) {
  errors.push('ClosureReason (proto) doit reprendre les valeurs de MotifFermeture (XSD) plus CARD_EXPIRED');
}
// Champs de mesure : même orthographe dans Protobuf (snake_case -> ProtoJSON camelCase), JSON Schema et GraphQL.
for (const [protoField, jsonField] of [['unit', 'unit'], ['effective_at', 'effectiveAt'], ['loinc_code', 'loincCode']]) {
  checks += 1;
  const sample = read('proto/nabd/telemetry/v1/telemetry.proto').match(/message VitalSample \{[\s\S]*?\n\}/)[0];
  if (!new RegExp(`\\b${protoField} = \\d+`).test(sample)) errors.push(`VitalSample (proto) : champ ${protoField} absent`);
  if (!(jsonField in common.VitalReading.properties)) errors.push(`VitalReading (JSON Schema) : propriété ${jsonField} absente`);
  const gqlField = jsonField === 'unit' || jsonField === 'loincCode' || jsonField === 'effectiveAt' ? jsonField : undefined;
  if (!gqlSchema.getType('VitalObservation').getFields()[gqlField]) errors.push(`VitalObservation (GraphQL) : champ ${gqlField} absent`);
}
for (const [french, english] of sizes) {
  checks += 1;
  if (xsd(french)?.length !== coverage[english]?.length) {
    errors.push(`XSD ${french} (${xsd(french)?.length}) et proto ${english} (${coverage[english]?.length}) n'ont pas le même nombre de valeurs`);
  }
}

// API REST du hub et du copilote : vocabulaire imposé par la spécification (§6.5, §8.3).
const rpcNames = ['CHECK_COVERAGE', 'ISSUE_CARE_SHEET', 'GET_CERTIFIED_HISTORY', 'COMPARE_PRESTATIONS', 'GET_PATIENT_RECORD'];
same('MessageType (hub)', { rpc: rpcNames.flatMap((n) => [`${n}_REQUEST`, `${n}_RESPONSE`]), hub: hub('MessageType') });
same('IntegrationPattern (hub)', {
  specification: ['CANONICAL_DATA_MODEL', 'MESSAGE_TRANSLATOR', 'NORMALIZER', 'CONTENT_BASED_ROUTER', 'CONTENT_ENRICHER', 'ANTI_CORRUPTION_LAYER', 'CIRCUIT_BREAKER', 'DEAD_LETTER_CHANNEL'],
  hub: hub('IntegrationPattern'),
});
same('SourceContentType (hub)', {
  specification: ['application/soap+xml', 'application/xml', 'application/json', 'application/fhir+json', 'application/x-protobuf'],
  hub: hub('SourceContentType'),
});
same('McpTool (ai-copilot)', {
  specification: ['search_patients', 'get_patient_summary', 'get_latest_vitals', 'list_active_alerts', 'check_cnam_coverage', 'find_available_slots', 'book_appointment', 'get_intervention_status', 'translate_message'],
  'ai-copilot': ai('McpTool'),
});

// --- 2. Étapes d'intervention ------------------------------------------------------------------------------
const canonicalSteps = [
  'TRIGGERED', 'PATIENT_CONTEXT', 'COVERAGE_CHECK', 'ROUTING_DECISION', 'AMBULANCE_DISPATCH',
  'EMERGENCY_APPOINTMENT', 'AI_BRIEFING', 'SHEET_PUBLISHED', 'AWAITING_ACK', 'ESCALATED', 'CARE_SHEET_ISSUED',
  'COMPENSATING', 'COMPLETED', 'FALSE_ALARM',
];
checks += 1;
if (JSON.stringify(json('InterventionStep')) !== JSON.stringify(canonicalSteps)) {
  errors.push('InterventionStep (JSON Schema) ≠ liste canonique attendue');
}
if (JSON.stringify(gql('InterventionStep')) !== JSON.stringify(json('InterventionStep'))) {
  errors.push('InterventionStep : le schéma GraphQL ne reprend pas la liste canonique (même ordre) du JSON Schema');
}

// --- 3. Codes d'erreur SOAP --------------------------------------------------------------------------------
const specErrorCodes = [
  'ASSURE_INCONNU', 'DROITS_FERMES', 'CARTE_EXPIREE', 'PLAFOND_ATTEINT', 'DELAI_DEPOT_DEPASSE',
  'MEDECIN_FAMILLE_REQUIS', 'ACCORD_PREALABLE_REQUIS', 'PRESTATAIRE_NON_CONVENTIONNE', 'MEDICAMENT_NON_REMBOURSABLE',
];
same('CodeErreur', { specification: specErrorCodes, xsd: xsd('CodeErreur') });
const coverageText = read('proto/nabd/coverage/v1/coverage.proto');
for (const code of specErrorCodes) {
  checks += 1;
  if (!coverageText.includes(code)) errors.push(`coverage.proto : le code d'erreur SOAP ${code} n'est pas traduit`);
}
const wsdlText = read('wsdl/cnam.wsdl');
for (const op of ['verifierDroitsCNAM', 'emettreFeuilleDeSoins', 'consulterHistorique', 'comparerPrisesEnCharge', 'consulterDossierPatient']) {
  checks += 1;
  if (!wsdlText.includes(`<wsdl:operation name="${op}">`)) errors.push(`WSDL : opération ${op} absente`);
  if (!xsdText.includes(`<xs:element name="${op}">`) || !xsdText.includes(`<xs:element name="${op}Response">`)) {
    errors.push(`XSD : éléments enveloppes de ${op} absents`);
  }
}
for (const rpc of ['CheckCoverage', 'IssueCareSheet', 'GetCertifiedHistory', 'ComparePrestations', 'GetPatientRecord']) {
  checks += 1;
  if (!new RegExp(`rpc ${rpc}\\(${rpc}Request\\) returns \\(${rpc}Response\\);`).test(coverageText)) {
    errors.push(`coverage.proto : RPC ${rpc} absent`);
  }
}
const telemetryText = read('proto/nabd/telemetry/v1/telemetry.proto');
for (const signature of [
  'rpc Connect(stream DeviceMessage) returns (stream ServerMessage);',
  'rpc WatchVitals(WatchVitalsRequest) returns (stream VitalSample);',
  'rpc GetVitalsWindow(GetVitalsWindowRequest) returns (GetVitalsWindowResponse);',
  'rpc SubscribeAlerts(AlertFilter) returns (stream Alert);',
  'rpc AcknowledgeAlert(AcknowledgeAlertRequest) returns (AcknowledgeAlertResponse);',
  'rpc ListAlerts(ListAlertsRequest) returns (ListAlertsResponse);',
]) {
  checks += 1;
  if (!telemetryText.includes(signature)) errors.push(`telemetry.proto : signature absente — ${signature}`);
}

// --- 4. Topics et types CloudEvents ------------------------------------------------------------------------
const asyncapi = parse(read('asyncapi/nabd-events.v1.yaml'));
const specTopics = {
  'nabd.telemetry.vitals.v1': ['tn.nabd.telemetry.vitals.batch.v1'],
  'nabd.telemetry.alerts.v1': ['tn.nabd.telemetry.alert.raised.v1', 'tn.nabd.telemetry.alert.acknowledged.v1'],
  'nabd.ai.anomalies.v1': ['tn.nabd.ai.anomaly.detected.v1'],
  'nabd.portal.appointments.v1': ['tn.nabd.portal.appointment.booked.v1', 'tn.nabd.portal.appointment.rescheduled.v1', 'tn.nabd.portal.appointment.cancelled.v1'],
  'nabd.portal.dispatches.v1': ['tn.nabd.portal.ambulance.dispatched.v1', 'tn.nabd.portal.ambulance.cancelled.v1'],
  'nabd.care.interventions.v1': ['tn.nabd.care.intervention.step.changed.v1', 'tn.nabd.care.intervention.completed.v1'],
  'nabd.care.commands.v1': ['tn.nabd.care.intervention.acknowledge.v1', 'tn.nabd.care.intervention.false-alarm.v1'],
};
const channelTypes = {};
for (const channel of Object.values(asyncapi.channels)) {
  channelTypes[channel.address] = Object.values(channel.messages).map(
    (m) => asyncapi.components.messages[m.$ref.split('/').pop()].name,
  );
}
for (const [topic, types] of Object.entries(specTopics)) {
  same(`topic ${topic}`, { specification: types, asyncapi: channelTypes[topic] });
}
checks += 1;
if (!('{topic}.dlq.{consumer}' in channelTypes)) errors.push('AsyncAPI : canal DLQ « {topic}.dlq.{consumer} » absent');
const producers = { telemetry: 2, 'ai-copilot': 1, 'patient-portal': 2, 'care-orchestrator': 1, 'clinical-dashboard': 1 };
for (const [service, count] of Object.entries(producers)) {
  checks += 1;
  const sends = Object.values(asyncapi.operations).filter((o) => o.action === 'send' && o['x-nabd-service'] === service);
  if (sends.length !== count) errors.push(`AsyncAPI : ${service} devrait produire sur ${count} topic(s), trouvé ${sends.length}`);
}

// --- 5. Identifiants de démonstration ----------------------------------------------------------------------
const seed = parse(read('seed/seed-data.yaml'));
const known = {
  patient: new Set(seed.patients.map((p) => p.id)),
  staff: new Set(seed.staff.map((s) => s.id)),
  slot: new Set(seed.slots.map((s) => s.id)),
  prescription: new Set(seed.prescriptions.map((p) => p.id)),
  device: new Set(seed.devices.map((d) => d.id)),
  ambulance: new Set(seed.ambulances.map((a) => a.id)),
  insured: new Set([
    ...seed.cnam.insured.map((i) => i.identifiantUnique),
    ...seed.cnam.testInsured.map((i) => i.identifiantUnique),
  ]),
  medicine: new Set(seed.cnam.referenceTables.medicines.map((m) => m.codePct)),
  provider: new Set(seed.cnam.providers.map((p) => p.codeConventionnel)),
  apci: new Set(seed.cnam.insured.flatMap((i) => i.apciDecisions.map((d) => d.numeroDecision))),
  username: new Set([...seed.keycloak.users.map((u) => u.username), ...seed.keycloak.serviceAccounts.map((s) => s.clientId)]),
};
same('Scenario (simulateur)', { simulator: simulator('Scenario'), seed: [...new Set(seed.scenarios.map((s) => s.simulatorScenario))] });
const patterns = [
  ['patient', /0190a000-0000-7000-8000-[0-9a-f]{12}/g],
  ['staff', /0190a000-0000-7000-8001-[0-9a-f]{12}/g],
  ['slot', /0190a000-0000-7000-8002-[0-9a-f]{12}/g],
  ['prescription', /0190a000-0000-7000-8004-[0-9a-f]{12}/g],
  ['device', /NBD-DEV-[0-9]{4}/g],
  ['ambulance', /\bAMB-[0-9]{2}\b/g],
  ['insured', /\b19876543[0-9]{2}\b/g],
  ['medicine', /\bPCTF[0-9]{6}\b/g],
  ['provider', /\bCNV-[A-Z]{3}-[0-9]{4}\b/g],
  ['apci', /\bAPCI-[0-9]{4}-[0-9]{4}\b/g],
  ['username', /\b(?:dr|inf|admin)\.[a-z]+\b|\bsvc-[a-z]+\b/g],
];
const extraUsernames = new Set(['svc-gateway']); // utilisateur WS-Security de la gateway (hors Keycloak)
const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === 'node_modules' || entry === 'scripts') continue;
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.(xml|xsd|wsdl|yaml|json|graphql|proto|md)$/.test(entry) && !/package(-lock)?\.json$/.test(entry)) files.push(full);
  }
};
walk(root);
let references = 0;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [kind, pattern] of patterns) {
    for (const match of new Set(text.match(pattern) ?? [])) {
      references += 1;
      if (known[kind].has(match) || (kind === 'username' && extraUsernames.has(match))) continue;
      errors.push(`${relative(root, file)} : ${kind} « ${match} » absent du jeu de données`);
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`ERREUR ${e}`);
  process.exit(1);
}
console.log(
  `OK    Contrats cohérents entre eux : ${checks} contrôles d'énumérations et de noms, ` +
    `${references} références d'identifiants de démonstration vérifiées dans ${files.length} fichiers.`,
);
