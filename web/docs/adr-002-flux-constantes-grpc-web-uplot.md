# ADR-002 (web) — Constantes en direct : gRPC-Web, tampon hors React et uPlot

- Statut : acceptée
- Date : 2026-11-22
- Décideurs : équipe Nabd

## Contexte et problème

La vue 360° affiche les constantes d'un patient en continu. La source est le RPC à flux serveur
`MonitoringService.WatchVitals` (gRPC), exposé au navigateur en gRPC-Web par la passerelle. La spécification (§16)
laisse le choix de la bibliothèque de graphiques, « performances en flux continu prioritaires ». Comment recevoir
et dessiner ce flux sans dégrader l'interface ?

## Facteurs de décision

- Débit soutenu : plusieurs constantes par capteur, cadence augmentée en cas d'alerte.
- Aucune dépendance à un proxy supplémentaire : la passerelle traduit déjà gRPC-Web ↔ gRPC.
- Code généré depuis `contracts/proto` (pas de message écrit à la main).
- Accessibilité : la courbe ne doit pas être le seul porteur de l'information.

## Options envisagées

1. **Connect (`@connectrpc/connect-web`) + protobuf-es + uPlot** (retenue).
2. `grpc-web` (client officiel) + Recharts.
3. Abonnement GraphQL `vitalsUpdated` + Chart.js.

## Décision

- **Transport** : `createGrpcWebTransport` de Connect, en binaire, avec un intercepteur qui ajoute le jeton ;
  messages générés par `protoc-gen-es` via Buf. Le flux est consommé par un itérateur asynchrone annulable.
- **État** : les échantillons vont dans un `VitalsBuffer` (séries de taille fixe par constante) **hors de l'état
  React**. React ne reçoit que la dernière valeur de chaque constante, au plus une fois par image.
- **Dessin** : **uPlot** (canvas), une trace par constante, repeinte sur une horloge fixe ; fenêtre glissante de
  trois minutes. La valeur numérique à côté de chaque trace est la représentation accessible du signal.
- **Résilience** : reconnexion avec attente exponentielle (plafond 15 s) ; arrêt sur les statuts qui ne se
  corrigent pas seuls (`UNAUTHENTICATED`, `PERMISSION_DENIED`, `INVALID_ARGUMENT`…), affichés en français.

## Conséquences

- Positives : le protocole gRPC est réellement exercé depuis le navigateur ; le rendu reste fluide quel que soit
  le débit ; le tampon se teste sans navigateur ni réseau.
- Négatives : uPlot n'a pas d'intégration React (cycle de vie géré dans un `useEffect`) ; le canvas ne se teste
  pas sous jsdom. Sont testés : la conversion des messages générés (`telemetry.test.ts`, messages construits
  avec `create(…Schema)`), le tampon, et le moniteur alimenté par un vrai appel Connect sur un transport en
  mémoire (`createRouterTransport`, `VitalsMonitor.test.tsx`) — le tracé lui-même n'est pas testé.
- Le score NEWS2 est relu par l'appel unaire `GetVitalsWindow` toutes les cinq secondes plutôt que recalculé dans
  le navigateur : la règle clinique reste à un seul endroit, le service de télémétrie.

## Options écartées

- **`grpc-web` officiel** : génération CommonJS, typage moins bon, pas de protobuf-es.
- **Recharts / Chart.js** : rendu SVG ou réconciliation React à chaque échantillon, inadapté à un flux continu.
- **Abonnement GraphQL** : fonctionnel, mais il aurait retiré le flux gRPC du client alors que le sujet demande
  de consommer chaque protocole.
