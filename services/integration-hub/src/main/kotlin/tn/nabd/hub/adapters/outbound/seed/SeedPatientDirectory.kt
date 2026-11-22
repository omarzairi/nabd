package tn.nabd.hub.adapters.outbound.seed

import org.slf4j.LoggerFactory
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor
import tn.nabd.hub.application.InsuredRecord
import tn.nabd.hub.application.PatientDirectory
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.fromCnamCode
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path

/**
 * Patient directory loaded once at startup from the shared reference data (`contracts/seed/seed-data.yaml`,
 * sections `patients` and `cnam.insured`). Read-only and in memory: the hub owns no database.
 */
class SeedPatientDirectory(records: Collection<InsuredRecord>) : PatientDirectory {

    private val byPatientId = records.associateBy { it.patientId }
    private val byCnamIdentifier = records.associateBy { it.cnamIdentifier }

    val size: Int get() = byPatientId.size

    override fun findByPatientId(patientId: String): InsuredRecord? = byPatientId[patientId.lowercase()]

    override fun findByCnamIdentifier(cnamIdentifier: String): InsuredRecord? = byCnamIdentifier[cnamIdentifier]

    companion object {
        private val log = LoggerFactory.getLogger(SeedPatientDirectory::class.java)

        /** Loads the first existing file among [candidates] (configured path first, then local-run fallbacks). */
        fun load(vararg candidates: String): SeedPatientDirectory {
            val path = candidates.map { Path.of(it) }.firstOrNull { Files.isReadable(it) }
                ?: error("Jeu de données de référence introuvable (SEED_DATA_PATH) : ${candidates.joinToString()}")
            return Files.newInputStream(path).use { parse(it) }.also {
                log.info("Annuaire des patients chargé depuis {} : {} assurés", path, it.size)
            }
        }

        fun parse(yaml: InputStream): SeedPatientDirectory {
            val root = Yaml(SafeConstructor(LoaderOptions())).load<Map<String, Any?>>(yaml)
            val attending = list(root["patients"]).associate {
                it["id"].toString() to it["attendingPractitionerId"]?.toString()
            }
            val cnam = root["cnam"] as? Map<*, *> ?: error("Section cnam absente du jeu de données de référence.")
            val records = list(cnam["insured"]).map { insured ->
                val card = insured["carteSoins"] as? Map<*, *>
                val patientId = insured["patientId"].toString()
                InsuredRecord(
                    patientId = patientId,
                    cnamIdentifier = insured["identifiantUnique"].toString(),
                    pathway = fromCnamCode<CarePathway>(insured["filiere"].toString()),
                    fund = insured["caisseAffiliation"]?.toString(),
                    cardNumber = card?.get("numero")?.toString(),
                    cardColor = card?.get("couleur")?.toString(),
                    attendingPractitionerId = attending[patientId],
                )
            }
            return SeedPatientDirectory(records)
        }

        @Suppress("UNCHECKED_CAST")
        private fun list(value: Any?): List<Map<String, Any?>> = (value as? List<Map<String, Any?>>).orEmpty()
    }
}
