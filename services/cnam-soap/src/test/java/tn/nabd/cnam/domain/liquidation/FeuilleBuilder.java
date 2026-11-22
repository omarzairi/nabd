package tn.nabd.cnam.domain.liquidation;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneActe;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneMedicament;
import tn.nabd.cnam.domain.model.ActeNomenclature;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.ModePaiement;

/** Fluent builder of care sheets for tests; acts are taken from the seed act catalogue. */
public final class FeuilleBuilder {

    private final String identifiant;
    private String reference = "REF-TEST";
    private String prestataire = SeedFixture.HOPITAL_NABD;
    private ModePaiement mode = ModePaiement.TIERS_PAYANT;
    private LocalDate soins = LocalDate.parse("2026-11-17");
    private LocalDate depot;
    private boolean urgence;
    private Beneficiaire beneficiaire = Beneficiaire.ASSURE;
    private boolean oriente;
    private String decisionApci;
    private final List<LigneActe> actes = new ArrayList<>();
    private final List<LigneMedicament> medicaments = new ArrayList<>();

    private FeuilleBuilder(String identifiant) {
        this.identifiant = identifiant;
    }

    public static FeuilleBuilder pour(String identifiant) {
        return new FeuilleBuilder(identifiant);
    }

    public FeuilleBuilder reference(String reference) {
        this.reference = reference;
        return this;
    }

    public FeuilleBuilder chez(String codeConventionnel) {
        this.prestataire = codeConventionnel;
        return this;
    }

    public FeuilleBuilder enRemboursement() {
        this.mode = ModePaiement.REMBOURSEMENT;
        return this;
    }

    public FeuilleBuilder enTiersPayant() {
        this.mode = ModePaiement.TIERS_PAYANT;
        return this;
    }

    public FeuilleBuilder soinsLe(String date) {
        this.soins = LocalDate.parse(date);
        return this;
    }

    public FeuilleBuilder deposeLe(String date) {
        this.depot = LocalDate.parse(date);
        return this;
    }

    public FeuilleBuilder deposeApres(int jours) {
        this.depot = soins.plusDays(jours);
        return this;
    }

    public FeuilleBuilder beneficiaire(tn.nabd.cnam.domain.model.Qualite qualite, int rang) {
        this.beneficiaire = new Beneficiaire(qualite, rang);
        return this;
    }

    public FeuilleBuilder urgence() {
        this.urgence = true;
        return this;
    }

    public FeuilleBuilder orienteParMedecinFamille() {
        this.oriente = true;
        return this;
    }

    public FeuilleBuilder decisionApci(String numero) {
        this.decisionApci = numero;
        return this;
    }

    /** Catalogue act billed at its conventional tariff. */
    public FeuilleBuilder acte(String code) {
        return acte(code, catalogue(code).tarif(), false);
    }

    public FeuilleBuilder acte(String code, long honoraires) {
        return acte(code, honoraires, false);
    }

    public FeuilleBuilder acteApci(String code) {
        return acte(code, catalogue(code).tarif(), true);
    }

    private FeuilleBuilder acte(String code, long honoraires, boolean lieApci) {
        ActeNomenclature acte = catalogue(code);
        actes.add(new LigneActe(acte.code(), acte.libelle(), acte.typePrestation(), acte.lettreCle(),
                acte.coefficient(), honoraires, lieApci));
        return this;
    }

    public FeuilleBuilder acteLibre(LigneActe acte) {
        actes.add(acte);
        return this;
    }

    public FeuilleBuilder medicament(String codePct, int quantite) {
        medicaments.add(new LigneMedicament(codePct, quantite, true, null, false));
        return this;
    }

    public FeuilleBuilder medicamentApci(String codePct, int quantite) {
        medicaments.add(new LigneMedicament(codePct, quantite, true, null, true));
        return this;
    }

    public FeuilleBuilder medicamentAvecAccord(String codePct, int quantite, String accord) {
        medicaments.add(new LigneMedicament(codePct, quantite, true, accord, false));
        return this;
    }

    public FeuilleDeSoins build() {
        return new FeuilleDeSoins(reference, identifiant, beneficiaire, prestataire, mode, soins,
                depot == null ? soins : depot, urgence, oriente, decisionApci, actes, medicaments);
    }

    private static ActeNomenclature catalogue(String code) {
        return SeedFixture.referentiel().acte(code).orElseThrow();
    }

    static BigDecimal coefficient(String value) {
        return new BigDecimal(value);
    }
}
