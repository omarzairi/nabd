package app

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// maxBatchSamples is the contract limit of VitalsBatchEvent.samples.
const maxBatchSamples = 500

// Batcher groups each patient's vitals into short-window batches for nabd.telemetry.vitals.v1 (EIP Aggregator,
// completion on time or size). Publication is fire-and-forget: the stream is non-decisional (ai-copilot only).
type Batcher struct {
	mu       sync.Mutex
	pub      Publisher
	newID    IDGenerator
	clock    Clock
	interval time.Duration
	log      *slog.Logger
	pending  map[string]*VitalsBatch
}

// NewBatcher returns a batcher flushing every interval.
func NewBatcher(pub Publisher, newID IDGenerator, clock Clock, interval time.Duration, log *slog.Logger) *Batcher {
	return &Batcher{pub: pub, newID: newID, clock: clock, interval: interval, log: log, pending: make(map[string]*VitalsBatch)}
}

// Add appends a tick of samples and the NEWS2 score computed at its end.
func (b *Batcher) Add(patientID, deviceID string, samples []domain.VitalSample, score domain.News2Score) {
	if len(samples) == 0 {
		return
	}
	var full *VitalsBatch
	b.mu.Lock()
	batch, ok := b.pending[patientID]
	if ok && len(batch.Samples)+len(samples) > maxBatchSamples {
		full = batch
		ok = false
	}
	if !ok {
		batch = &VitalsBatch{BatchID: b.newID(), PatientID: patientID, DeviceID: deviceID, WindowStart: samples[0].EffectiveAt}
		b.pending[patientID] = batch
	}
	for _, s := range samples {
		batch.Samples = append(batch.Samples, s)
		if s.EffectiveAt.Before(batch.WindowStart) {
			batch.WindowStart = s.EffectiveAt
		}
		if s.EffectiveAt.After(batch.WindowEnd) {
			batch.WindowEnd = s.EffectiveAt
		}
	}
	if len(score.Components) > 0 {
		sc := score
		batch.News2 = &sc
	}
	b.mu.Unlock()
	if full != nil {
		b.pub.PublishVitalsBatch(context.Background(), *full)
	}
}

// Flush publishes every pending batch.
func (b *Batcher) Flush(ctx context.Context) {
	b.mu.Lock()
	batches := b.pending
	b.pending = make(map[string]*VitalsBatch)
	b.mu.Unlock()
	for _, batch := range batches {
		b.pub.PublishVitalsBatch(ctx, *batch)
	}
}

// Run flushes periodically until ctx is cancelled, then flushes one last time.
func (b *Batcher) Run(ctx context.Context) {
	t := time.NewTicker(b.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			b.Flush(context.WithoutCancel(ctx))
			return
		case <-t.C:
			b.Flush(ctx)
		}
	}
}
