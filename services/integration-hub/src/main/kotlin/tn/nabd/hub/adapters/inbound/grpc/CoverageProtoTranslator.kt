package tn.nabd.hub.adapters.inbound.grpc

import com.google.protobuf.ByteString
import com.google.protobuf.Message
import com.google.protobuf.ProtocolMessageEnum
import com.google.protobuf.Timestamp
import tn.nabd.hub.domain.AdjudicationLine
import tn.nabd.hub.domain.Allergy
import tn.nabd.hub.domain.AnnualCeiling
import tn.nabd.hub.domain.ApciDecision
import tn.nabd.hub.domain.Beneficiary
import tn.nabd.hub.domain.BeneficiaryRole
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareAct
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CareSheetSummary
import tn.nabd.hub.domain.Certification
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.Diagnosis
import tn.nabd.hub.domain.Guarantee
import tn.nabd.hub.domain.HistoryAct
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.MedicalHistoryEntry
import tn.nabd.hub.domain.MedicineLine
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.Prestation
import tn.nabd.hub.domain.PrestationItem
import tn.nabd.hub.domain.Treatment
import tn.nabd.hub.domain.UntranslatableMessageException
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeParseException
import nabd.coverage.v1.CoverageOuterClass as Pb

/**
 * Message Translator between the modern coverage API (`nabd.coverage.v1`, Protobuf) and the business messages.
 * Enumerations correspond one to one in declaration order: Protobuf number = domain ordinal + 1 (0 = UNSPECIFIED).
 */
object CoverageProtoTranslator {

    // --- Dispatch ----------------------------------------------------------------------------------------------------

    fun toProto(message: BusinessMessage): Message = when (message) {
        is CoverageCheckRequest -> toProto(message)
        is CoverageResult -> toProto(message)
        is CareSheetRequest -> toProto(message)
        is CareSheet -> toProto(message)
        is HistoryRequest -> toProto(message)
        is CertifiedHistory -> toProto(message)
        is ComparisonRequest -> toProto(message)
        is Comparison -> toProto(message)
        is PatientRecordRequest -> toProto(message)
        is PatientRecord -> toProto(message)
    }

    fun toDomain(message: Message): BusinessMessage = when (message) {
        is Pb.CheckCoverageRequest -> toDomain(message)
        is Pb.CheckCoverageResponse -> toDomain(message)
        is Pb.IssueCareSheetRequest -> toDomain(message)
        is Pb.IssueCareSheetResponse -> toDomain(message)
        is Pb.GetCertifiedHistoryRequest -> toDomain(message)
        is Pb.GetCertifiedHistoryResponse -> toDomain(message)
        is Pb.ComparePrestationsRequest -> toDomain(message)
        is Pb.ComparePrestationsResponse -> toDomain(message)
        is Pb.GetPatientRecordRequest -> toDomain(message)
        is Pb.GetPatientRecordResponse -> toDomain(message)
        else -> throw UntranslatableMessageException("Message Protobuf non pris en charge : ${message.descriptorForType.fullName}.")
    }

    fun defaultInstance(type: MessageType): Message = when (type) {
        MessageType.CHECK_COVERAGE_REQUEST -> Pb.CheckCoverageRequest.getDefaultInstance()
        MessageType.CHECK_COVERAGE_RESPONSE -> Pb.CheckCoverageResponse.getDefaultInstance()
        MessageType.ISSUE_CARE_SHEET_REQUEST -> Pb.IssueCareSheetRequest.getDefaultInstance()
        MessageType.ISSUE_CARE_SHEET_RESPONSE -> Pb.IssueCareSheetResponse.getDefaultInstance()
        MessageType.GET_CERTIFIED_HISTORY_REQUEST -> Pb.GetCertifiedHistoryRequest.getDefaultInstance()
        MessageType.GET_CERTIFIED_HISTORY_RESPONSE -> Pb.GetCertifiedHistoryResponse.getDefaultInstance()
        MessageType.COMPARE_PRESTATIONS_REQUEST -> Pb.ComparePrestationsRequest.getDefaultInstance()
        MessageType.COMPARE_PRESTATIONS_RESPONSE -> Pb.ComparePrestationsResponse.getDefaultInstance()
        MessageType.GET_PATIENT_RECORD_REQUEST -> Pb.GetPatientRecordRequest.getDefaultInstance()
        MessageType.GET_PATIENT_RECORD_RESPONSE -> Pb.GetPatientRecordResponse.getDefaultInstance()
    }

