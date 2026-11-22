package tn.nabd.cnam.adapter.persistence.seed;

import java.nio.file.Files;
import java.nio.file.Path;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.dataformat.yaml.YAMLMapper;

/** Reads {@code contracts/seed/seed-data.yaml} (path from {@code SEED_DATA_PATH}) into {@link SeedData}. */
public final class SeedDataReader {

    private static final YAMLMapper MAPPER = YAMLMapper.builder()
            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .build();

    private SeedDataReader() {
    }

    public static SeedData read(Path path) {
        if (!Files.isRegularFile(path)) {
            throw new IllegalStateException("Seed file not found: " + path.toAbsolutePath()
                    + " (set SEED_DATA_PATH to contracts/seed/seed-data.yaml)");
        }
        SeedData seed = MAPPER.readValue(path.toFile(), SeedData.class);
        if (seed.cnam() == null || seed.cnam().referenceTables() == null) {
            throw new IllegalStateException("Seed file has no cnam.referenceTables section: " + path);
        }
        return seed;
    }
}
