package tn.nabd.cnam.adapter.persistence;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tn.nabd.cnam.application.port.FeuilleDeSoinsRepository;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.liquidation.Decompte;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins;
import tn.nabd.cnam.domain.liquidation.Liquidation;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.ModePaiement;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypeLigne;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.BulletinResume;

/** Issued care sheets and the care-sheet archive (seed extract + issued sheets). */
@Repository
public class JdbcFeuilleDeSoinsRepository implements FeuilleDeSoinsRepository {

    private static final String SELECT_SHEET = """
            SELECT care_sheet_number, issuer_reference, identifiant, care_date, deposit_date, provider_code,
                   payment_mode, fiscal_year, total_millimes, cnam_share_millimes, copayment_millimes,
                   remaining_after_millimes, outside_ceiling, ceiling_imputed_millimes, status, rejection_reason,
                   issued_at
            FROM care_sheet""";

    private final JdbcClient jdbc;
    private final JdbcReferentielRepository referentiels;

    public JdbcFeuilleDeSoinsRepository(JdbcClient jdbc, JdbcReferentielRepository referentiels) {
        this.jdbc = jdbc;
        this.referentiels = referentiels;
    }

    @Override
    public Optional<FeuilleCertifiee> parReferenceEmetteur(String referenceEmetteur) {
        return jdbc.sql(SELECT_SHEET + " WHERE issuer_reference = ?")
                .param(referenceEmetteur)
                .query((rs, row) -> new Ligne(rs))
                .optional()
                .map(ligne -> ligne.feuilleCertifiee(decomptes(ligne.numero)));
    }

    @Override
    public long prochaineSequence() {
        long premier = referentiels.parametre(JdbcReferentielRepository.NEXT_CARE_SHEET_SEQUENCE);
        Long valeur = jdbc.sql("SELECT nextval('care_sheet_seq')").query(Long.class).single();
        return premier + valeur - 1;
    }

    @Override
    public void enregistrer(FeuilleCertifiee feuille, FeuilleDeSoins demande, List<ActeHistorique> actes) {
        Liquidation liquidation = feuille.liquidation();
        jdbc.sql("""
                        INSERT INTO care_sheet (care_sheet_number, issuer_reference, identifiant, origin, care_date,
                            deposit_date, provider_code, payment_mode, emergency, fiscal_year, total_millimes,
                            cnam_share_millimes, copayment_millimes, remaining_after_millimes, outside_ceiling,
                            ceiling_imputed_millimes, status, rejection_reason, issued_at)
                        VALUES (?, ?, ?, 'ISSUED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)""")
                .params(feuille.numeroBs(), feuille.referenceEmetteur(), feuille.identifiantUnique(),
                        demande.dateSoins(), demande.dateDepot(), demande.codeConventionnelPrestataire(),
                        demande.modePaiement().name(), demande.urgence(), feuille.exercice(),
                        liquidation.montantTotal(), liquidation.partCnam(), liquidation.ticketModerateur(),
                        liquidation.reliquatApres(), liquidation.horsPlafond(), liquidation.imputationPlafond(),
                        liquidation.statut().name(), feuille.dateEmission())
                .update();
        // Decomptes follow the sheet order: the acts first (same order as the archived acts), then the medicines.
        int numero = 0;
        for (Decompte decompte : liquidation.decomptes()) {
            String libelle = null;
            String lettre = null;
            BigDecimal coefficient = null;
            String cim10 = null;
            if (decompte.typeLigne() == TypeLigne.ACTE) {
                ActeHistorique acte = actes.get(numero);
                libelle = acte.libelle();
                lettre = acte.lettreCle().code();
                coefficient = acte.coefficient();
                cim10 = acte.diagnosticCim10();
            }
            numero++;
            jdbc.sql("""
                            INSERT INTO care_sheet_line (care_sheet_number, line_number, line_type, code, label,
                                prestation_type, key_letter, coefficient, icd10_code, billed_millimes, base_millimes,
                                rate_percent, cnam_share_millimes, remaining_millimes, outside_ceiling)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""")
                    .params(feuille.numeroBs(), numero, decompte.typeLigne().name(), decompte.code(), libelle,
                            decompte.typePrestation().name(), lettre, coefficient, cim10, decompte.montantFacture(),
                            decompte.baseRemboursement(), decompte.tauxApplique(), decompte.partCnam(),
                            decompte.resteACharge(), decompte.horsPlafond())
                    .update();
        }
    }

