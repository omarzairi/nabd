package tn.nabd.cnam.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static tn.nabd.cnam.SeedFixture.AHMED;
import static tn.nabd.cnam.SeedFixture.FATMA;
import static tn.nabd.cnam.SeedFixture.LEILA;
import static tn.nabd.cnam.SeedFixture.MOHAMED;
import static tn.nabd.cnam.SeedFixture.SALMA;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tn.nabd.cnam.HorlogeDeTest;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.adapter.persistence.JdbcAssureRepository;
import tn.nabd.cnam.adapter.persistence.JdbcReferentielRepository;
import tn.nabd.cnam.adapter.persistence.seed.SeedLoader;
import tn.nabd.cnam.application.ConsulterDossierPatient;
import tn.nabd.cnam.application.ConsulterHistorique;
import tn.nabd.cnam.application.EmettreFeuilleDeSoins;
import tn.nabd.cnam.application.VerifierDroitsCnam;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.liquidation.FeuilleBuilder;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypePrestation;

/**
 * Container phase only ({@code ./mvnw verify -Pintegration}, needs Docker): the Flyway schema, the seed loader and
 * the row lock of the ceiling against a real PostgreSQL 18 (image of deploy/compose/compose.yaml).
 */
@Tag("integration")
@Testcontainers
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("test")
@Import(HorlogeDeTest.class)
class PostgresIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7-alpine3.24");

    @Autowired
    JdbcReferentielRepository referentiels;
    @Autowired
    JdbcAssureRepository assures;
    @Autowired
    SeedLoader seedLoader;
    @Autowired
    EmettreFeuilleDeSoins emettre;
    @Autowired
    VerifierDroitsCnam verifierDroits;
    @Autowired
    ConsulterHistorique consulterHistorique;
    @Autowired
    ConsulterDossierPatient consulterDossierPatient;

    @Test
    void schema_flyway_et_jeu_de_donnees_charges_et_rechargeables() {
        assertThat(referentiels.referentiel())
                .usingRecursiveComparison()
                .withComparatorForType(BigDecimal::compareTo, BigDecimal.class)
                .isEqualTo(SeedFixture.referentiel());
        seedLoader.charger();
        SeedFixture.mapper().assures().forEach(attendu ->
                assertThat(assures.trouver(attendu.identifiantUnique())).contains(attendu));
    }

    @Test
    void historique_et_dossier_certifies_numerotes_par_sequence_sur_postgresql() {
        // Regression: read-only transactions made PostgreSQL refuse nextval('certification_seq') (SQLState 25006).
        var historique = consulterHistorique.executer(MOHAMED, LocalDate.parse("2026-01-01"), LocalDate.parse("2026-11-17"));
        var dossier = consulterDossierPatient.executer(AHMED);
        assertThat(historique.bulletins()).hasSize(2);
        assertThat(historique.certification().referenceCertification()).startsWith("HIST-1987654303-20261117-");
        assertThat(dossier.identite().nom()).isEqualTo("Ben Salah");
        assertThat(dossier.certification().referenceCertification()).startsWith("DPI-1987654301-20261117-");
    }

    @Test
    void droits_fermes_de_salma_et_feuille_d_urgence_a_regulariser() {
        assertThat(verifierDroits.executer(SALMA, Beneficiaire.ASSURE, LocalDate.parse("2026-11-17"), "CNV-ETB-0001",
                TypePrestation.CONSULTATION).droitsOuverts()).isFalse();
        FeuilleCertifiee feuille = emettre.executer(FeuilleBuilder.pour(SALMA).reference("IT-SALMA").urgence()
                .acte("TRANSPORT-AMB").acte("CS-URG").build());
        assertThat(feuille.liquidation().statut()).isEqualTo(StatutFeuille.A_REGULARISER);
        assertThat(emettre.executer(FeuilleBuilder.pour(SALMA).reference("IT-SALMA").urgence()
                .acte("TRANSPORT-AMB").acte("CS-URG").build())).isEqualTo(feuille);
    }

    @Test
    void feuilles_concurrentes_du_meme_assure_ne_depassent_jamais_le_plafond() throws Exception {
        long reliquat = 1125000 - assures.consomme(LEILA, 2026);
        ExecutorService pool = Executors.newFixedThreadPool(4);
        List<Callable<Long>> appels = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            String reference = "IT-CONCURRENT-" + i;
            appels.add(() -> {
                try {
                    return emettre.executer(FeuilleBuilder.pour(LEILA).reference(reference).chez("CNV-MED-0001")
                            .enRemboursement().acte("CS").build()).liquidation().imputationPlafond();
                } catch (CnamBusinessException plafondAtteint) {
                    return 0L;
                }
            });
        }
        long impute = 0;
        for (Future<Long> resultat : pool.invokeAll(appels)) {
            impute += resultat.get();
        }
        pool.shutdown();
        assertThat(impute).isEqualTo(reliquat);
        assertThat(assures.consomme(LEILA, 2026)).isEqualTo(1125000);
        assertThat(assures.consomme(FATMA, 2026)).isEqualTo(180000);
    }
}
