# ADR-001 (web) — Client GraphQL : urql et abonnements sur SSE

- Statut : acceptée
- Date : 2026-11-22
- Décideurs : équipe Nabd

## Contexte et problème

L'espace soignant lit le tableau de bord clinique en GraphQL : requêtes (liste paginée, vue 360°), deux mutations
médicales et trois abonnements. La spécification (§6.3) impose le transport **SSE** pour les abonnements, et la
passerelle ne diffuse sans tampon que la route `/api/graphql`. Quel client GraphQL choisir, et comment transporter
les abonnements avec un jeton porteur ?

## Facteurs de décision

- Abonnements en SSE avec l'en-tête `Authorization` (pas de jeton dans l'URL).
- Poids du bundle : le client est servi par une image limitée à 64 Mo et chargé pendant une démonstration.
- Typage de bout en bout à partir du SDL (approche *contract-first*).
- Le modèle de lecture est rafraîchi par les abonnements : un cache normalisé n'apporte presque rien.

## Options envisagées

1. **urql + `graphql-sse`** (retenue).
2. Apollo Client + lien SSE personnalisé.
3. `fetch` et `EventSource` écrits à la main.

## Décision

**urql** avec `cacheExchange` (cache de documents), `fetchExchange` et un `subscriptionExchange` branché sur
**`graphql-sse`** en mode « connexions distinctes » : chaque abonnement est une requête `POST` dont la réponse est
un flux `text/event-stream`. `graphql-sse` s'appuie sur `fetch` et non sur `EventSource`, ce qui permet d'envoyer
le jeton dans `Authorization` — condition pour traverser la validation JWT de la passerelle. Les documents sont
typés par GraphQL Code Generator (*client preset*). Les requêtes partent toujours en `POST`.

Un seul abonnement `alertRaised` est ouvert pour tout l'espace soignant (`AlertFeedProvider`) : en HTTP/1.1, un
navigateur n'ouvre que six connexions par origine, et le flux gRPC-Web en occupe déjà une.

## Conséquences

- Positives : bundle nettement plus léger qu'avec Apollo ; reconnexion automatique des flux ; aucun jeton dans une
  URL ; mêmes documents typés pour requêtes, mutations et abonnements.
- Négatives : pas de cache normalisé — après une mutation, l'écran s'appuie sur l'événement `interventionUpdated`
  (ce qui correspond au cheminement réel : mutation → commande Kafka → workflow → événement).
- Si la passerelle servait le navigateur en HTTP/2, la limite de six connexions ne s'appliquerait plus et
  chaque écran pourrait ouvrir ses propres abonnements.

## Options écartées

- **Apollo Client** : cache normalisé superflu ici, pas de transport SSE natif, bundle nettement plus lourd.
- **`EventSource` natif** : n'accepte pas d'en-tête `Authorization` ; il aurait fallu placer le jeton dans l'URL.
