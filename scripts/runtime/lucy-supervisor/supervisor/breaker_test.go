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

// A successful readiness probe consumes part of recovery too; recording the
// tick's entry time would hide a breach inside the probe itself.
func TestRecoveryDeadlineIncludesSuccessfulProbeLatency(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildMCPProxy).Restart.RecoveryDeadlineMs = 1500
	})
	env.initSpawns()
	env.markAllReady()
	env.procs.kill(1001, 137, "KILL")
	env.advance()
	env.step(time.Second)
	rt := env.sup.children[ChildMCPProxy]
	env.sup.deps.probe = func(_ ProbeConfig, _ time.Duration) error {
		env.clock.Add(time.Second)
		return nil
	}
	env.sup.advanceStarting(rt, env.clock.Now())
	st := stateOf(t, env.sup, ChildMCPProxy)
	if st.Phase != PhaseReady || !st.Recovery.LastBreached || st.Recovery.BreachCount != 1 {
		t.Fatalf("probe latency must count toward recovery: %+v", st)
	}
	if st.ReadyAt != utcMillis(env.clock.Now()) || st.Probe.At != st.ReadyAt {
		t.Fatalf("readiness must record probe completion: ready=%s probe=%s now=%s", st.ReadyAt, st.Probe.At, utcMillis(env.clock.Now()))
	}
}

// An almost-expired startup gives the prober only the remaining budget. A
// late success cannot be used to admit a child after that absolute deadline.
func TestStartupProbeUsesRemainingBudgetAndRejectsLateSuccess(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildMCPProxy).Probe.StartupTimeoutMs = 1000
	})
	env.initSpawns()
	rt := env.sup.children[ChildMCPProxy]
	env.clock.Add(900 * time.Millisecond)
	var budget time.Duration
	env.sup.deps.probe = func(_ ProbeConfig, timeout time.Duration) error {
		budget = timeout
		env.clock.Add(101 * time.Millisecond)
		return nil
	}
	env.sup.advanceStarting(rt, env.clock.Now())
	if budget != 100*time.Millisecond {
		t.Fatalf("probe budget = %s, want remaining 100ms", budget)
	}
	st := stateOf(t, env.sup, ChildMCPProxy)
	if st.Phase == PhaseReady || st.ReadyAt != "" || rt.stopReason != "startup-timeout" {
		t.Fatalf("late readiness must time out, state=%+v stop=%s", st, rt.stopReason)
	}
	if rt.stopAskedAt != env.clock.Now() {
		t.Fatalf("stop starts at completed probe: got=%s now=%s", rt.stopAskedAt, env.clock.Now())
	}
}

func TestZeroStartupBudgetPreservesSuccessfulProbeNone(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildMCPProxy).Probe.Kind = ProbeNone
		cfg.Child(ChildMCPProxy).Probe.StartupTimeoutMs = 0
	})
	env.initSpawns()
	rt := env.sup.children[ChildMCPProxy]
	env.sup.advanceStarting(rt, env.clock.Now())
	if rt.st.Phase != PhaseReady {
		t.Fatalf("a valid no-probe child must retain immediate readiness: %s", rt.st.Phase)
	}
}

