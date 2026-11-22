package tn.nabd.hub.adapters.inbound.grpc

import build.buf.protovalidate.Validator
import build.buf.protovalidate.ValidatorFactory
import build.buf.protovalidate.exceptions.ValidationException
import com.google.protobuf.Any
import com.google.protobuf.Message
import com.google.rpc.BadRequest
import com.google.rpc.Code
import com.google.rpc.ErrorInfo
import io.grpc.StatusRuntimeException
import io.grpc.protobuf.StatusProto
import io.grpc.stub.StreamObserver
import nabd.coverage.v1.CoverageServiceGrpc
import org.slf4j.LoggerFactory
import tn.nabd.hub.application.CoverageMediator
import tn.nabd.hub.domain.CnamBusinessFault
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CnamProtocolException
import tn.nabd.hub.domain.CnamTimeoutException
import tn.nabd.hub.domain.CnamUnavailableException
import tn.nabd.hub.domain.HubException
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.UntranslatableMessageException
import nabd.coverage.v1.CoverageOuterClass as Pb

/**
 * Inbound gRPC adapter: `nabd.coverage.v1.CoverageService`, the modern façade of the CNAM used by the
 * care orchestrator. Each RPC validates the request (protovalidate), translates it to a business message, runs
 * the use case and translates the outcome back — errors follow the table in `coverage.proto`.
 */
class CoverageGrpcService(
    private val mediator: CoverageMediator,
    private val validator: Validator = ValidatorFactory.newBuilder().build(),
) : CoverageServiceGrpc.CoverageServiceImplBase() {

    private val log = LoggerFactory.getLogger(javaClass)

    override fun checkCoverage(request: Pb.CheckCoverageRequest, observer: StreamObserver<Pb.CheckCoverageResponse>) =
        respond(request, observer) { CoverageProtoTranslator.toProto(mediator.checkCoverage(CoverageProtoTranslator.toDomain(request))) }

    override fun issueCareSheet(request: Pb.IssueCareSheetRequest, observer: StreamObserver<Pb.IssueCareSheetResponse>) =
        respond(request, observer) { CoverageProtoTranslator.toProto(mediator.issueCareSheet(CoverageProtoTranslator.toDomain(request))) }

    override fun getCertifiedHistory(
        request: Pb.GetCertifiedHistoryRequest,
        observer: StreamObserver<Pb.GetCertifiedHistoryResponse>,
    ) = respond(request, observer) { CoverageProtoTranslator.toProto(mediator.certifiedHistory(CoverageProtoTranslator.toDomain(request))) }

    override fun comparePrestations(
        request: Pb.ComparePrestationsRequest,
        observer: StreamObserver<Pb.ComparePrestationsResponse>,
    ) = respond(request, observer) { CoverageProtoTranslator.toProto(mediator.comparePrestations(CoverageProtoTranslator.toDomain(request))) }

    override fun getPatientRecord(request: Pb.GetPatientRecordRequest, observer: StreamObserver<Pb.GetPatientRecordResponse>) =
        respond(request, observer) { CoverageProtoTranslator.toProto(mediator.patientRecord(CoverageProtoTranslator.toDomain(request))) }

    private fun <T : Message> respond(request: Message, observer: StreamObserver<T>, handle: () -> T) {
        val response = try {
            validate(request)
            handle()
        } catch (e: StatusRuntimeException) {
            observer.onError(e)
            return
        } catch (e: Exception) {
            observer.onError(GrpcErrors.toStatusException(e, log))
            return
        }
        observer.onNext(response)
        observer.onCompleted()
    }

    /** Violation protovalidate → INVALID_ARGUMENT + BadRequest. */
    private fun validate(request: Message) {
        val result = try {
            validator.validate(request)
        } catch (e: ValidationException) {
            throw GrpcErrors.status(Code.INTERNAL, "Validation de la requête impossible.")
        }
        if (result.isSuccess) return
        val badRequest = BadRequest.newBuilder()
        result.violations.forEach { violation ->
            val proto = violation.toProto()
            badRequest.addFieldViolations(
                BadRequest.FieldViolation.newBuilder()
                    .setField(proto.field.elementsList.joinToString(".") { it.fieldName })
                    .setDescription(proto.message),
            )
        }
        throw GrpcErrors.status(Code.INVALID_ARGUMENT, "Requête invalide.", Any.pack(badRequest.build()))
    }
}

/** Translation of the hub failures into `google.rpc.Status` (error table of `coverage.proto`). */
object GrpcErrors {

    const val ERROR_DOMAIN = "cnam.nabd.tn"

    fun status(code: Code, message: String, vararg details: Any): StatusRuntimeException =
        StatusProto.toStatusRuntimeException(
            com.google.rpc.Status.newBuilder().setCode(code.number).setMessage(message).addAllDetails(details.toList()).build(),
        )

    fun toStatusException(error: Throwable, log: org.slf4j.Logger): StatusRuntimeException = when (error) {
        is CnamBusinessFault -> status(codeOf(error.code), error.message ?: error.code.name, errorInfo(error.code.name))
        // Unknown to the platform: PATIENT_NOT_FOUND on every protocol (ASSURE_INCONNU is the CNAM not knowing the insured).
        is PatientNotFoundException -> status(Code.NOT_FOUND, error.message!!, errorInfo("PATIENT_NOT_FOUND"))
        is CnamTimeoutException -> status(Code.DEADLINE_EXCEEDED, error.message!!, errorInfo("CNAM_TIMEOUT"))
        is CnamUnavailableException ->
            status(Code.UNAVAILABLE, error.message!!, errorInfo(if (error.circuitOpen) "CNAM_CIRCUIT_OPEN" else "CNAM_UNAVAILABLE"))
        is UntranslatableMessageException, is InvalidRequestException -> status(Code.INVALID_ARGUMENT, error.message!!)
        is CnamProtocolException -> {
            // A reply the hub cannot understand is a technical failure of the CNAM: retryable, like an outage
            // (coverage.proto allows no INTERNAL on CheckCoverage — an emergency must stay retryable).
            log.error("Réponse CNAM intraduisible : {}", error.message)
            status(Code.UNAVAILABLE, "La réponse de la CNAM n'a pas pu être traduite.", errorInfo("CNAM_PROTOCOL_ERROR"))
        }
        else -> {
            if (error is HubException) log.error("Erreur de médiation : {}", error.message) else log.error("Erreur inattendue", error)
            status(Code.INTERNAL, "Une erreur inattendue est survenue.")
        }
    }

    /** codeErreur SOAP → code gRPC (never used for the business outcomes of CheckCoverage). */
    fun codeOf(code: CnamErrorCode): Code = when (code) {
        CnamErrorCode.ASSURE_INCONNU -> Code.NOT_FOUND
        CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE -> Code.PERMISSION_DENIED
        else -> Code.FAILED_PRECONDITION
    }

    private fun errorInfo(reason: String): Any =
        Any.pack(ErrorInfo.newBuilder().setDomain(ERROR_DOMAIN).setReason(reason).build())
}