    // --- CheckCoverage -----------------------------------------------------------------------------------------------

    fun toDomain(request: Pb.CheckCoverageRequest) = CoverageCheckRequest(
        patient = PatientRef(patientId = request.patientId),
        careDate = date(request.careDate, "care_date"),
        providerCode = request.providerCode,
        prestationType = required(request.prestationType, "prestation_type"),
        beneficiary = Beneficiary(optional<BeneficiaryRole>(request.beneficiaryRole) ?: BeneficiaryRole.INSURED, request.beneficiaryRank),
    )

    fun toProto(request: CoverageCheckRequest): Pb.CheckCoverageRequest = Pb.CheckCoverageRequest.newBuilder()
        .setPatientId(request.patient.requirePatientId())
        .setCareDate(request.careDate.toString())
        .setProviderCode(request.providerCode)
        .setPrestationType(Pb.PrestationType.forNumber(request.prestationType.ordinal + 1))
        .setBeneficiaryRole(Pb.BeneficiaryRole.forNumber(request.beneficiary.role.ordinal + 1))
        .setBeneficiaryRank(request.beneficiary.rank)
        .build()

    fun toProto(result: CoverageResult): Pb.CheckCoverageResponse {
        val coverage = Pb.Coverage.newBuilder()
            .setPatientId(result.patient.patientId ?: "")
            .setCnamIdentifier(if (result.status == CoverageStatus.UNKNOWN) "" else result.patient.cnamIdentifier ?: "")
            .setStatus(Pb.CoverageStatus.forNumber(result.status.ordinal + 1))
            .setOutsideCeiling(result.outsideCeiling)
            .setCheckedAt(timestamp(result.checkedAt))
        result.closureReason?.let { coverage.closureReason = Pb.ClosureReason.forNumber(it.ordinal + 1) }
        result.pathway?.let { coverage.pathway = Pb.CarePathway.forNumber(it.ordinal + 1) }
        result.familyDoctorCode?.let { coverage.familyDoctorCode = it }
        result.cardValidUntil?.let { coverage.cardValidUntil = it.toString() }
        result.fiscalYear?.let { coverage.fiscalYear = it }
        result.ceiling?.let { coverage.ceiling = toProto(it) }
        result.activeApci.forEach { coverage.addActiveApci(toProto(it)) }
        result.prestationType?.let { coverage.prestationType = Pb.PrestationType.forNumber(it.ordinal + 1) }
        result.applicableRatePercent?.let { coverage.applicableRatePercent = it }
        return Pb.CheckCoverageResponse.newBuilder().setCoverage(coverage).build()
    }

    fun toDomain(response: Pb.CheckCoverageResponse): CoverageResult {
        val coverage = response.coverage
        val status = when (coverage.status) {
            Pb.CoverageStatus.COVERAGE_STATUS_COVERED -> CoverageStatus.COVERED
            Pb.CoverageStatus.COVERAGE_STATUS_CLOSED -> CoverageStatus.CLOSED
            Pb.CoverageStatus.COVERAGE_STATUS_UNKNOWN -> CoverageStatus.UNKNOWN
            else -> throw UntranslatableMessageException("Le champ coverage.status est obligatoire.")
        }
        val closureReason = optional<tn.nabd.hub.domain.ClosureReason>(coverage.closureReason)
        return CoverageResult(
            patient = PatientRef(coverage.patientId.ifEmpty { null }, coverage.cnamIdentifier.ifEmpty { null }),
            status = status,
            closureReason = closureReason,
            pathway = optional(coverage.pathway),
            familyDoctorCode = coverage.familyDoctorCode.ifEmpty { null },
            cardValidUntil = coverage.cardValidUntil.ifEmpty { null }?.let { date(it, "card_valid_until") },
            fiscalYear = coverage.fiscalYear.takeIf { it != 0 },
            ceiling = if (coverage.hasCeiling()) toDomain(coverage.ceiling) else null,
            activeApci = coverage.activeApciList.map { toDomain(it) },
            prestationType = optional(coverage.prestationType),
            applicableRatePercent = if (status == CoverageStatus.UNKNOWN || optional<tn.nabd.hub.domain.PrestationType>(coverage.prestationType) == null) null else coverage.applicableRatePercent,
            outsideCeiling = coverage.outsideCeiling,
            checkedAt = instant(coverage.checkedAt),
            cnamErrorCode = when {
                status == CoverageStatus.UNKNOWN -> CnamErrorCode.ASSURE_INCONNU
                closureReason == tn.nabd.hub.domain.ClosureReason.CARD_EXPIRED -> CnamErrorCode.CARTE_EXPIREE
                status == CoverageStatus.CLOSED -> CnamErrorCode.DROITS_FERMES
                else -> null
            },
        )
    }

