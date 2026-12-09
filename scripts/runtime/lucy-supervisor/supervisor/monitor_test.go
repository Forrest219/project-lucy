package supervisor

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// RSS ladder integration through the supervisor: pause marker lifecycle,
// hysteresis and the scoped 640 MiB replacement.

func setControlRSS(t *testing.T, env *testEnv, rssKB int64) {
	t.Helper()
	pid := env.sup.children[ChildControl].h.PID
	fixtureProc(t, env.procDir, pid, "node", 1, 10, uint64(pid*10), rssKB, "3")
}

func TestRSSPauseAndResume(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	pauseFile := filepath.Join(env.ipcDir, admissionPauseFile)

	setControlRSS(t, env, 600<<10) // 600 MiB: between 576 and 640
	env.step(3 * time.Second)
	if _, err := os.Stat(pauseFile); err != nil {
		t.Fatalf("admission pause marker must exist: %v", err)
	}
	st := stateOf(t, env.sup, ChildControl)
	if st.Budget == nil || !st.Budget.AdmissionPaused {
		t.Fatalf("paused state not recorded: %+v", st.Budget)
	}
	if !hasEvent(env.eventTypes(), EvBudgetPause) {
		t.Fatalf("missing pause event: %v", env.eventTypes())
	}
	for _, sig := range env.procs.signals {
		t.Fatalf("no child may be signalled for a pause: %+v", sig)
	}

	// Hysteresis: 570 MiB is below 576 but above the 544 release point.
	setControlRSS(t, env, 570<<10)
	env.step(3 * time.Second)
	if _, err := os.Stat(pauseFile); err != nil {
		t.Fatalf("hysteresis must keep the pause: %v", err)
	}

	setControlRSS(t, env, 500<<10)
	env.step(3 * time.Second)
	if _, err := os.Stat(pauseFile); !os.IsNotExist(err) {
		t.Fatalf("pause must be released at 500 MiB")
	}
	if !hasEvent(env.eventTypes(), EvBudgetResume) {
		t.Fatalf("missing resume event: %v", env.eventTypes())
	}
}

// pastReplaceGrace moves the fake clock beyond the 90 s startup grace so a
// replacement is permitted (Spec lucy-20261202 §5 v1.1).
func pastReplaceGrace(env *testEnv) {
	env.step(rssReplaceGrace + time.Second)
}

// 640 MiB replaces ONLY the control plane, after 2 consecutive samples.
func TestRSSReplaceScoped(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	pastReplaceGrace(env)

	setControlRSS(t, env, 640<<10)
	env.step(3 * time.Second)
	env.step(3 * time.Second)
	env.advance()

	ktx := stateOf(t, env.sup, ChildKtxDaemon)
	proxy := stateOf(t, env.sup, ChildMCPProxy)
	if ktx.PID != 1000 || proxy.PID != 1001 {
		t.Fatalf("data path identity must be untouched: ktx=%d proxy=%d", ktx.PID, proxy.PID)
	}
	if _, err := os.Stat(filepath.Join(env.ipcDir, admissionPauseFile)); !os.IsNotExist(err) {
		t.Fatal("pause marker must be dropped on replacement")
	}
	if st := stateOf(t, env.sup, ChildControl); st.Generation != 2 {
		t.Fatalf("cp must be at gen 2 after rss replace: %+v", st)
	}
	onlyCpTerm := true
	for _, sig := range env.procs.signals {
		if sig.pgid != 1002 || sig.sig != syscall.SIGTERM {
			onlyCpTerm = false
		}
	}
	if !onlyCpTerm || len(env.procs.signals) != 1 {
		t.Fatalf("only the cp tree may be signalled: %v", env.procs.signals)
	}
	if !hasEvent(env.eventTypes(), EvBudgetReplace) {
		t.Fatalf("missing replace event: %v", env.eventTypes())
	}
	st := stateOf(t, env.sup, ChildControl)
	if st.PID == 1002 || st.Budget == nil || st.Budget.RSSTreeBytes != 0 {
		t.Fatalf("post-replace state: %+v", st)
	}
}

