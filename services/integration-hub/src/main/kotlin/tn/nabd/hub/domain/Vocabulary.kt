package tn.nabd.hub.domain

/**
 * Ubiquitous language of the hub (English). Each value keeps the code of the CNAM nomenclature (`cnamCode`)
 * because the FHIR code systems of the canonical model reuse the CNAM values (contracts/fhir/mapping-cnam.md §2).
 * Declaration order mirrors both `cnam.xsd` and `coverage.proto` (the proto adds an UNSPECIFIED value at 0).
 */
interface CnamCoded {
    val cnamCode: String
}

inline fun <reified E> fromCnamCode(code: String): E where E : Enum<E>, E : CnamCoded =
    enumValues<E>().firstOrNull { it.cnamCode == code }
        ?: throw UntranslatableMessageException("Code CNAM inconnu pour ${E::class.simpleName} : « $code ».")

enum class BeneficiaryRole(override val cnamCode: String) : CnamCoded {
    INSURED("ASSURE_SOCIAL"), SPOUSE("CONJOINT"), CHILD("ENFANT"), ASCENDANT("ASCENDANT")
}

enum class CarePathway(override val cnamCode: String) : CnamCoded {
    PUBLIC("PUBLIQUE"), PRIVATE("PRIVEE"), REIMBURSEMENT("REMBOURSEMENT")
}

enum class ClosureReason(override val cnamCode: String) : CnamCoded {
    INSUFFICIENT_CONTRIBUTIONS("COTISATIONS_INSUFFISANTES"),
    AFFILIATION_SUSPENDED("AFFILIATION_SUSPENDUE"),
    STRUCK_OFF("RADIATION"),
    OTHER("AUTRE"),

    /** No `MotifFermeture` equivalent: translates the SOAP fault CARTE_EXPIREE. */
    CARD_EXPIRED("CARTE_EXPIREE"),
}

enum class PrestationType(override val cnamCode: String) : CnamCoded {
    CONSULTATION("CONSULTATION"), MEDICAL_ACT("ACTE_MEDICAL"), PARAMEDICAL("PARAMEDICAL"), RADIOLOGY("RADIOLOGIE"),
    BIOLOGY("BIOLOGIE"), DENTAL("DENTAIRE"), MEDICINE_V("MEDICAMENT_V"), MEDICINE_E("MEDICAMENT_E"),
    MEDICINE_I("MEDICAMENT_I"), MEDICAL_TRANSPORT("TRANSPORT_SANITAIRE")
}

enum class KeyLetter(override val cnamCode: String) : CnamCoded {
    C("C"), CS("Cs"), KE("KE"), KC("KC"), Z("Z"), E("E"), CD("Cd"), CDS("Cds"), D("D"), S("S"), I("I"), B("B"),
    P("P"), APB("APB"), KINE_SESSION("KINE_SEANCE"), FLAT_FEE("FORFAIT")
}

enum class MedicineCategory(override val cnamCode: String) : CnamCoded {
    V("V"), E("E"), I("I"), NOT_REIMBURSABLE("NON_REMBOURSABLE")
}

enum class ApciStatus(override val cnamCode: String) : CnamCoded {
    GRANTED("ACCORDEE"), REFUSED("REFUSEE"), PENDING("EN_COURS"), EXPIRED("EXPIREE")
}

enum class BillingStatus(override val cnamCode: String) : CnamCoded {
    ACCEPTED("ACCEPTEE"), REJECTED("REJETEE"), TO_REGULARIZE("A_REGULARISER")
}

enum class LineKind(override val cnamCode: String) : CnamCoded {
    ACT("ACTE"), MEDICINE("MEDICAMENT")
}

enum class ComparisonOutcome(override val cnamCode: String) : CnamCoded {
    A("A"), B("B"), EQUIVALENT("EQUIVALENTES")
}

enum class Sex(override val cnamCode: String) : CnamCoded {
    MALE("M"), FEMALE("F")
}

enum class AllergySeverity(override val cnamCode: String) : CnamCoded {
    MILD("LEGERE"), MODERATE("MODEREE"), SEVERE("SEVERE")
}

enum class PaymentMode(override val cnamCode: String) : CnamCoded {
    THIRD_PARTY("TIERS_PAYANT"), REIMBURSEMENT("REMBOURSEMENT");