func TestStartupProbeBudgetAccountsForPostVerificationWork(t *testing.T) {
	for _, elapsed := range []time.Duration{900 * time.Millisecond, 1001 * time.Millisecond} {
		t.Run(elapsed.String(), func(t *testing.T) {
			env := newTestEnv(t, func(cfg *Config) {
				cfg.Child(ChildControl).Probe.StartupTimeoutMs = 1000
			})
			env.initSpawns()
			fixtureProc(t, env.procDir, 1002, "node", 1, 10, 10020, 100<<10, "3")
			event := env.sup.event
			env.sup.event = func(ev Event) {
				event(ev)
				if ev.Type == EvBudgetVerify && ev.Child == ChildControl {
					// Event / durable state work completes after verification's
					// timestamp, before the first readiness probe can start.
					env.clock.Add(elapsed)
				}
			}
			calls := 0
			var budget time.Duration
			env.sup.deps.probe = func(_ ProbeConfig, timeout time.Duration) error {
				calls++
				budget = timeout
				return nil
			}
			rt := env.sup.children[ChildControl]
			env.sup.advanceStarting(rt, env.clock.Now())
			if elapsed < time.Second {
				if calls != 1 || budget != time.Second-elapsed || rt.st.Phase != PhaseReady {
					t.Fatalf("post-verification time was not deducted: calls=%d timeout=%s phase=%s", calls, budget, rt.st.Phase)
				}
			} else if calls != 0 || rt.stopReason != "startup-timeout" {
				t.Fatalf("expired startup must not probe: calls=%d stop=%s", calls, rt.stopReason)
			}
		})
	}
}

// Probes for the three children are synchronous. Each child's next probe
// starts after earlier probes; their timestamps must not reuse one tick time.
func TestProbeTimingIncludesEarlierChildrenInSameTick(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	env.clock.Add(2 * time.Second)
	started := env.clock.Now()
	env.sup.deps.probe = func(_ ProbeConfig, _ time.Duration) error {
		env.clock.Add(500 * time.Millisecond)
		return nil
	}
	env.advance()
	for i, name := range NamedChildren {
		wantStart := started.Add(time.Duration(i) * 500 * time.Millisecond)
		wantEnd := wantStart.Add(500 * time.Millisecond)
		rt := env.sup.children[name]
		if rt.lastProbeAt != wantStart || rt.st.Probe.At != utcMillis(wantEnd) || rt.st.Probe.LatencyMs != 500 {
			t.Fatalf("%s probe timing: start=%s state=%+v, want %s -> %s", name, rt.lastProbeAt, rt.st.Probe, wantStart, wantEnd)
		}
	}
}

// TERM escalation starts when the failed probe completes, not at the stale
// tick timestamp before the probe spent its timeout budget.
func TestProbeReplacementStartsStopBudgetAtCompletion(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildControl).Probe.FailureLimit = 1
	})
	env.initSpawns()
	env.markAllReady()
	env.procs.termExits = false
	env.clock.Add(2 * time.Second)
	env.sup.deps.probe = func(_ ProbeConfig, _ time.Duration) error {
		env.clock.Add(900 * time.Millisecond)
		return errProbe
	}
	rt := env.sup.children[ChildControl]
	env.sup.advanceReady(rt, env.clock.Now())
	if rt.st.Phase != PhaseReplacing || rt.stopAskedAt != env.clock.Now() {
		t.Fatalf("stop budget must start after the probe, phase=%s asked=%s now=%s", rt.st.Phase, rt.stopAskedAt, env.clock.Now())
	}
}

func TestSuccessfulProbePersistsClearedFailureState(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	env.probe.push("127.0.0.1:7879", errProbe)
	env.step(time.Second)
	failed, err := loadChildState(env.sup.cfg.StateDir, ChildMCPProxy)
	if err != nil || failed.Probe.ConsecutiveFailures != 1 || failed.Probe.OK {
		t.Fatalf("missing persisted failed probe: state=%+v err=%v", failed, err)
	}
	env.step(time.Second)
	recovered, err := loadChildState(env.sup.cfg.StateDir, ChildMCPProxy)
	if err != nil || recovered.Probe.ConsecutiveFailures != 0 || !recovered.Probe.OK {
		t.Fatalf("successful probe must persist recovery: state=%+v err=%v", recovered, err)
	}
}