    // --- IssueCareSheet ----------------------------------------------------------------------------------------------

    fun toDomain(request: Pb.IssueCareSheetRequest): CareSheetRequest {
        val careDate = date(request.careDate, "care_date")
        return CareSheetRequest(
            idempotencyKey = request.idempotencyKey,
            patient = PatientRef(patientId = request.patientId),
            providerCode = request.providerCode,
            careDate = careDate,
            emergency = request.emergency,
            acts = request.actsList.map { act ->
                CareAct(
                    actCode = act.actCode,
                    label = act.label.ifEmpty { null },
                    prestationType = required(act.prestationType, "acts.prestation_type"),
                    keyLetter = required(act.keyLetter, "acts.key_letter"),
                    coefficient = decimal(act.coefficient),
                    feeMillimes = act.feeMillimes,
                    apciRelated = act.apciRelated,
                )
            },
            medicines = request.medicinesList.map { medicine ->
                MedicineLine(
                    pctCode = medicine.pctCode,
                    quantity = medicine.quantity,
                    stickerAttached = medicine.stickerAttached,
                    priorApprovalReference = medicine.priorApprovalReference.ifEmpty { null },
                    apciRelated = medicine.apciRelated,
                )
            },
            apciDecisionNumber = if (request.hasApciDecisionNumber()) request.apciDecisionNumber else null,
        )
    }

    fun toProto(request: CareSheetRequest): Pb.IssueCareSheetRequest {
        val builder = Pb.IssueCareSheetRequest.newBuilder()
            .setIdempotencyKey(request.idempotencyKey)
            .setPatientId(request.patient.requirePatientId())
            .setProviderCode(request.providerCode)
            .setCareDate(request.careDate.toString())
            .setEmergency(request.emergency)
        request.acts.forEach { act ->
            builder.addActs(
                Pb.CareAct.newBuilder()
                    .setActCode(act.actCode)
                    .setLabel(act.label ?: "")
                    .setPrestationType(Pb.PrestationType.forNumber(act.prestationType.ordinal + 1))
                    .setKeyLetter(Pb.KeyLetter.forNumber(act.keyLetter.ordinal + 1))
                    .setCoefficient(act.coefficient.toDouble())
                    .setFeeMillimes(act.feeMillimes)
                    .setApciRelated(act.apciRelated),
            )
        }
        request.medicines.forEach { medicine ->
            builder.addMedicines(
                Pb.MedicineLine.newBuilder()
                    .setPctCode(medicine.pctCode)
                    .setQuantity(medicine.quantity)
                    .setStickerAttached(medicine.stickerAttached)
                    .setPriorApprovalReference(medicine.priorApprovalReference ?: "")
                    .setApciRelated(medicine.apciRelated),
            )
        }
        request.apciDecisionNumber?.let { builder.apciDecisionNumber = it }
        return builder.build()
    }

