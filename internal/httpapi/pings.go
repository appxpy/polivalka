package httpapi

import (
	"sync"

	"github.com/appxpy/polivalka/internal/api"
)

// Keep the peak per second even during the 200 ms fast polling mode.
// A sliding minute can intersect 61 wall-clock seconds.
type pingWindow struct {
	mu      sync.Mutex
	samples []api.PingSample
}

func (w *pingWindow) record(at int64, ms int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if n := len(w.samples); n > 0 {
		last := &w.samples[n-1]
		if at < last.At {
			w.samples = nil // server clock moved backwards
		} else if at/1000 == last.At/1000 {
			if ms >= last.Ms {
				*last = api.PingSample{At: at, Ms: ms}
			}
			return
		}
	}
	if len(w.samples) == 61 {
		w.samples = w.samples[1:]
	}
	w.samples = append(w.samples, api.PingSample{At: at, Ms: ms})
}

func (w *pingWindow) recent(now int64) []api.PingSample {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := make([]api.PingSample, 0, len(w.samples))
	for _, p := range w.samples {
		if p.At > now-60_000 && p.At <= now {
			out = append(out, p)
		}
	}
	return out
}