func TestFailedStartupAttemptReapsThenRecoversWithOneFailureCharge(t *testing.T) {
	for _, kind := range []string{"startup-timeout", "budget-verify-failed"} {
		t.Run(kind, func(t *testing.T) {
			name := ChildMCPProxy
			if kind == "budget-verify-failed" {
				name = ChildControl
			}
			env := newTestEnv(t, func(cfg *Config) {
				cfg.Child(ChildMCPProxy).Probe.StartupTimeoutMs = 1000
			})
			env.initSpawns()
			rt := env.sup.children[name]
			oldPID := rt.h.PID
			if name == ChildControl {
				// No matching CPU/nice fixture: launch verification fails.
				env.clock.Add(2500 * time.Millisecond)
			} else {
				env.clock.Add(time.Second)
			}
			env.sup.advanceStarting(rt, env.clock.Now())
			if rt.st.Phase != PhaseStopping || rt.stopReason != kind {
				t.Fatalf("expected startup failure stop, state=%+v reason=%s", rt.st, rt.stopReason)
			}
			detected := rt.recoveryOutstanding
			if detected.IsZero() {
				t.Fatal("recovery must begin at failure detection, before TERM")
			}
			env.advance() // reap the intentional failure termination
			if rt.st.Phase != PhaseBackoff || len(rt.st.Restarts) != 1 || len(rt.st.Circuit.FailureTimes) != 1 {
				t.Fatalf("one failed attempt must back off and count once: %+v", rt.st)
			}
			env.step(time.Second)
			if rt.h.PID == oldPID || rt.st.Generation != 2 || rt.st.Phase != PhaseStarting {
				t.Fatalf("failed child did not restart after backoff: %+v", rt.st)
			}
			if name == ChildControl {
				fixtureProc(t, env.procDir, rt.h.PID, "node", 1, 10, uint64(rt.h.PID*10), 100<<10, "3")
			}
			env.advance()
			if rt.st.Phase != PhaseReady || !rt.recoveryOutstanding.IsZero() || rt.st.Recovery.LastDetectedAt != utcMillis(detected) {
				t.Fatalf("startup failure did not complete automatic recovery: %+v", rt.st)
			}
			if len(rt.st.Restarts) != 1 {
				t.Fatalf("reaped failure was charged twice: %+v", rt.st.Restarts)
			}
		})
	}
}

func TestRepeatedStartupFailuresStayCircuitOpenAfterReap(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildMCPProxy).Probe.StartupTimeoutMs = 1000
		cfg.Child(ChildMCPProxy).Restart.CircuitFailureLimit = 2
	})
	env.initSpawns()
	rt := env.sup.children[ChildMCPProxy]
	for i := 0; i < 2; i++ {
		env.clock.Add(time.Second)
		env.sup.advanceStarting(rt, env.clock.Now())
		env.advance()
		if i == 0 {
			env.step(time.Second)
		}
	}
	if rt.st.Phase != PhaseCircuitOpen || !rt.st.Circuit.Open || len(rt.st.Circuit.FailureTimes) != 2 || len(rt.st.Restarts) != 2 {
		t.Fatalf("startup failure circuit must survive reap without double counting: %+v", rt.st)
	}
	spawns := len(env.procs.argv)
	env.step(10 * time.Second)
	if rt.st.Phase != PhaseCircuitOpen || len(env.procs.argv) != spawns {
		t.Fatalf("open circuit must not restart the failed child: %+v", rt.st)
	}
}

func TestFailedStartupExitDuringDrainDoesNotRestart(t *testing.T) {
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildMCPProxy).Probe.StartupTimeoutMs = 1000
	})
	env.initSpawns()
	rt := env.sup.children[ChildMCPProxy]
	env.clock.Add(time.Second)
	env.sup.advanceStarting(rt, env.clock.Now())
	env.sup.drain.active = true
	exits := env.procs.Reap()
	for _, exit := range exits {
		env.sup.handleExit(exit, env.clock.Now())
	}
	if rt.st.Phase != PhaseStopped || rt.h.PID != 0 || len(rt.st.Restarts) != 1 {
		t.Fatalf("drain must keep the failed child stopped without another failure charge: %+v", rt.st)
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
