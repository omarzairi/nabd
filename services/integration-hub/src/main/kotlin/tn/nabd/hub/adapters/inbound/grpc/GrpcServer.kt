package tn.nabd.hub.adapters.inbound.grpc

import io.grpc.BindableService
import io.grpc.Context
import io.grpc.Contexts
import io.grpc.Metadata
import io.grpc.Server
import io.grpc.ServerBuilder
import io.grpc.ServerCall
import io.grpc.ServerCallHandler
import io.grpc.ServerInterceptor
import io.grpc.ServerInterceptors
import io.grpc.Status
import io.grpc.health.v1.HealthCheckResponse.ServingStatus
import io.grpc.netty.shaded.io.grpc.netty.NettyServerBuilder
import io.grpc.protobuf.services.HealthStatusManager
import io.grpc.protobuf.services.ProtoReflectionServiceV1
import org.slf4j.LoggerFactory
import org.slf4j.MDC
import org.springframework.context.SmartLifecycle
import tn.nabd.hub.security.AuthenticationException
import tn.nabd.hub.security.JwtTokenVerifier
import tn.nabd.hub.security.Principal
import tn.nabd.hub.security.Roles
import tn.nabd.hub.security.TokenVerifier
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Authenticates every business RPC with the Keycloak bearer token (`authorization` metadata) and requires the
 * role `service` or `admin`: the coverage API is consumed by service accounts (care orchestrator).
 * Also puts the correlation id and the W3C `traceparent` in the logging context.
 */
class AuthServerInterceptor(
    private val tokens: TokenVerifier,
    private val allowedRoles: Set<String> = setOf(Roles.SERVICE, Roles.ADMIN),
) : ServerInterceptor {

    override fun <ReqT, RespT> interceptCall(
        call: ServerCall<ReqT, RespT>,
        headers: Metadata,
        next: ServerCallHandler<ReqT, RespT>,
    ): ServerCall.Listener<ReqT> {
        val principal = try {
            tokens.verify(
                JwtTokenVerifier.bearerToken(headers.get(AUTHORIZATION))
                    ?: throw AuthenticationException("Le jeton d'accès est absent, expiré ou invalide."),
            )
        } catch (e: AuthenticationException) {
            return reject(call, Status.UNAUTHENTICATED.withDescription(e.message))
        }
        if (!principal.hasAnyRole(allowedRoles)) {
            return reject(call, Status.PERMISSION_DENIED.withDescription("Votre rôle ne permet pas cette opération."))
        }
        val correlationId = headers.get(CORRELATION_ID) ?: UUID.randomUUID().toString()
        val traceparent = headers.get(TRACEPARENT)
        val context = Context.current().withValue(PRINCIPAL, principal)
        val listener = Contexts.interceptCall(context, call, headers, next)
        return LoggingContextListener(listener, correlationId, traceparent)
    }

    private fun <ReqT, RespT> reject(call: ServerCall<ReqT, RespT>, status: Status): ServerCall.Listener<ReqT> {
        call.close(status, Metadata())
        return object : ServerCall.Listener<ReqT>() {}
    }

    /** gRPC runs the callbacks of a call on pool threads: the MDC is set around each of them. */
    private class LoggingContextListener<ReqT>(
        private val delegate: ServerCall.Listener<ReqT>,
        private val correlationId: String,
        private val traceparent: String?,
    ) : ServerCall.Listener<ReqT>() {
        private inline fun withMdc(block: () -> Unit) {
            MDC.put("correlation_id", correlationId)
            traceparent?.let { MDC.put("traceparent", it) }
            try {
                block()
            } finally {
                MDC.remove("correlation_id")
                MDC.remove("traceparent")
            }
        }

        override fun onMessage(message: ReqT) = withMdc { delegate.onMessage(message) }
        override fun onHalfClose() = withMdc { delegate.onHalfClose() }
        override fun onCancel() = withMdc { delegate.onCancel() }
        override fun onComplete() = withMdc { delegate.onComplete() }
        override fun onReady() = withMdc { delegate.onReady() }
    }

    companion object {
        val PRINCIPAL: Context.Key<Principal> = Context.key("nabd-principal")
        private val AUTHORIZATION = Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER)
        private val CORRELATION_ID = Metadata.Key.of("x-correlation-id", Metadata.ASCII_STRING_MARSHALLER)
        private val TRACEPARENT = Metadata.Key.of("traceparent", Metadata.ASCII_STRING_MARSHALLER)
    }
}

/**
 * Owns the Netty gRPC server (port `GRPC_PORT`): coverage service behind the auth interceptor, plus the standard
 * `grpc.health.v1.Health` service and server reflection (both unauthenticated). Graceful shutdown.
 */
class GrpcServerLifecycle(
    private val port: Int,
    private val coverage: BindableService,
    private val auth: ServerInterceptor,
    // One virtual thread per call: a handler blocks on the SOAP call and must not hold a pooled platform thread.
    private val builderFactory: (Int) -> ServerBuilder<*> = {
        NettyServerBuilder.forPort(it).executor(java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor())
    },
) : SmartLifecycle {

    private val log = LoggerFactory.getLogger(javaClass)
    private val health = HealthStatusManager()
    private var server: Server? = null

    /** Actual port (useful when started on port 0). */
    val boundPort: Int get() = server?.port ?: -1

    override fun start() {
        server = builderFactory(port)
            .addService(ServerInterceptors.intercept(coverage, auth))
            .addService(health.healthService)
            .addService(ProtoReflectionServiceV1.newInstance())
            .build()
            .start()
        health.setStatus(nabd.coverage.v1.CoverageServiceGrpc.SERVICE_NAME, ServingStatus.SERVING)
        log.info("Serveur gRPC démarré sur le port {}", boundPort)
    }

    override fun stop() {
        health.enterTerminalState()
        server?.let {
            it.shutdown()
            if (!it.awaitTermination(10, TimeUnit.SECONDS)) it.shutdownNow()
        }
        server = null
    }

    override fun isRunning(): Boolean = server != null
}

/** Deadline of the gRPC call being served on the current thread, if any (none for HTTP requests). */
object GrpcCallDeadline {
    fun remaining(): java.time.Duration? =
        Context.current().deadline?.let { java.time.Duration.ofNanos(it.timeRemaining(TimeUnit.NANOSECONDS)) }
}
