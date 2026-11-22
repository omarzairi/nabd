package tn.nabd.cnam.domain.liquidation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static tn.nabd.cnam.SeedFixture.AHMED;
import static tn.nabd.cnam.SeedFixture.CARTE_EXPIREE;
import static tn.nabd.cnam.SeedFixture.DR_BELHADJ_CARDIOLOGUE;
import static tn.nabd.cnam.SeedFixture.DR_CHAABANE_PNEUMOLOGUE;
import static tn.nabd.cnam.SeedFixture.DR_DRIDI_MEDECIN_FAMILLE;
import static tn.nabd.cnam.SeedFixture.FATMA;
import static tn.nabd.cnam.SeedFixture.HOPITAL_NABD;
import static tn.nabd.cnam.SeedFixture.LEILA;
import static tn.nabd.cnam.SeedFixture.MOHAMED;
import static tn.nabd.cnam.SeedFixture.NON_CONVENTIONNE;
import static tn.nabd.cnam.SeedFixture.PHARMACIE;
import static tn.nabd.cnam.SeedFixture.SALMA;
import static tn.nabd.cnam.SeedFixture.YOUSSEF;

import java.math.BigDecimal;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneActe;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.SecteurPrestataire;
import tn.nabd.cnam.domain.model.TypePrestataire;
import tn.nabd.cnam.domain.referentiel.Referentiel;

class LiquidateurTest {

    private final Liquidateur liquidateur = new Liquidateur(SeedFixture.referentiel());

    /** Liquidates with the insured and the opening ceiling balance of the seed. */
    private Liquidation liquider(FeuilleDeSoins feuille) {
        Assure assure = SeedFixture.assure(feuille.identifiantUnique());
        return liquidateur.liquider(feuille, assure, plafondDuJeu(assure));
    }

    private static EtatPlafond plafondDuJeu(Assure assure) {
        if (!SeedFixture.referentiel().soumisAuPlafond(assure.filiere())) {
            return null;
        }
        long consomme = SeedFixture.mapper().soldesOuverture().getOrDefault(assure.identifiantUnique(), 0L);
        return new EtatPlafond(2026, SeedFixture.referentiel().plafondAnnuel(assure.ayantsDroit()), consomme);
    }

    private static void assertRejet(Liquidation liquidation, CodeErreur code) {
        assertThat(liquidation.statut()).isEqualTo(StatutFeuille.REJETEE);
        assertThat(liquidation.motifRejet()).hasValueSatisfying(rejet -> assertThat(rejet.code()).isEqualTo(code));
        assertThat(liquidation.partCnam()).isZero();
        assertThat(liquidation.ticketModerateur()).isEqualTo(liquidation.montantTotal());
    }

    @Nested
    class CasDuCahierDesCharges {

        @Test
        void consultationC_de_30TND_a_70pourcent_donne_une_part_CNAM_de_21000_millimes() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(FATMA).chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").build());

            assertThat(liquidation.statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            Decompte decompte = liquidation.decomptes().getFirst();
            assertThat(decompte.montantFacture()).isEqualTo(30000);
            assertThat(decompte.baseRemboursement()).isEqualTo(30000);
            assertThat(decompte.tauxApplique()).isEqualTo(70);
            assertThat(decompte.partCnam()).isEqualTo(21000);
            assertThat(decompte.resteACharge()).isEqualTo(9000);
            assertThat(decompte.horsPlafond()).isFalse();
            assertThat(liquidation.partCnam()).isEqualTo(21000);
            assertThat(liquidation.ticketModerateur()).isEqualTo(9000);
            assertThat(liquidation.reliquatApres()).isEqualTo(270000 - 21000);
            assertThat(liquidation.imputationPlafond()).isEqualTo(21000);
            assertThat(liquidation.horsPlafond()).isFalse();
        }

        @Test
        void ligne_APCI_prise_en_charge_a_100pourcent_hors_plafond() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(MOHAMED).chez(DR_DRIDI_MEDECIN_FAMILLE)
                    .decisionApci("APCI-2025-0003").acteApci("C").build());

