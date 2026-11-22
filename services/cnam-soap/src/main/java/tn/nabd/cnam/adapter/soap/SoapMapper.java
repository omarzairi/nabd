package tn.nabd.cnam.adapter.soap;

import java.math.BigInteger;
import java.util.List;
import tn.nabd.cnam.domain.comparaison.Comparaison;
import tn.nabd.cnam.domain.comparaison.Prestation;
import tn.nabd.cnam.domain.droits.DroitsAssurance;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneActe;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneMedicament;
import tn.nabd.cnam.domain.liquidation.Liquidation;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.dossier.DossierPatient;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.HistoriqueMedical;
import tn.nabd.cnam.v1.ActeHistorique;
import tn.nabd.cnam.v1.Allergie;
import tn.nabd.cnam.v1.Antecedent;
import tn.nabd.cnam.v1.Beneficiaire;
import tn.nabd.cnam.v1.BulletinResume;
import tn.nabd.cnam.v1.CaisseAffiliation;
import tn.nabd.cnam.v1.CarteSoins;
import tn.nabd.cnam.v1.CategorieMedicament;
import tn.nabd.cnam.v1.Certification;
import tn.nabd.cnam.v1.CodeErreur;
import tn.nabd.cnam.v1.ComparaisonPrisesEnCharge;
import tn.nabd.cnam.v1.CouleurCarte;
import tn.nabd.cnam.v1.DecisionAPCI;
import tn.nabd.cnam.v1.Decompte;
import tn.nabd.cnam.v1.Diagnostic;
import tn.nabd.cnam.v1.FeuilleDeSoins;
import tn.nabd.cnam.v1.FeuilleDeSoinsCertifiee;
import tn.nabd.cnam.v1.Filiere;
import tn.nabd.cnam.v1.Garantie;
import tn.nabd.cnam.v1.Identite;
import tn.nabd.cnam.v1.LettreCle;
import tn.nabd.cnam.v1.ListeDecisionsAPCI;
import tn.nabd.cnam.v1.MotifFermeture;
import tn.nabd.cnam.v1.PlafondAnnuel;
import tn.nabd.cnam.v1.Qualite;
import tn.nabd.cnam.v1.ResultatComparaison;
import tn.nabd.cnam.v1.SeveriteAllergie;
import tn.nabd.cnam.v1.Sexe;
import tn.nabd.cnam.v1.StatutDecisionAPCI;
import tn.nabd.cnam.v1.StatutFeuilleDeSoins;
import tn.nabd.cnam.v1.Traitement;
import tn.nabd.cnam.v1.TypeLigne;
import tn.nabd.cnam.v1.TypePrestation;

/**
 * <b>Message Translator</b> between the JAXB types generated from {@code cnam.xsd} and the domain model. The XSD and
 * the domain share their vocabulary (enum constants have the same names), so enums are translated by name.
 */
final class SoapMapper {

    private SoapMapper() {
    }

    // ------------------------------------------------------------------------------------------------- requests

    static tn.nabd.cnam.domain.model.Beneficiaire beneficiaire(Qualite qualite, int rang) {
        return new tn.nabd.cnam.domain.model.Beneficiaire(enDomaine(qualite, tn.nabd.cnam.domain.model.Qualite.class), rang);
    }

    static tn.nabd.cnam.domain.model.TypePrestation typePrestation(TypePrestation type) {
        return enDomaine(type, tn.nabd.cnam.domain.model.TypePrestation.class);
    }

