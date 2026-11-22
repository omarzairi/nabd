// Generated from contracts/openapi/device-simulator.v1.yaml by `npm run codegen:rest` — do not edit.
export interface paths {
    "/devices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Lister les capteurs virtuels
         * @description Capteurs simulés, patient équipé, état du flux gRPC et scénario en cours.
         */
        get: operations["listDevices"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scenarios": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Lister le scénario en cours de chaque patient
         * @description Un élément par patient simulé ; `NORMAL` quand aucun scénario de dégradation n'est en cours.
         */
        get: operations["listActiveScenarios"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scenarios/{patientId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant plateforme du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Déclencher un scénario pour un patient
         * @description Remplace le scénario en cours du capteur du patient. Les constantes évoluent progressivement vers les
         *     valeurs cibles (quelques dizaines de secondes) puis s'y maintiennent ; `NORMAL` ramène le patient à ses
         *     constantes de base. Opération **idempotente** (réponse `200`, aucune ressource créée) : redemander le
         *     scénario déjà en cours ne le redémarre pas.
         */
        post: operations["startScenario"];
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
         * @description Indique que le processus répond.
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
         * @description Indique que les capteurs virtuels sont connectés au service de télémétrie.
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
         * @description Scénario clinique de démonstration : `CARDIAC_EVENT` (suspicion d'événement cardiaque),
         *     `RESPIRATORY_DISTRESS` (détresse respiratoire), `TACHYCARDIA` (tachycardie persistante), `FALL` (chute avec
         *     immobilité), `NORMAL` (constantes de base).
         * @enum {string}
         */
        Scenario: "CARDIAC_EVENT" | "RESPIRATORY_DISTRESS" | "TACHYCARDIA" | "FALL" | "NORMAL";
        /**
         * @description Nature d'une constante vitale mesurée par le capteur.
         * @enum {string}
         */
        VitalType: "HEART_RATE" | "RESPIRATORY_RATE" | "SPO2" | "SYSTOLIC_BP" | "DIASTOLIC_BP" | "TEMPERATURE" | "BLOOD_GLUCOSE";
        /** @description Scénario à appliquer au capteur du patient. */
        ScenarioRequest: {
            scenario: components["schemas"]["Scenario"];
        };
        /** @description Scénario en cours pour un patient. */
        ScenarioState: {
            /**
             * Format: uuid
             * @description Patient simulé.
             */
            patientId: string;
            /** @description Capteur virtuel du patient. */
            deviceId: string;
            scenario: components["schemas"]["Scenario"];
            /**
             * Format: date-time
             * @description Début du scénario en cours.
             */
            startedAt: string;
        };
        /** @description Scénario en cours de chaque patient simulé. */
        ScenarioList: {
            /** @description Un élément par patient. */
            items: components["schemas"]["ScenarioState"][];
        };
        /** @description Capteur virtuel. */
        Device: {
            /** @description Identifiant du capteur. */
            deviceId: string;
            /**
             * Format: uuid
             * @description Patient équipé.
             */
            patientId: string;
            /** @description Modèle du capteur. */
            model: string;
            /** @description Version du micrologiciel. */
            firmwareVersion?: string;
            /** @description Constantes mesurées. */
            capabilities: components["schemas"]["VitalType"][];
            /** @description Vrai si le flux gRPC `DeviceGateway.Connect` est ouvert. */
            connected: boolean;
            /** @description Période d'échantillonnage courante (réduite par la commande `IncreaseSamplingRate`). */
            samplingIntervalMs: number;
            activeScenario: components["schemas"]["Scenario"];
            /**
             * Format: date-time
             * @description Instant de la dernière mesure envoyée.
             */
            lastSampleAt?: string;
        };
        /** @description Liste des capteurs virtuels. */
        DeviceList: {
            /** @description Capteurs. */
            items: components["schemas"]["Device"][];
        };
    };
    responses: {
        /** @description Requête invalide (scénario inconnu). */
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
        /** @description Rôle `admin` requis. */
        Forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Aucun capteur simulé pour ce patient. */
        NotFound: {
            headers: {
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
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listDevices: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Capteurs virtuels. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DeviceList"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            default: components["responses"]["InternalError"];
        };
    };
    listActiveScenarios: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Scénario en cours par patient. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScenarioList"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            default: components["responses"]["InternalError"];
        };
    };
    startScenario: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant plateforme du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ScenarioRequest"];
            };
        };
        responses: {
            /** @description Scénario en cours pour ce patient. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScenarioState"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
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
