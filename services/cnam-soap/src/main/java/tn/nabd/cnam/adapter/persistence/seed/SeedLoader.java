package tn.nabd.cnam.adapter.persistence.seed;

import java.nio.file.Path;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tn.nabd.cnam.adapter.persistence.JdbcReferentielRepository;

/**
 * Loads {@code contracts/seed/seed-data.yaml} (path {@code SEED_DATA_PATH}) into the database at start-up, in one
 * transaction, before the readiness probe reports UP. A malformed or missing seed stops the service (fail fast).
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class SeedLoader implements ApplicationRunner {

    private static final Logger LOG = LoggerFactory.getLogger(SeedLoader.class);

    private final JdbcSeedStore store;
    private final JdbcReferentielRepository referentiels;
    private final TransactionTemplate transaction;
    private final Path seedPath;

    public SeedLoader(JdbcSeedStore store, JdbcReferentielRepository referentiels, TransactionTemplate transaction,
                      @Value("${cnam.seed.path}") String seedPath) {
        this.store = store;
        this.referentiels = referentiels;
        this.transaction = transaction;
        // A plain file-system path (not a Spring resource: "../../contracts" must not be resolved against the web root).
        this.seedPath = Path.of(seedPath);
    }

    @Override
    public void run(ApplicationArguments arguments) {
        charger();
    }

    public JdbcSeedStore.Bilan charger() {
        SeedData seed = SeedDataReader.read(seedPath);
        SeedMapper mapper = new SeedMapper(seed);
        JdbcSeedStore.Bilan bilan = transaction.execute(status -> store.enregistrer(seed, mapper));
        referentiels.invalider();
        LOG.info("Seed loaded from {}: {} providers, {} medicines, {} insured, {} patient records, {} historical sheets",
                seedPath, bilan.prestataires(), bilan.medicaments(), bilan.assures(), bilan.dossiers(), bilan.bulletins());
        return bilan;
    }
}