    static tn.nabd.cnam.domain.liquidation.FeuilleDeSoins feuilleDeSoins(FeuilleDeSoins feuille) {
        List<LigneActe> actes = feuille.getActes() == null ? List.of() : feuille.getActes().getActe().stream()
                .map(acte -> new LigneActe(acte.getCodeActe(), acte.getLibelle(), typePrestation(acte.getTypePrestation()),
                        enDomaine(acte.getLettreCle(), tn.nabd.cnam.domain.model.LettreCle.class), acte.getCoefficient(),
                        acte.getMontantHonoraires(), Boolean.TRUE.equals(acte.isLieAPCI())))
                .toList();
        List<LigneMedicament> medicaments = feuille.getMedicaments() == null ? List.of()
                : feuille.getMedicaments().getMedicament().stream()
                .map(ligne -> new LigneMedicament(ligne.getCodePCT(), ligne.getQuantite().intValueExact(),
                        ligne.isVignetteJointe(), ligne.getReferenceAccordPrealable(),
                        Boolean.TRUE.equals(ligne.isLieAPCI())))
                .toList();
        return new tn.nabd.cnam.domain.liquidation.FeuilleDeSoins(
                feuille.getReferenceEmetteur(),
                feuille.getIdentifiantUnique(),
                beneficiaire(feuille.getBeneficiaire().getQualite(), feuille.getBeneficiaire().getRang()),
                feuille.getCodeConventionnelPrestataire(),
                enDomaine(feuille.getModePaiement(), tn.nabd.cnam.domain.model.ModePaiement.class),
                feuille.getDateSoins(),
                feuille.getDateDepot(),
                feuille.isUrgence(),
                Boolean.TRUE.equals(feuille.isOrienteParMedecinFamille()),
                feuille.getNumeroDecisionAPCI(),
                actes,
                medicaments);
    }

    static Prestation prestation(tn.nabd.cnam.v1.Prestation prestation) {
        return new Prestation(
                prestation.getLibelle(),
                typePrestation(prestation.getTypePrestation()),
                prestation.getLettreCle() == null ? null
                        : enDomaine(prestation.getLettreCle(), tn.nabd.cnam.domain.model.LettreCle.class),
                prestation.getCoefficient(),
                prestation.getCodePCT(),
                prestation.getQuantite() == null ? null : prestation.getQuantite().intValueExact(),
                prestation.getMontantFacture(),
                Boolean.TRUE.equals(prestation.isLieAPCI()));
    }

    // ------------------------------------------------------------------------------------------------ responses

    static tn.nabd.cnam.v1.DroitsAssurance droitsAssurance(DroitsAssurance droits) {
        tn.nabd.cnam.v1.DroitsAssurance soap = new tn.nabd.cnam.v1.DroitsAssurance();
        soap.setIdentifiantUnique(droits.identifiantUnique());
        Beneficiaire beneficiaire = new Beneficiaire();
        beneficiaire.setQualite(enSoap(droits.beneficiaire().qualite(), Qualite.class));
        beneficiaire.setRang(droits.beneficiaire().rang());
        soap.setBeneficiaire(beneficiaire);
        soap.setDroitsOuverts(droits.droitsOuverts());
        if (!droits.droitsOuverts()) {
            soap.setMotifFermeture(enSoap(droits.motifFermeture(), MotifFermeture.class));
        }
        soap.setCaisseAffiliation(enSoap(droits.caisseAffiliation(), CaisseAffiliation.class));
        soap.setFiliere(enSoap(droits.filiere(), Filiere.class));
        soap.setCodeMedecinFamille(droits.codeMedecinFamille());
        soap.setCarteSoins(carteSoins(droits.carteSoins()));
        soap.setExerciceAnnuel(droits.exerciceAnnuel());
        soap.setPlafond(plafond(droits.plafond()));
        soap.setApciActives(decisions(droits.apciActives()));
        soap.setTypePrestation(enSoap(droits.typePrestation(), TypePrestation.class));
        soap.setTauxApplicable(droits.tauxApplicable());
        soap.setHorsPlafond(droits.horsPlafond());
        soap.setDateVerification(droits.dateVerification());
        return soap;
    }

