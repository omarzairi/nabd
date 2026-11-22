package tn.nabd.hub.domain

/** Root of the failures the hub knows how to translate to gRPC statuses, OperationOutcome and problem+json. */
sealed class HubException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** Business rejection returned by the CNAM as a SOAP fault carrying `cnamFault/codeErreur`. Never retried. */
class CnamBusinessFault(val code: CnamErrorCode, message: String) : HubException(message)

/** Technical failure: CNAM unreachable, transport error or circuit breaker open. Retryable by the caller. */
class CnamUnavailableException(message: String, cause: Throwable? = null, val circuitOpen: Boolean = false) :
    HubException(message, cause)

/** Technical failure: the CNAM did not answer within the configured timeout. Retryable by the caller. */
class CnamTimeoutException(message: String, cause: Throwable? = null) : HubException(message, cause)

/** The CNAM answered something the anti-corruption layer cannot translate (sent to the dead letter channel). */
class CnamProtocolException(message: String, cause: Throwable? = null) : HubException(message, cause)

/** The patient is unknown to the platform directory (no CNAM identifier can be resolved). */
class PatientNotFoundException(val reference: String) :
    HubException("Aucun patient de la plateforme ne correspond à « $reference ».")

/** The message cannot be translated (malformed payload, payload that does not match the announced type…). */
class UntranslatableMessageException(message: String, cause: Throwable? = null) : HubException(message, cause)

/** The inbound request is syntactically invalid (missing or malformed element). */
class InvalidRequestException(message: String, cause: Throwable? = null) : HubException(message, cause)
