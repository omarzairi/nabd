package tn.nabd.hub.adapters.outbound.soap

import tn.nabd.cnam.v1.ActeHistorique
import tn.nabd.cnam.v1.ActeMedical
import tn.nabd.cnam.v1.Allergie
import tn.nabd.cnam.v1.Antecedent
import tn.nabd.cnam.v1.Beneficiaire
import tn.nabd.cnam.v1.BulletinResume
import tn.nabd.cnam.v1.CaisseAffiliation
import tn.nabd.cnam.v1.CarteSoins
import tn.nabd.cnam.v1.CategorieMedicament
import tn.nabd.cnam.v1.CnamFault
import tn.nabd.cnam.v1.CodeErreur
import tn.nabd.cnam.v1.ComparaisonPrisesEnCharge
import tn.nabd.cnam.v1.ComparerPrisesEnCharge
import tn.nabd.cnam.v1.ComparerPrisesEnChargeResponse
import tn.nabd.cnam.v1.ConsulterDossierPatient
import tn.nabd.cnam.v1.ConsulterDossierPatientResponse
import tn.nabd.cnam.v1.ConsulterHistorique
import tn.nabd.cnam.v1.ConsulterHistoriqueResponse
import tn.nabd.cnam.v1.CouleurCarte
import tn.nabd.cnam.v1.DecisionAPCI
import tn.nabd.cnam.v1.Decompte
import tn.nabd.cnam.v1.Diagnostic
import tn.nabd.cnam.v1.DossierPatient
import tn.nabd.cnam.v1.DroitsAssurance
import tn.nabd.cnam.v1.EmettreFeuilleDeSoins
import tn.nabd.cnam.v1.EmettreFeuilleDeSoinsResponse
import tn.nabd.cnam.v1.FeuilleDeSoins
import tn.nabd.cnam.v1.FeuilleDeSoinsCertifiee
import tn.nabd.cnam.v1.Filiere
import tn.nabd.cnam.v1.Garantie
import tn.nabd.cnam.v1.HistoriqueMedical
import tn.nabd.cnam.v1.Identite
import tn.nabd.cnam.v1.LettreCle
import tn.nabd.cnam.v1.LigneMedicament
import tn.nabd.cnam.v1.ListeDecisionsAPCI
import tn.nabd.cnam.v1.ModePaiement
import tn.nabd.cnam.v1.MotifFermeture
import tn.nabd.cnam.v1.PlafondAnnuel
import tn.nabd.cnam.v1.Qualite
import tn.nabd.cnam.v1.ResultatComparaison
import tn.nabd.cnam.v1.SeveriteAllergie
import tn.nabd.cnam.v1.Sexe
import tn.nabd.cnam.v1.StatutDecisionAPCI
import tn.nabd.cnam.v1.StatutFeuilleDeSoins
import tn.nabd.cnam.v1.Traitement
import tn.nabd.cnam.v1.TypeLigne
import tn.nabd.cnam.v1.TypePrestation
import tn.nabd.cnam.v1.VerifierDroitsCNAM
import tn.nabd.cnam.v1.VerifierDroitsCNAMResponse
import tn.nabd.hub.domain.AdjudicationLine
import tn.nabd.hub.domain.Allergy
import tn.nabd.hub.domain.AllergySeverity
import tn.nabd.hub.domain.AnnualCeiling
import tn.nabd.hub.domain.ApciDecision
import tn.nabd.hub.domain.ApciStatus
import tn.nabd.hub.domain.Beneficiary
import tn.nabd.hub.domain.BeneficiaryRole
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareAct
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CareSheetSummary
import tn.nabd.hub.domain.Certification
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonOutcome
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.Diagnosis
import tn.nabd.hub.domain.Guarantee
import tn.nabd.hub.domain.HistoryAct
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.KeyLetter
import tn.nabd.hub.domain.LineKind
import tn.nabd.hub.domain.MedicalHistoryEntry
import tn.nabd.hub.domain.MedicineCategory
import tn.nabd.hub.domain.MedicineLine
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PaymentMode
import tn.nabd.hub.domain.Prestation
import tn.nabd.hub.domain.PrestationItem
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.Sex
import tn.nabd.hub.domain.Treatment
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.domain.fromCnamCode
import java.math.BigInteger

