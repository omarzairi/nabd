---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 3, cnam-soap)
---

# ADR-004 — Interprétation des règles de liquidation et des fautes métier

## Contexte et énoncé du problème

Le contrat (XSD, WSDL, exemples, jeu de données) et la recherche 03 §A et §D.2 fixent taux, plafonds, délais et codes
d'erreur, mais laissent des cas limites ouverts. La consigne de la tâche demandait aussi « Salma → faute
`DROITS_FERMES` » pour `verifierDroitsCNAM`, alors que le contrat en fait une réponse normale.

## Résultat de la décision

Le moteur de liquidation (`domain.liquidation.Liquidateur`, Java pur) applique, la première règle violée l'emportant :

1. **Prestataire** inconnu ou `conventionne = false` → `PRESTATAIRE_NON_CONVENTIONNE`, même en urgence.
2. **Filière PUBLIQUE** hors structure `secteur: PUBLIC` (« seule accessible en filière PUBLIQUE », jeu de données) →
   `PRESTATAIRE_NON_CONVENTIONNE`, sauf urgence.
3. **Carte expirée** ou **droits fermés** → `CARTE_EXPIREE` / `DROITS_FERMES` ; en **urgence**, la feuille est émise au
   statut `A_REGULARISER` (part CNAM 0, ticket modérateur = total, rien d'imputé). Une urgence n'est jamais refusée :
   la carte expirée est traitée comme les droits fermés (même famille « droits non valides », mapping hub `CLOSED`).
4. **Délai de dépôt** : `dateDepot − dateSoins` > 60 jours en `REMBOURSEMENT`, > 90 jours en `TIERS_PAYANT` →
   `DELAI_DEPOT_DEPASSE` (60 et 90 jours inclus acceptés). `dateDepot < dateSoins` : requête invalide (faute Client
   sans `cnamFault`).
5. **Médicaments** : absent de la liste V/E/I ou `NON_REMBOURSABLE` → `MEDICAMENT_NON_REMBOURSABLE` ; colonne AP sans
   `referenceAccordPrealable` → `ACCORD_PREALABLE_REQUIS`.
6. **Médecin de famille** (filière PRIVEE, hors urgence, sans `orienteParMedecinFamille`) : un MEDECIN autre que le
   médecin de famille de l'assuré, hors spécialités en accès direct (gynéco-obstétrique, ophtalmologie, pédiatrie,
   dentaire — codes `GYNECOLOGY_OBSTETRICS`, `OPHTHALMOLOGY`, `PEDIATRICS`, `DENTISTRY`, hypothèse), avec au moins une
   ligne ni APCI ni dentaire → `MEDECIN_FAMILLE_REQUIS`.
7. **Tarification** : acte → base = min(honoraires, coefficient × valeur de la lettre-clé ; KE 41–90 forfaits ;
   KE > 90 à 1,800 TND ; FORFAIT = tarif du catalogue) ; médicament → facturé = prix public × quantité, base = tarif de
   référence × quantité ; taux du type, ou 100 % si la ligne `lieAPCI` relève d'une décision ACCORDEE en cours (celle
   de `numeroDecisionAPCI` si fourni) ; arrondi au millime le plus proche (demi vers le haut).
8. **Plafond** (PRIVEE, REMBOURSEMENT) : imputation ligne par ligne dans l'ordre de la feuille jusqu'à épuisement du
   reliquat ; `PLAFOND_ATTEINT` seulement si le reliquat est nul **et** que toutes les lignes y sont soumises (une
   feuille mêlant transport ou APCI reste acceptée, les lignes plafonnées à 0). Lignes hors plafond : APCI,
   `TRANSPORT_SANITAIRE`, toute ligne de la filière PUBLIQUE (pas de plafond annuel). `horsPlafond` de la feuille =
   aucune ligne soumise au plafond.

Fautes : `verifierDroitsCNAM` renvoie les droits fermés **dans la réponse** (`droitsOuverts = false`,
`motifFermeture`) comme l'exigent le WSDL, `DroitsAssurance` et `contracts/README.md` ; la faute `DROITS_FERMES` est
levée par `emettreFeuilleDeSoins` hors urgence (exemple `fault-droits-fermes.soap11.xml`, Salma Jaziri). Un
bénéficiaire à rang incohérent avec sa qualité, ou un ayant droit d'un assuré sans ayant droit, donne `ASSURE_INCONNU`
— dans `verifierDroitsCNAM` comme dans `emettreFeuilleDeSoins` (contrôle juste après celui du prestataire, y compris
en urgence : la personne n'est pas un bénéficiaire connu).
Les rejets ne sont pas persistés (faute renvoyée, aucun numéro BS consommé).

### Conséquences

* Bon : les 9 bulletins du jeu de données se recalculent exactement (test dédié), ainsi que les exemples du contrat.
* Neutre : les paliers supérieurs de certaines lettres-clés de la fiche tarifaire CNAM (recherche 03 §A.8) ne sont
  **pas modélisés** : Z > 25 à 1,425 TND, S > 10 à 9,000 TND, I ≥ 20 à 18,000 TND. Le jeu de données partagé ne
  porte qu'une valeur par lettre (Z 1,500 ; S 10,000 ; I 20,000), appliquée à tout coefficient ; seuls les paliers KE
  (forfaits 41–90 et 1,800 TND au-delà de 90) y figurent et sont appliqués. Les ajouter supposerait d'enrichir
  d'abord `seed-data.yaml` (hors périmètre de cnam-soap).
* Neutre : `vignetteJointe` et la cohérence filière/mode de paiement ne sont pas contrôlées (aucun code d'erreur ne les
  couvre) ; les majorations de plafond (ascendants, enfant handicapé, dentaire) ne sont pas modélisées (absentes du
  jeu de données).