    static FeuilleDeSoinsCertifiee feuilleCertifiee(FeuilleCertifiee feuille) {
        Liquidation liquidation = feuille.liquidation();
        FeuilleDeSoinsCertifiee soap = new FeuilleDeSoinsCertifiee();
        soap.setId(feuille.numeroBs());
        soap.setNumeroBS(feuille.numeroBs());
        soap.setReferenceEmetteur(feuille.referenceEmetteur());
        soap.setIdentifiantUnique(feuille.identifiantUnique());
        soap.setDateEmission(feuille.dateEmission());
        soap.setMontantTotal(liquidation.montantTotal());
        soap.setPartCNAM(liquidation.partCnam());
        soap.setTicketModerateur(liquidation.ticketModerateur());
        soap.setReliquatApres(liquidation.reliquatApres());
        soap.setHorsPlafond(liquidation.horsPlafond());
        soap.setStatut(enSoap(liquidation.statut(), StatutFeuilleDeSoins.class));
        FeuilleDeSoinsCertifiee.Decomptes decomptes = new FeuilleDeSoinsCertifiee.Decomptes();
        for (tn.nabd.cnam.domain.liquidation.Decompte decompte : liquidation.decomptes()) {
            Decompte ligne = new Decompte();
            ligne.setTypeLigne(enSoap(decompte.typeLigne(), TypeLigne.class));
            ligne.setCode(decompte.code());
            ligne.setTypePrestation(enSoap(decompte.typePrestation(), TypePrestation.class));
            ligne.setMontantFacture(decompte.montantFacture());
            ligne.setBaseRemboursement(decompte.baseRemboursement());
            ligne.setTauxApplique(decompte.tauxApplique());
            ligne.setPartCNAM(decompte.partCnam());
            ligne.setResteACharge(decompte.resteACharge());
            ligne.setHorsPlafond(decompte.horsPlafond());
            decomptes.getDecompte().add(ligne);
        }
        soap.setDecomptes(decomptes);
        return soap;
    }

    static tn.nabd.cnam.v1.HistoriqueMedical historique(HistoriqueMedical historique) {
        tn.nabd.cnam.v1.HistoriqueMedical soap = new tn.nabd.cnam.v1.HistoriqueMedical();
        soap.setIdentifiantUnique(historique.identifiantUnique());
        soap.setDateDebut(historique.dateDebut());
        soap.setDateFin(historique.dateFin());
        tn.nabd.cnam.v1.HistoriqueMedical.Actes actes = new tn.nabd.cnam.v1.HistoriqueMedical.Actes();
        for (BulletinArchive.ActeHistorique acte : historique.actes()) {
            ActeHistorique ligne = new ActeHistorique();
            ligne.setDateActe(acte.dateActe());
            ligne.setCodeActe(acte.codeActe());
            ligne.setLibelle(acte.libelle());
            ligne.setTypePrestation(enSoap(acte.typePrestation(), TypePrestation.class));
            ligne.setLettreCle(enSoap(acte.lettreCle(), LettreCle.class));
            ligne.setCoefficient(acte.coefficient());
            ligne.setCodeConventionnelPrestataire(acte.codeConventionnelPrestataire());
            ligne.setDiagnosticCIM10(acte.diagnosticCim10());
            ligne.setNumeroBS(acte.numeroBs());
            actes.getActe().add(ligne);
        }
        soap.setActes(actes);
        tn.nabd.cnam.v1.HistoriqueMedical.Diagnostics diagnostics = new tn.nabd.cnam.v1.HistoriqueMedical.Diagnostics();
        for (DossierClinique.Antecedent antecedent : historique.diagnostics()) {
            Diagnostic diagnostic = new Diagnostic();
            diagnostic.setCodeCIM10(antecedent.codeCim10());
            diagnostic.setLibelle(antecedent.libelle());
            diagnostic.setDateDiagnostic(antecedent.dateDebut());
            diagnostic.setApci(antecedent.apci());
            diagnostics.getDiagnostic().add(diagnostic);
        }
        soap.setDiagnostics(diagnostics);
        tn.nabd.cnam.v1.HistoriqueMedical.Bulletins bulletins = new tn.nabd.cnam.v1.HistoriqueMedical.Bulletins();
        for (BulletinArchive.BulletinResume resume : historique.bulletins()) {
            BulletinResume bulletin = new BulletinResume();
            bulletin.setNumeroBS(resume.numeroBs());
            bulletin.setDateSoins(resume.dateSoins());
            bulletin.setDateDepot(resume.dateDepot());
            bulletin.setCodeConventionnelPrestataire(resume.codeConventionnelPrestataire());
            bulletin.setMontantTotal(resume.montantTotal());
            bulletin.setPartCNAM(resume.partCnam());
            bulletin.setTicketModerateur(resume.ticketModerateur());
            bulletin.setHorsPlafond(resume.horsPlafond());
            bulletin.setStatut(enSoap(resume.statut(), StatutFeuilleDeSoins.class));
            bulletin.setMotifRejet(resume.motifRejet() == null ? null : enSoap(resume.motifRejet(), CodeErreur.class));
            bulletins.getBulletin().add(bulletin);
        }
        soap.setBulletins(bulletins);
        soap.setDecisionsAPCI(decisions(historique.decisionsApci()));
        soap.setExerciceAnnuel(historique.exerciceAnnuel());
        soap.setConsommationPlafond(plafond(historique.consommationPlafond()));
        soap.setCertification(certification(historique.certification()));
        return soap;
    }

