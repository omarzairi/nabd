// Package e2e holds the tests that need a real Temporal server (build tag `integration`):
//
//	go test -tags integration ./internal/e2e/...
//
// They are excluded from the default `go test ./...` run.
package e2e
