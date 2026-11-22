package tn.nabd.hub.adapters.inbound.rest

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockFilterChain
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import tn.nabd.hub.TestTokens

/** Public paths are decided on the normalised servlet path, not on the raw request URI. */
class SecurityFilterTest {

    private val filter = SecurityFilter(TestTokens.verifier)

    private fun request(method: String, rawUri: String, servletPath: String) = MockHttpServletRequest(method, rawUri).apply {
        this.servletPath = servletPath
    }

    @Test
    fun `a raw URI that only looks like a health probe is authenticated`() {
        val chain = MockFilterChain()
        val response = MockHttpServletResponse()

        filter.doFilter(request("POST", "/health/..;/translate", "/translate"), response, chain)

        assertThat(response.status).isEqualTo(401)
        assertThat(chain.request).isNull()
    }

    @Test
    fun `health probes stay public`() {
        val chain = MockFilterChain()
        val response = MockHttpServletResponse()

        filter.doFilter(request("GET", "/health/live", "/health/live"), response, chain)

        assertThat(response.status).isEqualTo(200)
        assertThat(chain.request).isNotNull()
    }

    @Test
    fun `a valid token passes on a protected path`() {
        val chain = MockFilterChain()
        val request = request("POST", "/translate", "/translate").apply { addHeader("Authorization", "Bearer ${TestTokens.service()}") }

        filter.doFilter(request, MockHttpServletResponse(), chain)

        assertThat(chain.request).isNotNull()
    }
}
