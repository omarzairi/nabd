package tn.nabd.cnam.adapter.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static tn.nabd.cnam.SeedFixture.FATMA;
import static tn.nabd.cnam.SeedFixture.LEILA;
import static tn.nabd.cnam.SeedFixture.MOHAMED;
import static tn.nabd.cnam.SeedFixture.DR_DRIDI_MEDECIN_FAMILLE;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import tn.nabd.cnam.InfrastructureDeTest;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.adapter.persistence.seed.SeedLoader;
import tn.nabd.cnam.application.EmettreFeuilleDeSoins;
import tn.nabd.cnam.domain.liquidation.FeuilleBuilder;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;

/** JDBC adapters and seed loader against the Flyway schema (H2 in PostgreSQL mode). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("test")
@Import(InfrastructureDeTest.class)
class PersistenceTest {

    @Autowired
    JdbcReferentielRepository referentiels;
    @Autowired
    JdbcAssureRepository assures;
    @Autowired
    JdbcDossierCliniqueRepository dossiers;
    @Autowired
    JdbcFeuilleDeSoinsRepository feuilles;
    @Autowired
    SeedLoader seedLoader;
    @Autowired
    EmettreFeuilleDeSoins emettre;
    @Autowired
    JdbcClient jdbc;

    @Test
    void le_referentiel_relu_en_base_est_celui_du_jeu_de_donnees() {
        assertThat(referentiels.referentiel())
                .usingRecursiveComparison()
                .withComparatorForType(BigDecimal::compareTo, BigDecimal.class)
                .isEqualTo(SeedFixture.referentiel());
    }

    @Test
    void les_assures_et_les_dossiers_relus_en_base_sont_ceux_du_jeu_de_donnees() {
        for (Assure attendu : SeedFixture.mapper().assures()) {
            assertThat(assures.trouver(attendu.identifiantUnique())).contains(attendu);
            assertThat(assures.verrouiller(attendu.identifiantUnique())).contains(attendu);
        }
        SeedFixture.mapper().dossiers().forEach(attendu ->
                assertThat(dossiers.dossierDe(attendu.identifiantUnique())).contains(attendu));
        assertThat(assures.trouver("0000000000")).isEmpty();
    }

    @Test
    void consommation_d_ouverture_par_exercice() {
        assertThat(assures.consomme(FATMA, 2026)).isEqualTo(180000);
        assertThat(assures.consomme(LEILA, 2026)).isEqualTo(1080000);
        assertThat(assures.consomme(LEILA, 2027)).isZero();
    }

    @Test
    void l_archive_relit_les_bulletins_historiques_avec_leurs_actes() {
        List<BulletinArchive> bulletins = feuilles.parAssureEtPeriode(MOHAMED, LocalDate.parse("2026-01-01"),
                LocalDate.parse("2026-11-17"));
        List<BulletinArchive> attendus = SeedFixture.mapper().bulletins().stream()
                .filter(bulletin -> bulletin.identifiantUnique().equals(MOHAMED))
                .toList();
        assertThat(bulletins)
                .usingRecursiveFieldByFieldElementComparator(
                        org.assertj.core.api.recursive.comparison.RecursiveComparisonConfiguration.builder()
                                .withComparatorForType(BigDecimal::compareTo, BigDecimal.class).build())
                .containsExactlyElementsOf(attendus);
    }

    @Test
    void le_chargement_du_jeu_est_idempotent() {
        Map<String, Long> avant = comptages();
        seedLoader.charger();
        seedLoader.charger();
        assertThat(comptages()).isEqualTo(avant);
        assertThat(referentiels.referentiel().medicaments()).hasSize(13);
    }

    @Test
    @Transactional
    void une_feuille_emise_est_relue_a_l_identique_et_impute_le_plafond() {
        FeuilleCertifiee emise = emettre.executer(FeuilleBuilder.pour(FATMA).reference("PERSIST-1")
                .chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").medicament("PCTF000006", 1).build());

        assertThat(emise.numeroBs()).matches("BS-2026-\\d{6}");
        assertThat(Integer.parseInt(emise.numeroBs().substring(8))).isGreaterThanOrEqualTo(101);
        assertThat(feuilles.parReferenceEmetteur("PERSIST-1")).contains(emise);
        assertThat(assures.consomme(FATMA, 2026)).isEqualTo(180000 + 21000 + 32725);
        assertThat(emettre.executer(FeuilleBuilder.pour(FATMA).reference("PERSIST-1")
                .chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").medicament("PCTF000006", 1).build())).isEqualTo(emise);
        assertThat(assures.consomme(FATMA, 2026)).isEqualTo(180000 + 21000 + 32725);

        BulletinArchive archive = feuilles.parAssureEtPeriode(FATMA, LocalDate.parse("2026-11-17"),
                LocalDate.parse("2026-11-17")).getFirst();
        assertThat(archive.resume().numeroBs()).isEqualTo(emise.numeroBs());
        assertThat(archive.actes()).singleElement().satisfies(acte -> {
            assertThat(acte.codeActe()).isEqualTo("C");
            assertThat(acte.libelle()).isEqualTo("Consultation du médecin généraliste");
            assertThat(acte.codeConventionnelPrestataire()).isEqualTo(DR_DRIDI_MEDECIN_FAMILLE);
        });
    }

    private Map<String, Long> comptages() {
        return Map.of(
                "insured", count("insured"), "apci_decision", count("apci_decision"),
                "patient_record", count("patient_record"), "medical_condition", count("medical_condition"),
                "allergy", count("allergy"), "prescription_line", count("prescription_line"),
                "care_sheet", count("care_sheet"), "care_sheet_line", count("care_sheet_line"),
                "ref_medicine", count("ref_medicine"), "ceiling_opening_balance", count("ceiling_opening_balance"));
    }

    private long count(String table) {
        return jdbc.sql("SELECT COUNT(*) FROM " + table).query(Long.class).single();
    }
}
