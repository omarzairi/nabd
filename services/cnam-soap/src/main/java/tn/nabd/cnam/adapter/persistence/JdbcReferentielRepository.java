package tn.nabd.cnam.adapter.persistence;

import java.util.EnumMap;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.domain.model.ActeNomenclature;
import tn.nabd.cnam.domain.model.CategorieMedicament;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.Medicament;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.SecteurPrestataire;
import tn.nabd.cnam.domain.model.TypePrestataire;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.referentiel.Referentiel;
import tn.nabd.cnam.domain.referentiel.Referentiel.TrancheKe;
import tn.nabd.cnam.domain.referentiel.Referentiel.TranchePlafond;

/**
 * Reads the CNAM reference tables. They only change when the seed is (re)loaded, so the assembled {@link Referentiel}
 * is cached until {@link #invalider()}.
 */
@Repository
public class JdbcReferentielRepository implements ReferentielRepository {

    public static final String APCI_PERCENT = "apci_percent";
    public static final String DEPOSIT_DEADLINE_REIMBURSEMENT_DAYS = "deposit_deadline_reimbursement_days";
    public static final String DEPOSIT_DEADLINE_THIRD_PARTY_DAYS = "deposit_deadline_third_party_days";
    public static final String KE_ABOVE_90_VALUE_MILLIMES = "ke_above_90_value_millimes";
    public static final String NEXT_CARE_SHEET_SEQUENCE = "next_care_sheet_sequence";
    public static final String OPENING_FISCAL_YEAR = "opening_fiscal_year";

    private final JdbcClient jdbc;
    private volatile Referentiel cache;

    public JdbcReferentielRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Referentiel referentiel() {
        Referentiel referentiel = cache;
        if (referentiel == null) {
            referentiel = charger();
            cache = referentiel;
        }
        return referentiel;
    }

    /** Drops the cached tables (called after the seed is loaded). */
    public void invalider() {
        cache = null;
    }

    long parametre(String name) {
        return jdbc.sql("SELECT param_value FROM ref_parameter WHERE name = ?")
                .param(name)
                .query(Long.class)
                .optional()
                .orElseThrow(() -> new IllegalStateException("Reference parameter " + name + " is missing: seed not loaded"));
    }

    private Referentiel charger() {
        Map<TypePrestation, Integer> taux = new EnumMap<>(TypePrestation.class);
        Set<TypePrestation> horsPlafond = EnumSet.noneOf(TypePrestation.class);
        jdbc.sql("SELECT prestation_type, rate_percent, outside_ceiling FROM ref_rate").query((rs, row) -> {
            TypePrestation type = TypePrestation.valueOf(rs.getString("prestation_type"));
            taux.put(type, rs.getInt("rate_percent"));
            if (rs.getBoolean("outside_ceiling")) {
                horsPlafond.add(type);
            }
            return type;
        }).list();
        Set<Filiere> filieresPlafonnees = EnumSet.noneOf(Filiere.class);
        jdbc.sql("SELECT filiere FROM ref_ceiling_filiere").query(String.class).list()
                .forEach(filiere -> filieresPlafonnees.add(Filiere.valueOf(filiere)));
        List<TranchePlafond> plafonds = jdbc.sql("SELECT dependants, ceiling_millimes FROM ref_annual_ceiling")
                .query((rs, row) -> new TranchePlafond(rs.getInt("dependants"), rs.getLong("ceiling_millimes")))
                .list();
        Map<LettreCle, Long> valeurs = new EnumMap<>(LettreCle.class);
        jdbc.sql("SELECT code, value_millimes FROM ref_key_letter WHERE value_millimes IS NOT NULL")
                .query((rs, row) -> valeurs.put(LettreCle.depuisCode(rs.getString("code")), rs.getLong("value_millimes")))
                .list();
        List<TrancheKe> tranchesKe = jdbc.sql("SELECT coefficient_from, coefficient_to, flat_fee_millimes FROM ref_ke_band")
                .query((rs, row) -> new TrancheKe(rs.getInt("coefficient_from"), rs.getInt("coefficient_to"),
                        rs.getLong("flat_fee_millimes")))
                .list();
        Map<String, ActeNomenclature> actes = new LinkedHashMap<>();
        jdbc.sql("SELECT code, label, prestation_type, key_letter, coefficient, tariff_millimes FROM ref_act ORDER BY code")
                .query((rs, row) -> new ActeNomenclature(rs.getString("code"), rs.getString("label"),
                        TypePrestation.valueOf(rs.getString("prestation_type")),
                        LettreCle.depuisCode(rs.getString("key_letter")),
                        rs.getBigDecimal("coefficient").stripTrailingZeros(), rs.getLong("tariff_millimes")))
                .list()
                .forEach(acte -> actes.put(acte.code(), acte));
        Map<Integer, String> libellesApci = new LinkedHashMap<>();
        jdbc.sql("SELECT code, label FROM ref_apci ORDER BY code")
                .query((rs, row) -> libellesApci.put(rs.getInt("code"), rs.getString("label")))
                .list();
        Map<String, Medicament> medicaments = new LinkedHashMap<>();
        jdbc.sql("""
                SELECT code_pct, brand_name, dci, atc_code, category, public_price_millimes,
                       reference_tariff_millimes, prior_approval_required
                FROM ref_medicine ORDER BY code_pct""")
                .query((rs, row) -> new Medicament(rs.getString("code_pct"), rs.getString("brand_name"),
                        rs.getString("dci"), rs.getString("atc_code"),
                        CategorieMedicament.valueOf(rs.getString("category")), rs.getLong("public_price_millimes"),
                        rs.getLong("reference_tariff_millimes"), rs.getBoolean("prior_approval_required")))
                .list()
                .forEach(medicament -> medicaments.put(medicament.codePct(), medicament));
        Map<String, Prestataire> prestataires = new LinkedHashMap<>();
        jdbc.sql("SELECT code, kind, name, sector, specialty, contracted FROM provider ORDER BY code")
                .query((rs, row) -> new Prestataire(rs.getString("code"), TypePrestataire.valueOf(rs.getString("kind")),
                        rs.getString("name"), SecteurPrestataire.valueOf(rs.getString("sector")),
                        rs.getString("specialty"), rs.getBoolean("contracted")))
                .list()
                .forEach(prestataire -> prestataires.put(prestataire.codeConventionnel(), prestataire));

        return new Referentiel(
                taux,
                (int) parametre(APCI_PERCENT),
                horsPlafond,
                filieresPlafonnees,
                plafonds,
                (int) parametre(DEPOSIT_DEADLINE_REIMBURSEMENT_DAYS),
                (int) parametre(DEPOSIT_DEADLINE_THIRD_PARTY_DAYS),
                valeurs,
                tranchesKe,
                parametre(KE_ABOVE_90_VALUE_MILLIMES),
                actes,
                libellesApci,
                medicaments,
                prestataires);
    }
}
