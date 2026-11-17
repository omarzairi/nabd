// Vérifie l'intégrité du jeu de données de référence contracts/seed/seed-data.yaml :
//   - effectifs et identifiants imposés par la spécification de conception (§5.1, §5.2) ;
//   - unicité et forme des identifiants, intégrité référentielle entre toutes les sections ;
//   - cohérence CNAM (plafond selon les ayants droit, reliquat, 24 APCI, arithmétique des bulletins, taux) ;
//   - score NEWS2 de chaque scénario recalculé à partir de la table du jeu de données.
// Usage : node contracts/scripts/validate-seed.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const seed = parse(readFileSync(resolve(root, 'seed/seed-data.yaml'), 'utf8'));
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(message);
};
const unique = (list, label) => check(new Set(list).size === list.length, `${label} : doublons`);

// --- Spécification §5.1 : patients ------------------------------------------------------------------------
const specPatients = [
  ['1987654301', 'Ahmed', 'Ben Salah', 67, 'MALE', 'CARDIOLOGY', 'PUBLIQUE', true],
  ['1987654302', 'Fatma', 'Trabelsi', 72, 'FEMALE', 'PNEUMOLOGY', 'PRIVEE', true],
  ['1987654303', 'Mohamed', 'Gharbi', 58, 'MALE', 'ENDOCRINOLOGY', 'PRIVEE', true],
  ['1987654304', 'Leila', 'Mansouri', 45, 'FEMALE', 'CARDIOLOGY', 'REMBOURSEMENT', true],
  ['1987654305', 'Youssef', 'Hammami', 80, 'MALE', 'GERIATRICS', 'PUBLIQUE', true],
  ['1987654306', 'Salma', 'Jaziri', 34, 'FEMALE', 'EMERGENCY', 'PUBLIQUE', false],
];
const staffById = new Map(seed.staff.map((s) => [s.id, s]));
const patientById = new Map(seed.patients.map((p) => [p.id, p]));
const insuredById = new Map(seed.cnam.insured.map((i) => [i.identifiantUnique, i]));
const medicineByCode = new Map(seed.cnam.referenceTables.medicines.map((m) => [m.codePct, m]));
const providerByCode = new Map(seed.cnam.providers.map((p) => [p.codeConventionnel, p]));
const apciByCode = new Map(seed.cnam.referenceTables.apciList.map((a) => [a.code, a]));
const slotById = new Map(seed.slots.map((s) => [s.id, s]));
const deviceById = new Map(seed.devices.map((d) => [d.id, d]));
const users = new Map(seed.keycloak.users.map((u) => [u.username, u]));
const refDate = new Date(`${seed.meta.referenceDate}T00:00:00Z`);

check(seed.patients.length === 6, 'il faut exactement 6 patients');
specPatients.forEach(([cnamId, given, family, age, sex, service, filiere, open], index) => {
  const n = index + 1;
  const id = `0190a000-0000-7000-8000-00000000000${n}`;
  const p = patientById.get(id);
  check(p, `patient ${id} absent`);
  if (!p) return;
  check(p.number === n && p.cnamIdentifier === cnamId, `patient ${n} : identifiant CNAM ≠ ${cnamId}`);
  check(p.givenName === given && p.familyName === family, `patient ${n} : nom ≠ ${given} ${family}`);
  check(p.sex === sex && p.service === service, `patient ${n} : sexe ou service inattendu`);
  const birth = new Date(`${p.birthDate}T00:00:00Z`);
  let computed = refDate.getUTCFullYear() - birth.getUTCFullYear();
  if (refDate < new Date(Date.UTC(refDate.getUTCFullYear(), birth.getUTCMonth(), birth.getUTCDate()))) computed -= 1;
  check(p.age === age && computed === age, `patient ${n} : âge ${p.age} / calculé ${computed} ≠ ${age}`);
  const insured = insuredById.get(cnamId);
  check(insured?.patientId === id, `assuré ${cnamId} non rattaché au patient ${n}`);
  check(insured?.filiere === filiere, `assuré ${cnamId} : filière ≠ ${filiere}`);
  check(insured?.droitsOuverts === open, `assuré ${cnamId} : droitsOuverts ≠ ${open}`);
  check(staffById.get(p.attendingPractitionerId)?.role === 'PHYSICIAN', `patient ${n} : médecin référent inconnu`);
  check(deviceById.get(p.monitoring.deviceId)?.patientId === id, `patient ${n} : capteur non apparié`);
  check(p.monitoring.deviceId === `NBD-DEV-000${n}`, `patient ${n} : capteur ≠ NBD-DEV-000${n}`);
  const user = users.get(p.username);
  check(user?.roles.includes('patient') && user.attributes?.patient_id === id, `patient ${n} : compte Keycloak incohérent`);
  check(seed.scenarios.some((s) => s.id === p.demoScenario && s.patientId === id), `patient ${n} : scénario inconnu`);
  for (const c of p.conditions) {
    check(/^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$/.test(c.icd10Code), `patient ${n} : code CIM-10 invalide ${c.icd10Code}`);
    if (c.apci) {
      const decision = insured?.apciDecisions.find((d) => d.codeAPCI === c.apciCode && d.statut === 'ACCORDEE');
      check(decision?.diagnosticCIM10 === c.icd10Code, `patient ${n} : APCI ${c.apciCode} sans décision accordée cohérente`);
    }
  }
});
check(patientById.get('0190a000-0000-7000-8000-000000000002').monitoring.spo2Scale === 'SCALE_2', 'patient 2 : échelle SpO2 n°2 attendue');
check(insuredById.get('1987654302').codeMedecinFamille === 'CNV-MED-0003', 'patient 2 : médecin de famille ≠ Dr Dridi');
check(insuredById.get('1987654306').motifFermeture, 'patient 6 : motif de fermeture manquant');

