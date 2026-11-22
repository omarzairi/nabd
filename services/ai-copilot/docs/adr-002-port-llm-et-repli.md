---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd (Task 9)
---

# ADR-002 — Port `LlmProvider`, intégration Claude et repli déterministe

## Contexte et problème

La fiche d'intervention est produite au cœur d'une urgence (étape `AI_BRIEFING` du processus) et l'assistant
patient agit sur la plateforme (réservation). Un modèle de langage peut être absent (pas de clé), lent, refuser,
ou produire une sortie inexploitable. Il ne doit jamais bloquer une urgence ni décider seul (spécification §8.1).

## Décision

1. **Port `LlmProvider`** (`app/llm/port.py`) : `generate_briefing(contexte)` et `start_conversation(...)`
   renvoyant une `LlmConversation` dont l'adaptateur conserve la transcription native (les blocs de pensée de
   Claude doivent être renvoyés inchangés). Adaptateurs : `anthropic_adapter`, `ollama_adapter`,
   `rules_adapter` (fiche et assistant par règles, sans réseau, ne peut pas échouer).
2. **Repli** : `asyncio.timeout(LLM_TIMEOUT_SECONDS)` autour de l'appel, puis validation (schéma Pydantic +
   `sourceRef` présents dans le contexte). Toute erreur (`LlmRefusal`, `LlmInvalidOutput`, `LlmError`, délai)
   bascule sur les règles et incrémente un **disjoncteur** (3 échecs → 30 s sans appel, puis essai unique).
3. **Claude** (SDK officiel) : `claude-opus-5-5` par défaut, pensée adaptative + effort explicite (`low` par
   défaut : synthèse et dialogue sous délai), streaming + `get_final_message()`, sorties structurées pour la fiche,
   aucun pré-remplissage, `stop_reason` contrôlé avant lecture (`refusal`, `max_tokens`), **repli serveur sur
   refus** `fallbacks="default"` (bêta `server-side-fallback-2026-07-01`), `max_retries=0`.
4. **Assistant** : boucle d'outils écrite dans le service (`AssistantService._loop`) plutôt que le *tool runner*
   bêta du SDK, car le service doit, à chaque appel : imposer `patientId`, refuser les outils hors périmètre
   patient, valider l'entrée (avec `eager_input_streaming`, l'API ne la valide plus), journaliser l'appel
   (`toolCalls` du contrat) et **pseudonymiser le résultat avant de le rendre au modèle**. La même boucle pilote
   la conversation par règles, d'où un repli homogène.

## Conséquences

- Positif : la Review Focus 3 (« IA indisponible ») est couverte par des tests unitaires (clé absente, délai,
  refus, erreur 529, sortie non conforme, circuit ouvert) ; la réponse est conforme au contrat dans tous les cas.
- Positif : le modèle est interchangeable (Claude, Ollama local) sans toucher aux cas d'usage.
- Négatif : l'effort `low` privilégie la latence ; une évaluation sur cas réels pourrait justifier `medium` pour
  la fiche (variable `LLM_EFFORT`).
- Négatif : le repli serveur sur refus est un bêta ; sur une plateforme qui ne l'offre pas, le refus mène
  directement à la fiche par règles (comportement sûr).
