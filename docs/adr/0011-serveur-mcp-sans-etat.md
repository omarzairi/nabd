---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR-0011 — Serveur MCP sans état, simple façade au-dessus de la passerelle

## Contexte et problème

Le projet expose les capacités de la plateforme à des agents IA (Claude Desktop, Claude Code, l'assistant patient)
par le *Model Context Protocol*. La révision 2026-07-28 de la spécification est une rupture : elle supprime la
poignée de main `initialize`, l'en-tête `Mcp-Session-Id` et la reprise SSE, et fait du serveur une **ressource
protégée OAuth 2.1** [MCP-CHANGES]. Il faut décider du transport, de l'état et de la place du serveur.

## Options envisagées

1. **Transport stdio local** : simple pour un poste, mais pas de multi-utilisateur ni d'autorisation par jeton.
2. **Ancien transport HTTP+SSE avec sessions** : déprécié, et l'état de session empêche la mise à l'échelle.
3. **Streamable HTTP sans état, serveur protégé** [MCP-SPEC], [MCP-AUTH].
4. **Accès direct du serveur MCP aux bases** : contournerait les règles métier et de sécurité des services.

## Décision

Option 3, et refus de l'option 4 :

- SDK officiel `mcp` 2.3.0, `streamable_http_app(stateless_http=True, json_response=True)` : chaque requête est
  autonome, le serveur se réplique sans affinité de session.
- **Ressource protégée** : métadonnées RFC 9728 sous `/.well-known/oauth-protected-resource`, réponse
  `401 + WWW-Authenticate`, Keycloak comme serveur d'autorisation, audience propre au serveur (ADR-0009, R19).
- **Aucune donnée, aucune règle métier** dans le serveur : chaque outil appelle **la passerelle** avec un jeton
  échangé (RFC 8693). Les services aval appliquent leurs règles comme pour n'importe quel client.
- Surface : 9 outils (`search_patients`, `get_patient_summary`, `get_latest_vitals`, `list_active_alerts`,
  `check_cnam_coverage`, `find_available_slots`, `book_appointment`, `get_intervention_status`,
  `translate_message`), 3 ressources (`nabd://patients/{id}/fhir`, `nabd://protocols/news2`, `nabd://cnam/tarifs`),
  2 prompts (`briefing_urgence`, `resume_patient`).
- Garde-fous dans les outils : rôles vérifiés avant l'appel aval, patient confiné à son `patient_id`,
  `Idempotency-Key` déterministe pour `book_appointment` (une relance de l'agent ne crée pas deux rendez-vous),
  journal d'audit des appels.

## Conséquences

- Positif : l'assistant patient interne et les agents externes utilisent **les mêmes outils** ; le serveur est un
  conteneur de 256 Mo sans base ; aucune élévation de privilège possible par le MCP.
- Négatif : pas de notifications poussées par le serveur ni de reprise de flux (conséquence du mode sans état) ;
  un aller-retour de plus par appel (échange de jeton, mis en cache).
- À vérifier en phase conteneurs : la découverte des métadonnées par Claude Desktop à travers la passerelle.

## Sources

[MCP-SPEC], [MCP-CHANGES], [MCP-AUTH], [RFC9728], [RFC8693], [RFC8707], [OAUTH21], [OWASP-LLM-2025] ;
`services/mcp-server/docs/adr-001-sdk-et-autorisation.md` ; `docs/research/02-infrastructure-and-platform.md` §7.2 ;
spécification §8.3.
