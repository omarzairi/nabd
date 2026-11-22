package tn.nabd.hub.adapters.outbound.soap

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.Test
import tn.nabd.hub.domain.CnamOperation
import tn.nabd.hub.domain.CnamUnavailableException
import java.time.Duration

class CnamCircuitBreakerTest {

    @Test
    fun `an open circuit half-opens by itself, so readiness recovers without traffic`() {
        val breaker = CnamCircuitBreaker(
            CnamResilienceSettings(readAttempts = 1, slidingWindowSize = 2, minimumNumberOfCalls = 2, openDuration = Duration.ofMillis(200)),
        )
        repeat(2) {
            assertThatThrownBy { breaker.execute<Unit>(CnamOperation.CHECK_COVERAGE) { throw CnamUnavailableException("down") } }
                .isInstanceOf(CnamUnavailableException::class.java)
        }
        assertThat(breaker.isOpen).isTrue()

        // No call is made: the transition must come from the breaker's own timer.
        await().atMost(Duration.ofSeconds(3)).until { !breaker.isOpen }
    }
}
