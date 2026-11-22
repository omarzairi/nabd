package tn.nabd.hub.adapters.inbound.rest

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.LoggerFactory
import org.slf4j.MDC
import org.springframework.http.HttpHeaders
import org.springframework.http.ResponseEntity
import org.springframework.web.filter.OncePerRequestFilter
import tn.nabd.hub.security.AccessDeniedException
import tn.nabd.hub.security.AuthenticationException
import tn.nabd.hub.security.JwtTokenVerifier
import tn.nabd.hub.security.Principal
import tn.nabd.hub.security.TokenVerifier
import java.util.UUID

/**
 * Inbound HTTP filter: correlation id and trace context in the logging context, then bearer-token authentication
 * of every request except the health probes (defence in depth: the gateway has already validated the token).
 */
class SecurityFilter(private val tokens: TokenVerifier) : OncePerRequestFilter() {

    private val log = LoggerFactory.getLogger(javaClass)

    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val correlationId = request.getHeader(CORRELATION_HEADER)?.take(128) ?: UUID.randomUUID().toString()
        MDC.put("correlation_id", correlationId)
        request.getHeader("traceparent")?.let { MDC.put("traceparent", it) }
        response.setHeader(CORRELATION_HEADER, correlationId)
        try {
            if (!isPublic(request)) {
                val token = JwtTokenVerifier.bearerToken(request.getHeader(HttpHeaders.AUTHORIZATION))
                    ?: throw AuthenticationException("Le jeton d'accès est absent, expiré ou invalide.")
                request.setAttribute(PRINCIPAL_ATTRIBUTE, tokens.verify(token))
            }
            chain.doFilter(request, response)
        } catch (e: AuthenticationException) {
            write(response, HttpErrors.render(HttpErrors.of(e, 0, log), request.requestURI))
        } finally {
            MDC.remove("correlation_id")
            MDC.remove("traceparent")
        }
    }

    private fun isPublic(request: HttpServletRequest): Boolean = request.requestURI.startsWith("/health/")

    private fun write(response: HttpServletResponse, entity: ResponseEntity<String>) {
        response.status = entity.statusCode.value()
        entity.headers.forEach { name, values -> values.forEach { response.addHeader(name, it) } }
        response.characterEncoding = "UTF-8"
        response.writer.write(entity.body.orEmpty())
    }

    companion object {
        const val CORRELATION_HEADER = "X-Correlation-Id"
        const val PRINCIPAL_ATTRIBUTE = "nabd.principal"

        /** The authenticated caller of this request, checked against the roles the operation admits. */
        fun principal(request: HttpServletRequest, vararg allowedRoles: String): Principal {
            val principal = request.getAttribute(PRINCIPAL_ATTRIBUTE) as? Principal
                ?: throw AuthenticationException("Le jeton d'accès est absent, expiré ou invalide.")
            if (!principal.hasAnyRole(allowedRoles.toSet())) throw AccessDeniedException("Votre rôle ne permet pas cette opération.")
            return principal
        }
    }
}
