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

// 640 MiB replaces ONLY the control plane.
func TestRSSReplaceScoped(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	setControlRSS(t, env, 640<<10)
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
	env.procs.termExits = false
	pauseFile := filepath.Join(env.ipcDir, admissionPauseFile)
	setControlRSS(t, env, 650<<10)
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
