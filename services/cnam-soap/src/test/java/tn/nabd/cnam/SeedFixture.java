package tn.nabd.cnam;

import java.nio.file.Path;
import tn.nabd.cnam.adapter.persistence.seed.SeedData;
import tn.nabd.cnam.adapter.persistence.seed.SeedDataReader;
import tn.nabd.cnam.adapter.persistence.seed.SeedMapper;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/** The shared contract seed ({@code contracts/seed/seed-data.yaml}), read once from the repository for tests. */
public final class SeedFixture {

    /** Maven runs the tests from the module directory. */
    public static final Path SEED_PATH = Path.of("..", "..", "contracts", "seed", "seed-data.yaml");

    public static final String AHMED = "1987654301";
    public static final String FATMA = "1987654302";
    public static final String MOHAMED = "1987654303";
    public static final String LEILA = "1987654304";
    public static final String YOUSSEF = "1987654305";
    public static final String SALMA = "1987654306";
    public static final String CARTE_EXPIREE = "1987654390";
    public static final String INCONNU = "0000000000";

    public static final String HOPITAL_NABD = "CNV-ETB-0001";
    public static final String DR_BELHADJ_CARDIOLOGUE = "CNV-MED-0001";
    public static final String DR_CHAABANE_PNEUMOLOGUE = "CNV-MED-0002";
    public static final String DR_DRIDI_MEDECIN_FAMILLE = "CNV-MED-0003";
    public static final String LABORATOIRE = "CNV-LAB-0001";
    public static final String PHARMACIE = "CNV-PHA-0001";
    public static final String NON_CONVENTIONNE = "CNV-MED-9999";

    private static final SeedData SEED = SeedDataReader.read(SEED_PATH);
    private static final SeedMapper MAPPER = new SeedMapper(SEED);

    private SeedFixture() {
    }

    public static SeedData seed() {
        return SEED;
    }

    public static SeedMapper mapper() {
        return MAPPER;
    }

    public static Referentiel referentiel() {
        return MAPPER.referentiel();
    }

    public static Assure assure(String identifiantUnique) {
        return MAPPER.assures().stream()
                .filter(assure -> assure.identifiantUnique().equals(identifiantUnique))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("no seed insured " + identifiantUnique));
    }
}
