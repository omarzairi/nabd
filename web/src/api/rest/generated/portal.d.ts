// Generated from contracts/openapi/patient-portal.v1.yaml by `npm run codegen:rest` — do not edit.
export interface paths {
    "/patients/{patientId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        /**
         * Consulter le profil d'un patient
         * @description Renvoie le profil et les coordonnées du patient, avec un `ETag` à présenter lors d'une modification.
         */
        get: operations["getPatient"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Modifier les coordonnées d'un patient
         * @description Modification partielle par **JSON Merge Patch** (RFC 7396) : seuls les champs présents sont modifiés ;
         *     une valeur `null` efface un champ facultatif. Seules les coordonnées sont modifiables (pas l'identité ni
         *     l'identifiant CNAM). `If-Match` obligatoire.
         */
        patch: operations["updatePatient"];
        trace?: never;
    };
    "/practitioners": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Lister les praticiens
         * @description Liste paginée des praticiens, filtrable par spécialité.
         */
        get: operations["listPractitioners"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/practitioners/{practitionerId}/slots": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du praticien (UUIDv7).
                 * @example 0190a000-0000-7000-8001-000000000001
                 */
                practitionerId: components["parameters"]["PractitionerId"];
            };
            cookie?: never;
        };
        /**
         * Lister les créneaux d'un praticien
         * @description Créneaux du praticien sur l'intervalle `[from, to[` (31 jours au plus). Par défaut, seuls les créneaux
         *     libres (`FREE`) sont renvoyés.
         */
        get: operations["listPractitionerSlots"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/patients/{patientId}/appointments": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        /**
         * Lister les rendez-vous d'un patient
         * @description Liste paginée des rendez-vous du patient, du plus récent au plus ancien, filtrable par statut et par période.
         */
        get: operations["listPatientAppointments"];
        put?: never;
        /**
         * Réserver un rendez-vous
         * @description Réserve un créneau libre pour le patient. La réservation et l'événement `appointment.booked` sont écrits dans
         *     la même transaction (outbox). Si le créneau vient d'être pris → `409`.
         */
        post: operations["bookAppointment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/appointments/{appointmentId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du rendez-vous (UUIDv7).
                 * @example 0190a000-0000-7000-8003-000000000001
                 */
                appointmentId: components["parameters"]["AppointmentId"];
            };
            cookie?: never;
        };
        /**
         * Consulter un rendez-vous
         * @description Renvoie le rendez-vous et son `ETag`. Un patient ne peut consulter que ses propres rendez-vous.
         */
        get: operations["getAppointment"];
        /**
         * Modifier ou déplacer un rendez-vous
         * @description Remplace les champs modifiables du rendez-vous (créneau, motif, modalité). Changer de `slotId` libère
         *     l'ancien créneau et réserve le nouveau dans la même transaction. `If-Match` obligatoire. Un rendez-vous
         *     annulé ou terminé n'est plus modifiable (`409`).
         */
        put: operations["updateAppointment"];
        post?: never;
        /**
         * Annuler un rendez-vous
         * @description Annule le rendez-vous (statut `CANCELLED`), libère le créneau et publie `appointment.cancelled`. Le
         *     rendez-vous reste consultable. Opération **idempotente** : annuler un rendez-vous déjà annulé renvoie `204`.
         *     Utilisée par l'orchestrateur comme **compensation** d'un créneau d'urgence (saga).
         */
        delete: operations["cancelAppointment"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/patients/{patientId}/prescriptions": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        /**
         * Lister les ordonnances d'un patient
         * @description Historique paginé des ordonnances, de la plus récente à la plus ancienne. Chaque ligne porte le `CODE_PCT`
         *     (fictif dans le jeu de données), la DCI et la catégorie CNAM V/E/I.
         */
        get: operations["listPatientPrescriptions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/emergency/appointments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Réserver un créneau d'urgence
         * @description **Usage orchestrateur** (étape `EMERGENCY_APPOINTMENT` du processus de prise en charge) : réserve le premier
         *     créneau disponible — créneaux d'urgence réservés compris — pour une téléconsultation d'urgence. Le praticien
         *     est choisi par `practitionerId` ou, à défaut, par `specialty`. Publie `appointment.booked` (type `EMERGENCY`).
         *     Si aucun créneau n'est libre, le portail crée un créneau d'urgence à la volée : **une urgence n'est jamais
         *     refusée faute de créneau**.
         *     Appeler avec `Idempotency-Key` = `{interventionId}:emergency-appointment` pour que les réessais de l'activité
         *     Temporal ne créent jamais deux rendez-vous. Compensation : `DELETE /appointments/{appointmentId}`.
         */
        post: operations["bookEmergencyAppointment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/emergency/ambulance-dispatches": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Dépêcher une ambulance
         * @description **Usage orchestrateur** (étape `AMBULANCE_DISPATCH`) : affecte une ambulance disponible au domicile du patient
         *     (ou à `pickupAddress`). Publie `ambulance.dispatched`. Aucune ambulance disponible → `409`.
         *     Appeler avec `Idempotency-Key` = `{interventionId}:ambulance-dispatch`.
         *     Compensation : `POST /emergency/ambulance-dispatches/{dispatchId}/cancel`.
         */
        post: operations["dispatchAmbulance"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/emergency/ambulance-dispatches/{dispatchId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant de l'envoi d'ambulance (UUIDv7).
                 * @example 0190a000-0000-7000-8006-000000000001
                 */
                dispatchId: components["parameters"]["DispatchId"];
            };
            cookie?: never;
        };
        /**
         * Consulter un envoi d'ambulance
         * @description État courant de l'envoi d'ambulance.
         */
        get: operations["getAmbulanceDispatch"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/emergency/ambulance-dispatches/{dispatchId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant de l'envoi d'ambulance (UUIDv7).
                 * @example 0190a000-0000-7000-8006-000000000001
                 */
                dispatchId: components["parameters"]["DispatchId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Annuler un envoi d'ambulance
         * @description Annule l'envoi (statut `CANCELLED`), libère l'ambulance et publie `ambulance.cancelled`.
         *     **Compensation** de la saga (fausse alerte, échec d'une étape ultérieure). Transition d'état **idempotente
         *     par nature** : annuler un envoi déjà annulé renvoie `200` avec le même état — l'en-tête `Idempotency-Key`
         *     n'est donc pas requis. Un envoi déjà terminé (`COMPLETED`) ne peut plus être annulé (`409`).
         */
        post: operations["cancelAmbulanceDispatch"];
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
        /**
         * Format: uuid
         * @description Identifiant UUIDv7 (RFC 9562).
         * @example 0190a000-0000-7000-8000-000000000001
         */
        Uuid: string;
        /** @description Détail d'un problème (RFC 9457). Les membres `code`, `traceId` et `errors` sont des extensions Nabd. */
        Problem: {
            /**
             * Format: uri
             * @description URI identifiant le type de problème (`https://nabd.tn/problems/...`).
             */
            type: string;
            /** @description Résumé court du type de problème, en français. */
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
            /** @description Code d'erreur stable, exploitable par programme (ex. `SLOT_UNAVAILABLE`). */
            code?: string;
            /** @description Identifiant de trace W3C, pour retrouver la requête dans Grafana Tempo. */
            traceId?: string;
            /** @description Détail des erreurs de validation, champ par champ. */
            errors?: {
                /** @description Chemin du champ en cause. */
                field: string;
                /** @description Message de validation. */
                message: string;
            }[];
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
         * @description Spécialité du praticien.
         * @enum {string}
         */
        Specialty: "CARDIOLOGY" | "PNEUMOLOGY" | "FAMILY_MEDICINE" | "NURSING";
        /**
         * @description Numéro de téléphone au format E.164.
         * @example +21620000001
         */
        PhoneNumber: string;
        /** @description Adresse postale. */
        Address: {
            /** @description Numéro et voie. */
            line: string;
            /** @description Ville. */
            city: string;
            /** @description Code postal tunisien (4 chiffres). */
            postalCode?: string;
            /** @description Gouvernorat. */
            governorate?: string;
        };
        /** @description Personne à prévenir en cas d'urgence. */
        EmergencyContact: {
            /** @description Nom complet. */
            name: string;
            /** @description Lien avec le patient (épouse, fils…). */
            relationship?: string;
            phone: components["schemas"]["PhoneNumber"];
        };
        /** @description Profil d'un patient (correspondance FHIR `Patient`, voir `contracts/fhir/mapping-portal.md`). */
        Patient: {
            id: components["schemas"]["Uuid"];
            /** @description Identifiant unique CNAM de l'assuré (hypothèse — 10 caractères). Non modifiable. */
            cnamIdentifier: string;
            /** @description Prénom. */
            givenName: string;
            /** @description Nom de famille. */
            familyName: string;
            /**
             * Format: date
             * @description Date de naissance.
             */
            birthDate: string;
            sex: components["schemas"]["Sex"];
            service: components["schemas"]["ClinicalService"];
            phone?: components["schemas"]["PhoneNumber"];
            /**
             * Format: email
             * @description Adresse électronique.
             */
            email?: string;
            address?: components["schemas"]["Address"];
            emergencyContact?: components["schemas"]["EmergencyContact"];
            /**
             * @description Langue préférée pour les communications.
             * @enum {string}
             */
            preferredLanguage?: "fr" | "ar" | "en";
            /** @description Médecin référent du patient sur la plateforme. */
            attendingPractitionerId?: components["schemas"]["Uuid"];
            /**
             * Format: date-time
             * @description Date de création du profil.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description Date de dernière modification.
             */
            updatedAt: string;
        };
        /** @description Document JSON Merge Patch (RFC 7396) limité aux coordonnées. Une valeur `null` efface le champ. */
        PatientPatch: {
            phone?: components["schemas"]["PhoneNumber"] | null;
            /**
             * Format: email
             * @description Adresse électronique.
             */
            email?: string | null;
            address?: components["schemas"]["Address"] | null;
            emergencyContact?: components["schemas"]["EmergencyContact"] | null;
            /**
             * @description Langue préférée.
             * @enum {string}
             */
            preferredLanguage?: "fr" | "ar" | "en";
        };
        /** @description Praticien (correspondance FHIR `Practitioner`). */
        Practitioner: {
            id: components["schemas"]["Uuid"];
            /** @description Civilité ou titre (ex. « Dr »). */
            title?: string;
            /** @description Prénom. */
            givenName: string;
            /** @description Nom de famille. */
            familyName: string;
            /**
             * @description Catégorie professionnelle.
             * @enum {string}
             */
            role: "PHYSICIAN" | "NURSE";
            specialty: components["schemas"]["Specialty"];
            /** @description Code conventionnel attribué par la CNAM (hypothèse de format). */
            conventionCode?: string;
            /** @description Le praticien assure des téléconsultations. */
            acceptsTeleconsultation: boolean;
        };
        /**
         * @description État d'un créneau.
         * @enum {string}
         */
        SlotStatus: "FREE" | "BOOKED" | "BLOCKED";
        /**
         * @description Modalité de la consultation.
         * @enum {string}
         */
        ConsultationMode: "IN_PERSON" | "TELECONSULTATION";
        /** @description Créneau horaire d'un praticien (correspondance FHIR `Slot`). */
        Slot: {
            id: components["schemas"]["Uuid"];
            practitionerId: components["schemas"]["Uuid"];
            /**
             * Format: date-time
             * @description Début du créneau (UTC).
             */
            start: string;
            /**
             * Format: date-time
             * @description Fin du créneau (UTC).
             */
            end: string;
            status: components["schemas"]["SlotStatus"];
            mode: components["schemas"]["ConsultationMode"];
            /** @description Créneau réservé aux urgences — réservable uniquement par `POST /emergency/appointments`. */
            emergencyReserved: boolean;
        };
        /**
         * @description État d'un rendez-vous.
         * @enum {string}
         */
        AppointmentStatus: "BOOKED" | "CANCELLED" | "COMPLETED";
        /**
         * @description `ROUTINE` : réservé par le patient ou un soignant ; `EMERGENCY` : réservé par l'orchestrateur.
         * @enum {string}
         */
        AppointmentType: "ROUTINE" | "EMERGENCY";
        /** @description Rendez-vous (correspondance FHIR `Appointment`). */
        Appointment: {
            id: components["schemas"]["Uuid"];
            patientId: components["schemas"]["Uuid"];
            practitionerId: components["schemas"]["Uuid"];
            slotId: components["schemas"]["Uuid"];
            /**
             * Format: date-time
             * @description Début du rendez-vous (UTC).
             */
            start: string;
            /**
             * Format: date-time
             * @description Fin du rendez-vous (UTC).
             */
            end: string;
            status: components["schemas"]["AppointmentStatus"];
            type: components["schemas"]["AppointmentType"];
            mode: components["schemas"]["ConsultationMode"];
            /** @description Motif de la consultation. */
            reason?: string;
            /** @description Alerte à l'origine du rendez-vous (type `EMERGENCY`). */
            alertId?: components["schemas"]["Uuid"];
            /** @description Intervention d'urgence à l'origine du rendez-vous (type `EMERGENCY`). */
            interventionId?: components["schemas"]["Uuid"];
            /**
             * Format: date-time
             * @description Date de réservation.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description Date de dernière modification.
             */
            updatedAt: string;
            /**
             * Format: date-time
             * @description Date d'annulation (statut `CANCELLED`).
             */
            cancelledAt?: string;
            /** @description Motif d'annulation. */
            cancellationReason?: string;
        };
        /** @description Demande de réservation d'un créneau libre. */
        AppointmentCreate: {
            slotId: components["schemas"]["Uuid"];
            /** @description Motif de la consultation. */
            reason: string;
            mode?: components["schemas"]["ConsultationMode"];
        };
        /** @description Représentation complète des champs modifiables d'un rendez-vous (sémantique `PUT`). */
        AppointmentUpdate: {
            slotId: components["schemas"]["Uuid"];
            /** @description Motif de la consultation. */
            reason: string;
            mode: components["schemas"]["ConsultationMode"];
        };
        /**
         * @description Classe CNAM du médicament : `V` vital (100 %), `E` essentiel (85 %), `I` intermédiaire (40 %),
         *     `NOT_REIMBURSABLE` hors régime de base (SOAP : `NON_REMBOURSABLE`).
         * @enum {string}
         */
        MedicineCategory: "V" | "E" | "I" | "NOT_REIMBURSABLE";
        /**
         * @description État d'une ordonnance.
         * @enum {string}
         */
        PrescriptionStatus: "ACTIVE" | "COMPLETED" | "CANCELLED";
        /** @description Ligne d'ordonnance (correspondance FHIR `MedicationRequest`). */
        PrescriptionLine: {
            /** @description Rang de la ligne dans l'ordonnance. */
            lineNumber: number;
            /** @description CODE_PCT du médicament — **fictif** dans le jeu de données (préfixe `PCTF`). */
            codePct: string;
            /** @description Nom commercial (fictif). */
            brandName: string;
            /** @description Dénomination commune internationale. */
            dci: string;
            /** @description Code ATC (OMS) de niveau 5. */
            atcCode?: string;
            category: components["schemas"]["MedicineCategory"];
            /** @description Posologie en clair. */
            dosage: string;
            /** @description Durée du traitement en jours. */
            durationDays?: number;
            /** @description Nombre de boîtes prescrites. */
            quantity: number;
            /** @description Médicament soumis à accord préalable de la CNAM (colonne AP). */
            priorApprovalRequired: boolean;
        };
        /** @description Ordonnance. */
        Prescription: {
            id: components["schemas"]["Uuid"];
            patientId: components["schemas"]["Uuid"];
            prescriberId: components["schemas"]["Uuid"];
            /** @description Code conventionnel du prescripteur (obligatoire sur une ordonnance, convention art. 71). */
            prescriberConventionCode?: string;
            /**
             * Format: date-time
             * @description Date de prescription.
             */
            issuedAt: string;
            /**
             * Format: date
             * @description Fin de validité de l'ordonnance.
             */
            validUntil?: string;
            status: components["schemas"]["PrescriptionStatus"];
            /** @description Ordonnance liée à une APCI du patient (prise en charge à 100 % hors plafond). */
            apciRelated: boolean;
            /** @description Lignes de l'ordonnance. */
            lines: components["schemas"]["PrescriptionLine"][];
        };
        /** @description Demande de créneau d'urgence émise par l'orchestrateur. */
        EmergencyAppointmentRequest: {
            patientId: components["schemas"]["Uuid"];
            alertId: components["schemas"]["Uuid"];
            interventionId: components["schemas"]["Uuid"];
            /** @description Praticien souhaité ; prioritaire sur `specialty`. */
            practitionerId?: components["schemas"]["Uuid"];
            specialty?: components["schemas"]["Specialty"];
            mode?: components["schemas"]["ConsultationMode"];
            /** @description Motif clinique (ex. résumé de l'alerte). */
            reason: string;
        };
        /**
         * @description `P1` : urgence vitale ; `P2` : urgence relative.
         * @enum {string}
         */
        DispatchPriority: "P1" | "P2";
        /**
         * @description État d'un envoi d'ambulance.
         * @enum {string}
         */
        DispatchStatus: "DISPATCHED" | "ARRIVED" | "COMPLETED" | "CANCELLED";
        /** @description Demande d'envoi d'ambulance émise par l'orchestrateur. */
        AmbulanceDispatchRequest: {
            patientId: components["schemas"]["Uuid"];
            alertId: components["schemas"]["Uuid"];
            interventionId: components["schemas"]["Uuid"];
            priority: components["schemas"]["DispatchPriority"];
            /** @description Motif clinique. */
            reason: string;
            /** @description Lieu de prise en charge ; par défaut l'adresse du patient. */
            pickupAddress?: components["schemas"]["Address"];
        };
        /** @description Envoi d'ambulance. */
        AmbulanceDispatch: {
            id: components["schemas"]["Uuid"];
            patientId: components["schemas"]["Uuid"];
            alertId: components["schemas"]["Uuid"];
            interventionId: components["schemas"]["Uuid"];
            /** @description Ambulance affectée (ex. `AMB-01`). */
            ambulanceId: string;
            status: components["schemas"]["DispatchStatus"];
            priority: components["schemas"]["DispatchPriority"];
            /** @description Motif clinique. */
            reason?: string;
            pickupAddress: components["schemas"]["Address"];
            /** @description Établissement de destination. */
            destination?: string;
            /** @description Délai d'arrivée estimé, en minutes. */
            etaMinutes: number;
            /**
             * Format: date-time
             * @description Instant de l'envoi.
             */
            dispatchedAt: string;
            /**
             * Format: date-time
             * @description Instant de l'annulation (statut `CANCELLED`).
             */
            cancelledAt?: string;
            /** @description Motif de l'annulation. */
            cancellationReason?: string;
        };
        /** @description Motif d'annulation. */
        CancellationRequest: {
            /** @description Motif de l'annulation. */
            reason: string;
        };
        /** @description Page de praticiens. */
        PractitionerPage: {
            /** @description Éléments de la page. */
            items: components["schemas"]["Practitioner"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description Page de créneaux. */
        SlotPage: {
            /** @description Éléments de la page. */
            items: components["schemas"]["Slot"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description Page de rendez-vous. */
        AppointmentPage: {
            /** @description Éléments de la page. */
            items: components["schemas"]["Appointment"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description Page d'ordonnances. */
        PrescriptionPage: {
            /** @description Éléments de la page. */
            items: components["schemas"]["Prescription"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description Curseur de la page suivante ; `null` sur la dernière page. */
        NextCursor: string | null;
    };
    responses: {
        /** @description Requête invalide (validation, en-tête `Idempotency-Key` manquant, paramètre mal formé). */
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
        /** @description Rôle insuffisant, ou ressource n'appartenant pas au patient authentifié. */
        Forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Ressource introuvable. */
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /**
         * @description Conflit d'état : créneau déjà réservé, aucune ambulance disponible, ressource dans un état qui interdit
         *     l'opération, ou requête idempotente d'origine encore en cours de traitement.
         */
        Conflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description L'`ETag` fourni dans `If-Match` ne correspond plus à la version courante de la ressource. */
        PreconditionFailed: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description En-tête `If-Match` manquant. */
        PreconditionRequired: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Clé d'idempotence réutilisée avec un corps de requête différent. */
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
         * @description Identifiant du patient (UUIDv7).
         * @example 0190a000-0000-7000-8000-000000000001
         */
        PatientId: components["schemas"]["Uuid"];
        /**
         * @description Identifiant du praticien (UUIDv7).
         * @example 0190a000-0000-7000-8001-000000000001
         */
        PractitionerId: components["schemas"]["Uuid"];
        /**
         * @description Identifiant du rendez-vous (UUIDv7).
         * @example 0190a000-0000-7000-8003-000000000001
         */
        AppointmentId: components["schemas"]["Uuid"];
        /**
         * @description Identifiant de l'envoi d'ambulance (UUIDv7).
         * @example 0190a000-0000-7000-8006-000000000001
         */
        DispatchId: components["schemas"]["Uuid"];
        /**
         * @description Clé d'idempotence choisie par le client (UUID ou `{interventionId}:{étape}`), unique par opération métier.
         *     Conservée 24 h. Absente → `400` ; rejouée avec un corps différent → `422` ; requête d'origine en cours → `409`.
         * @example 7f3c1a52-9d4e-4b8a-a1f6-2c5d8e9b0a11
         */
        IdempotencyKey: string;
        /**
         * @description Valeur de l'`ETag` obtenue à la dernière lecture (concurrence optimiste, RFC 9110).
         * @example "3"
         */
        IfMatch: string;
        /** @description Curseur opaque de la page demandée (valeur de `nextCursor` de la page précédente). */
        Cursor: string;
        /** @description Nombre maximal d'éléments par page. */
        Limit: number;
    };
    requestBodies: never;
    headers: {
        /**
         * @description Version de la ressource (validateur fort), à renvoyer dans `If-Match`.
         * @example "3"
         */
        ETag: string;
        /**
         * @description URI de la ressource créée.
         * @example /api/v1/appointments/0190a000-0000-7000-8003-000000000001
         */
        Location: string;
        /**
         * @description Lien vers la page suivante (`rel="next"`, RFC 8288) ; absent sur la dernière page.
         * @example </api/v1/practitioners?cursor=eyJvIjoyMH0&limit=20>; rel="next"
         */
        Link: string;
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
    getPatient: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Profil du patient. */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Patient"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    updatePatient: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Valeur de l'`ETag` obtenue à la dernière lecture (concurrence optimiste, RFC 9110).
                 * @example "3"
                 */
                "If-Match": components["parameters"]["IfMatch"];
            };
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/merge-patch+json": components["schemas"]["PatientPatch"];
            };
        };
        responses: {
            /** @description Profil mis à jour. */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Patient"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            412: components["responses"]["PreconditionFailed"];
            428: components["responses"]["PreconditionRequired"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    listPractitioners: {
        parameters: {
            query?: {
                /** @description Filtrer par spécialité. */
                specialty?: components["schemas"]["Specialty"];
                /** @description Curseur opaque de la page demandée (valeur de `nextCursor` de la page précédente). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Nombre maximal d'éléments par page. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Page de praticiens. */
            200: {
                headers: {
                    Link: components["headers"]["Link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PractitionerPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    listPractitionerSlots: {
        parameters: {
            query: {
                /**
                 * @description Début de l'intervalle (inclus), ISO 8601 UTC.
                 * @example 2026-11-18T00:00:00Z
                 */
                from: string;
                /**
                 * @description Fin de l'intervalle (exclue), ISO 8601 UTC.
                 * @example 2026-11-25T00:00:00Z
                 */
                to: string;
                /** @description Statut des créneaux recherchés. */
                status?: components["schemas"]["SlotStatus"];
                /** @description Curseur opaque de la page demandée (valeur de `nextCursor` de la page précédente). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Nombre maximal d'éléments par page. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                /**
                 * @description Identifiant du praticien (UUIDv7).
                 * @example 0190a000-0000-7000-8001-000000000001
                 */
                practitionerId: components["parameters"]["PractitionerId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Page de créneaux, triés par date de début croissante. */
            200: {
                headers: {
                    Link: components["headers"]["Link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SlotPage"];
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
    listPatientAppointments: {
        parameters: {
            query?: {
                /** @description Filtrer par statut. */
                status?: components["schemas"]["AppointmentStatus"];
                /** @description Ne renvoyer que les rendez-vous débutant à partir de cet instant. */
                from?: string;
                /** @description Ne renvoyer que les rendez-vous débutant avant cet instant. */
                to?: string;
                /** @description Curseur opaque de la page demandée (valeur de `nextCursor` de la page précédente). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Nombre maximal d'éléments par page. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Page de rendez-vous. */
            200: {
                headers: {
                    Link: components["headers"]["Link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AppointmentPage"];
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
    bookAppointment: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Clé d'idempotence choisie par le client (UUID ou `{interventionId}:{étape}`), unique par opération métier.
                 *     Conservée 24 h. Absente → `400` ; rejouée avec un corps différent → `422` ; requête d'origine en cours → `409`.
                 * @example 7f3c1a52-9d4e-4b8a-a1f6-2c5d8e9b0a11
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AppointmentCreate"];
            };
        };
        responses: {
            /** @description Rendez-vous réservé. */
            201: {
                headers: {
                    Location: components["headers"]["Location"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Appointment"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["UnprocessableContent"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    getAppointment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant du rendez-vous (UUIDv7).
                 * @example 0190a000-0000-7000-8003-000000000001
                 */
                appointmentId: components["parameters"]["AppointmentId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Rendez-vous. */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Appointment"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    updateAppointment: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Valeur de l'`ETag` obtenue à la dernière lecture (concurrence optimiste, RFC 9110).
                 * @example "3"
                 */
                "If-Match": components["parameters"]["IfMatch"];
            };
            path: {
                /**
                 * @description Identifiant du rendez-vous (UUIDv7).
                 * @example 0190a000-0000-7000-8003-000000000001
                 */
                appointmentId: components["parameters"]["AppointmentId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AppointmentUpdate"];
            };
        };
        responses: {
            /** @description Rendez-vous mis à jour. */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Appointment"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            412: components["responses"]["PreconditionFailed"];
            428: components["responses"]["PreconditionRequired"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    cancelAppointment: {
        parameters: {
            query?: {
                /**
                 * @description Motif d'annulation (facultatif).
                 * @example Fausse alerte confirmée par le médecin
                 */
                reason?: string;
            };
            header?: never;
            path: {
                /**
                 * @description Identifiant du rendez-vous (UUIDv7).
                 * @example 0190a000-0000-7000-8003-000000000001
                 */
                appointmentId: components["parameters"]["AppointmentId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Rendez-vous annulé. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    listPatientPrescriptions: {
        parameters: {
            query?: {
                /** @description Filtrer par statut. */
                status?: components["schemas"]["PrescriptionStatus"];
                /** @description Curseur opaque de la page demandée (valeur de `nextCursor` de la page précédente). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Nombre maximal d'éléments par page. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                /**
                 * @description Identifiant du patient (UUIDv7).
                 * @example 0190a000-0000-7000-8000-000000000001
                 */
                patientId: components["parameters"]["PatientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Page d'ordonnances. */
            200: {
                headers: {
                    Link: components["headers"]["Link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PrescriptionPage"];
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
    bookEmergencyAppointment: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Clé d'idempotence choisie par le client (UUID ou `{interventionId}:{étape}`), unique par opération métier.
                 *     Conservée 24 h. Absente → `400` ; rejouée avec un corps différent → `422` ; requête d'origine en cours → `409`.
                 * @example 7f3c1a52-9d4e-4b8a-a1f6-2c5d8e9b0a11
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EmergencyAppointmentRequest"];
            };
        };
        responses: {
            /** @description Créneau d'urgence réservé. */
            201: {
                headers: {
                    Location: components["headers"]["Location"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Appointment"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["UnprocessableContent"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    dispatchAmbulance: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Clé d'idempotence choisie par le client (UUID ou `{interventionId}:{étape}`), unique par opération métier.
                 *     Conservée 24 h. Absente → `400` ; rejouée avec un corps différent → `422` ; requête d'origine en cours → `409`.
                 * @example 7f3c1a52-9d4e-4b8a-a1f6-2c5d8e9b0a11
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AmbulanceDispatchRequest"];
            };
        };
        responses: {
            /** @description Ambulance dépêchée. */
            201: {
                headers: {
                    Location: components["headers"]["Location"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AmbulanceDispatch"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["UnprocessableContent"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    getAmbulanceDispatch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant de l'envoi d'ambulance (UUIDv7).
                 * @example 0190a000-0000-7000-8006-000000000001
                 */
                dispatchId: components["parameters"]["DispatchId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Envoi d'ambulance. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AmbulanceDispatch"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
    cancelAmbulanceDispatch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identifiant de l'envoi d'ambulance (UUIDv7).
                 * @example 0190a000-0000-7000-8006-000000000001
                 */
                dispatchId: components["parameters"]["DispatchId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CancellationRequest"];
            };
        };
        responses: {
            /** @description Envoi annulé. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AmbulanceDispatch"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["InternalError"];
        };
    };
}
