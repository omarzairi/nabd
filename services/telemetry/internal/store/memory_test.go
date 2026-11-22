package store_test

import (
	"testing"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/store"
	"github.com/nabd/platform/services/telemetry/internal/store/storetest"
)

func TestMemoryStoreContract(t *testing.T) {
	storetest.Run(t, func(*testing.T) app.Store { return store.NewMemory() })
}
