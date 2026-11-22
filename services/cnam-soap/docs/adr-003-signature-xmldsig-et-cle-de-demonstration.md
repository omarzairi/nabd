---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 3, cnam-soap)
---

# ADR-003 — Signature XMLDSig enveloppée des feuilles de soins et clé de démonstration

## Contexte et énoncé du problème

`emettreFeuilleDeSoins` renvoie une feuille de soins **certifiée** : le contrat exige une signature XML enveloppée
(`ds:Signature` dernier enfant de `feuilleDeSoinsCertifiee`, référence `URI="#{Id}"`) produite par cnam-soap avec un
certificat de démonstration jamais versionné. Le hub (S5) doit pouvoir vérifier la signature (mapping FHIR
`Provenance.signature`).

## Facteurs de décision

* Algorithmes actuels : RSA-SHA256, SHA-256, C14N exclusive (robuste au déplacement du fragment dans l'enveloppe).
* Vérifiable sans annuaire de confiance dans la démonstration.
* Aucune clé privée dans le dépôt ni sur le disque de l'image.

## Options envisagées

1. Signature WS-Security de toute la réponse SOAP.
2. Signature XMLDSig du seul document certifié, clé générée au build de l'image.
3. Signature XMLDSig du seul document certifié, clé chargée d'un PKCS#12 fourni (`CNAM_SIGNING_KEYSTORE`) ou, à
   défaut, générée en mémoire au démarrage.

## Résultat de la décision

Option 3. `SignatureXml` (API standard `javax.xml.crypto.dsig` du JDK) signe l'élément après marshalling JAXB :
C14N exclusive, RSA-SHA256, empreinte SHA-256, transformations *enveloped-signature* + C14N exclusive,
`KeyInfo` = `KeyName` (`cnam-nabd-demo`) + `X509Data` (certificat). Sans keystore, une paire RSA-3072 et un
certificat auto-signé (Bouncy Castle, validité 1 an, `digitalSignature`/`nonRepudiation`) sont générés en mémoire à
chaque démarrage. Les tests vérifient la signature avec le certificat publié dans `KeyInfo`, constatent qu'une
altération (part CNAM modifiée) l'invalide, et la revérifient après transport HTTP réel.

### Conséquences

* Bon : le document certifié est vérifiable isolément, hors de l'enveloppe SOAP (archivage, FHIR `Provenance`).
* Bon : RSA PKCS#1 v1.5 est déterministe : un rejeu idempotent avec la même clé reproduit la même signature.
* Mauvais : sans keystore, la clé change à chaque redémarrage ; un vérificateur qui épinglerait le certificat doit
  recevoir un PKCS#12 stable via `CNAM_SIGNING_KEYSTORE`. En démonstration, la confiance repose sur le certificat
  embarqué (signature d'intégrité, pas de chaîne de confiance).
* Écart assumé avec la spécification §6.1 (« certificat généré au build ») : générer au démarrage évite de laisser
  une clé privée dans une couche d'image.