    fun toProto(sheet: CareSheet): Pb.IssueCareSheetResponse {
        val builder = Pb.CareSheet.newBuilder()
            .setCareSheetNumber(sheet.careSheetNumber ?: "")
            .setPatientId(sheet.patient.patientId ?: "")
            .setIssuedAt(timestamp(sheet.issuedAt))
            .setTotalMillimes(sheet.totalMillimes)
            .setCnamShareMillimes(sheet.cnamShareMillimes)
            .setCopaymentMillimes(sheet.copaymentMillimes)
            .setOutsideCeiling(sheet.outsideCeiling)
            .setBillingStatus(Pb.BillingStatus.forNumber(sheet.billingStatus.ordinal + 1))
            .setSignatureVerified(sheet.signatureVerified)
        sheet.remainingAfterMillimes?.let { builder.remainingAfterMillimes = it }
        sheet.signedDocument?.let { builder.signedDocument = ByteString.copyFromUtf8(it) }
        sheet.lines.forEach { line ->
            builder.addLines(
                Pb.Adjudication.newBuilder()
                    .setKind(Pb.LineKind.forNumber(line.kind.ordinal + 1))
                    .setCode(line.code)
                    .setPrestationType(Pb.PrestationType.forNumber(line.prestationType.ordinal + 1))
                    .setBilledMillimes(line.billedMillimes)
                    .setReimbursementBaseMillimes(line.reimbursementBaseMillimes)
                    .setRatePercent(line.ratePercent)
                    .setCnamShareMillimes(line.cnamShareMillimes)
                    .setOutOfPocketMillimes(line.outOfPocketMillimes)
                    .setOutsideCeiling(line.outsideCeiling),
            )
        }
        return Pb.IssueCareSheetResponse.newBuilder().setCareSheet(builder).build()
    }

    fun toDomain(response: Pb.IssueCareSheetResponse): CareSheet {
        val sheet = response.careSheet
        return CareSheet(
            careSheetNumber = sheet.careSheetNumber.ifEmpty { null },
            patient = PatientRef(patientId = sheet.patientId.ifEmpty { null }),
            issuedAt = instant(sheet.issuedAt),
            totalMillimes = sheet.totalMillimes,
            cnamShareMillimes = sheet.cnamShareMillimes,
            copaymentMillimes = sheet.copaymentMillimes,
            remainingAfterMillimes = if (sheet.hasRemainingAfterMillimes()) sheet.remainingAfterMillimes else null,
            outsideCeiling = sheet.outsideCeiling,
            billingStatus = required(sheet.billingStatus, "care_sheet.billing_status"),
            lines = sheet.linesList.map { line ->
                AdjudicationLine(
                    kind = required(line.kind, "lines.kind"),
                    code = line.code,
                    prestationType = required(line.prestationType, "lines.prestation_type"),
                    billedMillimes = line.billedMillimes,
                    reimbursementBaseMillimes = line.reimbursementBaseMillimes,
                    ratePercent = line.ratePercent,
                    cnamShareMillimes = line.cnamShareMillimes,
                    outOfPocketMillimes = line.outOfPocketMillimes,
                    outsideCeiling = line.outsideCeiling,
                )
            },
            signedDocument = if (sheet.signedDocument.isEmpty) null else sheet.signedDocument.toStringUtf8(),
            signatureVerified = sheet.signatureVerified,
        )
    }

    // --- GetCertifiedHistory -----------------------------------------------------------------------------------------

    fun toDomain(request: Pb.GetCertifiedHistoryRequest) = HistoryRequest(
        patient = PatientRef(patientId = request.patientId),
        from = date(request.fromDate, "from_date"),
        to = date(request.toDate, "to_date"),
    )

    fun toProto(request: HistoryRequest): Pb.GetCertifiedHistoryRequest = Pb.GetCertifiedHistoryRequest.newBuilder()
        .setPatientId(request.patient.requirePatientId())
        .setFromDate(request.from.toString())
        .setToDate(request.to.toString())
        .build()

