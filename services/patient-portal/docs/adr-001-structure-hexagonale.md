---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 4, patient-portal)
---

# Structure hexagonale en trois projets, cœur applicatif dans l'assemblage Domain

## Contexte et problème

Le guide d'implémentation impose une architecture hexagonale (domaine pur → application avec ports → adaptateurs) et
le brief de la tâche 4 fixe la disposition `PatientPortal.Api`, `PatientPortal.Domain`, `PatientPortal.Infrastructure`,
`PatientPortal.Tests`. Où placer les cas d'utilisation et les ports sans ajouter de projet ?

## Facteurs de décision

* Respect de la disposition du brief (relue par le contrôleur).
* Cœur testable sans infrastructure ; dépendances dirigées vers l'intérieur.
* Simplicité pour un service de taille moyenne.

## Options envisagées

* Quatre projets (ajout de `PatientPortal.Application`).
* Trois projets, couche application dans l'assemblage `PatientPortal.Domain` (espace de noms `PatientPortal.Domain.Application`).
* Cas d'utilisation dans l'API (Minimal APIs « épaisses »).

## Décision

Option 2 : `PatientPortal.Domain` contient le modèle (agrégats, événements) **et** le cœur applicatif (cas
d'utilisation, ports `IPortalUnitOfWork`, `IPortalQueries`, `IIdGenerator`, `Actor`). Cet assemblage ne référence
aucun paquet (seulement la BCL). L'infrastructure implémente les ports ; l'API les appelle.

### Conséquences

* Bon : disposition du brief respectée ; le cœur n'a aucune dépendance EF/ASP.NET (vérifiable dans le `.csproj`).
* Bon : l'autorisation au niveau ressource (BOLA) est une règle métier testée dans le cœur (`Actor.EnsureCanAccessPatient`).
* Moins bon : la frontière domaine/application n'est qu'un espace de noms ; une discipline de revue est nécessaire.

### Confirmation

`PatientPortal.Domain.csproj` ne contient aucune `PackageReference` ; les tests du domaine s'exécutent sans base.

## Plus d'informations

Les cas d'utilisation sont testés contre l'adaptateur EF Core sur SQLite en mémoire (en processus, sans conteneur),
ce qui exerce aussi les contraintes relationnelles (index unique partiel, jetons de concurrence).
