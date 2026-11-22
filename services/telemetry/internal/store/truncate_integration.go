//go:build integration

package store

import "context"

// TruncateForTests empties the tables between integration test cases (compiled only with the integration tag).
func TruncateForTests(ctx context.Context, p *Postgres) error {
	_, err := p.pool.Exec(ctx, "TRUNCATE vitals, alerts, outbox")
	return err
}
