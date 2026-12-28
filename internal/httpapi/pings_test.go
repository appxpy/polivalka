package httpapi

import "testing"

func TestPingWindow(t *testing.T) {
	var w pingWindow
	for i := int64(0); i < 101; i++ {
		w.record(i*1000+600, 19)
		w.record(i*1000+700, 130)
		w.record(i*1000+800, 20)
	}
	got := w.recent(100850)
	if len(got) != 60 || got[0].At != 41700 || got[59].Ms != 130 {
		t.Fatalf("wrong window/peak: %v", got)
	}
	w.record(100900, 250)
	if got[59].Ms != 130 || w.recent(100900)[59].Ms != 250 {
		t.Fatal("history must be copied for concurrent responses")
	}
	if len(w.recent(160900)) != 0 {
		t.Fatal("stale ping survived a minute offline")
	}
}