// --- Spécification §5.2 : comptes -----------------------------------------------------------------------
const specAccounts = { 'dr.belhadj': 'medecin', 'dr.chaabane': 'medecin', 'dr.dridi': 'medecin', 'inf.ayari': 'infirmier', 'admin.nabd': 'admin' };
check(seed.staff.length === 5, 'il faut exactement 5 praticiens / membres du personnel');
for (const [username, role] of Object.entries(specAccounts)) {
  const user = users.get(username);
  check(user?.roles.length === 1 && user.roles[0] === role, `compte ${username} : rôle ≠ ${role}`);
  check(staffById.get(user?.staffId)?.username === username, `compte ${username} : personnel non rattaché`);
}
const specServiceAccounts = ['svc-orchestrator', 'svc-hub', 'svc-dashboard', 'svc-ai', 'svc-mcp', 'svc-simulator'];
check(
  JSON.stringify(seed.keycloak.serviceAccounts.map((s) => s.clientId)) === JSON.stringify(specServiceAccounts),
  'comptes de service ≠ spécification §5.2',
);
const roleNames = new Set(seed.keycloak.roles.map((r) => r.name));
for (const account of [...seed.keycloak.users, ...seed.keycloak.serviceAccounts]) {
  for (const role of account.roles) check(roleNames.has(role), `rôle inconnu ${role}`);
  check(!('password' in account), `aucun mot de passe ne doit figurer dans le jeu de données (${account.username ?? account.clientId})`);
}

// --- Identifiants ---------------------------------------------------------------------------------------
const uuid = (group) => new RegExp(`^0190a000-0000-7000-${group}-[0-9a-f]{12}$`);
unique(seed.patients.map((p) => p.id), 'patients');
unique(seed.staff.map((s) => s.id), 'personnel');
unique(seed.slots.map((s) => s.id), 'créneaux');
unique(seed.appointments.map((a) => a.id), 'rendez-vous');
unique(seed.prescriptions.map((p) => p.id), 'ordonnances');
unique(seed.devices.map((d) => d.id), 'capteurs');
unique(seed.cnam.providers.map((p) => p.codeConventionnel), 'prestataires');
unique(seed.cnam.careSheets.map((b) => b.numeroBS), 'bulletins de soins');
unique([...insuredById.keys(), ...seed.cnam.testInsured.map((i) => i.identifiantUnique)], 'assurés');
for (const s of seed.staff) check(uuid('8001').test(s.id), `personnel ${s.id} : identifiant hors schéma`);
for (const s of seed.slots) check(uuid('8002').test(s.id), `créneau ${s.id} : identifiant hors schéma`);
for (const a of seed.appointments) check(uuid('8003').test(a.id), `rendez-vous ${a.id} : identifiant hors schéma`);
for (const p of seed.prescriptions) check(uuid('8004').test(p.id), `ordonnance ${p.id} : identifiant hors schéma`);
for (const d of seed.devices) check(/^NBD-DEV-[0-9]{4}$/.test(d.id), `capteur ${d.id} : identifiant hors schéma`);
for (const a of seed.ambulances) check(/^AMB-[0-9]{2}$/.test(a.id), `ambulance ${a.id} : identifiant hors schéma`);
for (const p of seed.cnam.providers) {
  check(/^[0-9A-Z][0-9A-Z/-]{3,19}$/.test(p.codeConventionnel), `code conventionnel invalide ${p.codeConventionnel}`);
  check(['PUBLIC', 'PRIVE'].includes(p.secteur), `prestataire ${p.codeConventionnel} : secteur manquant`);
}
for (const i of [...seed.cnam.insured, ...seed.cnam.testInsured]) {
  check(/^[0-9A-Z]{10}$/.test(i.identifiantUnique), `identifiant unique invalide ${i.identifiantUnique}`);
}
check(!insuredById.has(seed.cnam.unknownIdentifiantUnique), "l'identifiant « inconnu » ne doit pas exister");

