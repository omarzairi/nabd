package tn.nabd.hub.fhir

import org.hl7.fhir.r5.model.Bundle
import org.hl7.fhir.r5.model.Bundle.BundleType
import org.hl7.fhir.r5.model.Claim
import org.hl7.fhir.r5.model.ClaimResponse
import org.hl7.fhir.r5.model.CodeType
import org.hl7.fhir.r5.model.Enumerations.ClaimProcessingCodes
import org.hl7.fhir.r5.model.Enumerations.FinancialResourceStatusCodes
import org.hl7.fhir.r5.model.Enumerations.Use
import org.hl7.fhir.r5.model.Quantity
import org.hl7.fhir.r5.model.Reference
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonOutcome
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.Guarantee
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.Prestation
import tn.nabd.hub.domain.PrestationItem
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.domain.fromCnamCode
import java.math.BigDecimal
import java.time.Instant

/**
 * Canonical Data Model — `comparerPrisesEnCharge` ↔ two simulated `Claim` (`use = predetermination`) /
 * two `ClaimResponse`, grouped in a `Bundle` of type `collection` (contracts/fhir/mapping-cnam.md §1).
 */
internal object ComparisonFhirMapper {

    private val SLOTS = listOf("A", "B")

    fun toFhir(request: ComparisonRequest, now: Instant): Bundle = Bundle().apply {
        type = BundleType.COLLECTION
        listOf(request.a, request.b).forEachIndexed { index, prestation ->
            val claim = simulatedClaim(SLOTS[index], prestation, request.patient, now)
            addEntry().setFullUrl(HistoryFhirMapper.fullUrl(claim)).setResource(claim)
        }
    }

    private fun simulatedClaim(slot: String, prestation: Prestation, patient: PatientRef, now: Instant) = Claim().apply {
        id = "prestation-${slot.lowercase()}"
        addIdentifier(identifier(NabdSystems.COMPARED_PRESTATION, slot))
        status = FinancialResourceStatusCodes.ACTIVE
        type = concept(NabdSystems.CLAIM_TYPE, if (prestation.item is PrestationItem.Medicine) "pharmacy" else "professional")
        use = Use.PREDETERMINATION
        this.patient = patientReference(patient)
        createdElement = dateTime(now)
        addItem().apply {
            sequence = 1
            category = concept(NabdSystems.PRESTATION_TYPE, prestation.prestationType.cnamCode)
            when (val item = prestation.item) {
                is PrestationItem.Act -> {
                    productOrService = concept(NabdSystems.KEY_LETTER, item.keyLetter.cnamCode)
                    quantity = Quantity().setValue(item.coefficient)
                }
                is PrestationItem.Medicine -> {
                    productOrService = concept(NabdSystems.PCT, item.pctCode)
                    quantity = Quantity().setValue(item.quantity.toLong())
                }
            }
            prestation.label?.let { productOrService.text = it }
            net = money(prestation.billedMillimes)
            if (prestation.apciRelated) addExtension(NabdExtensions.APCI_RELATED, flag(true))
        }
    }

    fun requestFromFhir(bundle: Bundle): ComparisonRequest {
        val claims = bundle.entry.mapNotNull { it.resource as? Claim }
        if (claims.size != 2) throw UntranslatableMessageException("Une comparaison attend exactement deux Claim (reçu : ${claims.size}).")
        return ComparisonRequest(claims[0].patient.toPatientRef(), prestationOf(claims[0]), prestationOf(claims[1]))
    }

    private fun prestationOf(claim: Claim): Prestation {
        val item = claim.item.firstOrNull() ?: throw UntranslatableMessageException("Claim de simulation sans ligne.")
        val product = item.productOrService
        val pct = product.codeOf(NabdSystems.PCT)
        return Prestation(
            label = product.text,
            prestationType = ClaimFhirMapper.prestationType(item.category)
                ?: throw UntranslatableMessageException("Claim de simulation sans type de prestation."),
            item = if (pct != null) {
                PrestationItem.Medicine(pct, item.quantity.value?.intValueExact() ?: 1)
            } else {
                PrestationItem.Act(
                    ClaimFhirMapper.keyLetter(product.codeOf(NabdSystems.KEY_LETTER) ?: ""),
                    item.quantity.value ?: BigDecimal.ONE,
                )
            },
            billedMillimes = if (item.hasNet()) item.net.toMillimes() else 0,
            apciRelated = item.ext(NabdExtensions.APCI_RELATED).asBoolean(),
        )
    }

