package tn.nabd.hub.routes

import tn.nabd.hub.adapters.outbound.soap.SoapReply
import java.time.Clock
import java.time.Instant
import java.util.concurrent.ConcurrentLinkedDeque
import java.util.concurrent.atomic.AtomicLong

/** A message the hub could not process, kept for inspection. */
data class DeadLetter(val at: Instant, val operation: String?, val reason: String?, val httpStatus: Int?, val payload: String?)

/** Bounded in-memory store of the latest dead letters (the payload may hold patient data: never logged). */
class DeadLetterStore(private val capacity: Int = 50) {
    private val letters = ConcurrentLinkedDeque<DeadLetter>()
    private val counter = AtomicLong()

    val total: Long get() = counter.get()

    fun add(letter: DeadLetter) {
        counter.incrementAndGet()
        letters.addFirst(letter)
        while (letters.size > capacity) letters.pollLast()
    }

    fun latest(): List<DeadLetter> = letters.toList()
}

/**
 * **Dead Letter Channel** (EIP): CNAM replies that the anti-corruption layer cannot translate (malformed XML,
 * reply that violates `cnam.xsd`, technical SOAP fault) are moved asynchronously to this channel instead of
 * being lost, so that an operator can analyse them.
 *
 * The hub has no Kafka path in scope (its compose block has no broker), so the channel is an in-memory SEDA
 * queue; with a broker it would be the topic `nabd.hub.cnam-replies.dlq.integration-hub` (same route, other URI).
 */
class DeadLetterChannelRoute(
    private val store: DeadLetterStore,
    private val clock: Clock = Clock.systemUTC(),
) : HubRouteBuilder() {

    override fun configure() {
        quietErrorHandler()

        from(HubRoutes.DEAD_LETTER_CHANNEL)
            .routeId("dead-letter-channel.cnam-replies")
            .process { exchange ->
                val reply = exchange.message.body as? SoapReply
                val letter = DeadLetter(
                    at = clock.instant(),
                    operation = reply?.operation?.soapName,
                    reason = exchange.message.getHeader(HubRoutes.FAILURE_REASON, String::class.java),
                    httpStatus = reply?.status,
                    payload = reply?.body,
                )
                store.add(letter)
                log.warn(
                    "Message mis en lettre morte : opération={} http={} taille={} motif={}",
                    letter.operation, letter.httpStatus, letter.payload?.length, letter.reason,
                )
            }
    }
}