// --- Portail --------------------------------------------------------------------------------------------
for (const s of seed.slots) check(staffById.get(s.practitionerId)?.role === 'PHYSICIAN', `créneau ${s.id} : praticien inconnu`);
for (const a of seed.appointments) {
  const slot = slotById.get(a.slotId);
  check(patientById.has(a.patientId), `rendez-vous ${a.id} : patient inconnu`);
  check(slot?.practitionerId === a.practitionerId, `rendez-vous ${a.id} : créneau ou praticien incohérent`);
  check(slot?.status === 'BOOKED', `rendez-vous ${a.id} : le créneau devrait être BOOKED`);
}
const bookedSlots = seed.slots.filter((s) => s.status === 'BOOKED').map((s) => s.id).sort();
check(
  JSON.stringify(bookedSlots) === JSON.stringify(seed.appointments.map((a) => a.slotId).sort()),
  'les créneaux BOOKED doivent correspondre exactement aux rendez-vous',
);
for (const s of staffById.values()) {
  if (s.role !== 'PHYSICIAN') continue;
  check(seed.slots.some((x) => x.practitionerId === s.id && x.emergencyReserved), `${s.username} : aucun créneau d'urgence`);
  check(staffById.get(s.escalationBackupId)?.role === 'PHYSICIAN', `${s.username} : médecin d'escalade inconnu`);
  check(providerByCode.get(s.conventionCode)?.staffId === s.id, `${s.username} : code conventionnel non rattaché`);
}
for (const p of seed.prescriptions) {
  check(patientById.has(p.patientId), `ordonnance ${p.id} : patient inconnu`);
  check(staffById.get(p.prescriberId)?.role === 'PHYSICIAN', `ordonnance ${p.id} : prescripteur inconnu`);
  p.lines.forEach((line, i) => {
    check(line.lineNumber === i + 1, `ordonnance ${p.id} : numérotation des lignes`);
    check(medicineByCode.has(line.codePct), `ordonnance ${p.id} : médicament inconnu ${line.codePct}`);
  });
}

