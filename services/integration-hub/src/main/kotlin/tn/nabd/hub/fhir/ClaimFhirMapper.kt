package tn.nabd.hub.fhir

import org.hl7.fhir.r5.model.BackboneElement
import org.hl7.fhir.r5.model.Claim
import org.hl7.fhir.r5.model.ClaimResponse
import org.hl7.fhir.r5.model.CodeType
import org.hl7.fhir.r5.model.CodeableConcept
import org.hl7.fhir.r5.model.Coding
import org.hl7.fhir.r5.model.Coverage
import org.hl7.fhir.r5.model.Enumerations.ClaimProcessingCodes
import org.hl7.fhir.r5.model.Enumerations.FinancialResourceStatusCodes
import org.hl7.fhir.r5.model.Enumerations.Use
import org.hl7.fhir.r5.model.Identifier
import org.hl7.fhir.r5.model.Money
import org.hl7.fhir.r5.model.Provenance
import org.hl7.fhir.r5.model.Quantity
import org.hl7.fhir.r5.model.Reference
import org.hl7.fhir.r5.model.Signature
import org.hl7.fhir.r5.model.StringType
import tn.nabd.hub.domain.AdjudicationLine
import tn.nabd.hub.domain.Beneficiary
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.CareAct
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.KeyLetter
import tn.nabd.hub.domain.LineKind
import tn.nabd.hub.domain.MedicineLine
import tn.nabd.hub.domain.PaymentMode
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.domain.fromCnamCode
import java.math.BigDecimal

/**
 * Canonical Data Model — `emettreFeuilleDeSoins` ↔ `Claim` / `ClaimResponse` (contracts/fhir/mapping-cnam.md §4).
 */
internal object ClaimFhirMapper {

    private const val COVERAGE_ID = "coverage"
    private const val SIGNATURE_ID = "signature"
    private const val AUTHOR_SIGNATURE = "1.2.840.10065.1.12.1.1"

    // --- Claim -------------------------------------------------------------------------------------------------------

    fun toFhir(request: CareSheetRequest): Claim = Claim().apply {
        addIdentifier(identifier(NabdSystems.INTERVENTION_ID, request.idempotencyKey))
        status = FinancialResourceStatusCodes.ACTIVE
        val pharmacyOnly = request.acts.isEmpty() && request.medicines.isNotEmpty()
        type = concept(NabdSystems.CLAIM_TYPE, if (pharmacyOnly) "pharmacy" else "professional")
        use = Use.CLAIM
        patient = patientReference(request.patient)
        billablePeriod = dayPeriod(request.careDate)
        createdElement = dateTime(request.filingDate)
        provider = identifierReference(NabdSystems.PROVIDER_CODE, request.providerCode)
        priority = concept(NabdSystems.PROCESS_PRIORITY, if (request.emergency) "stat" else "normal")
        request.paymentMode?.let {
            payee.type = concept(NabdSystems.PAYEE_TYPE, if (it == PaymentMode.THIRD_PARTY) "provider" else "subscriber")
        }
        request.apciDecisionNumber?.let {
            addSupportingInfo()
                .setSequence(1)
                .setCategory(concept(NabdSystems.SUPPORTING_INFO, "apci"))
                .setValue(identifier(NabdSystems.APCI_DECISION, it))
        }
        if (!request.beneficiary.isInsuredHimself) {
            addContained(minimalCoverage(request.patient, COVERAGE_ID).apply { setBeneficiaryDetails(request.beneficiary) })
            addInsurance().setSequence(1).setFocal(true).setCoverage(Reference("#$COVERAGE_ID"))
        }
        if (request.referredByFamilyDoctor) addExtension(NabdExtensions.REFERRED_BY_FAMILY_DOCTOR, flag(true))
        var sequence = 0
        request.acts.forEach { act ->
            addItem().apply {
                this.sequence = ++sequence
                category = concept(NabdSystems.PRESTATION_TYPE, act.prestationType.cnamCode)
                productOrService = actConcept(act.keyLetter, act.actCode, act.label)
                quantity = Quantity().setValue(act.coefficient)
                net = money(act.feeMillimes)
                if (act.apciRelated) addExtension(NabdExtensions.APCI_RELATED, flag(true))
            }
        }
        request.medicines.forEach { medicine ->
            addItem().apply {
                this.sequence = ++sequence
                productOrService = concept(NabdSystems.PCT, medicine.pctCode)
                quantity = Quantity().setValue(medicine.quantity.toLong())
                addExtension(NabdExtensions.STICKER_ATTACHED, flag(medicine.stickerAttached))
                medicine.priorApprovalReference?.let { addExtension(NabdExtensions.PRIOR_APPROVAL, StringType(it)) }
                if (medicine.apciRelated) addExtension(NabdExtensions.APCI_RELATED, flag(true))
            }
        }
    }

