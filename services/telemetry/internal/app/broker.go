package app

import (
	"sync"
)

// SlowPolicy tells a Broker what to do when a subscriber's buffer is full.
type SlowPolicy int

const (
	// DropOnFull drops the message for that subscriber (live views such as WatchVitals tolerate gaps).
	DropOnFull SlowPolicy = iota
	// CloseOnFull disconnects the subscriber (alert streams must not silently lose an alert: the client
	// re-subscribes and catches up with ListAlerts).
	CloseOnFull
)

// Broker is an in-process Publish-Subscribe Channel [EIP] feeding the server-streaming RPCs. Publish never blocks
// the ingestion path.
type Broker[T any] struct {
	mu     sync.Mutex
	subs   map[*Subscription[T]]struct{}
	policy SlowPolicy
	buffer int
}

// Subscription is one subscriber of a Broker.
type Subscription[T any] struct {
	broker *Broker[T]
	filter func(T) bool
	ch     chan T
	once   sync.Once
	lagged bool
}

// NewBroker returns a broker whose subscribers buffer up to `buffer` messages.
func NewBroker[T any](policy SlowPolicy, buffer int) *Broker[T] {
	return &Broker[T]{subs: make(map[*Subscription[T]]struct{}), policy: policy, buffer: buffer}
}

// Subscribe registers a subscriber receiving the messages accepted by filter (nil = all).
func (b *Broker[T]) Subscribe(filter func(T) bool) *Subscription[T] {
	s := &Subscription[T]{broker: b, filter: filter, ch: make(chan T, b.buffer)}
	b.mu.Lock()
	b.subs[s] = struct{}{}
	b.mu.Unlock()
	return s
}

// Publish delivers msg to every matching subscriber without blocking.
func (b *Broker[T]) Publish(msg T) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for s := range b.subs {
		if s.filter != nil && !s.filter(msg) {
			continue
		}
		select {
		case s.ch <- msg:
		default:
			if b.policy == CloseOnFull {
				s.lagged = true
				delete(b.subs, s)
				s.closeChannel()
			}
		}
	}
}

// Subscribers returns the number of active subscribers.
func (b *Broker[T]) Subscribers() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.subs)
}

// C returns the channel of messages; it is closed when the subscription ends.
func (s *Subscription[T]) C() <-chan T { return s.ch }

// Lagged reports whether the subscription was closed because the subscriber was too slow.
func (s *Subscription[T]) Lagged() bool {
	s.broker.mu.Lock()
	defer s.broker.mu.Unlock()
	return s.lagged
}

// Close unsubscribes; it is idempotent.
func (s *Subscription[T]) Close() {
	s.broker.mu.Lock()
	delete(s.broker.subs, s)
	s.broker.mu.Unlock()
	s.closeChannel()
}

func (s *Subscription[T]) closeChannel() { s.once.Do(func() { close(s.ch) }) }
