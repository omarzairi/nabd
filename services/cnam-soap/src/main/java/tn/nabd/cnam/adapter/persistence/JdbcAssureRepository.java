package tn.nabd.cnam.adapter.persistence;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.ConsommationPlafondRepository;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.CaisseAffiliation;
import tn.nabd.cnam.domain.model.CarteSoins;
import tn.nabd.cnam.domain.model.CouleurCarte;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.MotifFermeture;
import tn.nabd.cnam.domain.model.StatutDecisionApci;

/** Insured register and derived ceiling consumption. */
@Repository
public class JdbcAssureRepository implements AssureRepository, ConsommationPlafondRepository {

    private static final String SELECT_INSURED = """
            SELECT identifiant, affiliation_fund, filiere, family_doctor_code, rights_open, closure_reason, dependants,
                   card_number, card_colour, card_valid_until
            FROM insured WHERE identifiant = ?""";

    private final JdbcClient jdbc;

    public JdbcAssureRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<Assure> trouver(String identifiantUnique) {
        return charger(SELECT_INSURED, identifiantUnique);
    }

    @Override
    public Optional<Assure> verrouiller(String identifiantUnique) {
        return charger(SELECT_INSURED + " FOR UPDATE", identifiantUnique);
    }

    @Override
    public long consomme(String identifiantUnique, int exercice) {
        long ouverture = jdbc.sql("""
                        SELECT consumed_millimes FROM ceiling_opening_balance WHERE identifiant = ? AND fiscal_year = ?""")
                .params(identifiantUnique, exercice)
                .query(Long.class)
                .optional()
                .orElse(0L);
        Long imputations = jdbc.sql("""
                        SELECT COALESCE(SUM(ceiling_imputed_millimes), 0) FROM care_sheet
                        WHERE identifiant = ? AND fiscal_year = ? AND origin = 'ISSUED'""")
                .params(identifiantUnique, exercice)
                .query(Long.class)
                .single();
        return ouverture + imputations;
    }

    private Optional<Assure> charger(String sql, String identifiantUnique) {
        return jdbc.sql(sql).param(identifiantUnique)
                .query((rs, row) -> assure(rs, List.of()))
                .optional()
                .map(assure -> new Assure(assure.identifiantUnique(), assure.caisseAffiliation(), assure.filiere(),
                        assure.codeMedecinFamille(), assure.droitsOuverts(), assure.motifFermeture(),
                        assure.ayantsDroit(), assure.carteSoins(), decisions(identifiantUnique)));
    }

    private List<DecisionApci> decisions(String identifiantUnique) {
        return jdbc.sql("""
                        SELECT d.decision_number, d.apci_code, a.label, d.icd10_code, d.start_date, d.duration_months,
                               d.status, d.treating_doctor_code
                        FROM apci_decision d JOIN ref_apci a ON a.code = d.apci_code
                        WHERE d.identifiant = ? ORDER BY d.start_date, d.decision_number""")
                .param(identifiantUnique)
                .query((rs, row) -> new DecisionApci(rs.getString("decision_number"), rs.getInt("apci_code"),
                        rs.getString("label"), rs.getString("icd10_code"), rs.getObject("start_date", LocalDate.class),
                        rs.getInt("duration_months"), StatutDecisionApci.valueOf(rs.getString("status")),
                        rs.getString("treating_doctor_code")))
                .list();
    }

    private static Assure assure(ResultSet rs, List<DecisionApci> decisions) throws SQLException {
        String motif = rs.getString("closure_reason");
        return new Assure(
                rs.getString("identifiant"),
                CaisseAffiliation.valueOf(rs.getString("affiliation_fund")),
                Filiere.valueOf(rs.getString("filiere")),
                rs.getString("family_doctor_code"),
                rs.getBoolean("rights_open"),
                motif == null ? null : MotifFermeture.valueOf(motif),
                rs.getInt("dependants"),
                new CarteSoins(rs.getString("card_number"), CouleurCarte.valueOf(rs.getString("card_colour")),
                        rs.getObject("card_valid_until", LocalDate.class)),
                decisions);
    }
}