/**
 * Message Translator of the Anti-Corruption Layer: the French CNAM vocabulary (JAXB classes generated from
 * `cnam.xsd`) is translated here and nowhere else. Pure functions, one pair per message of the five operations.
 */
object CnamJaxbTranslator {

    // --- Dispatch ----------------------------------------------------------------------------------------------------

    /** Business message → JAXB root element of `cnam.xsd`. */
    fun toJaxb(message: BusinessMessage): Any = when (message) {
        is CoverageCheckRequest -> toJaxb(message)
        is CoverageResult -> toJaxb(message)
        is CareSheetRequest -> toJaxb(message)
        is CareSheet -> toJaxb(message)
        is HistoryRequest -> toJaxb(message)
        is CertifiedHistory -> toJaxb(message)
        is ComparisonRequest -> toJaxb(message)
        is Comparison -> toJaxb(message)
        is PatientRecordRequest -> toJaxb(message)
        is PatientRecord -> toJaxb(message)
    }

    /** JAXB root element → business message. `signedDocument` only matters for certified care sheets. */
    fun fromJaxb(root: Any, signedDocument: String? = null, signatureVerified: Boolean = false): BusinessMessage =
        when (root) {
            is VerifierDroitsCNAM -> fromJaxb(root)
            is VerifierDroitsCNAMResponse -> fromJaxb(root)
            is EmettreFeuilleDeSoins -> fromJaxb(root)
            is EmettreFeuilleDeSoinsResponse -> fromJaxb(root, signedDocument, signatureVerified)
            is ConsulterHistorique -> fromJaxb(root)
            is ConsulterHistoriqueResponse -> fromJaxb(root)
            is ComparerPrisesEnCharge -> fromJaxb(root)
            is ComparerPrisesEnChargeResponse -> fromJaxb(root)
            is ConsulterDossierPatient -> fromJaxb(root)
            is ConsulterDossierPatientResponse -> fromJaxb(root)
            else -> throw UntranslatableMessageException("Élément CNAM non pris en charge : ${root::class.simpleName}.")
        }

    // --- verifierDroitsCNAM ------------------------------------------------------------------------------------------

    fun toJaxb(request: CoverageCheckRequest) = VerifierDroitsCNAM().apply {
        identifiantUnique = request.patient.requireCnamIdentifier()
        qualite = Qualite.fromValue(request.beneficiary.role.cnamCode)
        rang = request.beneficiary.rank
        dateSoins = request.careDate
        codeConventionnel = request.providerCode
        typePrestation = TypePrestation.fromValue(request.prestationType.cnamCode)
    }

    fun fromJaxb(request: VerifierDroitsCNAM) = CoverageCheckRequest(
        patient = PatientRef(cnamIdentifier = request.identifiantUnique),
        careDate = request.dateSoins,
        providerCode = request.codeConventionnel,
        prestationType = fromCnamCode(request.typePrestation.value()),
        beneficiary = Beneficiary(fromCnamCode(request.qualite.value()), request.rang),
    )

    fun fromJaxb(response: VerifierDroitsCNAMResponse): CoverageResult {
        val rights = response.droitsAssurance
        return CoverageResult(
            patient = PatientRef(cnamIdentifier = rights.identifiantUnique),
            status = if (rights.isDroitsOuverts) CoverageStatus.COVERED else CoverageStatus.CLOSED,
            closureReason = rights.motifFermeture?.let { fromCnamCode<ClosureReason>(it.value()) }
                ?: if (rights.isDroitsOuverts) null else ClosureReason.OTHER,
            pathway = fromCnamCode<CarePathway>(rights.filiere.value()),
            familyDoctorCode = rights.codeMedecinFamille,
            cardValidUntil = rights.carteSoins.dateValidite,
            fiscalYear = rights.exerciceAnnuel,
            ceiling = rights.plafond?.let { AnnualCeiling(it.plafondAnnuel, it.montantConsomme) },
            activeApci = rights.apciActives?.decisionAPCI.orEmpty().map { fromJaxb(it) },
            prestationType = fromCnamCode<PrestationType>(rights.typePrestation.value()),
            applicableRatePercent = rights.tauxApplicable,
            outsideCeiling = rights.isHorsPlafond,
            checkedAt = rights.dateVerification,
            cnamErrorCode = if (rights.isDroitsOuverts) null else CnamErrorCode.DROITS_FERMES,
            beneficiary = Beneficiary(fromCnamCode(rights.beneficiaire.qualite.value()), rights.beneficiaire.rang),
            fund = rights.caisseAffiliation.value(),
            cardNumber = rights.carteSoins.numero,
            cardColor = rights.carteSoins.couleur.value(),
        )
    }