// --- CNAM -----------------------------------------------------------------------------------------------
const tables = seed.cnam.referenceTables;
const specRates = { CONSULTATION: 70, ACTE_MEDICAL: 80, PARAMEDICAL: 70, RADIOLOGIE: 75, BIOLOGIE: 75, DENTAIRE: 50, MEDICAMENT_V: 100, MEDICAMENT_E: 85, MEDICAMENT_I: 40 };
for (const [type, rate] of Object.entries(specRates)) {
  check(tables.rates.percentByPrestationType[type] === rate, `taux ${type} ≠ ${rate} %`);
}
check(tables.rates.apciPercent === 100, 'taux APCI ≠ 100 %');
check(
  JSON.stringify(tables.annualCeilings.byDependants.map((c) => c.ceilingMillimes)) === JSON.stringify([450000, 675000, 900000, 1125000, 1350000]),
  'barème des plafonds 2024 incorrect',
);
const letterValues = Object.fromEntries(tables.keyLetters.letters.map((l) => [l.code, l.valueMillimes]));
const specLetters = { C: 30000, Cs: 45000, KE: 3000, KC: 6000, Z: 1500, E: 6000, Cd: 30000, Cds: 45000, D: 3000, B: 280, P: 280, APB: 1500, KINE_SEANCE: 11500 };
for (const [code, value] of Object.entries(specLetters)) check(letterValues[code] === value, `lettre-clé ${code} ≠ ${value} millimes`);
check(tables.deadlines.depotBulletinJours === 60 && tables.deadlines.noteHonorairesTiersPayantJours === 90, 'délais 60 / 90 jours attendus');
check(tables.apciList.length === 24 && tables.apciList.every((a, i) => a.code === i + 1), 'la liste APCI doit compter 24 affections numérotées 1 à 24');
check(tables.medicines.length >= 12, 'au moins 12 médicaments attendus');
for (const m of tables.medicines) {
  check(/^PCTF[0-9]{6}$/.test(m.codePct), `CODE_PCT ${m.codePct} : les codes doivent être fictifs (préfixe PCTF)`);
  check(['V', 'E', 'I', 'NON_REMBOURSABLE'].includes(m.category), `médicament ${m.codePct} : catégorie invalide`);
  check(m.referenceTariffMillimes <= m.publicPriceMillimes, `médicament ${m.codePct} : tarif de référence > prix public`);
}
for (const category of ['V', 'E', 'I', 'NON_REMBOURSABLE']) {
  check(tables.medicines.some((m) => m.category === category), `aucun médicament de catégorie ${category}`);
}
check(tables.medicines.some((m) => m.priorApprovalRequired), 'aucun médicament soumis à accord préalable');
const actByCode = new Map(tables.actCatalogue.map((a) => [a.code, a]));
for (const act of tables.actCatalogue) {
  const value = letterValues[act.keyLetter];
  if (value != null) check(act.tariffMillimes === act.coefficient * value, `acte ${act.code} : tarif ≠ coefficient × valeur de la lettre`);
  check(act.prestationType in tables.rates.percentByPrestationType, `acte ${act.code} : type de prestation inconnu`);
}
for (const key of ['AMBULANCE', 'EMERGENCY_APPOINTMENT']) {
  for (const code of tables.emergencyCareSheetTemplates[key]) check(actByCode.has(code), `gabarit ${key} : acte inconnu ${code}`);
}
check(providerByCode.get(tables.emergencyCareSheetTemplates.providerCode)?.conventionne, 'prestataire des feuilles de soins d’urgence non conventionné');
check(seed.cnam.providers.some((p) => !p.conventionne), 'aucun prestataire non conventionné (démonstration de faute)');

const ceilingFor = (dependants) =>
  tables.annualCeilings.byDependants[Math.min(dependants, 4)].ceilingMillimes;
