package supervisor

import (
	"errors"
	"testing"
	"time"
)

var errProbe = errors.New("probe failed")

// Successive ktx-daemon exits wait 1s, 2s, 4s before respawn.
func TestBackoffLadder(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	expectGaps := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second}
	for i, gap := range expectGaps {
		env.procs.kill(stateOf(t, env.sup, ChildKtxDaemon).PID, 137, "KILL")
		env.advance()
		if st := stateOf(t, env.sup, ChildKtxDaemon); st.Phase != PhaseBackoff {
			t.Fatalf("iteration %d: phase=%s", i, st.Phase)
		}
		if got := stateOf(t, env.sup, ChildKtxDaemon).NextStartAt; got == "" {
			t.Fatalf("iteration %d: nextStartAt missing", i)
		}
		env.step(gap - time.Millisecond)
		if n := len(env.procs.argv); n != 3+i {
			t.Fatalf("respawn before backoff elapsed (iter %d)", i)
		}
		env.step(time.Millisecond)
		if n := len(env.procs.argv); n != 4+i {
			t.Fatalf("no respawn after backoff (iter %d)", i)
		}
	}
}

// Five failures inside the rolling 30-minute window open the circuit and
// persist it; a half-open trial follows window slide; clean ready closes.
func TestRollingCircuitBreaker(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	for i := 0; i < 5; i++ {
		env.procs.kill(stateOf(t, env.sup, ChildKtxDaemon).PID, 137, "KILL")
		env.advance()
		env.step(20 * time.Second) // clear max backoff
	}
	st := stateOf(t, env.sup, ChildKtxDaemon)
	if !st.Circuit.Open || st.Phase != PhaseCircuitOpen {
		t.Fatalf("circuit must open at 5 failures: %+v", st.Circuit)
	}
	if !hasEvent(env.eventTypes(), EvCircuitOpen) {
		t.Fatalf("missing circuit_open event: %v", env.eventTypes())
	}
	// Persisted to disk: a fresh load must see the breaker.
	disk, err := loadChildState(env.sup.cfg.StateDir, ChildKtxDaemon)
	if err != nil {
		t.Fatal(err)
	}
	if !disk.Circuit.Open {
		t.Fatal("circuit state not persisted")
	}

	// Circuit holds while the window is still fresh.
	before := len(env.procs.argv)
	env.step(time.Minute)
	if len(env.procs.argv) != before {
		t.Fatal("circuit-open must not respawn inside the window")
	}

	// Window slides (31 min): a half-open trial runs.
	env.step(31 * time.Minute)
	if len(env.procs.argv) != before+1 {
		t.Fatal("half-open trial must respawn the child")
	}
	env.advance()
	if st := stateOf(t, env.sup, ChildKtxDaemon); st.Phase != PhaseReady {
		t.Fatalf("half-open trial did not get ready: %s", st.Phase)
	}
	if st := stateOf(t, env.sup, ChildKtxDaemon); st.Circuit.Open || len(st.Circuit.FailureTimes) != 0 {
		t.Fatalf("circuit must close after clean ready: %+v", st.Circuit)
	}
}