    static ComparaisonPrisesEnCharge comparaison(Comparaison comparaison) {
        ComparaisonPrisesEnCharge soap = new ComparaisonPrisesEnCharge();
        soap.setIdentifiantUnique(comparaison.identifiantUnique());
        soap.setFiliere(enSoap(comparaison.filiere(), Filiere.class));
        soap.setGarantieA(garantie(comparaison.garantieA()));
        soap.setGarantieB(garantie(comparaison.garantieB()));
        soap.setEcartPartCNAM(comparaison.ecartPartCnam());
        soap.setEcartResteACharge(comparaison.ecartResteACharge());
        soap.setPlusAvantageuse(enSoap(comparaison.plusAvantageuse(), ResultatComparaison.class));
        return soap;
    }

    static tn.nabd.cnam.v1.DossierPatient dossierPatient(DossierPatient dossier) {
        tn.nabd.cnam.v1.DossierPatient soap = new tn.nabd.cnam.v1.DossierPatient();
        soap.setIdentifiantUnique(dossier.identifiantUnique());
        Identite identite = new Identite();
        identite.setNom(dossier.identite().nom());
        identite.setPrenom(dossier.identite().prenom());
        identite.setDateNaissance(dossier.identite().dateNaissance());
        identite.setSexe(enSoap(dossier.identite().sexe(), Sexe.class));
        soap.setIdentite(identite);
        soap.setGroupeSanguin(dossier.groupeSanguin());
        tn.nabd.cnam.v1.DossierPatient.Antecedents antecedents = new tn.nabd.cnam.v1.DossierPatient.Antecedents();
        for (DossierClinique.Antecedent source : dossier.antecedents()) {
            Antecedent antecedent = new Antecedent();
            antecedent.setCodeCIM10(source.codeCim10());
            antecedent.setLibelle(source.libelle());
            antecedent.setDateDebut(source.dateDebut());
            antecedent.setActif(source.actif());
            antecedents.getAntecedent().add(antecedent);
        }
        soap.setAntecedents(antecedents);
        tn.nabd.cnam.v1.DossierPatient.Allergies allergies = new tn.nabd.cnam.v1.DossierPatient.Allergies();
        for (DossierClinique.Allergie source : dossier.allergies()) {
            Allergie allergie = new Allergie();
            allergie.setSubstance(source.substance());
            allergie.setReaction(source.reaction());
            allergie.setSeverite(enSoap(source.severite(), SeveriteAllergie.class));
            allergies.getAllergie().add(allergie);
        }
        soap.setAllergies(allergies);
        tn.nabd.cnam.v1.DossierPatient.TraitementsEnCours traitements = new tn.nabd.cnam.v1.DossierPatient.TraitementsEnCours();
        for (DossierPatient.Traitement source : dossier.traitementsEnCours()) {
            Traitement traitement = new Traitement();
            traitement.setCodePCT(source.codePct());
            traitement.setNomCommercial(source.nomCommercial());
            traitement.setDci(source.dci());
            traitement.setCodeATC(source.codeAtc());
            traitement.setCategorie(enSoap(source.categorie(), CategorieMedicament.class));
            traitement.setPosologie(source.posologie());
            traitement.setDateDebut(source.dateDebut());
            traitements.getTraitement().add(traitement);
        }
        soap.setTraitementsEnCours(traitements);
        soap.setApci(decisions(dossier.apci()));
        soap.setDateMiseAJour(dossier.dateMiseAJour());
        soap.setCertification(certification(dossier.certification()));
        return soap;
    }

