package tn.nabd.cnam.application;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.ConsommationPlafondRepository;
import tn.nabd.cnam.application.port.DossierCliniqueRepository;
import tn.nabd.cnam.application.port.FeuilleDeSoinsRepository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.application.port.SequenceCertification;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins;
import tn.nabd.cnam.domain.liquidation.Liquidation;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.BulletinResume;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/** In-memory adapters of every outbound port, loaded from the contract seed (no database). */
final class InMemoryCnam implements AssureRepository, ReferentielRepository, ConsommationPlafondRepository,
        FeuilleDeSoinsRepository, DossierCliniqueRepository, SequenceCertification {

    private final Referentiel referentiel = SeedFixture.referentiel();
    private final Map<String, Assure> assures = new LinkedHashMap<>();
    private final Map<String, DossierClinique> dossiers = new LinkedHashMap<>();
    private final Map<String, Long> soldesOuverture;
    private final int exerciceOuverture;
    private final List<BulletinArchive> archive = new ArrayList<>();
    private final Map<String, FeuilleCertifiee> parReference = new LinkedHashMap<>();
    private final AtomicLong sequenceBulletins;
    private final AtomicLong sequenceCertifications = new AtomicLong();
    int verrous;

    InMemoryCnam() {
        SeedFixture.mapper().assures().forEach(assure -> assures.put(assure.identifiantUnique(), assure));
        SeedFixture.mapper().dossiers().forEach(dossier -> dossiers.put(dossier.identifiantUnique(), dossier));
        archive.addAll(SeedFixture.mapper().bulletins());
        soldesOuverture = SeedFixture.mapper().soldesOuverture();
        exerciceOuverture = SeedFixture.mapper().exerciceOuverture();
        sequenceBulletins = new AtomicLong(SeedFixture.mapper().prochainNumeroBulletin());
    }

    @Override
    public Optional<Assure> trouver(String identifiantUnique) {
        return Optional.ofNullable(assures.get(identifiantUnique));
    }

    @Override
    public Optional<Assure> verrouiller(String identifiantUnique) {
        verrous++;
        return trouver(identifiantUnique);
    }

    @Override
    public Referentiel referentiel() {
        return referentiel;
    }

    @Override
    public long consomme(String identifiantUnique, int exercice) {
        long ouverture = exercice == exerciceOuverture ? soldesOuverture.getOrDefault(identifiantUnique, 0L) : 0L;
        long imputations = parReference.values().stream()
                .filter(feuille -> feuille.identifiantUnique().equals(identifiantUnique) && feuille.exercice() == exercice)
                .mapToLong(feuille -> feuille.liquidation().imputationPlafond())
                .sum();
        return ouverture + imputations;
    }

    @Override
    public Optional<FeuilleCertifiee> parReferenceEmetteur(String referenceEmetteur) {
        return Optional.ofNullable(parReference.get(referenceEmetteur));
    }

    @Override
    public long prochaineSequence() {
        return sequenceBulletins.getAndIncrement();
    }

    @Override
    public void enregistrer(FeuilleCertifiee feuille, FeuilleDeSoins demande, List<ActeHistorique> actes) {
        parReference.put(feuille.referenceEmetteur(), feuille);
        Liquidation liquidation = feuille.liquidation();
        archive.add(new BulletinArchive(feuille.identifiantUnique(), demande.modePaiement(), new BulletinResume(
                feuille.numeroBs(), demande.dateSoins(), demande.dateDepot(), demande.codeConventionnelPrestataire(),
                liquidation.montantTotal(), liquidation.partCnam(), liquidation.ticketModerateur(),
                liquidation.horsPlafond(), liquidation.statut(), null), actes));
    }

    @Override
    public List<BulletinArchive> parAssureEtPeriode(String identifiantUnique, LocalDate debut, LocalDate fin) {
        return archive.stream()
                .filter(bulletin -> bulletin.identifiantUnique().equals(identifiantUnique))
                .filter(bulletin -> !bulletin.resume().dateSoins().isBefore(debut)
                        && !bulletin.resume().dateSoins().isAfter(fin))
                .sorted(Comparator.comparing((BulletinArchive bulletin) -> bulletin.resume().dateSoins())
                        .thenComparing(bulletin -> bulletin.resume().numeroBs()))
                .toList();
    }

    @Override
    public Optional<DossierClinique> dossierDe(String identifiantUnique) {
        return Optional.ofNullable(dossiers.get(identifiantUnique));
    }

    @Override
    public long suivant() {
        return sequenceCertifications.incrementAndGet();
    }

    int feuillesEmises() {
        return parReference.size();
    }
}