    @Override
    public List<BulletinArchive> parAssureEtPeriode(String identifiantUnique, LocalDate debut, LocalDate fin) {
        List<Ligne> lignes = jdbc.sql(SELECT_SHEET
                        + " WHERE identifiant = ? AND care_date BETWEEN ? AND ? ORDER BY care_date, care_sheet_number")
                .params(identifiantUnique, debut, fin)
                .query((rs, row) -> new Ligne(rs))
                .list();
        List<BulletinArchive> bulletins = new ArrayList<>();
        for (Ligne ligne : lignes) {
            List<ActeHistorique> actes = jdbc.sql("""
                            SELECT code, label, prestation_type, key_letter, coefficient, icd10_code
                            FROM care_sheet_line
                            WHERE care_sheet_number = ? AND line_type = 'ACTE' ORDER BY line_number""")
                    .param(ligne.numero)
                    .query((rs, row) -> new ActeHistorique(ligne.dateSoins, rs.getString("code"), rs.getString("label"),
                            TypePrestation.valueOf(rs.getString("prestation_type")),
                            LettreCle.depuisCode(rs.getString("key_letter")),
                            rs.getBigDecimal("coefficient").stripTrailingZeros(), ligne.prestataire,
                            rs.getString("icd10_code"), ligne.numero))
                    .list();
            bulletins.add(new BulletinArchive(ligne.identifiant, ligne.modePaiement, ligne.resume(), actes));
        }
        return bulletins;
    }

    private List<Decompte> decomptes(String numero) {
        return jdbc.sql("""
                        SELECT line_type, code, prestation_type, billed_millimes, base_millimes, rate_percent,
                               cnam_share_millimes, remaining_millimes, outside_ceiling
                        FROM care_sheet_line WHERE care_sheet_number = ? ORDER BY line_number""")
                .param(numero)
                .query((rs, row) -> new Decompte(TypeLigne.valueOf(rs.getString("line_type")), rs.getString("code"),
                        TypePrestation.valueOf(rs.getString("prestation_type")), rs.getLong("billed_millimes"),
                        rs.getLong("base_millimes"), rs.getInt("rate_percent"), rs.getLong("cnam_share_millimes"),
                        rs.getLong("remaining_millimes"), rs.getBoolean("outside_ceiling")))
                .list();
    }

    /** One care_sheet row. */
    private static final class Ligne {
        final String numero;
        final String reference;
        final String identifiant;
        final LocalDate dateSoins;
        final LocalDate dateDepot;
        final String prestataire;
        final ModePaiement modePaiement;
        final int exercice;
        final long total;
        final long part;
        final long ticket;
        final Long reliquatApres;
        final boolean horsPlafond;
        final long imputation;
        final StatutFeuille statut;
        final CodeErreur motif;
        final OffsetDateTime emission;

        Ligne(ResultSet rs) throws SQLException {
            numero = rs.getString("care_sheet_number");
            reference = rs.getString("issuer_reference");
            identifiant = rs.getString("identifiant");
            dateSoins = rs.getObject("care_date", LocalDate.class);
            dateDepot = rs.getObject("deposit_date", LocalDate.class);
            prestataire = rs.getString("provider_code");
            modePaiement = ModePaiement.valueOf(rs.getString("payment_mode"));
            exercice = rs.getInt("fiscal_year");
            total = rs.getLong("total_millimes");
            part = rs.getLong("cnam_share_millimes");
            ticket = rs.getLong("copayment_millimes");
            long reliquat = rs.getLong("remaining_after_millimes");
            reliquatApres = rs.wasNull() ? null : reliquat;
            horsPlafond = rs.getBoolean("outside_ceiling");
            imputation = rs.getLong("ceiling_imputed_millimes");
            statut = StatutFeuille.valueOf(rs.getString("status"));
            String rejet = rs.getString("rejection_reason");
            motif = rejet == null ? null : CodeErreur.valueOf(rejet);
            emission = rs.getObject("issued_at", OffsetDateTime.class);
        }

        BulletinResume resume() {
            return new BulletinResume(numero, dateSoins, dateDepot, prestataire, total, part, ticket, horsPlafond,
                    statut, motif);
        }

        FeuilleCertifiee feuilleCertifiee(List<Decompte> decomptes) {
            return new FeuilleCertifiee(numero, reference, identifiant, emission, exercice,
                    new Liquidation(statut, null, decomptes, total, part, ticket, reliquatApres, horsPlafond, imputation));
        }
    }
}
