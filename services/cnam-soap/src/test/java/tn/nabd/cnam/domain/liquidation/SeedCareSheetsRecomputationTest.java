package tn.nabd.cnam.domain.liquidation;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.adapter.persistence.seed.SeedData.CareSheet;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneActe;
import tn.nabd.cnam.domain.model.ActeNomenclature;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.ModePaiement;

/**
 * The historical care sheets of the shared seed must be exactly what the calculator produces: same total, CNAM
 * share, ticket modérateur, hors-plafond flag, status and rejection reason.
 */
class SeedCareSheetsRecomputationTest {

    private final Liquidateur liquidateur = new Liquidateur(SeedFixture.referentiel());

    static Stream<CareSheet> bulletinsDuJeu() {
        return SeedFixture.seed().cnam().careSheets().stream();
    }

    @Test
    void leJeuContientDesBulletinsAcceptesEtRejetes() {
        assertThat(bulletinsDuJeu()).hasSize(9).extracting(CareSheet::statut).contains("ACCEPTEE", "REJETEE");
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("bulletinsDuJeu")
    void chaqueBulletinDuJeuSeRecalculeAuMontantAnnonce(CareSheet bulletin) {
        Assure assure = SeedFixture.assure(bulletin.identifiantUnique());
        List<LigneActe> actes = bulletin.actes().stream().map(acte -> {
            ActeNomenclature nomenclature = SeedFixture.referentiel().acte(acte.codeActe()).orElseThrow();
            return new LigneActe(nomenclature.code(), nomenclature.libelle(), nomenclature.typePrestation(),
                    nomenclature.lettreCle(), nomenclature.coefficient(), nomenclature.tarif(), acte.lieAPCI());
        }).toList();
        FeuilleDeSoins feuille = new FeuilleDeSoins(bulletin.numeroBS(), bulletin.identifiantUnique(),
                Beneficiaire.ASSURE, bulletin.codeConventionnelPrestataire(), ModePaiement.valueOf(bulletin.modePaiement()),
                bulletin.dateSoins(), bulletin.dateDepot(), false, false, null, actes, List.of());

        Liquidation liquidation = liquidateur.liquider(feuille, assure, plafondDuJeu(assure));

        assertThat(liquidation.statut().name()).as("statut").isEqualTo(bulletin.statut());
        assertThat(liquidation.motifRejet().map(rejet -> rejet.code().name()).orElse(null))
                .as("motifRejet").isEqualTo(bulletin.motifRejet());
        assertThat(liquidation.montantTotal()).as("montantTotal").isEqualTo(bulletin.montantTotal());
        assertThat(liquidation.partCnam()).as("partCNAM").isEqualTo(bulletin.partCNAM());
        assertThat(liquidation.ticketModerateur()).as("ticketModerateur").isEqualTo(bulletin.ticketModerateur());
        assertThat(liquidation.horsPlafond()).as("horsPlafond").isEqualTo(bulletin.horsPlafond());
    }

    private static EtatPlafond plafondDuJeu(Assure assure) {
        if (!SeedFixture.referentiel().soumisAuPlafond(assure.filiere())) {
            return null;
        }
        long consomme = SeedFixture.mapper().soldesOuverture().getOrDefault(assure.identifiantUnique(), 0L);
        return new EtatPlafond(2026, SeedFixture.referentiel().plafondAnnuel(assure.ayantsDroit()), consomme);
    }
}
