//go:build integration

// Integration test of the PostgreSQL adapter (container phase): DATABASE_URL must point to an empty telemetry
// database, e.g. postgres://telemetry:<password>@localhost:5432/telemetry?sslmode=disable.
package store_test

import (
	"context"
	"os"
	"testing"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/store"
	"github.com/nabd/platform/services/telemetry/internal/store/storetest"
)

func TestPostgresStoreContract(t *testing.T) {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Fatal("DATABASE_URL is required for the integration tests")
	}
	ctx := context.Background()
	pg, err := store.OpenPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pg.Close)
	for range 2 { // migrations are idempotent
		if err := pg.Migrate(ctx); err != nil {
			t.Fatal(err)
		}
	}
	storetest.Run(t, func(t *testing.T) app.Store {
		if err := store.TruncateForTests(ctx, pg); err != nil {
			t.Fatal(err)
		}
		return pg
	})
}