const colors = { PUBLIQUE: 'BLEUE', PRIVEE: 'JAUNE', REMBOURSEMENT: 'VERTE' };
for (const i of [...seed.cnam.insured, ...seed.cnam.testInsured]) {
  const id = i.identifiantUnique;
  check(i.carteSoins.couleur === colors[i.filiere], `assuré ${id} : couleur de carte incohérente avec la filière`);
  if (i.filiere === 'PUBLIQUE') {
    check(!i.plafond, `assuré ${id} : pas de plafond annuel en filière publique`);
  } else {
    check(i.plafond?.ceilingMillimes === ceilingFor(i.dependants), `assuré ${id} : plafond ≠ barème pour ${i.dependants} ayant(s) droit`);
    check(i.plafond?.remainingMillimes === i.plafond?.ceilingMillimes - i.plafond?.consumedMillimes, `assuré ${id} : reliquat ≠ plafond − consommé`);
  }
  if (i.filiere === 'PRIVEE') check(providerByCode.get(i.codeMedecinFamille)?.type === 'MEDECIN', `assuré ${id} : médecin de famille requis`);
  check(i.droitsOuverts || i.motifFermeture, `assuré ${id} : motif de fermeture requis`);
  for (const d of i.apciDecisions ?? []) {
    check(apciByCode.has(d.codeAPCI), `assuré ${id} : code APCI inconnu ${d.codeAPCI}`);
    check(/^APCI-[0-9]{4}-[0-9]{4}$/.test(d.numeroDecision), `assuré ${id} : numéro de décision invalide`);
    check(providerByCode.has(d.codeMedecinTraitant), `assuré ${id} : médecin traitant inconnu`);
  }
}
check(seed.cnam.testInsured.some((i) => new Date(i.carteSoins.dateValidite) < refDate), 'aucun assuré de test à carte expirée');
for (const b of seed.cnam.careSheets) {
  check(/^BS-[0-9]{4}-[0-9]{6}$/.test(b.numeroBS), `bulletin ${b.numeroBS} : numéro invalide`);
  check(insuredById.has(b.identifiantUnique), `bulletin ${b.numeroBS} : assuré inconnu`);
  check(providerByCode.has(b.codeConventionnelPrestataire), `bulletin ${b.numeroBS} : prestataire inconnu`);
  check(b.montantTotal === b.partCNAM + b.ticketModerateur, `bulletin ${b.numeroBS} : total ≠ part CNAM + ticket modérateur`);
  const total = b.actes.reduce((sum, a) => sum + (actByCode.get(a.codeActe)?.tariffMillimes ?? NaN), 0);
  check(total === b.montantTotal, `bulletin ${b.numeroBS} : total ≠ somme des tarifs des actes`);
  if (b.statut === 'ACCEPTEE') {
    const expected = b.actes.reduce((sum, a) => {
      const act = actByCode.get(a.codeActe);
      const rate = a.lieAPCI ? 100 : tables.rates.percentByPrestationType[act.prestationType];
      return sum + (act.tariffMillimes * rate) / 100;
    }, 0);
    check(expected === b.partCNAM, `bulletin ${b.numeroBS} : part CNAM ${b.partCNAM} ≠ ${expected} attendu`);
  } else {
    check(b.partCNAM === 0 && b.motifRejet, `bulletin ${b.numeroBS} : un rejet a une part CNAM nulle et un motif`);
  }
  const filiere = insuredById.get(b.identifiantUnique)?.filiere;
  const provider = providerByCode.get(b.codeConventionnelPrestataire);
  check(b.modePaiement === (filiere === 'REMBOURSEMENT' ? 'REMBOURSEMENT' : 'TIERS_PAYANT'), `bulletin ${b.numeroBS} : mode de paiement incohérent avec la filière ${filiere}`);
  if (filiere === 'PUBLIQUE') check(provider?.secteur === 'PUBLIC', `bulletin ${b.numeroBS} : la filière publique impose une structure publique`);
  const days = (new Date(b.dateDepot) - new Date(b.dateSoins)) / 86400000;
  if (b.modePaiement === 'REMBOURSEMENT') {
    check((days > 60) === (b.motifRejet === 'DELAI_DEPOT_DEPASSE'), `bulletin ${b.numeroBS} : règle des 60 jours`);
  }
}
check(Number(seed.cnam.careSheets.at(-1).numeroBS.slice(-6)) < seed.cnam.nextCareSheetSequence, 'nextCareSheetSequence doit dépasser l’historique');

