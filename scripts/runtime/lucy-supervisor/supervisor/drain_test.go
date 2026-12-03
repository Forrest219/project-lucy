package supervisor

// Drain contract: request file first, planes before ktx, bounded budgets,
// contract files cleaned up at the end.

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestDrainOrderAndCleanup(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	env.sup.RequestShutdown(env.clock.Now(), "test")
	// beginDrain already ran: request file exists, planes got TERM, ktx is
	// still untouched.
	if _, err := os.Stat(filepath.Join(env.ipcDir, drainRequestFile)); err != nil {
		t.Fatalf("drain request file must be published first: %v", err)
	}
	if len(env.procs.signals) != 2 {
		t.Fatalf("expected 2 TERM signals so far, got %v", env.procs.signals)
	}
	seen := map[int]bool{}
	for _, sig := range env.procs.signals {
		if sig.sig != syscall.SIGTERM {
			t.Fatalf("expected TERM, got %v", sig.sig)
		}
		seen[sig.pgid] = true
	}
	if !seen[1001] || !seen[1002] || seen[1000] {
		t.Fatalf("planes must be drained before ktx: %v", env.procs.signals)
	}

	// The two planes exit (fake queued by termExits); ack file appears.
	if err := os.WriteFile(filepath.Join(env.ipcDir, drainAckFile), []byte("draining\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	env.advance() // reaps plane exits; ktx still up
	env.advance() // planes settled -> ktx TERM
	if n := len(env.procs.signals); n != 3 {
		t.Fatalf("ktx must be signalled only after planes settle: %v", env.procs.signals)
	}
	if last := env.procs.signals[2]; last.pgid != 1000 || last.sig != syscall.SIGTERM {
		t.Fatalf("ktx drain order violation: %+v", last)
	}
	env.advance() // reaps ktx exit -> drain completes

	done, code := env.sup.Done()
	if !done || code != 0 {
		t.Fatalf("drain should complete with exit 0: done=%v code=%d", done, code)
	}
	for _, f := range []string{drainRequestFile, drainAckFile, ktxReadyFile, ktxPIDFile, ktxSupervisorPIDFile, reloadCapabilityFile, admissionPauseFile} {
		if _, err := os.Stat(filepath.Join(env.ipcDir, f)); !os.IsNotExist(err) {
			t.Fatalf("%s must be removed after drain", f)
		}
	}
	if !hasEvent(env.eventTypes(), EvDrainComplete) {
		t.Fatalf("missing drain_complete: %v", env.eventTypes())
	}
}

// SIGTERM-ignoring planes are not waited forever: the drain budget
// escalates to SIGKILL.
func TestDrainBudgetEscalation(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Shutdown.DrainBudgetMs = 5000
	})
	env.initSpawns()
	env.markAllReady()
	env.procs.termExits = false

	env.sup.RequestShutdown(env.clock.Now(), "test")
	env.step(6 * time.Second) // past the 5s drain budget
	sawKill := false
	for _, sig := range env.procs.signals {
		if sig.sig == syscall.SIGKILL && (sig.pgid == 1001 || sig.pgid == 1002) {
			sawKill = true
		}
	}
	if !sawKill {
		t.Fatalf("drain budget must escalate to KILL: %v", env.procs.signals)
	}
	// KILL retires them in this fake; settle the rest past the stop budget.
	env.procs.termExits = true
	env.step(11 * time.Second)
	env.advance()
	env.advance()
	env.advance()
	if done, _ := env.sup.Done(); !done {
		t.Fatal("drain must complete even when planes ignore TERM")
	}
}