    fun toJaxb(result: CoverageResult): VerifierDroitsCNAMResponse {
        if (result.status == CoverageStatus.UNKNOWN || result.pathway == null) {
            throw UntranslatableMessageException("Couverture sans droits connus : la CNAM la représente par une faute SOAP.")
        }
        return VerifierDroitsCNAMResponse().apply {
            droitsAssurance = DroitsAssurance().apply {
                identifiantUnique = result.patient.requireCnamIdentifier()
                beneficiaire = toJaxb(result.beneficiary)
                isDroitsOuverts = result.status == CoverageStatus.COVERED
                motifFermeture = result.closureReason?.takeIf { it != ClosureReason.CARD_EXPIRED }
                    ?.let { MotifFermeture.fromValue(it.cnamCode) }
                caisseAffiliation = CaisseAffiliation.fromValue(required(result.fund, "caisse d'affiliation"))
                filiere = Filiere.fromValue(result.pathway.cnamCode)
                codeMedecinFamille = result.familyDoctorCode
                carteSoins = CarteSoins().apply {
                    numero = required(result.cardNumber, "numéro de carte de soins")
                    couleur = CouleurCarte.fromValue(required(result.cardColor, "couleur de carte de soins"))
                    dateValidite = required(result.cardValidUntil, "date de validité de la carte")
                }
                exerciceAnnuel = required(result.fiscalYear, "exercice annuel")
                plafond = result.ceiling?.let { toJaxb(it) }
                apciActives = toJaxb(result.activeApci)
                typePrestation = TypePrestation.fromValue(required(result.prestationType, "type de prestation").cnamCode)
                tauxApplicable = required(result.applicableRatePercent, "taux applicable")
                isHorsPlafond = result.outsideCeiling
                dateVerification = result.checkedAt
            }
        }
    }

    // --- emettreFeuilleDeSoins ---------------------------------------------------------------------------------------

    fun toJaxb(request: CareSheetRequest) = EmettreFeuilleDeSoins().apply {
        feuilleDeSoins = FeuilleDeSoins().apply {
            referenceEmetteur = request.idempotencyKey
            identifiantUnique = request.patient.requireCnamIdentifier()
            beneficiaire = toJaxb(request.beneficiary)
            codeConventionnelPrestataire = request.providerCode
            modePaiement = ModePaiement.fromValue((request.paymentMode ?: PaymentMode.THIRD_PARTY).cnamCode)
            dateSoins = request.careDate
            dateDepot = request.filingDate
            isUrgence = request.emergency
            if (request.referredByFamilyDoctor) isOrienteParMedecinFamille = true
            numeroDecisionAPCI = request.apciDecisionNumber
            if (request.acts.isNotEmpty()) {
                actes = FeuilleDeSoins.Actes().apply {
                    request.acts.forEach { act ->
                        acte += ActeMedical().apply {
                            codeActe = act.actCode
                            libelle = act.label
                            typePrestation = TypePrestation.fromValue(act.prestationType.cnamCode)
                            lettreCle = LettreCle.fromValue(act.keyLetter.cnamCode)
                            coefficient = act.coefficient
                            montantHonoraires = act.feeMillimes
                            if (act.apciRelated) isLieAPCI = true
                        }
                    }
                }
            }
            if (request.medicines.isNotEmpty()) {
                medicaments = FeuilleDeSoins.Medicaments().apply {
                    request.medicines.forEach { medicine ->
                        medicament += LigneMedicament().apply {
                            codePCT = medicine.pctCode
                            quantite = BigInteger.valueOf(medicine.quantity.toLong())
                            isVignetteJointe = medicine.stickerAttached
                            referenceAccordPrealable = medicine.priorApprovalReference
                            if (medicine.apciRelated) isLieAPCI = true
                        }
                    }
                }
            }
        }
    }

