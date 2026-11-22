package tn.nabd.cnam.adapter.persistence;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tn.nabd.cnam.application.port.DossierCliniqueRepository;
import tn.nabd.cnam.application.port.SequenceCertification;
import tn.nabd.cnam.domain.model.SeveriteAllergie;
import tn.nabd.cnam.domain.model.Sexe;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Allergie;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Antecedent;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Identite;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.LignePrescription;

/** Certified patient record (DPI) and the numbering of certified extracts. */
@Repository
public class JdbcDossierCliniqueRepository implements DossierCliniqueRepository, SequenceCertification {

    private final JdbcClient jdbc;

    public JdbcDossierCliniqueRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<DossierClinique> dossierDe(String identifiantUnique) {
        record Entete(Identite identite, String groupeSanguin, OffsetDateTime miseAJour) {
        }
        return jdbc.sql("""
                        SELECT family_name, given_name, birth_date, sex, blood_group, updated_at
                        FROM patient_record WHERE identifiant = ?""")
                .param(identifiantUnique)
                .query((rs, row) -> new Entete(
                        new Identite(rs.getString("family_name"), rs.getString("given_name"),
                                rs.getObject("birth_date", LocalDate.class), Sexe.valueOf(rs.getString("sex"))),
                        rs.getString("blood_group"),
                        rs.getObject("updated_at", OffsetDateTime.class)))
                .optional()
                .map(entete -> new DossierClinique(identifiantUnique, entete.identite(), entete.groupeSanguin(),
                        antecedents(identifiantUnique), allergies(identifiantUnique), prescriptions(identifiantUnique),
                        entete.miseAJour()));
    }

    @Override
    public long suivant() {
        return jdbc.sql("SELECT nextval('certification_seq')").query(Long.class).single();
    }

    private List<Antecedent> antecedents(String identifiantUnique) {
        return jdbc.sql("""
                        SELECT icd10_code, label, since, active, apci FROM medical_condition
                        WHERE identifiant = ? ORDER BY ordinal""")
                .param(identifiantUnique)
                .query((rs, row) -> new Antecedent(rs.getString("icd10_code"), rs.getString("label"),
                        rs.getObject("since", LocalDate.class), rs.getBoolean("active"), rs.getBoolean("apci")))
                .list();
    }

    private List<Allergie> allergies(String identifiantUnique) {
        return jdbc.sql("SELECT substance, reaction, severity FROM allergy WHERE identifiant = ? ORDER BY ordinal")
                .param(identifiantUnique)
                .query((rs, row) -> new Allergie(rs.getString("substance"), rs.getString("reaction"),
                        SeveriteAllergie.valueOf(rs.getString("severity"))))
                .list();
    }

    private List<LignePrescription> prescriptions(String identifiantUnique) {
        return jdbc.sql("""
                        SELECT prescription_id, line_number, code_pct, posology, start_date, valid_until, active
                        FROM prescription_line WHERE identifiant = ? ORDER BY start_date, prescription_id, line_number""")
                .param(identifiantUnique)
                .query((rs, row) -> new LignePrescription(rs.getObject("prescription_id", UUID.class),
                        rs.getInt("line_number"), rs.getString("code_pct"), rs.getString("posology"),
                        rs.getObject("start_date", LocalDate.class), rs.getObject("valid_until", LocalDate.class),
                        rs.getBoolean("active")))
                .list();
    }
}