            Decompte decompte = liquidation.decomptes().getFirst();
            assertThat(decompte.tauxApplique()).isEqualTo(100);
            assertThat(decompte.partCnam()).isEqualTo(30000);
            assertThat(decompte.resteACharge()).isZero();
            assertThat(decompte.horsPlafond()).isTrue();
            assertThat(liquidation.horsPlafond()).isTrue();
            assertThat(liquidation.imputationPlafond()).isZero();
            assertThat(liquidation.reliquatApres()).isEqualTo(487500);
        }

        @Test
        void part_CNAM_plafonnee_au_reliquat_ligne_par_ligne_exemple_du_contrat() {
            // contracts/wsdl/examples/emettreFeuilleDeSoins-*.xml : Leila, reliquat 45,000 TND
            Liquidation liquidation = liquider(FeuilleBuilder.pour(LEILA).enRemboursement().urgence()
                    .acte("CS-URG").acte("ECG").build());

            assertThat(liquidation.statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            assertThat(liquidation.decomptes()).extracting(Decompte::partCnam).containsExactly(31500L, 13500L);
            assertThat(liquidation.decomptes()).extracting(Decompte::resteACharge).containsExactly(13500L, 16500L);
            assertThat(liquidation.decomptes()).extracting(Decompte::tauxApplique).containsExactly(70, 80);
            assertThat(liquidation.montantTotal()).isEqualTo(75000);
            assertThat(liquidation.partCnam()).isEqualTo(45000);
            assertThat(liquidation.ticketModerateur()).isEqualTo(30000);
            assertThat(liquidation.reliquatApres()).isZero();
            assertThat(liquidation.imputationPlafond()).isEqualTo(45000);
        }

        @Test
        void remboursement_depose_apres_60_jours_est_rejete_DELAI_DEPOT_DEPASSE() {
            Liquidation tardive = liquider(FeuilleBuilder.pour(LEILA).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .soinsLe("2026-09-01").deposeApres(61).acte("CS").build());
            assertRejet(tardive, CodeErreur.DELAI_DEPOT_DEPASSE);
            assertThat(tardive.montantTotal()).isEqualTo(45000);
            assertThat(tardive.rejet().message()).contains("61 jours").contains("60 jours");

            Liquidation dansLesTemps = liquider(FeuilleBuilder.pour(LEILA).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .soinsLe("2026-09-01").deposeApres(60).acte("CS").build());
            assertThat(dansLesTemps.statut()).isEqualTo(StatutFeuille.ACCEPTEE);
        }
    }

    @Nested
    class Delais {

        @Test
        void note_d_honoraires_en_tiers_payant_acceptee_jusqu_a_90_jours() {
            assertThat(liquider(FeuilleBuilder.pour(FATMA).chez(DR_DRIDI_MEDECIN_FAMILLE).enTiersPayant()
                    .soinsLe("2026-08-01").deposeApres(90).acte("C").build()).statut())
                    .isEqualTo(StatutFeuille.ACCEPTEE);
            assertRejet(liquider(FeuilleBuilder.pour(FATMA).chez(DR_DRIDI_MEDECIN_FAMILLE).enTiersPayant()
                    .soinsLe("2026-08-01").deposeApres(91).acte("C").build()), CodeErreur.DELAI_DEPOT_DEPASSE);
        }

        @Test
        void date_de_depot_anterieure_aux_soins_est_une_requete_invalide() {
            assertThatThrownBy(() -> FeuilleBuilder.pour(FATMA).soinsLe("2026-11-17").deposeLe("2026-11-16")
                    .acte("C").build())
                    .isInstanceOf(RequeteInvalideException.class);
        }
    }

    @Nested
    class Droits {

        @Test
        void droits_fermes_hors_urgence_rejet_DROITS_FERMES() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(SALMA).acte("CS-URG").build());
            assertRejet(liquidation, CodeErreur.DROITS_FERMES);
            assertThat(liquidation.rejet().message())
                    .isEqualTo("Les droits de l'assuré 1987654306 sont fermés au 2026-11-17 (motif : COTISATIONS_INSUFFISANTES).");
        }

        @Test
        void droits_fermes_en_urgence_feuille_A_REGULARISER_sans_prise_en_charge() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(SALMA).urgence()
                    .acte("TRANSPORT-AMB").acte("CS-URG").acte("ECG").build());

            assertThat(liquidation.statut()).isEqualTo(StatutFeuille.A_REGULARISER);
            assertThat(liquidation.montantTotal()).isEqualTo(60000 + 45000 + 30000);
            assertThat(liquidation.partCnam()).isZero();
            assertThat(liquidation.ticketModerateur()).isEqualTo(135000);
            assertThat(liquidation.decomptes()).hasSize(3).allSatisfy(decompte -> {
                assertThat(decompte.partCnam()).isZero();
                assertThat(decompte.resteACharge()).isEqualTo(decompte.montantFacture());
            });
            assertThat(liquidation.imputationPlafond()).isZero();
            assertThat(liquidation.reliquatApres()).isNull(); // filière PUBLIQUE : pas de plafond
            assertThat(liquidation.horsPlafond()).isTrue();
        }

        @Test
        void carte_expiree_hors_urgence_rejet_CARTE_EXPIREE_et_A_REGULARISER_en_urgence() {
            assertRejet(liquider(FeuilleBuilder.pour(CARTE_EXPIREE).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .soinsLe("2026-07-01").acte("CS").build()), CodeErreur.CARTE_EXPIREE);

            Liquidation urgence = liquider(FeuilleBuilder.pour(CARTE_EXPIREE).chez(HOPITAL_NABD).enRemboursement()
                    .soinsLe("2026-07-01").urgence().acte("CS-URG").build());
            assertThat(urgence.statut()).isEqualTo(StatutFeuille.A_REGULARISER);
            assertThat(urgence.partCnam()).isZero();
            assertThat(urgence.reliquatApres()).isEqualTo(450000); // rien n'est imputé
        }

        @Test
        void carte_valide_jusqu_au_dernier_jour_inclus() {
            assertThat(liquider(FeuilleBuilder.pour(CARTE_EXPIREE).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .soinsLe("2026-06-30").acte("CS").build()).statut()).isEqualTo(StatutFeuille.ACCEPTEE);
        }
    }

    @Nested
    class Prestataires {

        @Test
        void prestataire_non_conventionne_ou_inconnu_rejet_PRESTATAIRE_NON_CONVENTIONNE() {
            assertRejet(liquider(FeuilleBuilder.pour(LEILA).chez(NON_CONVENTIONNE).enRemboursement().acte("CS").build()),
                    CodeErreur.PRESTATAIRE_NON_CONVENTIONNE);
            assertRejet(liquider(FeuilleBuilder.pour(LEILA).chez("CNV-XXX-0042").enRemboursement().acte("CS").build()),
                    CodeErreur.PRESTATAIRE_NON_CONVENTIONNE);
        }

        @Test
        void prestataire_non_conventionne_reste_rejete_meme_en_urgence() {
            assertRejet(liquider(FeuilleBuilder.pour(SALMA).chez(NON_CONVENTIONNE).urgence().acte("CS-URG").build()),
                    CodeErreur.PRESTATAIRE_NON_CONVENTIONNE);
        }

        @Test
        void filiere_publique_hors_structure_publique_rejetee_sauf_urgence() {
            assertRejet(liquider(FeuilleBuilder.pour(AHMED).chez(DR_BELHADJ_CARDIOLOGUE).acte("CS").build()),
                    CodeErreur.PRESTATAIRE_NON_CONVENTIONNE);
            assertThat(liquider(FeuilleBuilder.pour(AHMED).chez(DR_BELHADJ_CARDIOLOGUE).urgence().acte("CS").build())
                    .statut()).isEqualTo(StatutFeuille.ACCEPTEE);
        }

        @Test
        void filiere_publique_sans_plafond_annuel() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(YOUSSEF).chez(HOPITAL_NABD).acte("C").build());
            assertThat(liquidation.partCnam()).isEqualTo(21000);
            assertThat(liquidation.horsPlafond()).isTrue();
            assertThat(liquidation.reliquatApres()).isNull();
            assertThat(liquidation.imputationPlafond()).isZero();
        }
    }

    @Nested
    class MedecinDeFamille {

        @Test
        void filiere_privee_specialiste_sans_orientation_rejet_MEDECIN_FAMILLE_REQUIS() {
            assertRejet(liquider(FeuilleBuilder.pour(FATMA).chez(DR_BELHADJ_CARDIOLOGUE).acte("CS").build()),
                    CodeErreur.MEDECIN_FAMILLE_REQUIS);
        }

        @Test
        void specialiste_accessible_avec_orientation_en_urgence_ou_pour_l_APCI() {
            assertThat(liquider(FeuilleBuilder.pour(FATMA).chez(DR_BELHADJ_CARDIOLOGUE).orienteParMedecinFamille()
                    .acte("CS").build()).statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            assertThat(liquider(FeuilleBuilder.pour(FATMA).chez(DR_BELHADJ_CARDIOLOGUE).urgence()
                    .acte("CS").build()).statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            // APCI n°11 de Fatma : accès direct au médecin traitant (pneumologue)
            assertThat(liquider(FeuilleBuilder.pour(FATMA).chez(DR_CHAABANE_PNEUMOLOGUE).acteApci("CS").build())
                    .statut()).isEqualTo(StatutFeuille.ACCEPTEE);
        }

        @Test
        void medecin_sans_specialite_renseignee_ne_fait_pas_echouer_la_regle() {
            Referentiel seed = SeedFixture.referentiel();
            java.util.Map<String, Prestataire> prestataires = new java.util.HashMap<>(seed.prestataires());
            prestataires.put("CNV-MED-0042", new Prestataire("CNV-MED-0042", TypePrestataire.MEDECIN,
                    "Dr Sans Spécialité", SecteurPrestataire.PRIVE, null, true));
            Referentiel referentiel = new Referentiel(seed.taux(), seed.tauxApci(), seed.typesHorsPlafond(),
                    seed.filieresPlafonnees(), seed.plafonds(), seed.delaiDepotRemboursement(), seed.delaiTiersPayant(),
                    seed.valeursLettres(), seed.tranchesKe(), seed.valeurKeAuDela90(), seed.actes(), seed.libellesApci(),
                    seed.medicaments(), prestataires);
            Assure fatma = SeedFixture.assure(FATMA);
            assertRejet(new Liquidateur(referentiel).liquider(FeuilleBuilder.pour(FATMA).chez("CNV-MED-0042")
                    .acte("CS").build(), fatma, plafondDuJeu(fatma)), CodeErreur.MEDECIN_FAMILLE_REQUIS);
        }

        @Test
        void la_regle_ne_s_applique_pas_hors_filiere_privee() {
            assertThat(liquider(FeuilleBuilder.pour(LEILA).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .acte("CS").build()).statut()).isEqualTo(StatutFeuille.ACCEPTEE);
        }
    }

    @Nested
    class Medicaments {

        @Test
        void medicament_rembourse_au_taux_de_sa_categorie_sur_le_tarif_de_reference() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(FATMA).chez(PHARMACIE)
                    .medicament("PCTF000006", 1)     // E 85 % : prix 42,000, tarif de référence 38,500
                    .medicament("PCTF000005", 2)     // V 100 % : 2 × 6,400
                    .medicament("PCTF000011", 1)     // I 40 % : prix 2,400, tarif de référence 2,100
                    .build());

            assertThat(liquidation.statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            Decompte e = liquidation.decomptes().get(0);
            assertThat(e.typePrestation()).isEqualTo(TypePrestation.MEDICAMENT_E);
            assertThat(e.montantFacture()).isEqualTo(42000);
            assertThat(e.baseRemboursement()).isEqualTo(38500);
            assertThat(e.partCnam()).isEqualTo(32725);
            assertThat(e.resteACharge()).isEqualTo(9275);
            Decompte v = liquidation.decomptes().get(1);
            assertThat(v.partCnam()).isEqualTo(12800);
            assertThat(v.resteACharge()).isZero();
            Decompte i = liquidation.decomptes().get(2);
            assertThat(i.partCnam()).isEqualTo(840);
            assertThat(i.resteACharge()).isEqualTo(1560);
        }

        @Test
        void medicament_lie_a_l_APCI_rembourse_a_100pourcent_du_tarif_de_reference_hors_plafond() {
            Decompte decompte = liquider(FeuilleBuilder.pour(FATMA).chez(PHARMACIE)
                    .medicamentApci("PCTF000006", 1).build()).decomptes().getFirst();
            assertThat(decompte.tauxApplique()).isEqualTo(100);
            assertThat(decompte.partCnam()).isEqualTo(38500);
            assertThat(decompte.resteACharge()).isEqualTo(3500);
            assertThat(decompte.horsPlafond()).isTrue();
        }

        @Test
        void medicament_hors_liste_ou_non_remboursable_rejet_MEDICAMENT_NON_REMBOURSABLE() {
            assertRejet(liquider(FeuilleBuilder.pour(FATMA).chez(PHARMACIE).medicament("PCTF000013", 1).build()),
                    CodeErreur.MEDICAMENT_NON_REMBOURSABLE);
            assertRejet(liquider(FeuilleBuilder.pour(FATMA).chez(PHARMACIE).medicament("PCTF999999", 1).build()),
                    CodeErreur.MEDICAMENT_NON_REMBOURSABLE);
        }

        @Test
        void medicament_soumis_a_accord_prealable_sans_reference_rejet_ACCORD_PREALABLE_REQUIS() {
            assertRejet(liquider(FeuilleBuilder.pour(LEILA).chez(PHARMACIE).enRemboursement()
                    .medicament("PCTF000010", 1).build()), CodeErreur.ACCORD_PREALABLE_REQUIS);
            Liquidation avecAccord = liquider(FeuilleBuilder.pour(LEILA).chez(PHARMACIE).enRemboursement()
                    .medicamentAvecAccord("PCTF000010", 1, "AP-2026-0042").build());
            assertThat(avecAccord.statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            // E 85 % de 96,000 = 81,600, plafonné au reliquat de 45,000
            assertThat(avecAccord.partCnam()).isEqualTo(45000);
        }
    }

    @Nested
    class Plafond {

        @Test
        void transport_sanitaire_a_100pourcent_hors_plafond() {
            Liquidation liquidation = liquider(FeuilleBuilder.pour(LEILA).enRemboursement().urgence()
                    .acte("TRANSPORT-AMB").acte("CS-URG").build());
            assertThat(liquidation.decomptes().getFirst().partCnam()).isEqualTo(60000);
            assertThat(liquidation.decomptes().getFirst().horsPlafond()).isTrue();
            assertThat(liquidation.decomptes().get(1).partCnam()).isEqualTo(31500);
            assertThat(liquidation.imputationPlafond()).isEqualTo(31500);
            assertThat(liquidation.reliquatApres()).isEqualTo(45000 - 31500);
            assertThat(liquidation.horsPlafond()).isFalse();
        }

        @Test
        void plafond_entierement_consomme_rejet_PLAFOND_ATTEINT() {
            Assure leila = SeedFixture.assure(LEILA);
            EtatPlafond epuise = new EtatPlafond(2026, 1125000, 1125000);
            Liquidation liquidation = liquidateur.liquider(
                    FeuilleBuilder.pour(LEILA).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement().acte("CS").build(),
                    leila, epuise);
            assertRejet(liquidation, CodeErreur.PLAFOND_ATTEINT);
        }

        @Test
        void plafond_consomme_mais_ligne_hors_plafond_la_feuille_reste_acceptee() {
            Assure leila = SeedFixture.assure(LEILA);
            Liquidation liquidation = liquidateur.liquider(
                    FeuilleBuilder.pour(LEILA).enRemboursement().urgence().acte("TRANSPORT-AMB").acte("CS-URG").build(),
                    leila, new EtatPlafond(2026, 1125000, 1125000));
            assertThat(liquidation.statut()).isEqualTo(StatutFeuille.ACCEPTEE);
            assertThat(liquidation.decomptes()).extracting(Decompte::partCnam).containsExactly(60000L, 0L);
            assertThat(liquidation.decomptes().get(1).resteACharge()).isEqualTo(45000);
            assertThat(liquidation.reliquatApres()).isZero();
        }

        @Test
        void honoraires_superieurs_au_tarif_base_limitee_au_tarif_conventionnel() {
            Decompte decompte = liquider(FeuilleBuilder.pour(LEILA).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .acte("CS", 60000).build()).decomptes().getFirst();
            assertThat(decompte.baseRemboursement()).isEqualTo(45000);
            assertThat(decompte.partCnam()).isEqualTo(31500);
            assertThat(decompte.resteACharge()).isEqualTo(28500);
        }

        @Test
        void decision_APCI_en_cours_n_ouvre_pas_le_100pourcent() {
            Decompte decompte = liquider(FeuilleBuilder.pour(LEILA).chez(DR_BELHADJ_CARDIOLOGUE).enRemboursement()
                    .decisionApci("APCI-2026-0004").acteApci("CS").build()).decomptes().getFirst();
            assertThat(decompte.tauxApplique()).isEqualTo(70);
            assertThat(decompte.horsPlafond()).isFalse();
        }
    }

    @Nested
    class Validation {

        @Test
        void un_acte_ne_peut_pas_etre_un_medicament() {
            assertThatThrownBy(() -> new LigneActe("X", null, TypePrestation.MEDICAMENT_V, LettreCle.C,
                    BigDecimal.ONE, 1000, false)).isInstanceOf(RequeteInvalideException.class);
        }

        @Test
        void une_feuille_vide_est_invalide() {
            assertThatThrownBy(() -> FeuilleBuilder.pour(FATMA).build()).isInstanceOf(RequeteInvalideException.class);
        }

        @Test
        void beneficiaire_inexistant_ou_rang_incoherent_rejet_ASSURE_INCONNU_meme_en_urgence() {
            // Fatma n'a aucun ayant droit ; un enfant a un rang >= 1
            assertRejet(liquider(FeuilleBuilder.pour(FATMA).chez(DR_DRIDI_MEDECIN_FAMILLE)
                    .beneficiaire(tn.nabd.cnam.domain.model.Qualite.CONJOINT, 0).acte("C").build()), CodeErreur.ASSURE_INCONNU);
            assertRejet(liquider(FeuilleBuilder.pour(AHMED).urgence()
                    .beneficiaire(tn.nabd.cnam.domain.model.Qualite.ENFANT, 0).acte("CS-URG").build()), CodeErreur.ASSURE_INCONNU);
            assertThat(liquider(FeuilleBuilder.pour(AHMED).beneficiaire(tn.nabd.cnam.domain.model.Qualite.CONJOINT, 0)
                    .acte("C").build()).statut()).isEqualTo(StatutFeuille.ACCEPTEE);
        }

        @Test
        void le_premier_motif_de_rejet_l_emporte_prestataire_avant_droits() {
            assertRejet(liquider(FeuilleBuilder.pour(SALMA).chez(NON_CONVENTIONNE).acte("CS").build()),
                    CodeErreur.PRESTATAIRE_NON_CONVENTIONNE);
        }
    }
}
