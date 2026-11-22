---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 3, cnam-soap)
---

# ADR-001 — Contrat d'abord : JAXB généré depuis `cnam.xsd` et WSDL publié à l'identique

## Contexte et énoncé du problème

Le service SOAP `cnam-soap` (S1) est décrit par `contracts/wsdl/cnam.wsdl` et `contracts/wsdl/cnam.xsd`, source de
vérité de la plateforme (spécification §6, approche *contract-first*). Le hub d'intégration (S5) génère aussi ses
types depuis ces fichiers. Il faut que le code Java ne puisse pas diverger du contrat et que la documentation publiée
(`/ws/cnam.wsdl`) soit exactement le contrat.

## Facteurs de décision

* Aucune copie du XSD dans le service (une copie finit toujours par diverger).
* WSDL publié identique au contrat (commentaires et documentation française compris).
* Validation XSD des messages entrants et sortants (spécification §13, « validation XSD des messages SOAP »).
* Deux liaisons du contrat : SOAP 1.1 sur `/ws/cnam`, SOAP 1.2 sur `/ws/cnam/soap12`.

## Options envisagées

1. WSDL généré dynamiquement par Spring-WS (`DefaultWsdl11Definition`) à partir du XSD.
2. `SimpleWsdl11Definition` servant le fichier du contrat via le gestionnaire WSDL de Spring-WS.
3. Fichiers du contrat copiés dans le jar au build et servis octet pour octet.

## Résultat de la décision

Option 3. Le `jaxb-maven-plugin` génère `tn.nabd.cnam.v1.*` depuis `../../contracts/wsdl/cnam.xsd` (liaisons
`xs:date` → `LocalDate`, `xs:dateTime` → `OffsetDateTime`, `xs:gYear` → `Year`), et `maven-resources-plugin` copie
`cnam.wsdl` et `cnam.xsd` dans `target/classes/wsdl/`. Un `MessageDispatcherServlet` spécialisé sert
`GET /ws/cnam.wsdl` et `GET /ws/cnam.xsd` (importé par le WSDL en `schemaLocation="cnam.xsd"`) octet pour octet.
Deux servlets de dispatch partagent les mêmes endpoints, chacune avec sa fabrique SAAJ (1.1 et 1.2).
Un `PayloadValidatingInterceptor` valide requêtes et réponses contre le même XSD, après WS-Security.

### Conséquences

* Bon : un changement de contrat casse la compilation ou les tests du service ; le test HTTP compare les octets
  publiés aux fichiers de `contracts/`.
* Bon : le Dockerfile copie `contracts/` (contexte de build = racine du dépôt), sans duplication.
* Neutre : l'adresse `soap:address` publiée est l'adresse interne `http://cnam-soap:8081/ws/cnam` du contrat (pas de
  réécriture selon l'hôte appelant), conforme au choix « documentation = contrat ».
* Mauvais : l'option 2 était plus idiomatique, mais son transformateur XML ré-sérialise le document (perte des
  commentaires du contrat).