// REQ-0171 D171-04: a breaker persisted by an earlier supervisor process must
// not strand the child across a restart. Exactly one boot trial is granted, and
// a failure during that trial re-opens the circuit at once.
func TestPersistedCircuitGrantsOneBootTrial(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	for i := 0; i < 5; i++ {
		env.procs.kill(stateOf(t, env.sup, ChildKtxDaemon).PID, 137, "KILL")
		env.advance()
		env.step(20 * time.Second)
	}
	if !stateOf(t, env.sup, ChildKtxDaemon).Circuit.Open {
		t.Fatal("precondition: circuit must be open before the restart")
	}

	// Restart the supervisor process on the same state directory.
	restarted := newWithDeps(env.sup.cfg, deps{
		clock:         env.clock,
		procs:         env.procs,
		pr:            newProcReader(env.procDir),
		probe:         env.probe.run,
		procRoot:      env.procDir,
		selfPath:      "/fake/lucy-supervisor",
		allowNonLinux: true,
	})
	restarted.ipcRuntimeDir = env.sup.ipcRuntimeDir
	restarted.event = func(ev Event) { env.events = append(env.events, ev) }
	restarted.logf = func(string, ...any) {}
	env.sup = restarted
	if err := restarted.Init(env.clock.Now()); err != nil {
		t.Fatalf("restart init: %v", err)
	}

	st := stateOf(t, restarted, ChildKtxDaemon)
	if st.Phase == PhaseCircuitOpen {
		t.Fatalf("persisted circuit stranded the child after restart: phase=%s", st.Phase)
	}
	if !hasEvent(env.eventTypes(), EvCircuitHalfOpen) {
		t.Fatalf("missing boot half-open event: %v", env.eventTypes())
	}

	// The boot trial fails again: the circuit must re-open without waiting for a window.
	env.procs.kill(st.PID, 137, "KILL")
	env.advance()
	if st := stateOf(t, restarted, ChildKtxDaemon); !st.Circuit.Open {
		t.Fatalf("failed boot trial must re-open the circuit: %+v", st.Circuit)
	}
}

// A proxy restart exceeding the 15s recovery deadline records a breach as
// evidence while recovery still proceeds.
func TestRecoveryDeadlineBreach(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	env.procs.kill(1001, 137, "KILL")
	env.advance()
	env.step(time.Second) // first backoff -> spawn pid 1003
	// 25 failed probes; ready at t0+27s: past the 15s deadline, within the
	// 30s startup budget.
	for i := 0; i < 25; i++ {
		env.probe.push("127.0.0.1:7879", errProbe)
	}
	for i := 0; i < 30; i++ {
		env.step(time.Second)
	}
	st := stateOf(t, env.sup, ChildMCPProxy)
	if !st.Recovery.LastBreached || st.Recovery.BreachCount != 1 {
		t.Fatalf("recovery breach not recorded: %+v", st.Recovery)
	}
	if !hasEvent(env.eventTypes(), EvRecoveryBreached) {
		t.Fatalf("missing recovery event: %v", env.eventTypes())
	}
	if st.Phase == PhaseCircuitOpen {
		t.Fatalf("breach is evidence only; circuit must stay closed")
	}
}

// Probe stall replaces ONLY the control plane.
func TestProbeStallReplacement(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	for i := 0; i < 12; i++ {
		env.probe.push("http://127.0.0.1:5174/api/health", errProbe)
	}
	for i := 0; i < 11; i++ {
		env.step(2 * time.Second)
	}
	st := stateOf(t, env.sup, ChildControl)
	if st.Generation != 2 {
		t.Fatalf("stall replacement expected gen 2, got %+v", st)
	}
	for _, sig := range env.procs.signals {
		if sig.pgid == 1000 || sig.pgid == 1001 {
			t.Fatalf("data path signalled during cp replacement: %+v", sig)
		}
	}
	if !hasEvent(env.eventTypes(), EvReplace) {
		t.Fatalf("missing replace event: %v", env.eventTypes())
	}
}

// RWD-FUP-05: an intentional drain stop must not feed the circuit even if the
// phase bookkeeping raced the exit (stopReason is still "drain").
func TestDrainExitDoesNotFeedCircuit(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	for i := 0; i < 4; i++ {
		pid := stateOf(t, env.sup, ChildMCPProxy).PID
		rt := env.sup.children[ChildMCPProxy]
		rt.stopReason = "drain"
		env.procs.kill(pid, 0, "")
		env.advance()
		env.step(20 * time.Second)
		if stateOf(t, env.sup, ChildMCPProxy).Circuit.Open {
			t.Fatalf("drain exits must not open the circuit after %d drains", i+1)
		}
	}
}