    fun fromJaxb(request: EmettreFeuilleDeSoins): CareSheetRequest {
        val sheet = request.feuilleDeSoins
        return CareSheetRequest(
            idempotencyKey = sheet.referenceEmetteur,
            patient = PatientRef(cnamIdentifier = sheet.identifiantUnique),
            providerCode = sheet.codeConventionnelPrestataire,
            careDate = sheet.dateSoins,
            emergency = sheet.isUrgence,
            acts = sheet.actes?.acte.orEmpty().map { act ->
                CareAct(
                    actCode = act.codeActe,
                    label = act.libelle,
                    prestationType = fromCnamCode(act.typePrestation.value()),
                    keyLetter = fromCnamCode(act.lettreCle.value()),
                    coefficient = act.coefficient,
                    feeMillimes = act.montantHonoraires,
                    apciRelated = act.isLieAPCI == true,
                )
            },
            medicines = sheet.medicaments?.medicament.orEmpty().map { medicine ->
                MedicineLine(
                    pctCode = medicine.codePCT,
                    quantity = medicine.quantite.intValueExact(),
                    stickerAttached = medicine.isVignetteJointe,
                    priorApprovalReference = medicine.referenceAccordPrealable,
                    apciRelated = medicine.isLieAPCI == true,
                )
            },
            apciDecisionNumber = sheet.numeroDecisionAPCI,
            filingDate = sheet.dateDepot,
            beneficiary = Beneficiary(fromCnamCode(sheet.beneficiaire.qualite.value()), sheet.beneficiaire.rang),
            paymentMode = fromCnamCode<PaymentMode>(sheet.modePaiement.value()),
            referredByFamilyDoctor = sheet.isOrienteParMedecinFamille == true,
        )
    }

    fun fromJaxb(response: EmettreFeuilleDeSoinsResponse, signedDocument: String?, signatureVerified: Boolean): CareSheet {
        val sheet = response.feuilleDeSoinsCertifiee
        return CareSheet(
            careSheetNumber = sheet.numeroBS,
            patient = PatientRef(cnamIdentifier = sheet.identifiantUnique),
            issuedAt = sheet.dateEmission,
            totalMillimes = sheet.montantTotal,
            cnamShareMillimes = sheet.partCNAM,
            copaymentMillimes = sheet.ticketModerateur,
            remainingAfterMillimes = sheet.reliquatApres,
            outsideCeiling = sheet.isHorsPlafond,
            billingStatus = fromCnamCode(sheet.statut.value()),
            lines = sheet.decomptes?.decompte.orEmpty().map { line ->
                AdjudicationLine(
                    kind = fromCnamCode(line.typeLigne.value()),
                    code = line.code,
                    prestationType = fromCnamCode(line.typePrestation.value()),
                    billedMillimes = line.montantFacture,
                    reimbursementBaseMillimes = line.baseRemboursement,
                    ratePercent = line.tauxApplique,
                    cnamShareMillimes = line.partCNAM,
                    outOfPocketMillimes = line.resteACharge,
                    outsideCeiling = line.isHorsPlafond,
                )
            },
            signedDocument = signedDocument,
            signatureVerified = signatureVerified,
            senderReference = sheet.referenceEmetteur,
            rejectionReason = sheet.motifRejet?.let { CnamErrorCode.of(it.value()) },
        )
    }

