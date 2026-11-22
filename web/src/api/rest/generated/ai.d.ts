// Generated from contracts/openapi/ai-copilot.v1.yaml by `npm run codegen:rest` — do not edit.
export interface paths {
    "/v1/briefings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Générer une fiche d'intervention d'urgence
         * @description Produit la fiche d'intervention à partir du contexte structuré et pseudonymisé. Le délai est borné
         *     (8 secondes par défaut) ; au-delà, ou en cas d'erreur du modèle, la fiche est produite par les règles
         *     (`generatedBy = RULES`). Opération sans effet de bord : rien n'est créé côté serveur (réponse `200`),
         *     l'appel peut être rejoué sans risque.
         */
        post: operations["createBriefing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Envoyer un message à l'assistant patient
         * @description Un tour de conversation : le patient écrit, l'assistant répond. Le patient est celui du jeton
         *     (revendication `patient_id`) — il n'est jamais passé dans le corps. Pour agir, l'assistant appelle les
         *     outils du `mcp-server` avec un jeton du patient obtenu par **échange de jeton** (RFC 8693, moindre
         *     privilège) ; les appels effectués sont listés dans `toolCalls`. L'assistant ne donne **aucun avis
         *     médical** et renvoie vers un soignant ou les urgences si nécessaire. Sans modèle de langage disponible, il
         *     répond par règles (`generatedBy = RULES`) pour les demandes simples.
         */
        post: operations["sendAssistantMessage"];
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
         * @description Indique que le service peut traiter des requêtes. L'indisponibilité du modèle de langage ne rend **pas** le
         *     service indisponible (repli par règles) : elle apparaît seulement dans `checks.llm`.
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
        /**
         * @description Sexe administratif.
         * @enum {string}
         */
        Sex: "MALE" | "FEMALE";
        /**
         * @description Service hospitalier qui suit le patient.
         * @enum {string}
         */
        ClinicalService: "CARDIOLOGY" | "PNEUMOLOGY" | "ENDOCRINOLOGY" | "GERIATRICS" | "EMERGENCY";
        /**
         * @description Type d'alerte clinique.
         * @enum {string}
         */
        AlertType: "TACHYCARDIA" | "BRADYCARDIA" | "HYPOXEMIA" | "RESPIRATORY_DISTRESS" | "FALL" | "SUSPECTED_CARDIAC_EVENT" | "NEWS2_THRESHOLD";
        /**
         * @description Risque clinique NEWS2 (RCP 2017).
         * @enum {string}
         */
        RiskLevel: "LOW" | "LOW_MEDIUM" | "MEDIUM" | "HIGH";
        /**
         * @description Nature d'une constante vitale.
         * @enum {string}
         */
        VitalType: "HEART_RATE" | "RESPIRATORY_RATE" | "SPO2" | "SYSTOLIC_BP" | "DIASTOLIC_BP" | "TEMPERATURE" | "BLOOD_GLUCOSE";
        /**
         * @description Échelle SpO2 du NEWS2.
         * @enum {string}
         */
        Spo2Scale: "SCALE_1" | "SCALE_2";
        /**
         * @description Paramètre entrant dans le score NEWS2.
         * @enum {string}
         */
        News2Parameter: "RESPIRATORY_RATE" | "SPO2" | "SUPPLEMENTAL_OXYGEN" | "SYSTOLIC_BP" | "PULSE" | "CONSCIOUSNESS" | "TEMPERATURE";
        /**
         * @description Couverture CNAM : droits ouverts, fermés, ou assuré inconnu.
         * @enum {string}
         */
        CoverageStatus: "COVERED" | "CLOSED" | "UNKNOWN";
        /**
         * @description Orientation décidée par l'orchestrateur (règles explicites).
         * @enum {string}
         */
        RoutingDecision: "AMBULANCE" | "EMERGENCY_APPOINTMENT";
        /**
         * @description Tendance de la constante sur la fenêtre.
         * @enum {string}
         */
        Trend: "RISING" | "FALLING" | "STABLE";
        /**
         * @description Origine du contenu : `LLM` (modèle de langage) ou `RULES` (repli déterministe). Mêmes valeurs que
         *     l'énumération GraphQL `BriefingSource`.
         * @enum {string}
         */
        GeneratedBy: "LLM" | "RULES";
        /** @description Agrégat d'une constante sur la fenêtre (issu de `MonitoringService.GetVitalsWindow`). */
        VitalAggregate: {
            type: components["schemas"]["VitalType"];
            /** @description Code LOINC. */
            loincCode: string;
            /**
             * @description Unité UCUM.
             * @enum {string}
             */
            unit: "/min" | "%" | "mm[Hg]" | "Cel" | "mg/dL";
            /** @description Minimum. */
            min: number;
            /** @description Maximum. */
            max: number;
            /** @description Moyenne. */
            mean: number;
            /** @description Dernière valeur. */
            last: number;
            trend?: components["schemas"]["Trend"];
        };
        /** @description Score NEWS2 et sa décomposition (même forme que dans les événements). */
        News2Score: {
            /** @description Score total. */
            total: number;
            risk: components["schemas"]["RiskLevel"];
            spo2Scale: components["schemas"]["Spo2Scale"];
            /** @description Contribution de chaque paramètre. */
            components: {
                parameter: components["schemas"]["News2Parameter"];
                /** @description Valeur observée. */
                value: number;
                /** @description Points attribués. */
                points: number;
            }[];
            redParameter?: components["schemas"]["News2Parameter"];
            /** @description Faux si des paramètres manquaient. */
            complete: boolean;
        };
        /**
         * @description Contexte structuré et **pseudonymisé** d'une intervention. Aucun nom, identifiant CNAM, adresse ni
         *     téléphone : toute propriété non décrite est refusée.
         */
        BriefingRequest: {
            /**
             * Format: uuid
             * @description Identifiant de l'intervention (sert à la corrélation et à l'audit).
             */
            interventionId: string;
            /** @description Pseudonyme opaque du patient, calculé par l'orchestrateur (non réversible côté IA). */
            patientRef: string;
            /** @description Données démographiques minimales. */
            patient: {
                /** @description Âge en années (le NEWS2 ne s'applique pas avant 16 ans). */
                age: number;
                sex: components["schemas"]["Sex"];
                service?: components["schemas"]["ClinicalService"];
            };
            /** @description Alerte à l'origine de l'intervention. */
            alert: {
                type: components["schemas"]["AlertType"];
                risk: components["schemas"]["RiskLevel"];
                /** @description Message de l'alerte. */
                message?: string;
                /**
                 * Format: date-time
                 * @description Instant de l'alerte.
                 */
                raisedAt: string;
            };
            /** @description Fenêtre récente des constantes (tendance). */
            vitalsWindow?: {
                /**
                 * Format: date-time
                 * @description Début de la fenêtre.
                 */
                windowStart: string;
                /**
                 * Format: date-time
                 * @description Fin de la fenêtre.
                 */
                windowEnd: string;
                /** @description Agrégat par constante. */
                aggregates: components["schemas"]["VitalAggregate"][];
            };
            news2: components["schemas"]["News2Score"];
            /** @description Antécédents et pathologies (dossier patient certifié). */
            conditions: {
                /** @description Code CIM-10. */
                icd10Code: string;
                /** @description Libellé. */
                label: string;
                /** @description Pathologie faisant l'objet d'une APCI. */
                apci?: boolean;
            }[];
            /** @description Allergies connues. */
            allergies: {
                /** @description Substance. */
                substance: string;
                /**
                 * @description Sévérité.
                 * @enum {string}
                 */
                severity: "MILD" | "MODERATE" | "SEVERE";
                /** @description Réaction observée. */
                reaction?: string;
            }[];
            /** @description Traitements en cours. */
            treatments: {
                /** @description Dénomination commune internationale. */
                dci: string;
                /** @description Code ATC. */
                atcCode?: string;
                /** @description Posologie. */
                dosage?: string;
            }[];
            coverageStatus: components["schemas"]["CoverageStatus"];
            routingDecision: components["schemas"]["RoutingDecision"];
            /**
             * @description Langue de la fiche.
             * @default fr
             * @enum {string}
             */
            locale: "fr";
        };
        /**
         * @description Fiche d'intervention structurée, en français. Les champs `summary`, `findings`, `recommendations`,
         *     `allergies` et `currentTreatments` alimentent tels quels `InterventionSheetInput` (GraphQL).
         */
        BriefingSheet: {
            /** @description Synthèse de la situation. */
            summary: string;
            /** @description Constats ; chacun cite la donnée du contexte dont il découle (traçabilité). */
            findings: {
                /** @description Constat. */
                statement: string;
                /** @description Chemin de la donnée source dans le contexte, ex. `vitals.SPO2`, `news2.total`, `allergies[0]`. */
                sourceRef: string;
            }[];
            /** @description Points d'attention pour le médecin (jamais une prescription). */
            recommendations: string[];
            /** @description Allergies à signaler. */
            allergies: string[];
            /** @description Traitements en cours à connaître. */
            currentTreatments: string[];
            /** @description Note sur la couverture CNAM (ex. droits fermés, facturation à régulariser). */
            coverageNote?: string;
        };
        /** @description Fiche d'intervention et métadonnées de génération. */
        BriefingResponse: {
            sheet: components["schemas"]["BriefingSheet"];
            generatedBy: components["schemas"]["GeneratedBy"];
            /** @description Modèle de langage utilisé ; absent si `generatedBy = RULES`. */
            model?: string;
            /** @description Données du contexte effectivement utilisées. */
            sources: {
                /** @description Chemin de la donnée dans le contexte. */
                ref: string;
                /** @description Description lisible. */
                label: string;
            }[];
            /** @description Mention obligatoire affichée avec la fiche. */
            disclaimer: string;
            /**
             * Format: date-time
             * @description Instant de génération.
             */
            generatedAt: string;
            /** @description Durée de génération, en millisecondes. */
            latencyMs?: number;
        };
        /** @description Message du patient. */
        AssistantMessageRequest: {
            /**
             * Format: uuid
             * @description Conversation à poursuivre ; absent pour en commencer une nouvelle.
             */
            conversationId?: string;
            /** @description Texte saisi par le patient. */
            message: string;
        };
        /**
         * @description Outil du serveur MCP de Nabd.
         * @enum {string}
         */
        McpTool: "search_patients" | "get_patient_summary" | "get_latest_vitals" | "list_active_alerts" | "check_cnam_coverage" | "find_available_slots" | "book_appointment" | "get_intervention_status" | "translate_message";
        /** @description Réponse de l'assistant. */
        AssistantMessageResponse: {
            /**
             * Format: uuid
             * @description Identifiant de la conversation, à renvoyer au tour suivant.
             */
            conversationId: string;
            /** @description Message de l'assistant. */
            reply: {
                /**
                 * @description Auteur du message.
                 * @constant
                 */
                role: "assistant";
                /** @description Texte de la réponse, en français. */
                content: string;
                /**
                 * Format: date-time
                 * @description Instant de la réponse.
                 */
                createdAt: string;
            };
            /** @description Outils MCP appelés pendant ce tour, dans l'ordre. */
            toolCalls: {
                tool: components["schemas"]["McpTool"];
                /** @description Arguments passés à l'outil. */
                arguments?: Record<string, never>;
                /**
                 * @description Issue de l'appel.
                 * @enum {string}
                 */
                status: "SUCCEEDED" | "FAILED";
                /** @description Résumé lisible du résultat. */
                summary?: string;
            }[];
            generatedBy: components["schemas"]["GeneratedBy"];
            /** @description Modèle de langage utilisé ; absent si `generatedBy = RULES`. */
            model?: string;
            /** @description Mention affichée avec la réponse. */
            disclaimer: string;
        };
    };
    responses: {
        /** @description Requête invalide. */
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
        /** @description Conversation inconnue ou appartenant à un autre patient. */
        NotFound: {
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
    parameters: never;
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
    createBriefing: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BriefingRequest"];
            };
        };
        responses: {
            /** @description Fiche d'intervention (issue du modèle de langage ou du repli par règles). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BriefingResponse"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    sendAssistantMessage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AssistantMessageRequest"];
            };
        };
        responses: {
            /** @description Réponse de l'assistant et outils appelés. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantMessageResponse"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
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
