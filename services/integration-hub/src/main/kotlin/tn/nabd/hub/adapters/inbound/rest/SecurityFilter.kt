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
class SecurityFilter(
    private val tokens: TokenVerifier,
    /** Largest request body accepted, in bytes (checked after authentication, before anything is parsed). */
    private val maxBodyBytes: Long = DEFAULT_MAX_BODY_BYTES,
) : OncePerRequestFilter() {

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
            // Declared length first; bodies without Content-Length (chunked) are bounded while they are read.
            if (request.contentLengthLong > maxBodyBytes) throw PayloadTooLargeException(maxBodyBytes)
            chain.doFilter(BoundedBodyRequest(request, maxBodyBytes), response)
        } catch (e: AuthenticationException) {
            write(response, HttpErrors.render(HttpErrors.of(e, 0, log), request.requestURI))
        } catch (e: PayloadTooLargeException) {
            write(response, HttpErrors.render(HttpErrors.of(e, 0, log), request.requestURI))
        } finally {
            MDC.remove("correlation_id")
            MDC.remove("traceparent")
        }
    }

    /** Decided on the normalised servlet path: the raw URI may hide the real target (`/health/..;/translate`). */
    private fun isPublic(request: HttpServletRequest): Boolean = request.servletPath.startsWith("/health/")

    private fun write(response: HttpServletResponse, entity: ResponseEntity<String>) {
        response.status = entity.statusCode.value()
        entity.headers.forEach { name, values -> values.forEach { response.addHeader(name, it) } }
        response.characterEncoding = "UTF-8"
        response.writer.write(entity.body.orEmpty())
    }

    companion object {
        const val DEFAULT_MAX_BODY_BYTES = 1_048_576L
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

/** The request body exceeds the configured limit (HTTP 413). An I/O error so that body readers stop at once. */
class PayloadTooLargeException(val maxBytes: Long) :
    java.io.IOException("Le corps de la requête dépasse la taille maximale autorisée ($maxBytes octets).")

/** Request whose body cannot be read beyond [maxBytes], whatever its declared length (chunked bodies included). */
private class BoundedBodyRequest(request: HttpServletRequest, private val maxBytes: Long) :
    jakarta.servlet.http.HttpServletRequestWrapper(request) {

    private val bounded by lazy { BoundedInputStream(request.inputStream, maxBytes) }

    override fun getInputStream(): jakarta.servlet.ServletInputStream = bounded

    override fun getReader(): java.io.BufferedReader =
        java.io.BufferedReader(java.io.InputStreamReader(bounded, characterEncoding ?: "UTF-8"))
}

private class BoundedInputStream(
    private val delegate: jakarta.servlet.ServletInputStream,
    private val maxBytes: Long,
) : jakarta.servlet.ServletInputStream() {

    private var count = 0L

    override fun read(): Int = delegate.read().also { if (it >= 0) advance(1) }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
        delegate.read(buffer, offset, length).also { if (it > 0) advance(it.toLong()) }

    private fun advance(bytes: Long) {
        count += bytes
        if (count > maxBytes) throw PayloadTooLargeException(maxBytes)
    }

    override fun isFinished(): Boolean = delegate.isFinished

    override fun isReady(): Boolean = delegate.isReady

    override fun setReadListener(listener: jakarta.servlet.ReadListener?) = delegate.setReadListener(listener)
}