    fun toProto(history: CertifiedHistory): Pb.GetCertifiedHistoryResponse {
        val builder = Pb.GetCertifiedHistoryResponse.newBuilder()
            .setPatientId(history.patient.requirePatientId())
            .setFromDate(history.from.toString())
            .setToDate(history.to.toString())
            .setFiscalYear(history.fiscalYear)
            .setCertification(toProto(history.certification))
        history.acts.forEach { act ->
            builder.addActs(
                Pb.HistoryAct.newBuilder()
                    .setActDate(act.actDate.toString())
                    .setActCode(act.actCode)
                    .setLabel(act.label)
                    .setPrestationType(Pb.PrestationType.forNumber(act.prestationType.ordinal + 1))
                    .setKeyLetter(Pb.KeyLetter.forNumber(act.keyLetter.ordinal + 1))
                    .setCoefficient(act.coefficient.toDouble())
                    .setProviderCode(act.providerCode)
                    .setIcd10Code(act.icd10Code ?: "")
                    .setCareSheetNumber(act.careSheetNumber),
            )
        }
        history.diagnoses.forEach { diagnosis ->
            builder.addDiagnoses(
                Pb.Diagnosis.newBuilder()
                    .setIcd10Code(diagnosis.icd10Code)
                    .setLabel(diagnosis.label)
                    .setDiagnosedOn(diagnosis.diagnosedOn.toString())
                    .setApci(diagnosis.apci),
            )
        }
        history.careSheets.forEach { sheet ->
            builder.addCareSheets(
                Pb.CareSheetSummary.newBuilder()
                    .setCareSheetNumber(sheet.careSheetNumber)
                    .setCareDate(sheet.careDate.toString())
                    .setFiledOn(sheet.filedOn.toString())
                    .setProviderCode(sheet.providerCode)
                    .setTotalMillimes(sheet.totalMillimes)
                    .setCnamShareMillimes(sheet.cnamShareMillimes)
                    .setCopaymentMillimes(sheet.copaymentMillimes)
                    .setOutsideCeiling(sheet.outsideCeiling)
                    .setBillingStatus(Pb.BillingStatus.forNumber(sheet.billingStatus.ordinal + 1))
                    .setRejectionReason(sheet.rejectionReason?.name ?: ""),
            )
        }
        history.apciDecisions.forEach { builder.addApciDecisions(toProto(it)) }
        history.ceiling?.let { builder.ceiling = toProto(it) }
        return builder.build()
    }

    fun toDomain(response: Pb.GetCertifiedHistoryResponse) = CertifiedHistory(
        patient = PatientRef(patientId = response.patientId),
        from = date(response.fromDate, "from_date"),
        to = date(response.toDate, "to_date"),
        acts = response.actsList.map { act ->
            HistoryAct(
                actDate = date(act.actDate, "acts.act_date"),
                actCode = act.actCode,
                label = act.label,
                prestationType = required(act.prestationType, "acts.prestation_type"),
                keyLetter = required(act.keyLetter, "acts.key_letter"),
                coefficient = decimal(act.coefficient),
                providerCode = act.providerCode,
                icd10Code = act.icd10Code.ifEmpty { null },
                careSheetNumber = act.careSheetNumber,
            )
        },
        diagnoses = response.diagnosesList.map {
            Diagnosis(it.icd10Code, it.label, date(it.diagnosedOn, "diagnoses.diagnosed_on"), it.apci)
        },
        careSheets = response.careSheetsList.map { sheet ->
            CareSheetSummary(
                careSheetNumber = sheet.careSheetNumber,
                careDate = date(sheet.careDate, "care_sheets.care_date"),
                filedOn = date(sheet.filedOn, "care_sheets.filed_on"),
                providerCode = sheet.providerCode,
                totalMillimes = sheet.totalMillimes,
                cnamShareMillimes = sheet.cnamShareMillimes,
                copaymentMillimes = sheet.copaymentMillimes,
                outsideCeiling = sheet.outsideCeiling,
                billingStatus = required(sheet.billingStatus, "care_sheets.billing_status"),
                rejectionReason = CnamErrorCode.of(sheet.rejectionReason),
            )
        },
        apciDecisions = response.apciDecisionsList.map { toDomain(it) },
        fiscalYear = response.fiscalYear,
        ceiling = if (response.hasCeiling()) toDomain(response.ceiling) else null,
        certification = toDomain(response.certification),
    )

