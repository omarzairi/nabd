---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR-0009 — Keycloak, échange de jeton et audience par ressource

## Contexte et problème

Trois familles d'appelants : des personnes (patients, soignants, administrateur) dans un navigateur, des services
entre eux, et des agents IA qui agissent **au nom d'une personne**. Les données sont des données de santé : un
patient ne doit voir que les siennes, et un jeton volé ou détourné doit ouvrir le moins de portes possible.

## Options envisagées

1. **Clés d'API par service** : pas d'identité de l'utilisateur final en aval, révocation pénible.
2. **Relais du jeton utilisateur** de service en service : simple, mais un jeton émis pour un service ouvre tous
   les autres (*confused deputy*).
3. **Compte de service tout-puissant** pour l'IA et le MCP : l'aval ne sait plus qui agit, le moindre privilège est
   perdu.
4. **OIDC avec audience par ressource et échange de jeton** [RFC8693], [RFC8707].

## Décision

Option 4, avec **Keycloak 26.8** (Apache-2.0) comme fournisseur d'identité unique, realm `nabd` :

- **Navigateur** : Authorization Code + PKCE S256, client public `nabd-web` [RFC7636], [RFC9700].
- **Services** : *client credentials*, comptes `svc-*` portant le rôle `service` (**R6**).
- **Audience des API** : tout jeton accepté par un service porte `aud ∋ nabd-api` [RFC9068].
- **Défense en profondeur** : la passerelle valide le JWT, puis **chaque service le revalide localement** (JWKS,
  émetteur, audience, rôles `realm_access.roles`) et applique le contrôle par ressource via la revendication
  `patient_id`, en lecture seule pour l'utilisateur [NIST-800-207], [OWASP-API-2023] (API1, BOLA).
- **R2** — exception du legacy : `cnam-soap` n'accepte que WS-Security (`UsernameToken` + `Timestamp`) [WSS111] ;
  le client Web est statique.
- **R4** — les tests de contrat utilisent une clé de signature d'environnement `Testing`, jamais présente dans
  Compose.
- **Délégation à l'IA et au MCP** : les portées `delegate-ai` et `delegate-mcp` ajoutent `svc-ai` / `svc-mcp` à
  l'audience du jeton utilisateur ; ces clients l'**échangent** ensuite contre un jeton d'audience `nabd-api` de
  même sujet, mêmes rôles, même `patient_id` [RFC8693]. Le jeton entrant n'est jamais relayé.
- **R19** — `mcp-server` n'accepte que les jetons émis **pour lui** (audience `svc-mcp` ou son URL de ressource,
  plus la portée `delegate-mcp`), conformément à l'autorisation MCP [MCP-AUTH], [RFC9728]. Cette règle l'emporte,
  pour ce service seulement, sur la règle générale « audience `nabd-api` ».

## Conséquences

- Positif : les services aval voient l'utilisateur réel et appliquent leurs propres règles ; un jeton destiné aux
  API n'ouvre pas le serveur MCP, et inversement ; un seul fournisseur d'identité pour tous les protocoles.
- Négatif : Keycloak est le conteneur le plus lourd du profil `core` (896 Mo) ; un échange de jeton ajoute un
  aller-retour (mis en cache jusqu'à 15 s avant expiration dans `mcp-server`).
- À vérifier en phase conteneurs : l'audience et la portée réellement émises par l'échange de jeton de Keycloak ;
  le client `nabd-e2e` (mot de passe direct) est réservé au développement.

## Sources

[RFC8693], [RFC8707], [RFC9728], [RFC7636], [RFC9700], [RFC9068], [RFC8725], [OAUTH21], [MCP-AUTH],
[NIST-800-207], [OWASP-API-2023], [WSS111], [MS-TOKEN] ; `deploy/compose/README.md` §4–5 ;
`services/mcp-server/docs/adr-001-sdk-et-autorisation.md` ; spécification §9.