    // ---------------------------------------------------------------------------------------------- shared types

    private static Garantie garantie(Comparaison.Garantie source) {
        Garantie garantie = new Garantie();
        garantie.setLibelle(source.libelle());
        garantie.setTypePrestation(enSoap(source.typePrestation(), TypePrestation.class));
        garantie.setMontantFacture(source.montantFacture());
        garantie.setTauxApplicable(source.tauxApplicable());
        garantie.setBaseRemboursement(source.baseRemboursement());
        garantie.setPartCNAM(source.partCnam());
        garantie.setResteACharge(source.resteACharge());
        garantie.setHorsPlafond(source.horsPlafond());
        garantie.setPlafonneParReliquat(source.plafonneParReliquat());
        return garantie;
    }

    private static CarteSoins carteSoins(tn.nabd.cnam.domain.model.CarteSoins source) {
        CarteSoins carte = new CarteSoins();
        carte.setNumero(source.numero());
        carte.setCouleur(enSoap(source.couleur(), CouleurCarte.class));
        carte.setDateValidite(source.dateValidite());
        return carte;
    }

    private static PlafondAnnuel plafond(EtatPlafond etat) {
        if (etat == null) {
            return null;
        }
        PlafondAnnuel plafond = new PlafondAnnuel();
        plafond.setPlafondAnnuel(etat.plafondAnnuel());
        plafond.setMontantConsomme(etat.montantConsomme());
        plafond.setReliquat(etat.reliquat());
        return plafond;
    }

    private static ListeDecisionsAPCI decisions(List<DecisionApci> decisions) {
        ListeDecisionsAPCI liste = new ListeDecisionsAPCI();
        for (DecisionApci source : decisions) {
            DecisionAPCI decision = new DecisionAPCI();
            decision.setNumeroDecision(source.numeroDecision());
            decision.setCodeAPCI(source.codeApci());
            decision.setLibelle(source.libelle());
            decision.setDiagnosticCIM10(source.diagnosticCim10());
            decision.setDateDebut(source.dateDebut());
            decision.setDureeMois(BigInteger.valueOf(source.dureeMois()));
            decision.setStatut(enSoap(source.statut(), StatutDecisionAPCI.class));
            decision.setCodeMedecinTraitant(source.codeMedecinTraitant());
            liste.getDecisionAPCI().add(decision);
        }
        return liste;
    }

    private static Certification certification(tn.nabd.cnam.domain.model.Certification source) {
        Certification certification = new Certification();
        certification.setCertifiePar(source.certifiePar());
        certification.setDateCertification(source.dateCertification());
        certification.setReferenceCertification(source.referenceCertification());
        return certification;
    }

    static <E extends Enum<E>> E enSoap(Enum<?> domaine, Class<E> type) {
        return Enum.valueOf(type, domaine.name());
    }

    static <E extends Enum<E>> E enDomaine(Enum<?> soap, Class<E> type) {
        return Enum.valueOf(type, soap.name());
    }
}
