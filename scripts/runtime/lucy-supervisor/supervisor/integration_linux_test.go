//go:build linux

package supervisor

// Real fork/exec smoke test, enabled only inside the Linux Docker test
// stage: LUCY_SUPERVISOR_INTEGRATION=1.

import (
	"os"
	"syscall"
	"testing"
	"time"
)

func TestIntegrationSpawnSignalReap(t *testing.T) {
	if os.Getenv("LUCY_SUPERVISOR_INTEGRATION") != "1" {
		t.Skip("set LUCY_SUPERVISOR_INTEGRATION=1 inside the Linux test image")
	}
	table := newOSProcessTable("")
	h, err := table.Spawn(spawnSpec{argv: []string{"sleep", "30"}})
	if err != nil {
		t.Fatalf("spawn: %v", err)
	}
	if h.PID <= 1 {
		t.Fatalf("pid = %d", h.PID)
	}
	if h.StartTicks == 0 {
		t.Fatal("starttime identity token missing")
	}
	if !table.Alive(h) {
		t.Fatal("fresh child must be alive")
	}
	if err := table.SignalTree(h, syscall.SIGTERM); err != nil {
		t.Fatalf("signal: %v", err)
	}
	deadline := time.Now().Add(5 * time.Second)
	var exits []exitEvent
	for time.Now().Before(deadline) {
		exits = append(exits, table.Reap()...)
		if len(exits) > 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if len(exits) != 1 || exits[0].PID != h.PID || exits[0].Signal != "terminated" {
		t.Fatalf("reap = %+v", exits)
	}
	if table.Alive(h) {
		t.Fatal("child must be dead after TERM")
	}
}
