package tn.nabd.hub.adapters.inbound.rest

import io.grpc.Status
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.GrpcHarness
import tn.nabd.hub.TestHub
import nabd.coverage.v1.CoverageOuterClass as Pb

/**
 * A patient id unknown to the *platform* has one reason on every protocol — `PATIENT_NOT_FOUND` — distinct from
 * the CNAM's `ASSURE_INCONNU` (insured unknown to the CNAM).
 */
class UnknownPatientReasonTest : HttpApiTestBase() {

    @Test
    fun `REST reports PATIENT_NOT_FOUND in the OperationOutcome details`() {
        val response = send("GET", "/fhir/Patient/${Fixtures.UNKNOWN_PATIENT}", medecin)

        assertThat(response.statusCode()).isEqualTo(404)
        val coding = issue(response)["details"].asJsonObject["coding"].asJsonArray[0].asJsonObject
        assertThat(coding["code"].asString).isEqualTo("PATIENT_NOT_FOUND")
        assertThat(coding["system"].asString).isEqualTo("https://nabd.tn/fhir/CodeSystem/hub-code-erreur")
    }

    @Test
    fun `gRPC reports PATIENT_NOT_FOUND in ErrorInfo`() {
        CnamStub().use { stub ->
            TestHub(stub).use { hub ->
                GrpcHarness(hub).use { grpc ->
                    val request = Pb.GetPatientRecordRequest.newBuilder().setPatientId(Fixtures.UNKNOWN_PATIENT).build()

                    val error = GrpcHarness.statusOf { grpc.stub().getPatientRecord(request) }

                    assertThat(error.status.code).isEqualTo(Status.Code.NOT_FOUND)
                    assertThat(GrpcHarness.errorInfo(error).reason).isEqualTo("PATIENT_NOT_FOUND")
                }
            }
        }
    }
}