// --- NEWS2 ----------------------------------------------------------------------------------------------
const table = seed.clinical.news2.scoring;
const band = (rows, value, onOxygen) => {
  const row = rows.find(
    (r) =>
      (r.min === undefined || value >= r.min) &&
      (r.max === undefined || value <= r.max) &&
      (r.onOxygen === undefined || r.onOxygen === onOxygen),
  );
  if (!row) throw new Error(`aucune bande NEWS2 pour la valeur ${value}`);
  return row.points;
};
const news2 = (t, scale) => {
  const points = {
    RESPIRATORY_RATE: band(table.RESPIRATORY_RATE, t.respiratoryRate),
    SPO2: band(table[`SPO2_${scale}`], t.spo2, t.onSupplementalOxygen),
    SUPPLEMENTAL_OXYGEN: t.onSupplementalOxygen ? 2 : 0,
    SYSTOLIC_BP: band(table.SYSTOLIC_BP, t.systolicBp),
    PULSE: band(table.PULSE, t.heartRate),
    CONSCIOUSNESS: t.consciousness === 'ALERT' ? 0 : 3,
    TEMPERATURE: band(table.TEMPERATURE, t.temperature),
  };
  const total = Object.values(points).reduce((a, b) => a + b, 0);
  const red = Object.keys(points).filter((k) => points[k] === 3);
  const risk = total >= 7 ? 'HIGH' : total >= 5 ? 'MEDIUM' : red.length > 0 ? 'LOW_MEDIUM' : 'LOW';
  return { total, red, risk };
};
check(seed.scenarios.length === 6, 'un scénario par patient attendu');
// Scénario du simulateur (contracts/openapi/device-simulator.v1.yaml) -> type d'alerte attendu.
const simulatorAlert = { CARDIAC_EVENT: 'SUSPECTED_CARDIAC_EVENT', RESPIRATORY_DISTRESS: 'RESPIRATORY_DISTRESS', TACHYCARDIA: 'TACHYCARDIA', FALL: 'FALL', NORMAL: undefined };
for (const s of seed.scenarios) {
  check(s.simulatorScenario in simulatorAlert, `scénario ${s.id} : simulatorScenario inconnu`);
  check(simulatorAlert[s.simulatorScenario] === s.expected.alertType, `scénario ${s.id} : alerte attendue incohérente avec le scénario du simulateur`);
}
for (const s of seed.scenarios) {
  const patient = patientById.get(s.patientId);
  check(patient, `scénario ${s.id} : patient inconnu`);
  if (!patient) continue;
  const score = news2(s.target, patient.monitoring.spo2Scale);
  check(score.total === s.expected.news2Total, `scénario ${s.id} : NEWS2 calculé ${score.total} ≠ ${s.expected.news2Total} attendu`);
  check(score.risk === s.expected.news2Risk, `scénario ${s.id} : risque calculé ${score.risk} ≠ ${s.expected.news2Risk}`);
  if (s.expected.redParameter) check(score.red.includes(s.expected.redParameter), `scénario ${s.id} : paramètre rouge inattendu`);
  const base = news2({ ...patient.monitoring.baseline, consciousness: 'ALERT', onSupplementalOxygen: patient.monitoring.onSupplementalOxygen }, patient.monitoring.spo2Scale);
  check(base.total <= 1, `patient ${patient.number} : NEWS2 de base ${base.total} trop élevé pour un état stable`);
  if (s.expected.coverageStatus) {
    const insured = insuredById.get(patient.cnamIdentifier);
    check((s.expected.coverageStatus === 'COVERED') === insured.droitsOuverts, `scénario ${s.id} : couverture attendue incohérente`);
    check((s.expected.billingStatus === 'TO_REGULARIZE') === !insured.droitsOuverts, `scénario ${s.id} : facturation attendue incohérente`);
    const expectAmbulance = s.expected.alertRisk === 'HIGH';
    check((s.expected.routingDecision === 'AMBULANCE') === expectAmbulance, `scénario ${s.id} : orientation incohérente avec le risque`);
  }
}
// Décision R10 : seuls certains risques / types d'alerte démarrent le workflow d'urgence.
const start = seed.clinical.orchestration.startWorkflowWhen;
check(JSON.stringify(start.risks) === JSON.stringify(['MEDIUM', 'HIGH']), 'R10 : risques déclencheurs ≠ [MEDIUM, HIGH]');
check(JSON.stringify(start.alertTypes) === JSON.stringify(['FALL', 'SUSPECTED_CARDIAC_EVENT']), 'R10 : types déclencheurs inattendus');
for (const s of seed.scenarios) {
  const starts = start.risks.includes(s.expected.alertRisk) || start.alertTypes.includes(s.expected.alertType);
  check(starts === Boolean(s.expected.routingDecision), `scénario ${s.id} : démarrage du workflow incohérent avec la décision R10`);
}
const fall = seed.scenarios.find((s) => s.id === 'chute');
check(fall.motion.impactG >= seed.clinical.alertRules.fall.impactAtLeastG, 'scénario chute : impact sous le seuil');
check(fall.motion.immobilitySeconds >= seed.clinical.alertRules.fall.immobilitySeconds, 'scénario chute : immobilité sous le seuil');

if (errors.length > 0) {
  for (const e of errors) console.error(`ERREUR ${e}`);
  process.exit(1);
}
console.log(
  `OK    Jeu de données cohérent : ${seed.patients.length} patients, ${seed.staff.length} praticiens/personnel, ` +
    `${seed.devices.length} capteurs, ${seed.slots.length} créneaux, ${seed.prescriptions.length} ordonnances, ` +
    `${seed.cnam.insured.length} assurés, ${tables.apciList.length} APCI, ${tables.medicines.length} médicaments, ` +
    `${seed.cnam.careSheets.length} bulletins, ${seed.scenarios.length} scénarios (NEWS2 recalculé).`,
);