    companion object {
        /** Décret 2007-1367: public and private pathways use third-party payment; the reimbursement pathway does not. */
        fun forPathway(pathway: CarePathway?): PaymentMode =
            if (pathway == CarePathway.REIMBURSEMENT) REIMBURSEMENT else THIRD_PARTY
    }
}

enum class CoverageStatus { COVERED, CLOSED, UNKNOWN }

/** Business error codes of the CNAM SOAP faults (`cnam.xsd`, CodeErreur). */
enum class CnamErrorCode {
    ASSURE_INCONNU, DROITS_FERMES, CARTE_EXPIREE, PLAFOND_ATTEINT, DELAI_DEPOT_DEPASSE, MEDECIN_FAMILLE_REQUIS,
    ACCORD_PREALABLE_REQUIS, PRESTATAIRE_NON_CONVENTIONNE, MEDICAMENT_NON_REMBOURSABLE;

    companion object {
        fun of(code: String): CnamErrorCode? = entries.firstOrNull { it.name == code }
    }
}

/** The five operations of the legacy CNAM SOAP port type. Only idempotent reads may be retried (spec §10). */
enum class CnamOperation(val soapName: String, val idempotentRead: Boolean) {
    CHECK_COVERAGE("verifierDroitsCNAM", true),
    ISSUE_CARE_SHEET("emettreFeuilleDeSoins", false),
    GET_CERTIFIED_HISTORY("consulterHistorique", true),
    COMPARE_PRESTATIONS("comparerPrisesEnCharge", true),
    GET_PATIENT_RECORD("consulterDossierPatient", true);

    val soapAction: String get() = "$CNAM_NAMESPACE/$soapName"

    companion object {
        const val CNAM_NAMESPACE = "http://nabd.tn/cnam/v1"
    }
}

/** Business messages handled by the hub: request and response of each coverage operation. */
enum class MessageType(val operation: CnamOperation, val isRequest: Boolean, val protoName: String) {
    CHECK_COVERAGE_REQUEST(CnamOperation.CHECK_COVERAGE, true, "CheckCoverageRequest"),
    CHECK_COVERAGE_RESPONSE(CnamOperation.CHECK_COVERAGE, false, "CheckCoverageResponse"),
    ISSUE_CARE_SHEET_REQUEST(CnamOperation.ISSUE_CARE_SHEET, true, "IssueCareSheetRequest"),
    ISSUE_CARE_SHEET_RESPONSE(CnamOperation.ISSUE_CARE_SHEET, false, "IssueCareSheetResponse"),
    GET_CERTIFIED_HISTORY_REQUEST(CnamOperation.GET_CERTIFIED_HISTORY, true, "GetCertifiedHistoryRequest"),
    GET_CERTIFIED_HISTORY_RESPONSE(CnamOperation.GET_CERTIFIED_HISTORY, false, "GetCertifiedHistoryResponse"),
    COMPARE_PRESTATIONS_REQUEST(CnamOperation.COMPARE_PRESTATIONS, true, "ComparePrestationsRequest"),
    COMPARE_PRESTATIONS_RESPONSE(CnamOperation.COMPARE_PRESTATIONS, false, "ComparePrestationsResponse"),
    GET_PATIENT_RECORD_REQUEST(CnamOperation.GET_PATIENT_RECORD, true, "GetPatientRecordRequest"),
    GET_PATIENT_RECORD_RESPONSE(CnamOperation.GET_PATIENT_RECORD, false, "GetPatientRecordResponse");

    val protoFullName: String get() = "nabd.coverage.v1.$protoName"

    /** Name of the root element in `cnam.xsd`. */
    val xmlElement: String get() = if (isRequest) operation.soapName else operation.soapName + "Response"

    companion object {
        fun requestOf(operation: CnamOperation) = entries.first { it.operation == operation && it.isRequest }
        fun responseOf(operation: CnamOperation) = entries.first { it.operation == operation && !it.isRequest }
    }
}

/** Enterprise Integration Patterns (Hohpe & Woolf) and DDD patterns implemented and named by the hub. */
enum class IntegrationPattern {
    CANONICAL_DATA_MODEL, MESSAGE_TRANSLATOR, NORMALIZER, CONTENT_BASED_ROUTER, CONTENT_ENRICHER,
    ANTI_CORRUPTION_LAYER, CIRCUIT_BREAKER, DEAD_LETTER_CHANNEL
}
