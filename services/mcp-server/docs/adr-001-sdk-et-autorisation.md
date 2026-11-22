---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd (Task 9)
---

# ADR-001 — SDK MCP v2, transport sans état et modèle d'autorisation du serveur MCP

## Contexte et problème

Le serveur MCP expose des données de santé à des agents IA. La spécification MCP 2026-07-28 impose un serveur
protégé conforme OAuth 2.1 (RFC 9728, validation que le jeton a été émis pour le serveur, aucun relais du jeton).
La spécification de conception (§8.3) impose Keycloak comme serveur d'autorisation et l'échange de jeton vers
l'audience `nabd-api` pour les appels aval.

## Décisions

1. **SDK officiel `mcp` 2.3.0** (ligne v2, publiée avec la révision 2026-07-28, qui sert aussi les clients 2025) :
   `MCPServer`, `streamable_http_app(stateless_http=True, json_response=True)`, `TokenVerifier` +
   `AuthSettings` pour les métadonnées RFC 9728 et la réponse `401 + WWW-Authenticate`.
2. **Audience exigée = ce serveur** (`svc-mcp`, ajoutée par la portée Keycloak `delegate-mcp`, ou
   `MCP_RESOURCE_URL`), et non `nabd-api` comme les autres services : un jeton émis pour les API de la plateforme
   ne doit pas ouvrir le serveur MCP (attaque du *confused deputy*). La portée `delegate-mcp` est en plus exigée
   (`403 insufficient_scope`) et annoncée dans `scopes_supported`. Keycloak ne lie pas l'indicateur de ressource
   RFC 8707 au jeton : la vérification d'audience est faite par notre `TokenVerifier`
   (`validate_token_resource=False`).
3. **Échange de jeton RFC 8693** à chaque appel d'outil (cache borné jusqu'à 15 s avant expiration) : client
   confidentiel `svc-mcp` → audience `nabd-api`, même sujet, mêmes rôles, même `patient_id`. Le type
   `DelegatedToken` est le seul accepté par le client de la passerelle ; un échange qui renverrait le jeton
   entrant est rejeté.
4. **Autorisation dans les outils** : rôles de l'opération aval vérifiés avant tout appel ; un patient est confiné
   à son propre `patient_id` ; `Idempotency-Key` déterministe (`uuid5(sujet|patient|créneau)`) pour qu'une
   relance de l'agent ne crée pas deux rendez-vous.

## Conséquences

- Positif : les clients MCP standard découvrent Keycloak par les métadonnées et obtiennent un jeton à la bonne
  audience ; les services aval voient l'utilisateur réel (pas un compte de service tout-puissant).
- Positif : la *Review Focus* (401 + `WWW-Authenticate`, jeton jamais relayé, réservation confinée) est testée de
  bout en bout avec le client MCP officiel.
- Négatif : un client doit demander la portée `delegate-mcp` (documenté) ; l'échange de jeton ajoute un aller-retour
  Keycloak par jeton (amorti par le cache).
- Écart assumé avec le guide commun (« audience `nabd-api` ») pour l'entrée du serveur MCP, au profit de l'exigence
  MCP ; l'audience `nabd-api` reste celle des jetons envoyés en aval.
