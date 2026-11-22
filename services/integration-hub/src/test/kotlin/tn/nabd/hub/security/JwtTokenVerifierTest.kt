package tn.nabd.hub.security

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestTokens
import java.time.Instant

/** Local validation of Keycloak access tokens against a test key (issuer, audience, expiry, signature, roles). */
class JwtTokenVerifierTest {

    private val verifier = TestTokens.verifier

    @Test
    fun `a valid token yields the principal with realm roles, patient id and client id`() {
        val principal = verifier.verify(TestTokens.token("patient", patientId = Fixtures.FATMA, azp = "nabd-web"))

        assertThat(principal.roles).containsExactly("patient")
        assertThat(principal.patientId).isEqualTo(Fixtures.FATMA)
        assertThat(principal.clientId).isEqualTo("nabd-web")
        assertThat(principal.subject).isEqualTo("test-subject")
    }

    @Test
    fun `expired, foreign, wrongly addressed or malformed tokens are rejected`() {
        val rejected = listOf(
            TestTokens.token("service", expiresAt = Instant.now().minusSeconds(600)),
            TestTokens.token("service", signedWithForeignKey = true),
            TestTokens.token("service", issuer = "http://evil.example/realms/nabd"),
            TestTokens.token("service", audience = "account"),
            "not-a-jwt",
            "",
        )
        rejected.forEach { token ->
            assertThatThrownBy { verifier.verify(token) }
                .isInstanceOf(AuthenticationException::class.java)
                .hasMessage("Le jeton d'accès est absent, expiré ou invalide.")
        }
    }

    @Test
    fun `a patient only accesses his own data, staff and services any patient`() {
        val patient = Principal("p", setOf(Roles.PATIENT), patientId = Fixtures.FATMA)

        assertThat(patient.mayAccessPatient(Fixtures.FATMA)).isTrue()
        assertThat(patient.mayAccessPatient(Fixtures.AHMED)).isFalse()
        assertThat(Principal("d", setOf(Roles.MEDECIN)).mayAccessPatient(Fixtures.AHMED)).isTrue()
        assertThat(Principal("s", setOf(Roles.SERVICE)).mayAccessPatient(Fixtures.AHMED)).isTrue()
        assertThat(Principal("x", emptySet()).mayAccessPatient(Fixtures.AHMED)).isFalse()
    }

    @Test
    fun `the bearer token is extracted from the Authorization header`() {
        assertThat(JwtTokenVerifier.bearerToken("Bearer abc.def.ghi")).isEqualTo("abc.def.ghi")
        assertThat(JwtTokenVerifier.bearerToken("bearer abc")).isEqualTo("abc")
        assertThat(JwtTokenVerifier.bearerToken("Basic abc")).isNull()
        assertThat(JwtTokenVerifier.bearerToken("Bearer ")).isNull()
        assertThat(JwtTokenVerifier.bearerToken(null)).isNull()
    }
}