func TestRSSPauseRemainsUntilReplacementExits(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	pastReplaceGrace(env)
	env.procs.termExits = false
	pauseFile := filepath.Join(env.ipcDir, admissionPauseFile)
	setControlRSS(t, env, 650<<10)
	env.step(3 * time.Second)
	env.step(3 * time.Second)
	env.step(3 * time.Second)
	if _, err := os.Stat(pauseFile); err != nil {
		t.Fatalf("stopping control plane must keep the admission pause: %v", err)
	}
	replacements := 0
	for _, event := range env.eventTypes() {
		if event == EvBudgetReplace {
			replacements++
		}
	}
	if replacements != 1 {
		t.Fatalf("expected one RSS replacement per generation, got %d", replacements)
	}
	env.procs.kill(1002, 137, "KILL")
	env.advance()
	if _, err := os.Stat(pauseFile); !os.IsNotExist(err) {
		t.Fatalf("exited control plane must clear the pause: %v", err)
	}
}

// FUP-07: a single transient sample at/above the replace line (a ~1 s helper
// child overlapping the main process) pauses admission but must not replace.
func TestRSSSingleSpikeDoesNotReplace(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	pastReplaceGrace(env)

	setControlRSS(t, env, 655<<10)
	env.step(3 * time.Second) // one sample over the line
	setControlRSS(t, env, 400<<10)
	env.step(3 * time.Second) // spike gone
	env.step(3 * time.Second)

	if hasEvent(env.eventTypes(), EvBudgetReplace) {
		t.Fatalf("single over-line sample must not replace: %v", env.eventTypes())
	}
	if st := stateOf(t, env.sup, ChildControl); st.Generation != 1 {
		t.Fatalf("control plane must stay at gen 1: %+v", st)
	}
	if !hasEvent(env.eventTypes(), EvBudgetPause) {
		t.Fatalf("the spike still pauses admission (single-sample pause): %v", env.eventTypes())
	}

	// A new streak starts from zero: one more over-line sample is still not enough.
	setControlRSS(t, env, 655<<10)
	env.step(3 * time.Second)
	if hasEvent(env.eventTypes(), EvBudgetReplace) {
		t.Fatalf("streak must reset after a below-line sample: %v", env.eventTypes())
	}
}

// Inside the 90 s startup grace an over-line tree only pauses.
func TestRSSReplaceSuppressedInStartupGrace(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	setControlRSS(t, env, 660<<10)
	for i := 0; i < 5; i++ {
		env.step(3 * time.Second) // 15 s total, well inside the grace
	}
	if hasEvent(env.eventTypes(), EvBudgetReplace) {
		t.Fatalf("no replacement inside the startup grace: %v", env.eventTypes())
	}
	if !hasEvent(env.eventTypes(), EvBudgetPause) {
		t.Fatalf("over-line tree must still pause: %v", env.eventTypes())
	}

	env.step(rssReplaceGrace) // leave the grace window, still over the line
	env.step(3 * time.Second)
	if !hasEvent(env.eventTypes(), EvBudgetReplace) {
		t.Fatalf("sustained over-line tree after the grace must replace: %v", env.eventTypes())
	}
}

// FUP-07: pause and replace events carry a bounded per-process breakdown.
func TestRSSEventsCarryProcBreakdown(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()
	pastReplaceGrace(env)

	pid := env.sup.children[ChildControl].h.PID
	fixtureProc(t, env.procDir, 2000, "node", pid, 10, 20000, 90<<10, "3")
	setControlRSS(t, env, 520<<10) // 520 + 90 MiB child = 610 MiB: pause only
	env.step(3 * time.Second)

	var detail map[string]any
	for _, ev := range env.events {
		if ev.Type == EvBudgetPause {
			detail = ev.Detail
		}
	}
	if detail == nil {
		t.Fatalf("missing pause event: %v", env.eventTypes())
	}
	list, ok := detail["procBreakdown"].([]procRSS)
	if !ok || len(list) != 2 {
		t.Fatalf("procBreakdown must list both processes: %#v", detail["procBreakdown"])
	}
	if list[0].RSSBytes < list[1].RSSBytes || list[0].PID != pid || list[1].PID != 2000 {
		t.Fatalf("breakdown must be sorted by RSS desc: %+v", list)
	}
}

func TestProcBreakdownIsBounded(t *testing.T) {
	var procs []procRSS
	for i := 0; i < 40; i++ {
		procs = append(procs, procRSS{PID: i, RSSBytes: int64(100 - i)})
	}
	if got := len(procBreakdown(procs)); got != maxProcBreakdown {
		t.Fatalf("breakdown must be capped at %d, got %d", maxProcBreakdown, got)
	}
}
