package tn.nabd.hub.adapters.inbound.grpc

import com.google.protobuf.ProtocolMessageEnum
import tn.nabd.hub.domain.AllergySeverity
import tn.nabd.hub.domain.ApciStatus
import tn.nabd.hub.domain.BeneficiaryRole
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.ComparisonOutcome
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.KeyLetter
import tn.nabd.hub.domain.LineKind
import tn.nabd.hub.domain.MedicineCategory
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.Sex
import nabd.coverage.v1.CoverageOuterClass as Pb

/**
 * Explicit correspondence between the domain enumerations and those of `nabd.coverage.v1`. Nothing relies on
 * declaration order: reordering or inserting a value on either side cannot silently shift the mapping.
 */
internal object ProtoEnums {

    private val pairs: List<Pair<Enum<*>, ProtocolMessageEnum>> = listOf(
        CoverageStatus.COVERED to Pb.CoverageStatus.COVERAGE_STATUS_COVERED,
        CoverageStatus.CLOSED to Pb.CoverageStatus.COVERAGE_STATUS_CLOSED,
        CoverageStatus.UNKNOWN to Pb.CoverageStatus.COVERAGE_STATUS_UNKNOWN,
        BillingStatus.ACCEPTED to Pb.BillingStatus.BILLING_STATUS_ACCEPTED,
        BillingStatus.REJECTED to Pb.BillingStatus.BILLING_STATUS_REJECTED,
        BillingStatus.TO_REGULARIZE to Pb.BillingStatus.BILLING_STATUS_TO_REGULARIZE,
        CarePathway.PUBLIC to Pb.CarePathway.CARE_PATHWAY_PUBLIC,
        CarePathway.PRIVATE to Pb.CarePathway.CARE_PATHWAY_PRIVATE,
        CarePathway.REIMBURSEMENT to Pb.CarePathway.CARE_PATHWAY_REIMBURSEMENT,
        ClosureReason.INSUFFICIENT_CONTRIBUTIONS to Pb.ClosureReason.CLOSURE_REASON_INSUFFICIENT_CONTRIBUTIONS,
        ClosureReason.AFFILIATION_SUSPENDED to Pb.ClosureReason.CLOSURE_REASON_AFFILIATION_SUSPENDED,
        ClosureReason.STRUCK_OFF to Pb.ClosureReason.CLOSURE_REASON_STRUCK_OFF,
        ClosureReason.OTHER to Pb.ClosureReason.CLOSURE_REASON_OTHER,
        ClosureReason.CARD_EXPIRED to Pb.ClosureReason.CLOSURE_REASON_CARD_EXPIRED,
        BeneficiaryRole.INSURED to Pb.BeneficiaryRole.BENEFICIARY_ROLE_INSURED,
        BeneficiaryRole.SPOUSE to Pb.BeneficiaryRole.BENEFICIARY_ROLE_SPOUSE,
        BeneficiaryRole.CHILD to Pb.BeneficiaryRole.BENEFICIARY_ROLE_CHILD,
        BeneficiaryRole.ASCENDANT to Pb.BeneficiaryRole.BENEFICIARY_ROLE_ASCENDANT,
        PrestationType.CONSULTATION to Pb.PrestationType.PRESTATION_TYPE_CONSULTATION,
        PrestationType.MEDICAL_ACT to Pb.PrestationType.PRESTATION_TYPE_MEDICAL_ACT,
        PrestationType.PARAMEDICAL to Pb.PrestationType.PRESTATION_TYPE_PARAMEDICAL,
        PrestationType.RADIOLOGY to Pb.PrestationType.PRESTATION_TYPE_RADIOLOGY,
        PrestationType.BIOLOGY to Pb.PrestationType.PRESTATION_TYPE_BIOLOGY,
        PrestationType.DENTAL to Pb.PrestationType.PRESTATION_TYPE_DENTAL,
        PrestationType.MEDICINE_V to Pb.PrestationType.PRESTATION_TYPE_MEDICINE_V,
        PrestationType.MEDICINE_E to Pb.PrestationType.PRESTATION_TYPE_MEDICINE_E,
        PrestationType.MEDICINE_I to Pb.PrestationType.PRESTATION_TYPE_MEDICINE_I,
        PrestationType.MEDICAL_TRANSPORT to Pb.PrestationType.PRESTATION_TYPE_MEDICAL_TRANSPORT,
        KeyLetter.C to Pb.KeyLetter.KEY_LETTER_C,
        KeyLetter.CS to Pb.KeyLetter.KEY_LETTER_CS,
        KeyLetter.KE to Pb.KeyLetter.KEY_LETTER_KE,
        KeyLetter.KC to Pb.KeyLetter.KEY_LETTER_KC,
        KeyLetter.Z to Pb.KeyLetter.KEY_LETTER_Z,
        KeyLetter.E to Pb.KeyLetter.KEY_LETTER_E,
        KeyLetter.CD to Pb.KeyLetter.KEY_LETTER_CD,
        KeyLetter.CDS to Pb.KeyLetter.KEY_LETTER_CDS,
        KeyLetter.D to Pb.KeyLetter.KEY_LETTER_D,
        KeyLetter.S to Pb.KeyLetter.KEY_LETTER_S,
        KeyLetter.I to Pb.KeyLetter.KEY_LETTER_I,
        KeyLetter.B to Pb.KeyLetter.KEY_LETTER_B,
        KeyLetter.P to Pb.KeyLetter.KEY_LETTER_P,
        KeyLetter.APB to Pb.KeyLetter.KEY_LETTER_APB,
        KeyLetter.KINE_SESSION to Pb.KeyLetter.KEY_LETTER_KINE_SESSION,
        KeyLetter.FLAT_FEE to Pb.KeyLetter.KEY_LETTER_FLAT_FEE,
        MedicineCategory.V to Pb.MedicineCategory.MEDICINE_CATEGORY_V,
        MedicineCategory.E to Pb.MedicineCategory.MEDICINE_CATEGORY_E,
        MedicineCategory.I to Pb.MedicineCategory.MEDICINE_CATEGORY_I,
        MedicineCategory.NOT_REIMBURSABLE to Pb.MedicineCategory.MEDICINE_CATEGORY_NOT_REIMBURSABLE,
        ApciStatus.GRANTED to Pb.ApciStatus.APCI_STATUS_GRANTED,
        ApciStatus.REFUSED to Pb.ApciStatus.APCI_STATUS_REFUSED,
        ApciStatus.PENDING to Pb.ApciStatus.APCI_STATUS_PENDING,
        ApciStatus.EXPIRED to Pb.ApciStatus.APCI_STATUS_EXPIRED,
        LineKind.ACT to Pb.LineKind.LINE_KIND_ACT,
        LineKind.MEDICINE to Pb.LineKind.LINE_KIND_MEDICINE,
        ComparisonOutcome.A to Pb.ComparisonOutcome.COMPARISON_OUTCOME_A,
        ComparisonOutcome.B to Pb.ComparisonOutcome.COMPARISON_OUTCOME_B,
        ComparisonOutcome.EQUIVALENT to Pb.ComparisonOutcome.COMPARISON_OUTCOME_EQUIVALENT,
        Sex.MALE to Pb.Sex.SEX_MALE,
        Sex.FEMALE to Pb.Sex.SEX_FEMALE,
        AllergySeverity.MILD to Pb.AllergySeverity.ALLERGY_SEVERITY_MILD,
        AllergySeverity.MODERATE to Pb.AllergySeverity.ALLERGY_SEVERITY_MODERATE,
        AllergySeverity.SEVERE to Pb.AllergySeverity.ALLERGY_SEVERITY_SEVERE,
    )

    private val toProto: Map<Enum<*>, ProtocolMessageEnum> = pairs.toMap()
    private val toDomain: Map<ProtocolMessageEnum, Enum<*>> = pairs.associate { (domain, proto) -> proto to domain }

    /** Every domain value has a Protobuf counterpart (guarded by `CoverageProtoTranslatorTest`). */
    @Suppress("UNCHECKED_CAST")
    fun <P : ProtocolMessageEnum> proto(domain: Enum<*>): P = toProto.getValue(domain) as P

    /** Null for `*_UNSPECIFIED` (and for a value this version does not know). */
    fun domain(proto: ProtocolMessageEnum): Enum<*>? = toDomain[proto]

    val mappedDomainValues: Set<Enum<*>> get() = toProto.keys
}