    fun actConcept(keyLetter: KeyLetter, actCode: String, label: String?): CodeableConcept = CodeableConcept()
        .addCoding(Coding(NabdSystems.KEY_LETTER, keyLetter.cnamCode, null))
        .addCoding(Coding(NabdSystems.ACT, actCode, label))
        .setText(actCode)

    fun fromFhir(resource: Claim): CareSheetRequest {
        val idempotencyKey = resource.identifier.firstOrNull { it.hasValue() }?.value
            ?: throw InvalidRequestException("L'élément identifier (référence émetteur) est obligatoire.")
        if (!resource.patient.hasReference() && !resource.patient.hasIdentifier()) {
            throw InvalidRequestException("L'élément patient.reference est obligatoire.")
        }
        if (!resource.hasCreated()) throw InvalidRequestException("L'élément created (date des soins) est obligatoire.")
        val created = resource.createdElement.toLocalDate()
        val coverage = resource.insurance.firstOrNull()?.coverage?.let { resource.containedOf(it) } as? Coverage
        val acts = mutableListOf<CareAct>()
        val medicines = mutableListOf<MedicineLine>()
        resource.item.forEach { item ->
            val product = item.productOrService
            val pct = product.codeOf(NabdSystems.PCT)
            if (pct != null) {
                medicines += MedicineLine(
                    pctCode = pct,
                    quantity = item.quantity.value?.intValueExact() ?: 1,
                    stickerAttached = item.ext(NabdExtensions.STICKER_ATTACHED).asBoolean(),
                    priorApprovalReference = (item.ext(NabdExtensions.PRIOR_APPROVAL) as? StringType)?.value,
                    apciRelated = item.ext(NabdExtensions.APCI_RELATED).asBoolean(),
                )
            } else {
                val letter = product.codeOf(NabdSystems.KEY_LETTER)
                    ?: throw InvalidRequestException("Ligne ${item.sequence} : lettre-clé (productOrService) obligatoire.")
                val act = product.coding.firstOrNull { it.system == NabdSystems.ACT }
                acts += CareAct(
                    actCode = act?.code ?: product.text ?: letter,
                    label = act?.display,
                    prestationType = prestationType(item.category)
                        ?: throw InvalidRequestException("Ligne ${item.sequence} : type de prestation (category) obligatoire."),
                    keyLetter = keyLetter(letter),
                    coefficient = item.quantity.value ?: BigDecimal.ONE,
                    feeMillimes = if (item.hasNet()) item.net.toMillimes() else 0,
                    apciRelated = item.ext(NabdExtensions.APCI_RELATED).asBoolean(),
                )
            }
        }
        if (acts.isEmpty() && medicines.isEmpty()) throw InvalidRequestException("Au moins un acte ou un médicament est requis.")
        return CareSheetRequest(
            idempotencyKey = idempotencyKey,
            patient = resource.patient.toPatientRef(),
            providerCode = resource.provider.identifier.value
                ?: throw InvalidRequestException("L'élément provider.identifier (code conventionnel) est obligatoire."),
            careDate = if (resource.billablePeriod.hasStart()) resource.billablePeriod.startElement.toLocalDate() else created,
            emergency = resource.priority.anyCode() == "stat",
            acts = acts,
            medicines = medicines,
            apciDecisionNumber = resource.supportingInfo
                .firstOrNull { it.category.anyCode() == "apci" }?.let { (it.value as? Identifier)?.value },
            filingDate = created,
            beneficiary = coverage?.beneficiaryDetails() ?: Beneficiary(),
            paymentMode = when (resource.payee.type.anyCode()) {
                "provider" -> PaymentMode.THIRD_PARTY
                "subscriber" -> PaymentMode.REIMBURSEMENT
                else -> null
            },
            referredByFamilyDoctor = resource.ext(NabdExtensions.REFERRED_BY_FAMILY_DOCTOR).asBoolean(),
        )
    }