    // --- ComparePrestations ------------------------------------------------------------------------------------------

    fun toDomain(request: Pb.ComparePrestationsRequest) = ComparisonRequest(
        patient = PatientRef(patientId = request.patientId),
        a = toDomain(request.prestationA),
        b = toDomain(request.prestationB),
    )

    private fun toDomain(prestation: Pb.Prestation) = Prestation(
        label = prestation.label.ifEmpty { null },
        prestationType = required(prestation.prestationType, "prestation_type"),
        item = when (prestation.itemCase) {
            Pb.Prestation.ItemCase.ACT ->
                PrestationItem.Act(required(prestation.act.keyLetter, "act.key_letter"), decimal(prestation.act.coefficient))
            Pb.Prestation.ItemCase.MEDICINE -> PrestationItem.Medicine(prestation.medicine.pctCode, prestation.medicine.quantity)
            else -> throw UntranslatableMessageException("Une prestation doit porter un acte (act) ou un médicament (medicine).")
        },
        billedMillimes = prestation.billedMillimes,
        apciRelated = prestation.apciRelated,
    )

    fun toProto(request: ComparisonRequest): Pb.ComparePrestationsRequest = Pb.ComparePrestationsRequest.newBuilder()
        .setPatientId(request.patient.requirePatientId())
        .setPrestationA(toProto(request.a))
        .setPrestationB(toProto(request.b))
        .build()

    private fun toProto(prestation: Prestation): Pb.Prestation {
        val builder = Pb.Prestation.newBuilder()
            .setLabel(prestation.label ?: "")
            .setPrestationType(Pb.PrestationType.forNumber(prestation.prestationType.ordinal + 1))
            .setBilledMillimes(prestation.billedMillimes)
            .setApciRelated(prestation.apciRelated)
        when (val item = prestation.item) {
            is PrestationItem.Act -> builder.setAct(
                Pb.Prestation.ActItem.newBuilder()
                    .setKeyLetter(Pb.KeyLetter.forNumber(item.keyLetter.ordinal + 1))
                    .setCoefficient(item.coefficient.toDouble()),
            )
            is PrestationItem.Medicine -> builder.setMedicine(
                Pb.Prestation.MedicineItem.newBuilder().setPctCode(item.pctCode).setQuantity(item.quantity),
            )
        }
        return builder.build()
    }

    fun toProto(comparison: Comparison): Pb.ComparePrestationsResponse = Pb.ComparePrestationsResponse.newBuilder()
        .setPatientId(comparison.patient.requirePatientId())
        .setPathway(Pb.CarePathway.forNumber(comparison.pathway.ordinal + 1))
        .setGuaranteeA(toProto(comparison.a))
        .setGuaranteeB(toProto(comparison.b))
        .setCnamShareDeltaMillimes(comparison.cnamShareDeltaMillimes)
        .setOutOfPocketDeltaMillimes(comparison.outOfPocketDeltaMillimes)
        .setMoreAdvantageous(Pb.ComparisonOutcome.forNumber(comparison.moreAdvantageous.ordinal + 1))
        .build()

    private fun toProto(guarantee: Guarantee): Pb.Guarantee = Pb.Guarantee.newBuilder()
        .setLabel(guarantee.label ?: "")
        .setPrestationType(Pb.PrestationType.forNumber(guarantee.prestationType.ordinal + 1))
        .setBilledMillimes(guarantee.billedMillimes)
        .setRatePercent(guarantee.ratePercent)
        .setReimbursementBaseMillimes(guarantee.reimbursementBaseMillimes)
        .setCnamShareMillimes(guarantee.cnamShareMillimes)
        .setOutOfPocketMillimes(guarantee.outOfPocketMillimes)
        .setOutsideCeiling(guarantee.outsideCeiling)
        .setCappedByCeiling(guarantee.cappedByCeiling)
        .build()

