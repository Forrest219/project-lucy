package supervisor

// SC-08 supervisor unit coverage: three-child bring-up, scoped single
// replacement, backoff ladder, rolling circuit breaker and the recovery
// deadline bookkeeping — all against the deterministic harness.

import (
	"strings"
	"testing"
	"time"
)

func stateOf(t *testing.T, s *Supervisor, name string) ChildState {
	t.Helper()
	st, ok := s.ChildStateSnapshot(name)
	if !ok {
		t.Fatalf("no state for %s", name)
	}
	return st
}

// Three children spawn in contract order; the control-plane argv is wrapped
// by the launcher with the heap flag verified present.
func TestThreeChildBringUp(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()

	if got := len(env.procs.argv); got != 3 {
		t.Fatalf("spawn count = %d", got)
	}
	if env.procs.argv[0][0] != "ktx" {
		t.Fatalf("ktx-daemon must spawn first: %v", env.procs.argv[0])
	}
	if env.procs.argv[1][0] != "node" {
		t.Fatalf("proxy argv = %v", env.procs.argv[1])
	}
	cpArgv := env.procs.argv[2]
	joined := strings.Join(cpArgv, " ")
	if cpArgv[0] != "/fake/lucy-supervisor" || cpArgv[1] != "launch" {
		t.Fatalf("control plane must spawn via budget launcher: %s", joined)
	}
	if !strings.Contains(joined, "--cpu 3") {
		t.Fatalf("affinity cpu 3 expected: %s", joined)
	}
	if !strings.Contains(joined, "--nice 10") {
		t.Fatalf("nice 10 expected: %s", joined)
	}
	if !strings.Contains(joined, "--max-old-space-size=384") {
		t.Fatalf("V8 old-gen 384 MiB must be injected: %s", joined)
	}
	if idx := strings.Index(joined, "--max-old-space-size=384"); idx > strings.Index(joined, "server/index.ts") {
		t.Fatalf("heap flag must precede script: %s", joined)
	}
	for _, name := range NamedChildren {
		st := stateOf(t, env.sup, name)
		if st.Generation != 1 || st.Phase != PhaseStarting {
			t.Fatalf("%s state gen=%d phase=%s", name, st.Generation, st.Phase)
		}
	}

	env.markAllReady()
	st := stateOf(t, env.sup, ChildControl)
	if st.Budget == nil || !st.Budget.Verified || st.Budget.CPU != 3 || st.Budget.Nice != 10 {
		t.Fatalf("budget evidence = %+v", st.Budget)
	}
	if !hasEvent(env.eventTypes(), EvBudgetVerify) {
		t.Fatalf("missing budget_verify event: %v", env.eventTypes())
	}
}

// A wrapper-script control plane (argv[0] is not node) never receives the
// injected flag, so the budget must also reach it through the environment.
func TestControlPlaneReceivesV8BudgetEnv(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	if !hasEnv(env.procs.envs[2], EnvV8OldSpaceMiB+"=384") {
		t.Fatalf("control plane env lacks %s=384", EnvV8OldSpaceMiB)
	}
	for _, i := range []int{0, 1} {
		if hasEnv(env.procs.envs[i], EnvV8OldSpaceMiB+"=384") {
			t.Fatalf("child %d has no budget and must not receive the heap env", i)
		}
	}
}

func hasEnv(env []string, kv string) bool {
	for _, e := range env {
		if e == kv {
			return true
		}
	}
	return false
}

// Budget verification failure blocks admission and recycles the attempt.
func TestBudgetVerifyGate(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	// Control plane reports no affinity restriction and nice 0: violation.
	fixtureProc(t, env.procDir, 1002, "node", 1, 0, 10020, 100<<10, "0-3")
	env.advance()
	if st := stateOf(t, env.sup, ChildControl); st.Phase == PhaseReady {
		t.Fatal("unverified budget must not be admitted ready")
	}
	env.clock.Add(3 * time.Second)
	env.advance()
	if st := stateOf(t, env.sup, ChildControl); st.Phase != PhaseBackoff && st.Phase != PhaseStopping && st.Phase != PhaseStarting {
		t.Fatalf("verify failure must recycle the attempt, phase=%s", st.Phase)
	}
}

// Scoped replacement: control-plane exit must re-spawn ONLY the control
// plane; proxy and ktx keep pid + generation.
func TestScopedControlPlaneReplacement(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	ktxBefore := stateOf(t, env.sup, ChildKtxDaemon)
	proxyBefore := stateOf(t, env.sup, ChildMCPProxy)

	env.procs.queue = append(env.procs.queue, exitEvent{PID: 1002, Code: -1, Signal: "KILL"})
	env.advance()
	if st := stateOf(t, env.sup, ChildControl); st.Phase != PhaseBackoff {
		t.Fatalf("phase after exit = %s", st.Phase)
	}
	env.step(1500 * time.Millisecond) // pass the 1s first backoff step
	env.step(0)
	// pid 1003 is the replacement (fixture it for budget verify).
	fixtureProc(t, env.procDir, 1003, "node", 1, 10, 10030, 100<<10, "3")
	env.advance()

	ktxAfter := stateOf(t, env.sup, ChildKtxDaemon)
	proxyAfter := stateOf(t, env.sup, ChildMCPProxy)
	if ktxAfter.PID != ktxBefore.PID || ktxAfter.Generation != ktxBefore.Generation {
		t.Fatalf("ktx identity changed: %+v vs %+v", ktxBefore, ktxAfter)
	}
	if proxyAfter.PID != proxyBefore.PID || proxyAfter.Generation != proxyBefore.Generation {
		t.Fatalf("proxy identity changed: %+v vs %+v", proxyBefore, proxyAfter)
	}
	cpAfter := stateOf(t, env.sup, ChildControl)
	if cpAfter.PID == 1002 || cpAfter.Generation != 2 {
		t.Fatalf("control plane not replaced cleanly: %+v", cpAfter)
	}
}

// Identity lifecycle: a recycled numeric pid never counts as the same
// child under the recorded starttime token.
func TestPIDRecycleIdentity(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	h := env.sup.children[ChildControl].h
	env.procs.recycle(h.PID)
	if env.procs.Alive(h) {
		t.Fatal("recycled pid must NOT be alive under the old identity")
	}
}