    fun prestationType(category: CodeableConcept?): PrestationType? =
        (category?.codeOf(NabdSystems.PRESTATION_TYPE) ?: category?.anyCode())
            ?.let { code -> PrestationType.entries.firstOrNull { it.cnamCode == code } }

    fun keyLetter(code: String): KeyLetter =
        KeyLetter.entries.firstOrNull { it.cnamCode == code } ?: throw InvalidRequestException("Lettre-clé inconnue : « $code ».")

    // --- ClaimResponse -----------------------------------------------------------------------------------------------

    fun toFhir(sheet: CareSheet): ClaimResponse = ClaimResponse().apply {
        sheet.careSheetNumber?.let { addIdentifier(identifier(NabdSystems.CARE_SHEET_NUMBER, it)) }
        status = FinancialResourceStatusCodes.ACTIVE
        val pharmacyOnly = sheet.lines.isNotEmpty() && sheet.lines.all { it.kind == LineKind.MEDICINE }
        type = concept(NabdSystems.CLAIM_TYPE, if (pharmacyOnly) "pharmacy" else "professional")
        use = Use.CLAIM
        patient = patientReference(sheet.patient)
        createdElement = dateTime(sheet.issuedAt)
        insurer = Reference().setDisplay(INSURER_DISPLAY)
        sheet.senderReference?.let { request = identifierReference(NabdSystems.INTERVENTION_ID, it) }
        outcome = when (sheet.billingStatus) {
            BillingStatus.ACCEPTED -> ClaimProcessingCodes.COMPLETE
            BillingStatus.REJECTED -> ClaimProcessingCodes.ERROR
            BillingStatus.TO_REGULARIZE -> ClaimProcessingCodes.QUEUED
        }
        when (sheet.billingStatus) {
            BillingStatus.TO_REGULARIZE -> disposition = "À régulariser : soins d'urgence dispensés sans droits ouverts."
            BillingStatus.REJECTED -> disposition = "Feuille rejetée" + (sheet.rejectionReason?.let { " : ${it.name}" } ?: "")
            BillingStatus.ACCEPTED -> Unit
        }
        sheet.rejectionReason?.let { addError().code = concept(NabdSystems.ERROR_CODE, it.name) }
        sheet.lines.forEachIndexed { index, line ->
            addItem().apply {
                itemSequence = index + 1
                addExtension(NabdExtensions.LINE_KIND, CodeType(line.kind.cnamCode))
                addExtension(NabdExtensions.LINE_CODE, StringType(line.code))
                addExtension(NabdExtensions.PRESTATION_TYPE, CodeType(line.prestationType.cnamCode))
                addExtension(NabdExtensions.OUTSIDE_CEILING, flag(line.outsideCeiling))
                addAdjudication().setCategory(adjudication("submitted")).setAmount(money(line.billedMillimes))
                addAdjudication().setCategory(adjudication("eligible")).setAmount(money(line.reimbursementBaseMillimes))
                addAdjudication().setCategory(adjudication("eligpercent")).setQuantity(Quantity().setValue(line.ratePercent.toLong()))
                addAdjudication().setCategory(adjudication("benefit")).setAmount(money(line.cnamShareMillimes))
                addAdjudication().setCategory(adjudication("copay")).setAmount(money(line.outOfPocketMillimes))
            }
        }
        addTotal().setCategory(adjudication("submitted")).setAmount(money(sheet.totalMillimes))
        addTotal().setCategory(adjudication("benefit")).setAmount(money(sheet.cnamShareMillimes))
        addTotal().setCategory(adjudication("copay")).setAmount(money(sheet.copaymentMillimes))
        payment.type = concept(NabdSystems.PAYMENT_TYPE, "complete")
        payment.amount = money(sheet.cnamShareMillimes)
        sheet.remainingAfterMillimes?.let { addExtension(NabdExtensions.REMAINING_AFTER, money(it)) }
        addExtension(NabdExtensions.OUTSIDE_CEILING, flag(sheet.outsideCeiling))
        sheet.signedDocument?.let { document ->
            // The CNAM signs the document it issues: Provenance.signature keeps the signed XML verbatim.
            addContained(
                Provenance().apply {
                    id = SIGNATURE_ID
                    addTarget(Reference("#"))
                    recordedElement = instant(sheet.issuedAt)
                    addAgent().who = Reference().setDisplay(INSURER_DISPLAY)
                    addSignature(
                        Signature().apply {
                            addType(Coding(NabdSystems.SIGNATURE_TYPE, AUTHOR_SIGNATURE, "Author's Signature"))
                            whenElement = instant(sheet.issuedAt)
                            who = Reference().setDisplay(INSURER_DISPLAY)
                            sigFormat = "application/signature+xml"
                            data = document.toByteArray(Charsets.UTF_8)
                            addExtension(NabdExtensions.SIGNATURE_VERIFIED, flag(sheet.signatureVerified))
                        },
                    )
                },
            )
            addExtension(NabdExtensions.SIGNATURE, Reference("#$SIGNATURE_ID"))
        }
    }

