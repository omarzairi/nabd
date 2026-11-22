package tn.nabd.hub.fhir

import ca.uhn.fhir.context.support.DefaultProfileValidationSupport
import ca.uhn.fhir.validation.FhirValidator
import ca.uhn.fhir.validation.ResultSeverityEnum
import org.hl7.fhir.common.hapi.validation.support.CommonCodeSystemsTerminologyService
import org.hl7.fhir.common.hapi.validation.support.InMemoryTerminologyServerValidationSupport
import org.hl7.fhir.common.hapi.validation.support.UnknownCodeSystemWarningValidationSupport
import org.hl7.fhir.common.hapi.validation.support.ValidationSupportChain
import org.hl7.fhir.common.hapi.validation.validator.FhirInstanceValidator
import org.hl7.fhir.r5.model.Resource

data class FhirValidationIssue(val severity: String, val location: String?, val message: String) {
    val isError: Boolean get() = severity == "error" || severity == "fatal"
}

/**
 * Validates canonical resources against the FHIR R5 core definitions with the HAPI instance validator.
 * Fully offline: the R5 core package ships in `hapi-fhir-validation-resources-r5`, nothing is downloaded.
 * Code systems that are not part of the core package (`https://nabd.tn/fhir/CodeSystem/...`,
 * `http://terminology.hl7.org/...`) are reported as warnings, not errors.
 */
class CanonicalFhirValidator {

    @Suppress("DEPRECATION") // HAPI 8.12 offers no replacement that downgrades unknown code systems to warnings
    private val validator: FhirValidator by lazy {
        val context = FhirJson.context
        val unknownCodeSystems = UnknownCodeSystemWarningValidationSupport(context).apply {
            setNonExistentCodeSystemSeverity(ca.uhn.fhir.context.support.IValidationSupport.IssueSeverity.WARNING)
        }
        val chain = ValidationSupportChain(
            DefaultProfileValidationSupport(context),
            CommonCodeSystemsTerminologyService(context),
            InMemoryTerminologyServerValidationSupport(context),
            unknownCodeSystems,
        )
        context.newValidator().registerValidatorModule(FhirInstanceValidator(chain))
    }

    fun validate(resource: Resource): List<FhirValidationIssue> =
        validator.validateWithResult(resource).messages.map {
            FhirValidationIssue(
                severity = when (it.severity) {
                    ResultSeverityEnum.FATAL -> "fatal"
                    ResultSeverityEnum.ERROR -> "error"
                    ResultSeverityEnum.WARNING -> "warning"
                    else -> "information"
                },
                location = it.locationString,
                message = it.message,
            )
        }

    fun errors(resource: Resource): List<FhirValidationIssue> = validate(resource).filter { it.isError }
}
