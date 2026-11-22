package tn.nabd.cnam;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Import;

/**
 * Shared test infrastructure of the Spring contexts: business clock frozen at the seed reference date and
 * PostgreSQL-like read-only transactions on H2.
 */
@TestConfiguration(proxyBeanMethods = false)
@Import({HorlogeDeTest.class, LectureSeuleStricte.class})
public class InfrastructureDeTest {
}