    fun toFhir(comparison: Comparison, now: Instant): Bundle = Bundle().apply {
        type = BundleType.COLLECTION
        listOf(comparison.a, comparison.b).forEachIndexed { index, guarantee ->
            val response = simulatedResponse(SLOTS[index], guarantee, comparison, now)
            addEntry().setFullUrl(HistoryFhirMapper.fullUrl(response)).setResource(response)
        }
    }

    private fun simulatedResponse(slot: String, guarantee: Guarantee, comparison: Comparison, now: Instant) =
        ClaimResponse().apply {
            id = "garantie-${slot.lowercase()}"
            addIdentifier(identifier(NabdSystems.COMPARED_PRESTATION, slot))
            status = FinancialResourceStatusCodes.ACTIVE
            type = concept(NabdSystems.CLAIM_TYPE, "professional")
            use = Use.PREDETERMINATION
            patient = patientReference(comparison.patient)
            createdElement = dateTime(now)
            insurer = Reference().setDisplay(INSURER_DISPLAY)
            outcome = ClaimProcessingCodes.COMPLETE
            guarantee.label?.let { addProcessNote().text = it }
            addExtension(NabdExtensions.PATHWAY, CodeType(comparison.pathway.cnamCode))
            addExtension(NabdExtensions.MORE_ADVANTAGEOUS, CodeType(comparison.moreAdvantageous.cnamCode))
            addItem().apply {
                itemSequence = 1
                addExtension(NabdExtensions.PRESTATION_TYPE, CodeType(guarantee.prestationType.cnamCode))
                addExtension(NabdExtensions.OUTSIDE_CEILING, flag(guarantee.outsideCeiling))
                addExtension(NabdExtensions.CAPPED_BY_CEILING, flag(guarantee.cappedByCeiling))
                addAdjudication().setCategory(ClaimFhirMapper.adjudication("submitted")).setAmount(money(guarantee.billedMillimes))
                addAdjudication().setCategory(ClaimFhirMapper.adjudication("eligible")).setAmount(money(guarantee.reimbursementBaseMillimes))
                addAdjudication().setCategory(ClaimFhirMapper.adjudication("eligpercent")).setQuantity(Quantity().setValue(guarantee.ratePercent.toLong()))
                addAdjudication().setCategory(ClaimFhirMapper.adjudication("benefit")).setAmount(money(guarantee.cnamShareMillimes))
                addAdjudication().setCategory(ClaimFhirMapper.adjudication("copay")).setAmount(money(guarantee.outOfPocketMillimes))
            }
        }

    fun responseFromFhir(bundle: Bundle): Comparison {
        val responses = bundle.entry.mapNotNull { it.resource as? ClaimResponse }
        if (responses.size != 2) {
            throw UntranslatableMessageException("Une comparaison attend exactement deux ClaimResponse (reçu : ${responses.size}).")
        }
        val first = responses[0]
        return Comparison(
            patient = first.patient.toPatientRef(),
            pathway = fromCnamCode<CarePathway>(
                first.ext(NabdExtensions.PATHWAY).asCode() ?: throw UntranslatableMessageException("ClaimResponse sans extension cnam-filiere."),
            ),
            a = guaranteeOf(first),
            b = guaranteeOf(responses[1]),
            moreAdvantageous = fromCnamCode<ComparisonOutcome>(
                first.ext(NabdExtensions.MORE_ADVANTAGEOUS).asCode()
                    ?: throw UntranslatableMessageException("ClaimResponse sans extension cnam-plus-avantageuse."),
            ),
        )
    }

    private fun guaranteeOf(response: ClaimResponse): Guarantee {
        val item = response.item.firstOrNull() ?: throw UntranslatableMessageException("ClaimResponse de simulation sans ligne.")
        fun amount(category: String): Long =
            item.adjudication.firstOrNull { it.category.anyCode() == category && it.hasAmount() }?.amount?.toMillimes() ?: 0
        return Guarantee(
            label = response.processNote.firstOrNull()?.text,
            prestationType = fromCnamCode<PrestationType>(
                item.ext(NabdExtensions.PRESTATION_TYPE).asCode()
                    ?: throw UntranslatableMessageException("Garantie sans extension cnam-type-prestation."),
            ),
            billedMillimes = amount("submitted"),
            ratePercent = item.adjudication.firstOrNull { it.category.anyCode() == "eligpercent" }?.quantity?.value?.intValueExact() ?: 0,
            reimbursementBaseMillimes = amount("eligible"),
            cnamShareMillimes = amount("benefit"),
            outOfPocketMillimes = amount("copay"),
            outsideCeiling = item.ext(NabdExtensions.OUTSIDE_CEILING).asBoolean(),
            cappedByCeiling = item.ext(NabdExtensions.CAPPED_BY_CEILING).asBoolean(),
        )
    }
}
