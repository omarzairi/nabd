package tn.nabd.hub.adapters.inbound.grpc

import com.google.protobuf.ProtocolMessageEnum
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import tn.nabd.hub.Fixtures
import tn.nabd.hub.domain.AllergySeverity
import tn.nabd.hub.domain.ApciStatus
import tn.nabd.hub.domain.BeneficiaryRole
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.ComparisonOutcome
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.KeyLetter
import tn.nabd.hub.domain.LineKind
import tn.nabd.hub.domain.MedicineCategory
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.Sex
import tn.nabd.hub.domain.UntranslatableMessageException
import java.util.Base64
import nabd.coverage.v1.CoverageOuterClass as Pb

class CoverageProtoTranslatorTest {

    companion object {
        @JvmStatic
        fun messages(): List<BusinessMessage> = Fixtures.allMessages
    }

    /** The translator relies on « Protobuf number = domain ordinal + 1 »: guard it against contract drift. */
    @Test
    fun `domain enumerations mirror the protobuf enumerations in declaration order`() {
        fun check(prefix: String, domain: Array<out Enum<*>>, proto: Array<out ProtocolMessageEnum>) {
            val protoNames = proto.map { it.toString() }.filter { it != "UNRECOGNIZED" && !it.endsWith("_UNSPECIFIED") }
            assertThat(protoNames).`as`(prefix).containsExactlyElementsOf(domain.map { "${prefix}_${it.name}" })
        }
        check("COVERAGE_STATUS", CoverageStatus.entries.toTypedArray(), Pb.CoverageStatus.values())
        check("BILLING_STATUS", BillingStatus.entries.toTypedArray(), Pb.BillingStatus.values())
        check("CARE_PATHWAY", CarePathway.entries.toTypedArray(), Pb.CarePathway.values())
        check("CLOSURE_REASON", ClosureReason.entries.toTypedArray(), Pb.ClosureReason.values())
        check("BENEFICIARY_ROLE", BeneficiaryRole.entries.toTypedArray(), Pb.BeneficiaryRole.values())
        check("PRESTATION_TYPE", PrestationType.entries.toTypedArray(), Pb.PrestationType.values())
        check("KEY_LETTER", KeyLetter.entries.toTypedArray(), Pb.KeyLetter.values())
        check("MEDICINE_CATEGORY", MedicineCategory.entries.toTypedArray(), Pb.MedicineCategory.values())
        check("APCI_STATUS", ApciStatus.entries.toTypedArray(), Pb.ApciStatus.values())
        check("LINE_KIND", LineKind.entries.toTypedArray(), Pb.LineKind.values())
        check("COMPARISON_OUTCOME", ComparisonOutcome.entries.toTypedArray(), Pb.ComparisonOutcome.values())
        check("SEX", Sex.entries.toTypedArray(), Pb.Sex.values())
        check("ALLERGY_SEVERITY", AllergySeverity.entries.toTypedArray(), Pb.AllergySeverity.values())
    }

    @Test
    fun `every domain value is mapped explicitly, both ways`() {
        val all: List<Enum<*>> = CoverageStatus.entries + BillingStatus.entries + CarePathway.entries + ClosureReason.entries +
            BeneficiaryRole.entries + PrestationType.entries + KeyLetter.entries + MedicineCategory.entries + ApciStatus.entries +
            LineKind.entries + ComparisonOutcome.entries + Sex.entries + AllergySeverity.entries

        assertThat(ProtoEnums.mappedDomainValues).containsExactlyInAnyOrderElementsOf(all)
        all.forEach { value -> assertThat(ProtoEnums.domain(ProtoEnums.proto<ProtocolMessageEnum>(value))).isSameAs(value) }
        assertThat(ProtoEnums.domain(Pb.PrestationType.PRESTATION_TYPE_UNSPECIFIED)).isNull()
    }

    @ParameterizedTest
    @MethodSource("messages")
    fun `every field of the coverage API survives the translation`(message: BusinessMessage) {
        val proto = CoverageProtoTranslator.toProto(message)

        assertThat(CoverageProtoTranslator.toProto(CoverageProtoTranslator.toDomain(proto))).isEqualTo(proto)
    }

    @Test
    fun `CheckCoverageRequest matches the binary example of the OpenAPI contract`() {
        val proto = CoverageProtoTranslator.toProto(Fixtures.coverageRequest)

        assertThat(Base64.getEncoder().encodeToString(proto.toByteArray()))
            .isEqualTo("CiQwMTkwYTAwMC0wMDAwLTcwMDAtODAwMC0wMDAwMDAwMDAwMDISCjIwMjYtMTEtMTcaDENOVi1FVEItMDAwMSABKAE=")
    }

    @Test
    fun `amounts stay integer millimes and the remaining ceiling is derived`() {
        val coverage = CoverageProtoTranslator.toProto(Fixtures.coverageFatma).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_COVERED)
        assertThat(coverage.ceiling.ceilingMillimes).isEqualTo(450_000)
        assertThat(coverage.ceiling.consumedMillimes).isEqualTo(180_000)
        assertThat(coverage.ceiling.remainingMillimes).isEqualTo(270_000)
        assertThat(coverage.applicableRatePercent).isEqualTo(70)
        assertThat(coverage.pathway).isEqualTo(Pb.CarePathway.CARE_PATHWAY_PRIVATE)
        assertThat(coverage.activeApciList.single().decisionNumber).isEqualTo("APCI-2024-0002")
    }

    @Test
    fun `a missing mandatory enumeration is not translatable`() {
        val request = Pb.CheckCoverageRequest.newBuilder().setPatientId(Fixtures.FATMA).setCareDate("2026-11-17").build()

        assertThatThrownBy { CoverageProtoTranslator.toDomain(request) }.isInstanceOf(UntranslatableMessageException::class.java)
    }
}
