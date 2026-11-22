---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR-0013 — Règles de saga orientées sécurité du patient

## Contexte et problème

Une saga classique compense, dans l'ordre inverse, tout ce qui a été fait dès qu'une étape échoue [MS-SAGA],
[AZ-COMP]. Appliquée telle quelle à une urgence médicale, cette symétrie est dangereuse : une panne de la fiche IA
ou de la facturation **annulerait une ambulance déjà partie**. La spécification initiale (§7 : « échec d'une étape
après réservation → compensation ») était ambiguë sur ce point ; la revue du `care-orchestrator` l'a révélé.

## Options envisagées

1. **Saga symétrique** : toute défaillance après réservation compense — transactionnellement propre, cliniquement
   inacceptable.
2. **Aucune compensation** : une fausse alerte laisserait une ambulance mobilisée pour rien.
3. **Compensation réservée à la décision clinique ; les pannes techniques sont réessayées puis dégradées.**

## Décision

Option 3 : **la sécurité du patient passe avant la symétrie transactionnelle.**

- **R14** — les compensations (annuler l'ambulance, libérer le créneau) ne s'exécutent **que** sur une décision
  clinique explicite : le signal `falseAlarm` d'un médecin. Une panne d'une étape hors soins (fiche IA, publication
  de la fiche, émission de la feuille de soins) est réessayée, puis **dégradée** (événement d'étape marqué
  `degraded`, journal) et le processus continue. Échec de la feuille de soins après acquittement → `COMPLETED` avec
  facturation `TO_REGULARIZE`.
- **R14b** — une annulation technique ou par un opérateur du workflow ne compense pas non plus : ce n'est pas une
  décision clinique.
- **R16** — les étapes de soins (envoi d'ambulance, réservation) sont réessayées **durablement** : sans limite de
  tentatives pendant 15 minutes, 30 s au plus entre deux essais ; seuls les refus permanents (4xx hors 401, 408,
  409, 429) ne sont pas réessayés. Fenêtre épuisée ou refus permanent → le processus **continue** avec la mention
  « prise en charge non organisée — action manuelle requise », jusqu'à la publication de la fiche et l'attente du
  médecin avec escalade. On ne termine jamais en échec sans qu'un médecin soit prévenu.
- **R17** — les événements d'étape passent par une boîte d'envoi ordonnée interne au workflow et ne sont jamais
  attendus sur le chemin de soins : un bus Kafka lent ne retarde pas l'ambulance.
- **R10** — un workflow ne démarre que pour un risque `MEDIUM` ou `HIGH`, une chute ou une suspicion d'événement
  cardiaque ; les alertes plus faibles restent sur le tableau de bord.
- **R15** — une alerte non traitée après 3 tentatives (Temporal durablement indisponible) va en file de lettres
  mortes ; un opérateur la rejoue, sans risque de double démarrage puisque l'identifiant du workflow est l'`alertId`.
- Idempotence : `Idempotency-Key` = `{interventionId}:ambulance-dispatch` ou `{interventionId}:emergency-appointment` sur les réservations [IDEMP-KEY].

## Conséquences

- Positif : aucune panne d'un système annexe ne défait des soins engagés ; chaque dégradation est visible (événement
  ou journal) ; les règles sont couvertes par les tests du workflow.
- Négatif : la saga n'est plus « tout ou rien » — des états intermédiaires assumés existent (soins engagés et
  feuille de soins à régulariser) ; l'opérateur a un rôle en cas de panne longue de Temporal.
- Limites connues : le contrat ne possède pas de résultat `CANCELLED` (une annulation est publiée `FAILED`) ; la
  boîte d'envoi interne abandonne au-delà de 256 événements en attente (journalisé) ; les POST d'annulation, de
  publication GraphQL et d'appel à l'IA n'ont pas encore de clé d'idempotence explicite.

## Sources

[MS-SAGA], [AZ-SAGA], [AZ-COMP], [AZ-RETRY], [EIP-PM], [EIP-DLC], [IDEMP-KEY], [RELEASE-IT] ;
`services/care-orchestrator/docs/adr-003-politique-de-degradation.md` et `adr-002` ; registre R10, R14–R17 ;
spécification §7.