    /** The regenerated element carries no `ds:Signature`: only the CNAM can sign (see `CareSheet.signedDocument`). */
    fun toJaxb(sheet: CareSheet) = EmettreFeuilleDeSoinsResponse().apply {
        val number = sheet.careSheetNumber
            ?: throw UntranslatableMessageException("Feuille « à régulariser » sans numéro : aucune représentation CNAM.")
        feuilleDeSoinsCertifiee = FeuilleDeSoinsCertifiee().apply {
            id = number
            numeroBS = number
            referenceEmetteur = sheet.senderReference ?: ""
            identifiantUnique = sheet.patient.requireCnamIdentifier()
            dateEmission = sheet.issuedAt
            montantTotal = sheet.totalMillimes
            partCNAM = sheet.cnamShareMillimes
            ticketModerateur = sheet.copaymentMillimes
            reliquatApres = sheet.remainingAfterMillimes
            isHorsPlafond = sheet.outsideCeiling
            statut = StatutFeuilleDeSoins.fromValue(sheet.billingStatus.cnamCode)
            motifRejet = sheet.rejectionReason?.let { CodeErreur.fromValue(it.name) }
            decomptes = FeuilleDeSoinsCertifiee.Decomptes().apply {
                sheet.lines.forEach { line ->
                    decompte += Decompte().apply {
                        typeLigne = TypeLigne.fromValue(line.kind.cnamCode)
                        code = line.code
                        typePrestation = TypePrestation.fromValue(line.prestationType.cnamCode)
                        montantFacture = line.billedMillimes
                        baseRemboursement = line.reimbursementBaseMillimes
                        tauxApplique = line.ratePercent
                        partCNAM = line.cnamShareMillimes
                        resteACharge = line.outOfPocketMillimes
                        isHorsPlafond = line.outsideCeiling
                    }
                }
            }
        }
    }

    // --- consulterHistorique -----------------------------------------------------------------------------------------

    fun toJaxb(request: HistoryRequest) = ConsulterHistorique().apply {
        identifiantUnique = request.patient.requireCnamIdentifier()
        dateDebut = request.from
        dateFin = request.to
    }

    fun fromJaxb(request: ConsulterHistorique) =
        HistoryRequest(PatientRef(cnamIdentifier = request.identifiantUnique), request.dateDebut, request.dateFin)

    fun fromJaxb(response: ConsulterHistoriqueResponse): CertifiedHistory {
        val history = response.historiqueMedical
        return CertifiedHistory(
            patient = PatientRef(cnamIdentifier = history.identifiantUnique),
            from = history.dateDebut,
            to = history.dateFin,
            acts = history.actes?.acte.orEmpty().map { act ->
                HistoryAct(
                    actDate = act.dateActe,
                    actCode = act.codeActe,
                    label = act.libelle,
                    prestationType = fromCnamCode(act.typePrestation.value()),
                    keyLetter = fromCnamCode(act.lettreCle.value()),
                    coefficient = act.coefficient,
                    providerCode = act.codeConventionnelPrestataire,
                    icd10Code = act.diagnosticCIM10,
                    careSheetNumber = act.numeroBS,
                )
            },
            diagnoses = history.diagnostics?.diagnostic.orEmpty().map {
                Diagnosis(it.codeCIM10, it.libelle, it.dateDiagnostic, it.isApci)
            },
            careSheets = history.bulletins?.bulletin.orEmpty().map { sheet ->
                CareSheetSummary(
                    careSheetNumber = sheet.numeroBS,
                    careDate = sheet.dateSoins,
                    filedOn = sheet.dateDepot,
                    providerCode = sheet.codeConventionnelPrestataire,
                    totalMillimes = sheet.montantTotal,
                    cnamShareMillimes = sheet.partCNAM,
                    copaymentMillimes = sheet.ticketModerateur,
                    outsideCeiling = sheet.isHorsPlafond,
                    billingStatus = fromCnamCode(sheet.statut.value()),
                    rejectionReason = sheet.motifRejet?.let { CnamErrorCode.of(it.value()) },
                )
            },
            apciDecisions = history.decisionsAPCI?.decisionAPCI.orEmpty().map { fromJaxb(it) },
            fiscalYear = history.exerciceAnnuel,
            ceiling = history.consommationPlafond?.let { AnnualCeiling(it.plafondAnnuel, it.montantConsomme) },
            certification = fromJaxb(history.certification),
        )
    }

