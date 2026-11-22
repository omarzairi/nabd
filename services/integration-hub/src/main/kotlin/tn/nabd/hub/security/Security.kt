package tn.nabd.hub.security

import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.jwk.source.JWKSource
import com.nimbusds.jose.jwk.source.JWKSourceBuilder
import com.nimbusds.jose.proc.JWSVerificationKeySelector
import com.nimbusds.jose.proc.SecurityContext
import com.nimbusds.jwt.JWTClaimsSet
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier
import com.nimbusds.jwt.proc.DefaultJWTProcessor
import java.net.URI

/** The authenticated caller, as stated by a validated Keycloak access token. */
data class Principal(
    val subject: String,
    val roles: Set<String>,
    /** Claim `patient_id`: the only patient a `patient` user may read. */
    val patientId: String? = null,
    /** Claim `azp` / `client_id`: the service account for client-credentials tokens. */
    val clientId: String? = null,
) {
    fun hasAnyRole(allowed: Collection<String>): Boolean = roles.any { it in allowed }

    /** Staff and service accounts read any patient; a patient reads only his own data. */
    fun mayAccessPatient(patientId: String): Boolean =
        hasAnyRole(Roles.STAFF_AND_SERVICES) || (Roles.PATIENT in roles && this.patientId == patientId)
}

object Roles {
    const val PATIENT = "patient"
    const val MEDECIN = "medecin"
    const val INFIRMIER = "infirmier"
    const val ADMIN = "admin"
    const val SERVICE = "service"
    val STAFF_AND_SERVICES = setOf(MEDECIN, INFIRMIER, ADMIN, SERVICE)
}

/** The token is missing, expired, wrongly signed, or was not issued for this API. */
class AuthenticationException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** The caller is authenticated but not allowed to perform the operation. */
class AccessDeniedException(message: String) : RuntimeException(message)

/** Inbound port shared by the HTTP filter and the gRPC interceptor (defence in depth, spec §9). */
fun interface TokenVerifier {
    /** @throws AuthenticationException when the token is not acceptable */
    fun verify(token: String): Principal
}

/**
 * Validates Keycloak access tokens locally: RS256 signature against the realm JWKS, issuer, audience and expiry.
 * The JWKS is fetched lazily (and cached) on first use, so a Keycloak outage never prevents the service starting.
 */
class JwtTokenVerifier(jwkSource: JWKSource<SecurityContext>, issuer: String, audience: String) : TokenVerifier {

    private val processor = DefaultJWTProcessor<SecurityContext>().apply {
        jwsKeySelector = JWSVerificationKeySelector(JWSAlgorithm.RS256, jwkSource)
        jwtClaimsSetVerifier = DefaultJWTClaimsVerifier(
            audience,
            JWTClaimsSet.Builder().issuer(issuer).build(),
            setOf("sub", "exp"),
        )
    }

    override fun verify(token: String): Principal {
        val claims = try {
            processor.process(token, null)
        } catch (e: Exception) {
            // The reason is deliberately not echoed to the caller, and the token is never logged.
            throw AuthenticationException("Le jeton d'accès est absent, expiré ou invalide.", e)
        }
        val realmAccess = claims.getClaim("realm_access") as? Map<*, *>
        val roles = (realmAccess?.get("roles") as? Collection<*>).orEmpty().filterIsInstance<String>().toSet()
        return Principal(
            subject = claims.subject,
            roles = roles,
            patientId = claims.getClaim("patient_id") as? String,
            clientId = (claims.getClaim("azp") ?: claims.getClaim("client_id")) as? String,
        )
    }

    companion object {
        fun forJwksUrl(jwksUrl: String, issuer: String, audience: String): JwtTokenVerifier =
            JwtTokenVerifier(JWKSourceBuilder.create<SecurityContext>(URI(jwksUrl).toURL()).retrying(true).build(), issuer, audience)

        /** Extracts the token of an `Authorization: Bearer …` header value. */
        fun bearerToken(authorization: String?): String? =
            authorization?.takeIf { it.startsWith("Bearer ", ignoreCase = true) }?.substring(7)?.trim()?.ifEmpty { null }
    }
}