    fun toDomain(response: Pb.ComparePrestationsResponse) = Comparison(
        patient = PatientRef(patientId = response.patientId),
        pathway = required(response.pathway, "pathway"),
        a = toDomain(response.guaranteeA),
        b = toDomain(response.guaranteeB),
        moreAdvantageous = required(response.moreAdvantageous, "more_advantageous"),
    )

    private fun toDomain(guarantee: Pb.Guarantee) = Guarantee(
        label = guarantee.label.ifEmpty { null },
        prestationType = required(guarantee.prestationType, "guarantee.prestation_type"),
        billedMillimes = guarantee.billedMillimes,
        ratePercent = guarantee.ratePercent,
        reimbursementBaseMillimes = guarantee.reimbursementBaseMillimes,
        cnamShareMillimes = guarantee.cnamShareMillimes,
        outOfPocketMillimes = guarantee.outOfPocketMillimes,
        outsideCeiling = guarantee.outsideCeiling,
        cappedByCeiling = guarantee.cappedByCeiling,
    )

    // --- GetPatientRecord --------------------------------------------------------------------------------------------

    fun toDomain(request: Pb.GetPatientRecordRequest) = PatientRecordRequest(PatientRef(patientId = request.patientId))

    fun toProto(request: PatientRecordRequest): Pb.GetPatientRecordRequest =
        Pb.GetPatientRecordRequest.newBuilder().setPatientId(request.patient.requirePatientId()).build()

    fun toProto(record: PatientRecord): Pb.GetPatientRecordResponse {
        val builder = Pb.PatientRecord.newBuilder()
            .setPatientId(record.patient.requirePatientId())
            .setCnamIdentifier(record.patient.cnamIdentifier ?: "")
            .setFamilyName(record.familyName)
            .setGivenName(record.givenName)
            .setBirthDate(record.birthDate.toString())
            .setSex(Pb.Sex.forNumber(record.sex.ordinal + 1))
            .setBloodGroup(record.bloodGroup ?: "")
            .setUpdatedAt(timestamp(record.updatedAt))
            .setCertification(toProto(record.certification))
        record.history.forEach { entry ->
            builder.addHistory(
                Pb.MedicalHistoryEntry.newBuilder()
                    .setIcd10Code(entry.icd10Code)
                    .setLabel(entry.label)
                    .setSince(entry.since?.toString() ?: "")
                    .setActive(entry.active),
            )
        }
        record.allergies.forEach { allergy ->
            builder.addAllergies(
                Pb.Allergy.newBuilder()
                    .setSubstance(allergy.substance)
                    .setReaction(allergy.reaction ?: "")
                    .setSeverity(Pb.AllergySeverity.forNumber(allergy.severity.ordinal + 1)),
            )
        }
        record.treatments.forEach { treatment ->
            builder.addTreatments(
                Pb.CurrentTreatment.newBuilder()
                    .setPctCode(treatment.pctCode)
                    .setBrandName(treatment.brandName)
                    .setDci(treatment.dci)
                    .setAtcCode(treatment.atcCode ?: "")
                    .setCategory(Pb.MedicineCategory.forNumber(treatment.category.ordinal + 1))
                    .setDosage(treatment.dosage)
                    .setSince(treatment.since.toString()),
            )
        }
        record.apciDecisions.forEach { builder.addApciDecisions(toProto(it)) }
        return Pb.GetPatientRecordResponse.newBuilder().setRecord(builder).build()
    }

    fun toDomain(response: Pb.GetPatientRecordResponse): PatientRecord {
        val record = response.record
        return PatientRecord(
            patient = PatientRef(record.patientId.ifEmpty { null }, record.cnamIdentifier.ifEmpty { null }),
            familyName = record.familyName,
            givenName = record.givenName,
            birthDate = date(record.birthDate, "record.birth_date"),
            sex = required(record.sex, "record.sex"),
            bloodGroup = record.bloodGroup.ifEmpty { null },
            history = record.historyList.map {
                MedicalHistoryEntry(it.icd10Code, it.label, it.since.ifEmpty { null }?.let { since -> date(since, "history.since") }, it.active)
            },
            allergies = record.allergiesList.map {
                Allergy(it.substance, it.reaction.ifEmpty { null }, required(it.severity, "allergies.severity"))
            },
            treatments = record.treatmentsList.map {
                Treatment(
                    pctCode = it.pctCode,
                    brandName = it.brandName,
                    dci = it.dci,
                    atcCode = it.atcCode.ifEmpty { null },
                    category = required(it.category, "treatments.category"),
                    dosage = it.dosage,
                    since = date(it.since, "treatments.since"),
                )
            },
            apciDecisions = record.apciDecisionsList.map { toDomain(it) },
            updatedAt = instant(record.updatedAt),
            certification = toDomain(record.certification),
        )
    }

