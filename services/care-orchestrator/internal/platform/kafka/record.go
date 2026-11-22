// Package kafka holds the Kafka plumbing shared by the event publisher and the consumers: a
// transport-neutral record, the producer port and the franz-go adapters. Business logic never
// imports the Kafka client: it depends on the small interfaces declared here.
package kafka

import "context"

// Record is a Kafka message: CloudEvents attributes travel in Headers (binary mode), Value is the
// payload only.
type Record struct {
	Topic   string
	Key     []byte
	Value   []byte
	Headers map[string]string
}

// Producer publishes one record and returns once the broker acknowledged it.
type Producer interface {
	Produce(ctx context.Context, record Record) error
}