    fun adjudication(code: String): CodeableConcept = concept(NabdSystems.ADJUDICATION, code)

    fun fromFhir(resource: ClaimResponse): CareSheet {
        val signature = (resource.ext(NabdExtensions.SIGNATURE) as? Reference)
            ?.let { resource.containedOf(it) as? Provenance }?.signature?.firstOrNull()
        val share = resource.total.amountOf("benefit") ?: if (resource.payment.hasAmount()) resource.payment.amount.toMillimes() else 0
        val total = resource.total.amountOf("submitted") ?: 0
        return CareSheet(
            careSheetNumber = resource.identifier.valueOf(NabdSystems.CARE_SHEET_NUMBER),
            patient = resource.patient.toPatientRef(),
            issuedAt = resource.createdElement.toInstant(),
            totalMillimes = total,
            cnamShareMillimes = share,
            copaymentMillimes = resource.total.amountOf("copay") ?: (total - share),
            remainingAfterMillimes = (resource.ext(NabdExtensions.REMAINING_AFTER) as? Money)?.toMillimes(),
            outsideCeiling = resource.ext(NabdExtensions.OUTSIDE_CEILING).asBoolean(),
            billingStatus = when (resource.outcome) {
                ClaimProcessingCodes.COMPLETE -> BillingStatus.ACCEPTED
                ClaimProcessingCodes.ERROR -> BillingStatus.REJECTED
                ClaimProcessingCodes.QUEUED -> BillingStatus.TO_REGULARIZE
                else -> throw UntranslatableMessageException("ClaimResponse.outcome non pris en charge : « ${resource.outcome} ».")
            },
            lines = resource.item.map { item -> adjudicationLine(item, item.adjudication) },
            signedDocument = signature?.data?.toString(Charsets.UTF_8),
            signatureVerified = signature?.ext(NabdExtensions.SIGNATURE_VERIFIED).asBoolean(),
            senderReference = resource.request.takeIf { it.hasIdentifier() }?.identifier?.value,
            rejectionReason = resource.error.firstOrNull()?.code?.anyCode()?.let { CnamErrorCode.of(it) },
        )
    }

    private fun List<ClaimResponse.TotalComponent>.amountOf(category: String): Long? =
        firstOrNull { it.category.anyCode() == category }?.amount?.toMillimes()

    private fun adjudicationLine(item: BackboneElement, parts: List<ClaimResponse.AdjudicationComponent>): AdjudicationLine {
        fun amount(category: String): Long? =
            parts.firstOrNull { it.category.anyCode() == category && it.hasAmount() }?.amount?.toMillimes()
        val base = amount("eligible") ?: 0
        val billed = amount("submitted") ?: base
        val share = amount("benefit") ?: 0
        return AdjudicationLine(
            kind = fromCnamCode<LineKind>(item.ext(NabdExtensions.LINE_KIND).asCode() ?: LineKind.ACT.cnamCode),
            code = (item.ext(NabdExtensions.LINE_CODE) as? StringType)?.value ?: "",
            prestationType = item.ext(NabdExtensions.PRESTATION_TYPE).asCode()?.let { fromCnamCode<PrestationType>(it) }
                ?: throw UntranslatableMessageException("Ligne de décompte sans extension cnam-type-prestation."),
            billedMillimes = billed,
            reimbursementBaseMillimes = base,
            ratePercent = parts.firstOrNull { it.category.anyCode() == "eligpercent" }?.quantity?.value?.intValueExact() ?: 0,
            cnamShareMillimes = share,
            outOfPocketMillimes = amount("copay") ?: (billed - share),
            outsideCeiling = item.ext(NabdExtensions.OUTSIDE_CEILING).asBoolean(),
        )
    }
}