    fun toJaxb(history: CertifiedHistory) = ConsulterHistoriqueResponse().apply {
        historiqueMedical = HistoriqueMedical().apply {
            identifiantUnique = history.patient.requireCnamIdentifier()
            dateDebut = history.from
            dateFin = history.to
            actes = HistoriqueMedical.Actes().apply {
                history.acts.forEach { act ->
                    acte += ActeHistorique().apply {
                        dateActe = act.actDate
                        codeActe = act.actCode
                        libelle = act.label
                        typePrestation = TypePrestation.fromValue(act.prestationType.cnamCode)
                        lettreCle = LettreCle.fromValue(act.keyLetter.cnamCode)
                        coefficient = act.coefficient
                        codeConventionnelPrestataire = act.providerCode
                        diagnosticCIM10 = act.icd10Code
                        numeroBS = act.careSheetNumber
                    }
                }
            }
            diagnostics = HistoriqueMedical.Diagnostics().apply {
                history.diagnoses.forEach { diagnosis ->
                    diagnostic += Diagnostic().apply {
                        codeCIM10 = diagnosis.icd10Code
                        libelle = diagnosis.label
                        dateDiagnostic = diagnosis.diagnosedOn
                        isApci = diagnosis.apci
                    }
                }
            }
            bulletins = HistoriqueMedical.Bulletins().apply {
                history.careSheets.forEach { sheet ->
                    bulletin += BulletinResume().apply {
                        numeroBS = sheet.careSheetNumber
                        dateSoins = sheet.careDate
                        dateDepot = sheet.filedOn
                        codeConventionnelPrestataire = sheet.providerCode
                        montantTotal = sheet.totalMillimes
                        partCNAM = sheet.cnamShareMillimes
                        ticketModerateur = sheet.copaymentMillimes
                        isHorsPlafond = sheet.outsideCeiling
                        statut = StatutFeuilleDeSoins.fromValue(sheet.billingStatus.cnamCode)
                        motifRejet = sheet.rejectionReason?.let { CodeErreur.fromValue(it.name) }
                    }
                }
            }
            decisionsAPCI = toJaxb(history.apciDecisions)
            exerciceAnnuel = history.fiscalYear
            consommationPlafond = history.ceiling?.let { toJaxb(it) }
            certification = toJaxb(history.certification)
        }
    }

    // --- comparerPrisesEnCharge --------------------------------------------------------------------------------------

    fun toJaxb(request: ComparisonRequest) = ComparerPrisesEnCharge().apply {
        identifiantUnique = request.patient.requireCnamIdentifier()
        prestationA = toJaxb(request.a)
        prestationB = toJaxb(request.b)
    }

    private fun toJaxb(prestation: Prestation) = tn.nabd.cnam.v1.Prestation().apply {
        libelle = prestation.label
        typePrestation = TypePrestation.fromValue(prestation.prestationType.cnamCode)
        when (val item = prestation.item) {
            is PrestationItem.Act -> {
                lettreCle = LettreCle.fromValue(item.keyLetter.cnamCode)
                coefficient = item.coefficient
            }
            is PrestationItem.Medicine -> {
                codePCT = item.pctCode
                quantite = BigInteger.valueOf(item.quantity.toLong())
            }
        }
        montantFacture = prestation.billedMillimes
        if (prestation.apciRelated) isLieAPCI = true
    }

    fun fromJaxb(request: ComparerPrisesEnCharge) = ComparisonRequest(
        patient = PatientRef(cnamIdentifier = request.identifiantUnique),
        a = fromJaxb(request.prestationA),
        b = fromJaxb(request.prestationB),
    )

    private fun fromJaxb(prestation: tn.nabd.cnam.v1.Prestation) = Prestation(
        label = prestation.libelle,
        prestationType = fromCnamCode(prestation.typePrestation.value()),
        item = if (prestation.codePCT != null) {
            PrestationItem.Medicine(prestation.codePCT, prestation.quantite.intValueExact())
        } else {
            PrestationItem.Act(fromCnamCode<KeyLetter>(prestation.lettreCle.value()), prestation.coefficient)
        },
        billedMillimes = prestation.montantFacture,
        apciRelated = prestation.isLieAPCI == true,
    )

