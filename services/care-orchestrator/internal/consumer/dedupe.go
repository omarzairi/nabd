package consumer

import "sync"

// recentIDs remembers the last N processed CloudEvents ids (FIFO eviction). It absorbs the
// redeliveries of an at-least-once broker cheaply; it is a cache, not the guarantee — the durable
// "exactly one workflow per alert" guarantee is the Temporal workflow id.
type recentIDs struct {
	mu       sync.Mutex
	capacity int
	order    []string
	next     int
	set      map[string]struct{}
}

func newRecentIDs(capacity int) *recentIDs {
	return &recentIDs{capacity: capacity, order: make([]string, 0, capacity), set: make(map[string]struct{}, capacity)}
}

func (r *recentIDs) contains(id string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.set[id]
	return ok
}

func (r *recentIDs) add(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.set[id]; ok {
		return
	}
	if len(r.order) < r.capacity {
		r.order = append(r.order, id)
	} else {
		delete(r.set, r.order[r.next])
		r.order[r.next] = id
		r.next = (r.next + 1) % r.capacity
	}
	r.set[id] = struct{}{}
}
