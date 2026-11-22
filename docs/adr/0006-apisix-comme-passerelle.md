---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0006 — Apache APISIX comme API Gateway (plutôt qu'Envoy ou Kong)

## Contexte et problème

Le sujet exige une API Gateway centralisant les accès d'un client Web unique. Ce client parle quatre protocoles :
REST, GraphQL (dont SSE), gRPC (un navigateur ne sait faire que du gRPC-Web) et SOAP (explorateur réservé à
l'administration). La passerelle doit valider les jetons Keycloak, limiter le débit, exporter des traces, et tenir
dans un conteneur léger.

## Options envisagées (éditions libres uniquement, `docs/research/02` §1)

| Passerelle | gRPC-Web → gRPC | SOAP / XML | JWT / OIDC | Constat |
|---|---|---|---|---|
| **Apache APISIX 3.20** (Apache-2.0) | oui (`grpc-web`) | oui (`body-transformer`) | oui | Mode *standalone* : un fichier YAML, **pas d'etcd** |
| Envoy 1.40 (Apache-2.0) | oui | simple relais | oui | Très léger ; transformer du XML demande du Lua ou du Wasm |
| Kong OSS 3.9 (Apache-2.0) | oui | non (greffons Enterprise) | JWT seulement, OIDC payant | Ligne libre figée en 3.9 |
| KrakenD CE | non (Enterprise) | non (Enterprise) | oui | Éliminée |
| Traefik OSS | oui | simple relais | non (offre commerciale) | Éliminée |

## Décision

**APISIX 3.20 en mode standalone** (`platform/gateway/apisix.yaml`), seul port publié de la plateforme
(`http://localhost:8000`), limité à 256 Mo. Elle assure :

- le **routage** par préfixe vers chaque service [AZ-GWROUTE] ;
- le **délestage** transverse [AZ-GWOFF] : validation locale du JWT (signature, expiration, émetteur, audience),
  CORS, limitation de débit, taille maximale des corps (2 Mio), en-têtes de sécurité, `X-Request-Id`, spans
  OpenTelemetry ;
- la conversion **gRPC-Web → gRPC** pour le flux de constantes vers le navigateur [GRPC-WEB] ;
- une **traduction de protocole en périphérie**, à but pédagogique : `POST /api/cnam-json/droits` transforme un JSON
  en enveloppe SOAP `verifierDroitsCNAM` et la réponse SOAP en JSON.

Décisions associées :

- **R2** — la passerelle ne remplace pas la sécurité des services : chacun revalide le JWT (ADR-0009) ; `cnam-soap`
  reste en WS-Security seul.
- **R3** — pour la démonstration JSON→SOAP, la passerelle injecte un `UsernameToken` `svc-gateway` en
  `PasswordText` sur le réseau interne ; `cnam-soap` restreint ce compte à `verifierDroitsCNAM` (`cnam-soap`
  ADR-002). Limite de démonstration documentée.

## Conséquences

- Positif : une seule pièce couvre les quatre protocoles sans module payant ; configuration déclarative et
  versionnée ; la logique métier reste hors de la passerelle (elle ne compose ni n'agrège [MS-APIGW]).
- Négatif : greffons écrits en Lua, moins répandus qu'Envoy ; les clients Connect doivent utiliser le transport
  gRPC-Web.
- Points à corriger avant la phase conteneurs (liste complète dans arc42 §11) : `body-transformer` qui réécrit les
  corps d'erreur de la passerelle, ordre des greffons validation/authentification, limitation de débit indexée sur
  l'adresse distante.
- Évolution : sur Kubernetes, l'API Gateway standard (Envoy Gateway) est le successeur naturel d'Ingress.

## Sources

[MS-APIGW], [AZ-GWROUTE], [AZ-GWOFF], [AZ-GWAGG], [GRPC-WEB], [NFLX-ZUUL1] ;
`docs/research/02-infrastructure-and-platform.md` §0 et §1 ; `deploy/compose/README.md` §6.
