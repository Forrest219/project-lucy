package supervisor

// Process table: spawn (new process group per child), signal and reap.
// The supervisor is designed to run as the container PID 1, so the reaper
// drains wait4(-1) and reaps reparented orphans as well as direct children.

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
)

// spawnSpec is one child launch request.
type spawnSpec struct {
	argv []string
	dir  string
	env  []string
}

// childHandle is the identity of one live child process tree. StartTicks is
// the /proc/<pid>/stat starttime token that anchors the PID lifecycle: a
// recycled numeric pid never matches the recorded token.
type childHandle struct {
	PID        int
	PGID       int
	StartTicks uint64
}

// exitEvent is one reaped child.
type exitEvent struct {
	PID    int
	Code   int    // exit code (when exited normally)
	Signal string // signal name (when signalled)
}

// processTable abstracts the OS so lifecycle tests can feed fixtures.
type processTable interface {
	Spawn(spec spawnSpec) (childHandle, error)
	// SignalTree delivers sig to the child's whole process group.
	SignalTree(h childHandle, sig syscall.Signal) error
	// Reap drains exited children (non-blocking).
	Reap() []exitEvent
	// Alive verifies pid AND identity token so a recycled pid reads dead.
	Alive(h childHandle) bool
}

// osProcessTable is the production table.
type osProcessTable struct {
	procs procReader
}

func newOSProcessTable(procRoot string) *osProcessTable {
	return &osProcessTable{procs: newProcReader(procRoot)}
}

func (t *osProcessTable) Spawn(spec spawnSpec) (childHandle, error) {
	cmd := exec.Command(spec.argv[0], spec.argv[1:]...)
	if spec.dir != "" {
		cmd.Dir = spec.dir
	}
	if len(spec.env) > 0 {
		cmd.Env = spec.env
	}
	// stdout/stderr flow straight to the container log collector.
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	// Every child gets its own process group so SignalTree reaches the
	// whole subtree (node workers, ktx helpers) with one killpg.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		return childHandle{}, fmt.Errorf("spawn %q: %w", spec.argv[0], err)
	}
	h := childHandle{PID: cmd.Process.Pid, PGID: cmd.Process.Pid}
	if st, err := t.procs.readStat(h.PID); err == nil {
		h.StartTicks = st.StartTicks
	}
	// NOTE: cmd.Wait is intentionally never called. The supervisor is a
	// PID 1 style reaper using wait4(-1); per-pid Wait would race it.
	_ = cmd.Process.Release()
	return h, nil
}

func (t *osProcessTable) SignalTree(h childHandle, sig syscall.Signal) error {
	if !t.Alive(h) {
		return nil
	}
	if h.PGID > 0 {
		err := syscall.Kill(-h.PGID, sig)
		if !errors.Is(err, syscall.ESRCH) {
			return err
		}
	}
	if !t.Alive(h) {
		return nil
	}
	if err := syscall.Kill(h.PID, sig); !errors.Is(err, syscall.ESRCH) {
		return err
	}
	return nil
}

func (t *osProcessTable) Reap() []exitEvent {
	var out []exitEvent
	for {
		var ws syscall.WaitStatus
		pid, err := syscall.Wait4(-1, &ws, syscall.WNOHANG, nil)
		if pid <= 0 || err != nil {
			break
		}
		ev := exitEvent{PID: pid, Code: -1}
		switch {
		case ws.Exited():
			ev.Code = ws.ExitStatus()
		case ws.Signaled():
			ev.Signal = ws.Signal().String()
		}
		out = append(out, ev)
	}
	return out
}

func (t *osProcessTable) Alive(h childHandle) bool {
	if h.PID <= 0 {
		return false
	}
	if err := syscall.Kill(h.PID, 0); err != nil {
		return false
	}
	if h.StartTicks == 0 {
		return true
	}
	st, err := t.procs.readStat(h.PID)
	if err != nil {
		return false
	}
	return st.StartTicks == h.StartTicks
}
