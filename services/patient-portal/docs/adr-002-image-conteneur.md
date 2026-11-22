---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 4, patient-portal)
---

# Image d'exécution `aspnet:10.0.15-noble` + curl plutôt qu'une image *chiseled*

## Contexte et problème

Le brief suggère une image .NET 10 « chiseled/non-root ». Or le bloc `patient-portal` de
`deploy/compose/compose.yaml` (que la tâche ne peut pas modifier) définit le healthcheck
`["CMD", "curl", "-fsS", "http://127.0.0.1:8083/health/ready"]`, et le README de déploiement prévoit `curl` pour les
images .NET. Les images *chiseled* ne contiennent ni shell ni `curl`.

## Facteurs de décision

* Le conteneur doit devenir `healthy` (les dépendants utilisent `condition: service_healthy`).
* Surface d'attaque minimale, utilisateur non root.
* Pas de modification hors du répertoire du service.

## Options envisagées

* `aspnet:10.0.15-noble-chiseled` (sans curl) — healthcheck en échec permanent.
* `aspnet:10.0.15-noble` + `curl` installé, utilisateur `app` (UID 1654).
* Image *chiseled* + binaire de sonde intégré au service (`--healthcheck`) — exige de changer `compose.yaml`.

## Décision

Option 2 : base `mcr.microsoft.com/dotnet/aspnet:10.0.15-noble`, `curl` installé sans paquets recommandés,
exécution sous `$APP_UID` (non root), seules les bibliothèques natives Linux glibc x64/arm64 conservées,
GC station (`DOTNET_gcServer=0`) et globalisation invariante pour la limite de 256 Mio.

### Conséquences

* Bon : compatible avec le contrat de déploiement existant ; non root ; `cap_drop: ALL` et `no-new-privileges` (compose) s'appliquent.
* Moins bon : image plus grande et surface plus large qu'une *chiseled* (shell, apt, curl).

### Confirmation

Phase conteneur : `docker compose --profile apps up -d patient-portal` puis `docker inspect` → `healthy`.

## Plus d'informations

Évolution proposée (tâche de consolidation) : remplacer la sonde compose par une commande `dotnet PatientPortal.Api.dll --healthcheck`
ou un binaire statique, puis passer à `10.0.15-noble-chiseled`.
