// Generated from contracts/openapi/integration-hub.v1.yaml by `npm run codegen:rest` — do not edit.
export interface paths {
    "/fhir/Patient/{patientId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant plateforme du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        /**
         * Lire le patient au format FHIR
         * @description Renvoie la ressource FHIR `Patient` construite à partir du dossier patient certifié de la CNAM
         *     (SOAP `consulterDossierPatient`) : identité, identifiant unique CNAM et médecin référent.
         */
        get: operations["readFhirPatient"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fhir/CoverageEligibilityRequest/$check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Vérifier la couverture CNAM d'un patient
         * @description Traduit la demande en SOAP `verifierDroitsCNAM` et renvoie une `CoverageEligibilityResponse` : droits
         *     ouverts ou fermés (`insurance.inforce`), plafond annuel et consommation (`allowedMoney` / `usedMoney`),
         *     reste à charge en pourcentage (`copay-percent` = 100 − taux). Aucune issue métier n'est une erreur HTTP :
         *     droits fermés ou carte expirée → `insurance.inforce = false` (+ `disposition`) ; assuré inconnu →
         *     `outcome = error` et `error.code = ASSURE_INCONNU` ; toujours en `200`. Le `404` ne concerne qu'un `patientId`
         *     inconnu de la plateforme, le `422` qu'une demande FHIR incohérente. Un patient ne vérifie que sa propre
         *     couverture : toute autre référence (identifiant plateforme ou CNAM) répond `403`, avant tout `404`.
         */
        post: operations["checkCoverageEligibility"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fhir/ExplanationOfBenefit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Rechercher l'historique certifié des prises en charge
         * @description Traduit en SOAP `consulterHistorique` et renvoie un `Bundle` de type `searchset` : un
         *     `ExplanationOfBenefit` par bulletin de soins liquidé, avec le solde du plafond annuel dans `benefitBalance`.
         *     Par défaut, la période couvre l'exercice en cours.
         */
        get: operations["searchExplanationOfBenefit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fhir/Claim/$submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Soumettre une feuille de soins
         * @description Traduit la `Claim` en SOAP `emettreFeuilleDeSoins`, vérifie la signature XMLDSig de la feuille certifiée et
         *     renvoie une `ClaimResponse`. `priority = stat` signale une urgence : la feuille est alors émise même si les
         *     droits sont fermés (`outcome = queued`, « à régulariser »). Idempotent sur `Claim.identifier`.
         *     Un rejet métier de la CNAM (délai de dépôt, médecin de famille requis…) est renvoyé en `422`.
         */
        post: operations["submitClaim"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/translate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Traduire un message entre protocoles
         * @description **Laboratoire de traduction.** Reçoit un message métier dans l'une des représentations prises en charge,
         *     le normalise vers le modèle canonique FHIR R5, puis renvoie **toutes** les représentations du même
         *     message ainsi que la liste ordonnée des *Enterprise Integration Patterns* appliqués. Opération pure : aucun
         *     appel à la CNAM, aucun effet de bord.
         *
         *     | `messageType` | Élément SOAP / XML | Message Protobuf (`nabd.coverage.v1`) | Ressource FHIR |
         *     |---|---|---|---|
         *     | `CHECK_COVERAGE_REQUEST` | `verifierDroitsCNAM` | `CheckCoverageRequest` | `CoverageEligibilityRequest` |
         *     | `CHECK_COVERAGE_RESPONSE` | `verifierDroitsCNAMResponse` | `CheckCoverageResponse` | `CoverageEligibilityResponse` |
         *     | `ISSUE_CARE_SHEET_REQUEST` | `emettreFeuilleDeSoins` | `IssueCareSheetRequest` | `Claim` |
         *     | `ISSUE_CARE_SHEET_RESPONSE` | `emettreFeuilleDeSoinsResponse` | `IssueCareSheetResponse` | `ClaimResponse` |
         *     | `GET_CERTIFIED_HISTORY_REQUEST` | `consulterHistorique` | `GetCertifiedHistoryRequest` | paramètres de recherche `ExplanationOfBenefit` |
         *     | `GET_CERTIFIED_HISTORY_RESPONSE` | `consulterHistoriqueResponse` | `GetCertifiedHistoryResponse` | `Bundle` d'`ExplanationOfBenefit` |
         *     | `COMPARE_PRESTATIONS_REQUEST` | `comparerPrisesEnCharge` | `ComparePrestationsRequest` | deux `Claim` (`use = predetermination`) |
         *     | `COMPARE_PRESTATIONS_RESPONSE` | `comparerPrisesEnChargeResponse` | `ComparePrestationsResponse` | deux `ClaimResponse` |
         *     | `GET_PATIENT_RECORD_REQUEST` | `consulterDossierPatient` | `GetPatientRecordRequest` | lecture `Patient` |
         *     | `GET_PATIENT_RECORD_RESPONSE` | `consulterDossierPatientResponse` | `GetPatientRecordResponse` | `Bundle` (`Patient`, `Condition`, `AllergyIntolerance`, `MedicationRequest`) |
         *
         *     Le champ `payload` est le texte du message ; pour `application/x-protobuf`, c'est le message binaire encodé
         *     en base64. Dans les représentations SOAP/XML, le patient est désigné par son identifiant unique CNAM ; dans
         *     les représentations JSON, FHIR et Protobuf, par son identifiant plateforme.
         */
        post: operations["translateMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/live": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Sonde de vivacité
         * @description Indique que le processus répond. Aucune dépendance n'est vérifiée.
         */
        get: operations["getLiveness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Sonde de disponibilité
         * @description Indique que le service peut traiter des requêtes (service SOAP CNAM joignable, disjoncteur fermé).
         */
        get: operations["getReadiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** @description Détail d'un problème (RFC 9457) ; `code` et `traceId` sont des extensions Nabd. */
        Problem: {
            /**
             * Format: uri
             * @description URI identifiant le type de problème.
             */
            type: string;
            /** @description Résumé court, en français. */
            title: string;
            /** @description Code de statut HTTP. */
            status: number;
            /** @description Explication propre à cette occurrence. */
            detail?: string;
            /**
             * Format: uri-reference
             * @description URI de la requête en cause.
             */
            instance?: string;
            /** @description Code d'erreur stable, exploitable par programme. */
            code?: string;
            /** @description Identifiant de trace W3C. */
            traceId?: string;
        };
        /** @description État de santé du service. */
        HealthStatus: {
            /**
             * @description État global.
             * @enum {string}
             */
            status: "UP" | "DOWN";
            /** @description État de chaque dépendance vérifiée. */
            checks?: {
                [key: string]: "UP" | "DOWN";
            };
        };
        /** @description Type FHIR `Coding`. */
        FhirCoding: {
            /** @description URI du système de codage. */
            system?: string;
            /** @description Code. */
            code?: string;
            /** @description Libellé. */
            display?: string;
        };
        /** @description Type FHIR `CodeableConcept`. */
        FhirCodeableConcept: {
            /** @description Codages du concept. */
            coding?: components["schemas"]["FhirCoding"][];
            /** @description Texte libre. */
            text?: string;
        };
        /** @description Type FHIR `Identifier`. */
        FhirIdentifier: {
            /** @description Usage (`official`, `usual`…). */
            use?: string;
            /** @description Espace de nommage de l'identifiant (voir `mapping-cnam.md`, §2). */
            system?: string;
            /** @description Valeur de l'identifiant. */
            value: string;
        };
        /** @description Type FHIR `Reference` ; au moins `reference`, `identifier` ou `display`. */
        FhirReference: {
            /** @description Référence relative, ex. `Patient/0190a000-0000-7000-8000-000000000001`. */
            reference?: string;
            identifier?: components["schemas"]["FhirIdentifier"];
            /** @description Libellé. */
            display?: string;
        };
        /** @description Type FHIR `Money` — montant en dinars tunisiens à 3 décimales (millimes / 1000). */
        FhirMoney: {
            /** @description Montant en TND. */
            value: number;
            /**
             * @description Code ISO 4217.
             * @constant
             */
            currency: "TND";
        };
        /** @description Type FHIR `Period`. */
        FhirPeriod: {
            /** @description Début (date ou date-heure). */
            start?: string;
            /** @description Fin (date ou date-heure). */
            end?: string;
        };
        /** @description Type FHIR `Quantity` (sous-ensemble). */
        FhirQuantity: {
            /** @description Valeur numérique. */
            value: number;
            /** @description Unité. */
            unit?: string;
        };
        /** @description Ressource FHIR `OperationOutcome` — format d'erreur des points d'accès `/fhir/`. */
        FhirOperationOutcome: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "OperationOutcome";
            /** @description Problèmes rencontrés. */
            issue: {
                /**
                 * @description Gravité.
                 * @enum {string}
                 */
                severity: "fatal" | "error" | "warning" | "information";
                /**
                 * @description Type de problème FHIR (voir `mapping-cnam.md`, §7).
                 * @enum {string}
                 */
                code: "invalid" | "login" | "forbidden" | "not-found" | "conflict" | "business-rule" | "throttled" | "transient" | "timeout" | "exception";
                /** @description Code d'erreur CNAM (système `cnam-code-erreur`), le cas échéant. */
                details?: components["schemas"]["FhirCodeableConcept"];
                /** @description Message lisible en français. */
                diagnostics?: string;
            }[];
        };
        /** @description Ressource FHIR `Patient` (voir `mapping-portal.md`, §2 et `mapping-cnam.md`, §6). */
        FhirPatient: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "Patient";
            /**
             * Format: uuid
             * @description Identifiant plateforme du patient.
             */
            id: string;
            /** @description Identifiants, dont l'identifiant unique CNAM. */
            identifier: components["schemas"]["FhirIdentifier"][];
            /** @description Noms du patient. */
            name: {
                /** @description Nom de famille. */
                family?: string;
                /** @description Prénoms. */
                given?: string[];
            }[];
            /**
             * @description Sexe administratif.
             * @enum {string}
             */
            gender?: "male" | "female" | "other" | "unknown";
            /**
             * Format: date
             * @description Date de naissance.
             */
            birthDate?: string;
            /** @description Médecin référent. */
            generalPractitioner?: components["schemas"]["FhirReference"][];
        };
        /** @description Ressource FHIR `CoverageEligibilityRequest` (voir `mapping-cnam.md`, §3). */
        FhirCoverageEligibilityRequest: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "CoverageEligibilityRequest";
            /**
             * @description État de la demande.
             * @enum {string}
             */
            status: "active";
            /** @description Objet de la demande. */
            purpose: ("auth-requirements" | "benefits" | "discovery" | "validation")[];
            /** @description Patient (`Patient/{patientId}`). */
            patient: components["schemas"]["FhirReference"];
            /**
             * Format: date
             * @description Date des soins ; par défaut la date du jour.
             */
            servicedDate?: string;
            /**
             * Format: date-time
             * @description Date de création de la demande.
             */
            created: string;
            /** @description Prestataire demandeur (code conventionnel) ; par défaut l'établissement Nabd. */
            provider?: components["schemas"]["FhirReference"];
            /** @description Assureur (CNAM). */
            insurer: components["schemas"]["FhirReference"];
            /** @description Prestations envisagées ; `category` porte le type de prestation CNAM. */
            item?: {
                category?: components["schemas"]["FhirCodeableConcept"];
            }[];
        };
        /** @description Ressource FHIR `CoverageEligibilityResponse` (voir `mapping-cnam.md`, §3). */
        FhirCoverageEligibilityResponse: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "CoverageEligibilityResponse";
            /**
             * @description État de la réponse.
             * @enum {string}
             */
            status: "active";
            /** @description Objet de la demande d'origine. */
            purpose: string[];
            patient: components["schemas"]["FhirReference"];
            /**
             * Format: date-time
             * @description Date de la vérification.
             */
            created: string;
            insurer: components["schemas"]["FhirReference"];
            /**
             * @description `complete` : vérification effectuée ; `error` : assuré inconnu (voir `error`).
             * @enum {string}
             */
            outcome: "queued" | "complete" | "error" | "partial";
            /** @description Message de la CNAM (ex. motif de fermeture des droits). */
            disposition?: string;
            /** @description Couverture du patient. */
            insurance?: {
                /** @description Vrai si les droits sont ouverts à la date des soins. */
                inforce: boolean;
                benefitPeriod?: components["schemas"]["FhirPeriod"];
                /** @description Garanties par type de prestation. */
                item?: {
                    category?: components["schemas"]["FhirCodeableConcept"];
                    /** @description Vrai si la prestation n'est pas couverte. */
                    excluded?: boolean;
                    /** @description Garanties : `benefit` (plafond annuel) et `copay-percent` (reste à charge en %). */
                    benefit?: {
                        type: components["schemas"]["FhirCodeableConcept"];
                        allowedMoney?: components["schemas"]["FhirMoney"];
                        usedMoney?: components["schemas"]["FhirMoney"];
                        /** @description Valeur entière (pourcentage de reste à charge). */
                        allowedUnsignedInt?: number;
                    }[];
                }[];
            }[];
            /** @description Erreurs métier (code d'erreur CNAM). */
            error?: {
                code: components["schemas"]["FhirCodeableConcept"];
            }[];
        };
        /** @description Ligne de `Claim` — acte (lettre-clé, coefficient) ou médicament (CODE_PCT, quantité). */
        FhirClaimItem: {
            /** @description Rang de la ligne. */
            sequence: number;
            /** @description Type de prestation CNAM. */
            category?: components["schemas"]["FhirCodeableConcept"];
            /** @description Lettre-clé (acte) ou CODE_PCT (médicament) ; `text` porte le code de l'acte. */
            productOrService: components["schemas"]["FhirCodeableConcept"];
            /** @description Coefficient de l'acte ou nombre de boîtes. */
            quantity?: components["schemas"]["FhirQuantity"];
            /** @description Montant facturé. */
            net?: components["schemas"]["FhirMoney"];
        };
        /** @description Ressource FHIR `Claim` — feuille de soins (voir `mapping-cnam.md`, §4). */
        FhirClaim: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "Claim";
            /** @description Référence émetteur — clé d'idempotence (ex. identifiant d'intervention). */
            identifier: components["schemas"]["FhirIdentifier"][];
            /**
             * @description État.
             * @enum {string}
             */
            status: "active";
            /** @description `professional` (actes) ou `pharmacy` (médicaments). */
            type: components["schemas"]["FhirCodeableConcept"];
            /**
             * @description `claim` : facturation ; `predetermination` : simulation.
             * @enum {string}
             */
            use: "claim" | "predetermination";
            patient: components["schemas"]["FhirReference"];
            /** @description Date des soins (date ou date-heure). */
            created: string;
            /** @description Prestataire (code conventionnel). */
            provider: components["schemas"]["FhirReference"];
            /** @description `stat` : urgence ; `normal` sinon. */
            priority?: components["schemas"]["FhirCodeableConcept"];
            /** @description Actes et médicaments facturés. */
            item: components["schemas"]["FhirClaimItem"][];
        };
        /** @description Élément de décompte : `eligible` (base), `eligpercent` (taux), `benefit` (part CNAM), `copay` (reste à charge). */
        FhirAdjudication: {
            category: components["schemas"]["FhirCodeableConcept"];
            amount?: components["schemas"]["FhirMoney"];
            quantity?: components["schemas"]["FhirQuantity"];
        };
        /** @description Total par catégorie : `submitted` (facturé), `benefit` (part CNAM), `copay` (ticket modérateur). */
        FhirTotal: {
            category: components["schemas"]["FhirCodeableConcept"];
            amount: components["schemas"]["FhirMoney"];
        };
        /** @description Ressource FHIR `ClaimResponse` — feuille de soins certifiée (voir `mapping-cnam.md`, §4). */
        FhirClaimResponse: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "ClaimResponse";
            /** @description Numéro du bulletin de soins. */
            identifier?: components["schemas"]["FhirIdentifier"][];
            /**
             * @description État.
             * @enum {string}
             */
            status: "active";
            type: components["schemas"]["FhirCodeableConcept"];
            /**
             * @description Reprend `Claim.use`.
             * @enum {string}
             */
            use: "claim" | "predetermination";
            patient: components["schemas"]["FhirReference"];
            /**
             * Format: date-time
             * @description Date d'émission.
             */
            created: string;
            insurer: components["schemas"]["FhirReference"];
            /**
             * @description `complete` : acceptée ; `queued` : à régulariser (urgence sans droits ouverts) ; `error` : rejetée.
             * @enum {string}
             */
            outcome: "queued" | "complete" | "error" | "partial";
            /** @description Message de la CNAM. */
            disposition?: string;
            /** @description Décompte ligne par ligne. */
            item?: {
                /** @description Rang de la ligne de `Claim` correspondante. */
                itemSequence: number;
                /** @description Éléments du décompte. */
                adjudication: components["schemas"]["FhirAdjudication"][];
            }[];
            /** @description Totaux de la feuille. */
            total?: components["schemas"]["FhirTotal"][];
            /** @description Paiement de la CNAM. */
            payment?: {
                amount?: components["schemas"]["FhirMoney"];
            };
        };
        /** @description Ressource FHIR `ExplanationOfBenefit` — bulletin de soins liquidé (voir `mapping-cnam.md`, §5). */
        FhirExplanationOfBenefit: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "ExplanationOfBenefit";
            /** @description Numéro du bulletin de soins. */
            identifier?: components["schemas"]["FhirIdentifier"][];
            /**
             * @description État.
             * @enum {string}
             */
            status: "active";
            /**
             * @description Usage.
             * @enum {string}
             */
            use: "claim";
            patient: components["schemas"]["FhirReference"];
            /** @description Date de dépôt. */
            created: string;
            insurer: components["schemas"]["FhirReference"];
            provider?: components["schemas"]["FhirReference"];
            /**
             * @description Issue de la liquidation.
             * @enum {string}
             */
            outcome: "queued" | "complete" | "error" | "partial";
            /** @description Totaux du bulletin. */
            total?: components["schemas"]["FhirTotal"][];
            /** @description Solde du plafond annuel (`allowedMoney` = plafond, `usedMoney` = consommé). */
            benefitBalance?: {
                category: components["schemas"]["FhirCodeableConcept"];
                /** @description Montants du solde. */
                financial?: {
                    type: components["schemas"]["FhirCodeableConcept"];
                    allowedMoney?: components["schemas"]["FhirMoney"];
                    usedMoney?: components["schemas"]["FhirMoney"];
                }[];
            }[];
        };
        /** @description Ressource FHIR `Bundle` de type `searchset` contenant des `ExplanationOfBenefit`. */
        FhirExplanationOfBenefitBundle: {
            /**
             * @description Type de ressource.
             * @constant
             */
            resourceType: "Bundle";
            /**
             * @description Type de lot.
             * @constant
             */
            type: "searchset";
            /** @description Nombre de résultats. */
            total: number;
            /** @description Résultats. */
            entry: {
                /** @description URL absolue de la ressource. */
                fullUrl?: string;
                resource: components["schemas"]["FhirExplanationOfBenefit"];
            }[];
        };
        /**
         * @description Représentation du message fourni : enveloppe SOAP, XML métier (élément du schéma `cnam.xsd`), JSON métier
         *     (rendu JSON du message Protobuf, noms camelCase), ressource FHIR R5 ou Protobuf binaire (base64).
         * @enum {string}
         */
        SourceContentType: "application/soap+xml" | "application/xml" | "application/json" | "application/fhir+json" | "application/x-protobuf";
        /**
         * @description Message métier traduit (requête ou réponse d'une des cinq opérations de couverture).
         * @enum {string}
         */
        MessageType: "CHECK_COVERAGE_REQUEST" | "CHECK_COVERAGE_RESPONSE" | "ISSUE_CARE_SHEET_REQUEST" | "ISSUE_CARE_SHEET_RESPONSE" | "GET_CERTIFIED_HISTORY_REQUEST" | "GET_CERTIFIED_HISTORY_RESPONSE" | "COMPARE_PRESTATIONS_REQUEST" | "COMPARE_PRESTATIONS_RESPONSE" | "GET_PATIENT_RECORD_REQUEST" | "GET_PATIENT_RECORD_RESPONSE";
        /**
         * @description *Enterprise Integration Pattern* (Hohpe & Woolf) ou pattern DDD nommé dans le code du service de médiation.
         * @enum {string}
         */
        IntegrationPattern: "CANONICAL_DATA_MODEL" | "MESSAGE_TRANSLATOR" | "NORMALIZER" | "CONTENT_BASED_ROUTER" | "CONTENT_ENRICHER" | "ANTI_CORRUPTION_LAYER" | "CIRCUIT_BREAKER" | "DEAD_LETTER_CHANNEL";
        /** @description Message à traduire. */
        TranslateRequest: {
            sourceContentType: components["schemas"]["SourceContentType"];
            messageType: components["schemas"]["MessageType"];
            /** @description Texte du message (XML ou JSON) ; base64 du message binaire pour `application/x-protobuf`. */
            payload: string;
        };
        /** @description Toutes les représentations du message et les patterns appliqués. */
        TranslateResponse: {
            messageType: components["schemas"]["MessageType"];
            sourceContentType: components["schemas"]["SourceContentType"];
            /** @description Le même message dans chaque représentation. */
            representations: {
                /** @description Enveloppe SOAP 1.1 (`application/soap+xml`). */
                soapXml: string;
                /** @description Élément métier du schéma `cnam.xsd` (`application/xml`). */
                xml: string;
                /** @description JSON métier (`application/json`). */
                json: Record<string, never>;
                /** @description Ressource du modèle canonique FHIR R5 (`application/fhir+json`). */
                fhirJson: {
                    /** @description Type de ressource FHIR. */
                    resourceType: string;
                };
                /** @description Message Protobuf (`application/x-protobuf`) et son rendu JSON canonique. */
                protobuf: {
                    /** @description Nom complet du message, ex. `nabd.coverage.v1.CheckCoverageRequest`. */
                    messageName: string;
                    /** @description Message binaire encodé en base64. */
                    base64: string;
                    /** @description Rendu JSON canonique du message Protobuf (ProtoJSON). */
                    json: Record<string, never>;
                };
            };
            /** @description Patterns appliqués, dans l'ordre d'exécution. */
            patterns: {
                name: components["schemas"]["IntegrationPattern"];
                /** @description Ce que le pattern a fait pour ce message. */
                description: string;
            }[];
            /** @description Durée de la traduction, en millisecondes. */
            durationMs?: number;
        };
    };
    responses: {
        /** @description Ressource FHIR invalide ou paramètre mal formé. */
        FhirBadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description Jeton absent, expiré ou invalide. */
        FhirUnauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description Rôle insuffisant, patient non autorisé ou prestataire non conventionné. */
        FhirForbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description Patient inconnu de la plateforme, ou assuré inconnu de la CNAM (hors `$check`, qui répond alors `200`). */
        FhirNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description Rejet métier de la CNAM (le code d'erreur CNAM figure dans `issue.details`). */
        FhirBusinessRule: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description CNAM injoignable ou disjoncteur ouvert ; réessayer plus tard. */
        FhirUnavailable: {
            headers: {
                "Retry-After": components["headers"]["RetryAfter"];
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description Erreur inattendue. */
        FhirError: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/fhir+json": components["schemas"]["FhirOperationOutcome"];
            };
        };
        /** @description Requête invalide (corps illisible, type de contenu source non pris en charge). */
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Jeton absent, expiré ou invalide. */
        Unauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Rôle insuffisant. */
        Forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Le contenu de `payload` ne correspond pas au `messageType` annoncé ou n'est pas valide pour son schéma. */
        UnprocessableContent: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Limite de débit atteinte. */
        TooManyRequests: {
            headers: {
                "Retry-After": components["headers"]["RetryAfter"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Erreur inattendue du serveur. */
        InternalError: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
    };
    parameters: {
        /**
         * @description Identifiant plateforme du patient (UUIDv7).
         * @example 0190a000-0000-7000-8000-000000000001
         */
        PatientId: string;
    };
    requestBodies: never;
    headers: {
        /**
         * @description Délai en secondes avant de réessayer.
         * @example 30
         */
        RetryAfter: number;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    readFhirPatient: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant plateforme du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Ressource `Patient`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/fhir+json": components["schemas"]["FhirPatient"];
                };
            };
            401: components["responses"]["FhirUnauthorized"];
            403: components["responses"]["FhirForbidden"];
            404: components["responses"]["FhirNotFound"];
            503: components["responses"]["FhirUnavailable"];
            default: components["responses"]["FhirError"];
        };
    };
    checkCoverageEligibility: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/fhir+json": components["schemas"]["FhirCoverageEligibilityRequest"];
            };
        };
        responses: {
            /** @description Résultat de la vérification (droits ouverts, fermés ou assuré inconnu). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/fhir+json": components["schemas"]["FhirCoverageEligibilityResponse"];
                };
            };
            400: components["responses"]["FhirBadRequest"];
            401: components["responses"]["FhirUnauthorized"];
            403: components["responses"]["FhirForbidden"];
            404: components["responses"]["FhirNotFound"];
            422: components["responses"]["FhirBusinessRule"];
            503: components["responses"]["FhirUnavailable"];
            default: components["responses"]["FhirError"];
        };
    };
    searchExplanationOfBenefit: {
        parameters: {
            query: {
                /**
                 * @description Identifiant plateforme du patient (paramètre de recherche FHIR `patient`).
                 * @example 0190a000-0000-7000-8000-000000000003
                 */
                patient: string;
                /**
                 * @description Début de période (date des soins, incluse).
                 * @example 2026-01-01
                 */
                from?: string;
                /**
                 * @description Fin de période (date des soins, incluse).
                 * @example 2026-11-17
                 */
                to?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Historique certifié. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/fhir+json": components["schemas"]["FhirExplanationOfBenefitBundle"];
                };
            };
            400: components["responses"]["FhirBadRequest"];
            401: components["responses"]["FhirUnauthorized"];
            403: components["responses"]["FhirForbidden"];
            404: components["responses"]["FhirNotFound"];
            503: components["responses"]["FhirUnavailable"];
            default: components["responses"]["FhirError"];
        };
    };
    submitClaim: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/fhir+json": components["schemas"]["FhirClaim"];
            };
        };
        responses: {
            /** @description Feuille de soins liquidée (ou mise « à régulariser »). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/fhir+json": components["schemas"]["FhirClaimResponse"];
                };
            };
            400: components["responses"]["FhirBadRequest"];
            401: components["responses"]["FhirUnauthorized"];
            403: components["responses"]["FhirForbidden"];
            404: components["responses"]["FhirNotFound"];
            422: components["responses"]["FhirBusinessRule"];
            503: components["responses"]["FhirUnavailable"];
            default: components["responses"]["FhirError"];
        };
    };
    translateMessage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TranslateRequest"];
            };
        };
        responses: {
            /** @description Toutes les représentations du message et les patterns appliqués. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TranslateResponse"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            422: components["responses"]["UnprocessableContent"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    getLiveness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Le service est vivant. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthStatus"];
                };
            };
            default: components["responses"]["InternalError"];
        };
    };
    getReadiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Le service est prêt. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthStatus"];
                };
            };
            /** @description Le service n'est pas prêt. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            default: components["responses"]["InternalError"];
        };
    };
}
