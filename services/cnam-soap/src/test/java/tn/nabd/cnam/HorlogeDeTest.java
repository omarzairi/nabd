package tn.nabd.cnam;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** Business clock frozen at the seed reference date (2026-11-17) for deterministic certified documents. */
@TestConfiguration(proxyBeanMethods = false)
public class HorlogeDeTest {

    public static final Instant MAINTENANT = Instant.parse("2026-11-17T09:15:02Z");

    @Bean
    @Primary
    Clock horlogeDeTest() {
        return Clock.fixed(MAINTENANT, ZoneOffset.UTC);
    }
}
