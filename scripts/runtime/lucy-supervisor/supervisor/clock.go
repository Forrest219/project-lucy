package supervisor

import "time"

// Clock abstracts time so the lifecycle state machine can be driven by a
// fake clock in unit tests.
type Clock interface {
	Now() time.Time
	Since(t time.Time) time.Duration
}

type realClock struct{}

func (realClock) Now() time.Time                  { return time.Now() }
func (realClock) Since(t time.Time) time.Duration { return time.Since(t) }

// utcMillis renders the contract timestamp shape used by the legacy bash
// supervisor (e.g. 2026-12-02T01:02:03.000Z).
func utcMillis(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}