    // --- Shared fragments --------------------------------------------------------------------------------------------

    private fun toProto(ceiling: AnnualCeiling): Pb.AnnualCeiling = Pb.AnnualCeiling.newBuilder()
        .setCeilingMillimes(ceiling.ceilingMillimes)
        .setConsumedMillimes(ceiling.consumedMillimes)
        .setRemainingMillimes(ceiling.remainingMillimes)
        .build()

    private fun toDomain(ceiling: Pb.AnnualCeiling) = AnnualCeiling(ceiling.ceilingMillimes, ceiling.consumedMillimes)

    private fun toProto(decision: ApciDecision): Pb.ApciDecision = Pb.ApciDecision.newBuilder()
        .setDecisionNumber(decision.decisionNumber)
        .setApciCode(decision.apciCode)
        .setLabel(decision.label)
        .setIcd10Code(decision.icd10Code)
        .setStartDate(decision.startDate.toString())
        .setDurationMonths(decision.durationMonths)
        .setStatus(Pb.ApciStatus.forNumber(decision.status.ordinal + 1))
        .setTreatingDoctorCode(decision.treatingDoctorCode)
        .build()

    private fun toDomain(decision: Pb.ApciDecision) = ApciDecision(
        decisionNumber = decision.decisionNumber,
        apciCode = decision.apciCode,
        label = decision.label,
        icd10Code = decision.icd10Code,
        startDate = date(decision.startDate, "apci.start_date"),
        durationMonths = decision.durationMonths,
        status = required(decision.status, "apci.status"),
        treatingDoctorCode = decision.treatingDoctorCode,
    )

    private fun toProto(certification: Certification): Pb.Certification = Pb.Certification.newBuilder()
        .setCertifiedBy(certification.certifiedBy)
        .setCertifiedAt(timestamp(certification.certifiedAt))
        .setReference(certification.reference)
        .build()

    private fun toDomain(certification: Pb.Certification) =
        Certification(certification.certifiedBy, instant(certification.certifiedAt), certification.reference)

    private fun timestamp(instant: Instant): Timestamp =
        Timestamp.newBuilder().setSeconds(instant.epochSecond).setNanos(instant.nano).build()

    private fun instant(timestamp: Timestamp): Instant = Instant.ofEpochSecond(timestamp.seconds, timestamp.nanos.toLong())

    private fun date(value: String, field: String): LocalDate = try {
        LocalDate.parse(value)
    } catch (e: DateTimeParseException) {
        throw UntranslatableMessageException("Le champ $field doit être une date AAAA-MM-JJ (reçu : « $value »).", e)
    }

    /** Protobuf doubles carry coefficients with at most two decimals (XSD `Coefficient`). */
    private fun decimal(value: Double): BigDecimal = BigDecimal.valueOf(value).stripTrailingZeros().let {
        if (it.scale() < 0) it.setScale(0) else it
    }

    private inline fun <reified D : Enum<D>> optional(value: ProtocolMessageEnum): D? {
        val number = try {
            value.number
        } catch (e: IllegalArgumentException) {
            throw UntranslatableMessageException("Valeur d'énumération inconnue pour ${D::class.simpleName}.", e)
        }
        return if (number == 0) null else enumValues<D>().getOrNull(number - 1)
    }

    private inline fun <reified D : Enum<D>> required(value: ProtocolMessageEnum, field: String): D =
        optional<D>(value) ?: throw UntranslatableMessageException("Le champ $field est obligatoire.")
}
