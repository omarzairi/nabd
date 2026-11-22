---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0010 — Place de l'IA et garde-fous : jamais dans le chemin d'une alerte

## Contexte et problème

L'IA apporte une vraie valeur (synthèse d'une fiche d'intervention, assistant en langage naturel, signaux
faibles), mais un modèle de langage peut être absent, lent, refuser de répondre ou se tromper. Dans un contexte
médical, deux échecs sont inacceptables : **un modèle qui décide seul**, et **une urgence bloquée parce que l'IA ne
répond pas**. La démonstration doit aussi fonctionner sans Internet ni clé d'API.

## Options envisagées

1. **Pas d'IA** : sûr, mais la demande du projet n'est pas couverte.
2. **IA dans la décision** (le modèle évalue la gravité ou choisit l'orientation) : rejeté — non déterministe, non
   auditable, contraire aux anti-objectifs de la spécification §1.4.
3. **IA en aide à la décision, hors du chemin critique, avec repli déterministe.**

## Décision

Option 3. Règles :

- **Détection et orientation = règles déterministes.** Le score NEWS2 et l'automate de chute vivent dans
  `telemetry` ; l'orientation (ambulance ou téléconsultation) est une règle explicite de l'orchestrateur. Aucun
  modèle n'y participe.
- **L'IA intervient après la décision** : l'étape `AI_BRIEFING` a lieu une fois les secours engagés ; elle a un
  délai court et **aucune nouvelle tentative**.
- **Repli `RULES`** : port `LlmProvider` avec trois adaptateurs — Anthropic (modèle par défaut `claude-opus-5-5`,
  configurable), Ollama (profil `ai-local`, optionnel) et **règles** (sans réseau, ne peut pas échouer). Toute
  erreur, refus, sortie invalide ou dépassement de délai bascule sur les règles ; un disjoncteur (3 échecs → 30 s
  sans appel) évite d'attendre un service en panne [MS-CB].
- **Sorties structurées et traçables** : schéma validé ; chaque affirmation de la fiche référence une donnée
  source présente dans le contexte, sinon la sortie est rejetée.
- **Pseudonymisation** avant tout envoi au modèle : ni nom, ni identifiant CNAM ; journal d'audit.
- **Humain dans la boucle** : la fiche est une aide ; le médecin acquitte ou déclare une fausse alerte.
- **Pré-alertes** de détection d'anomalies (`nabd.ai.anomalies.v1`) : signal faible affiché, jamais décisionnel
  (**R21** : exposées dans le SDL GraphQL).
- **Assistant patient** : client MCP du `mcp-server`, avec un jeton du patient obtenu par échange (ADR-0009) ;
  confiné au `patient_id` du jeton ; les écritures (réservation) sont gardées et confirmées.

## Conséquences

- Positif : la démonstration fonctionne hors ligne ; le comportement en cas de panne de l'IA est testé, pas
  supposé ; les risques OWASP LLM (injection, divulgation, autonomie excessive) sont traités par construction.
- Négatif : la fiche de repli est moins riche que la synthèse du modèle ; la pseudonymisation retire du contexte
  utile — compromis assumé et documenté pour l'assistant, qui conserve les dates saisies par le patient
  (`services/ai-copilot/README.md`).
- Limite : aucune évaluation clinique de la qualité des synthèses ; ce n'est pas un dispositif médical.

## Sources

[OWASP-LLM-2025], [NIST-AI-RMF], [NIST-AI-600-1], [MS-CB], [FOWLER-CB], [RELEASE-IT], [HEX-COCKBURN] ;
`services/ai-copilot/docs/adr-002-port-llm-et-repli.md`, `adr-003-detection-anomalies.md` ; spécification §8.1–8.2.