    fun fromJaxb(response: ComparerPrisesEnChargeResponse): Comparison {
        val comparison = response.comparaison
        return Comparison(
            patient = PatientRef(cnamIdentifier = comparison.identifiantUnique),
            pathway = fromCnamCode(comparison.filiere.value()),
            a = fromJaxb(comparison.garantieA),
            b = fromJaxb(comparison.garantieB),
            moreAdvantageous = fromCnamCode<ComparisonOutcome>(comparison.plusAvantageuse.value()),
        )
    }

    private fun fromJaxb(guarantee: Garantie) = Guarantee(
        label = guarantee.libelle,
        prestationType = fromCnamCode(guarantee.typePrestation.value()),
        billedMillimes = guarantee.montantFacture,
        ratePercent = guarantee.tauxApplicable,
        reimbursementBaseMillimes = guarantee.baseRemboursement,
        cnamShareMillimes = guarantee.partCNAM,
        outOfPocketMillimes = guarantee.resteACharge,
        outsideCeiling = guarantee.isHorsPlafond,
        cappedByCeiling = guarantee.isPlafonneParReliquat,
    )

    fun toJaxb(comparison: Comparison) = ComparerPrisesEnChargeResponse().apply {
        comparaison = ComparaisonPrisesEnCharge().apply {
            identifiantUnique = comparison.patient.requireCnamIdentifier()
            filiere = Filiere.fromValue(comparison.pathway.cnamCode)
            garantieA = toJaxb(comparison.a)
            garantieB = toJaxb(comparison.b)
            ecartPartCNAM = comparison.cnamShareDeltaMillimes
            ecartResteACharge = comparison.outOfPocketDeltaMillimes
            plusAvantageuse = ResultatComparaison.fromValue(comparison.moreAdvantageous.cnamCode)
        }
    }

    private fun toJaxb(guarantee: Guarantee) = Garantie().apply {
        libelle = guarantee.label
        typePrestation = TypePrestation.fromValue(guarantee.prestationType.cnamCode)
        montantFacture = guarantee.billedMillimes
        tauxApplicable = guarantee.ratePercent
        baseRemboursement = guarantee.reimbursementBaseMillimes
        partCNAM = guarantee.cnamShareMillimes
        resteACharge = guarantee.outOfPocketMillimes
        isHorsPlafond = guarantee.outsideCeiling
        isPlafonneParReliquat = guarantee.cappedByCeiling
    }

    // --- consulterDossierPatient -------------------------------------------------------------------------------------

    fun toJaxb(request: PatientRecordRequest) = ConsulterDossierPatient().apply {
        identifiantUnique = request.patient.requireCnamIdentifier()
    }

    fun fromJaxb(request: ConsulterDossierPatient) = PatientRecordRequest(PatientRef(cnamIdentifier = request.identifiantUnique))

    fun fromJaxb(response: ConsulterDossierPatientResponse): PatientRecord {
        val record = response.dossierPatient
        return PatientRecord(
            patient = PatientRef(cnamIdentifier = record.identifiantUnique),
            familyName = record.identite.nom,
            givenName = record.identite.prenom,
            birthDate = record.identite.dateNaissance,
            sex = fromCnamCode<Sex>(record.identite.sexe.value()),
            bloodGroup = record.groupeSanguin,
            history = record.antecedents?.antecedent.orEmpty().map {
                MedicalHistoryEntry(it.codeCIM10, it.libelle, it.dateDebut, it.isActif)
            },
            allergies = record.allergies?.allergie.orEmpty().map {
                Allergy(it.substance, it.reaction, fromCnamCode<AllergySeverity>(it.severite.value()))
            },
            treatments = record.traitementsEnCours?.traitement.orEmpty().map {
                Treatment(
                    pctCode = it.codePCT,
                    brandName = it.nomCommercial,
                    dci = it.dci,
                    atcCode = it.codeATC,
                    category = fromCnamCode<MedicineCategory>(it.categorie.value()),
                    dosage = it.posologie,
                    since = it.dateDebut,
                )
            },
            apciDecisions = record.apci?.decisionAPCI.orEmpty().map { fromJaxb(it) },
            updatedAt = record.dateMiseAJour,
            certification = fromJaxb(record.certification),
        )
    }

    fun toJaxb(record: PatientRecord) = ConsulterDossierPatientResponse().apply {
        dossierPatient = DossierPatient().apply {
            identifiantUnique = record.patient.requireCnamIdentifier()
            identite = Identite().apply {
                nom = record.familyName
                prenom = record.givenName
                dateNaissance = record.birthDate
                sexe = Sexe.fromValue(record.sex.cnamCode)
            }
            groupeSanguin = record.bloodGroup
            antecedents = DossierPatient.Antecedents().apply {
                record.history.forEach { entry ->
                    antecedent += Antecedent().apply {
                        codeCIM10 = entry.icd10Code
                        libelle = entry.label
                        dateDebut = entry.since
                        isActif = entry.active
                    }
                }
            }
            allergies = DossierPatient.Allergies().apply {
                record.allergies.forEach { allergy ->
                    allergie += Allergie().apply {
                        substance = allergy.substance
                        reaction = allergy.reaction
                        severite = SeveriteAllergie.fromValue(allergy.severity.cnamCode)
                    }
                }
            }
            traitementsEnCours = DossierPatient.TraitementsEnCours().apply {
                record.treatments.forEach { treatment ->
                    traitement += Traitement().apply {
                        codePCT = treatment.pctCode
                        nomCommercial = treatment.brandName
                        dci = treatment.dci
                        codeATC = treatment.atcCode
                        categorie = CategorieMedicament.fromValue(treatment.category.cnamCode)
                        posologie = treatment.dosage
                        dateDebut = treatment.since
                    }
                }
            }
            apci = toJaxb(record.apciDecisions)
            dateMiseAJour = record.updatedAt
            certification = toJaxb(record.certification)
        }
    }

    // --- Faults and shared fragments ---------------------------------------------------------------------------------

    fun faultOf(code: CnamErrorCode, text: String, cnamIdentifier: String?, at: java.time.Instant) = CnamFault().apply {
        codeErreur = CodeErreur.fromValue(code.name)
        message = text
        identifiantUnique = cnamIdentifier
        horodatage = at
    }

    private fun toJaxb(beneficiary: Beneficiary) = Beneficiaire().apply {
        qualite = Qualite.fromValue(beneficiary.role.cnamCode)
        rang = beneficiary.rank
    }

    private fun toJaxb(ceiling: AnnualCeiling) = PlafondAnnuel().apply {
        plafondAnnuel = ceiling.ceilingMillimes
        montantConsomme = ceiling.consumedMillimes
        reliquat = ceiling.remainingMillimes
    }

    private fun toJaxb(decisions: List<ApciDecision>) = ListeDecisionsAPCI().apply {
        decisions.forEach { decision ->
            decisionAPCI += DecisionAPCI().apply {
                numeroDecision = decision.decisionNumber
                codeAPCI = decision.apciCode
                libelle = decision.label
                diagnosticCIM10 = decision.icd10Code
                dateDebut = decision.startDate
                dureeMois = BigInteger.valueOf(decision.durationMonths.toLong())
                statut = StatutDecisionAPCI.fromValue(decision.status.cnamCode)
                codeMedecinTraitant = decision.treatingDoctorCode
            }
        }
    }

    private fun fromJaxb(decision: DecisionAPCI) = ApciDecision(
        decisionNumber = decision.numeroDecision,
        apciCode = decision.codeAPCI,
        label = decision.libelle,
        icd10Code = decision.diagnosticCIM10,
        startDate = decision.dateDebut,
        durationMonths = decision.dureeMois.intValueExact(),
        status = fromCnamCode<ApciStatus>(decision.statut.value()),
        treatingDoctorCode = decision.codeMedecinTraitant,
    )

    private fun toJaxb(certification: Certification) = tn.nabd.cnam.v1.Certification().apply {
        certifiePar = certification.certifiedBy
        dateCertification = certification.certifiedAt
        referenceCertification = certification.reference
    }

    private fun fromJaxb(certification: tn.nabd.cnam.v1.Certification) =
        Certification(certification.certifiePar, certification.dateCertification, certification.referenceCertification)

    private fun <T : Any> required(value: T?, what: String): T =
        value ?: throw UntranslatableMessageException("Élément requis par le schéma CNAM manquant : $what.")
}
