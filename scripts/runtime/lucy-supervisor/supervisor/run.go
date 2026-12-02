package supervisor

// Production wiring: signals, the housekeeping ticker and the orphan
// reaper loop around the deterministic Advance step.

import (
	"os"
	"os/signal"
	"syscall"
	"time"
)

// Run drives the machine until drain completes. Exit code 0 is a clean
// shutdown; 1 is a startup failure (config/seed).
func (s *Supervisor) Run() int {
	now := s.deps.clock.Now()
	err := s.Init(now)
	// The per-run IPC namespace dies with this process: defer the
	// teardown so it fires exactly once on the drained exit (children
	// have settled by then) and also on an aborted Init.
	defer s.teardownIPCRuntimeDir()
	if err != nil {
		s.logf("init failed: %v", err)
		return 1
	}
	sigCh := make(chan os.Signal, 8)
	chldCh := make(chan os.Signal, 8)
	signal.Notify(sigCh, syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP, syscall.SIGQUIT)
	signal.Notify(chldCh, syscall.SIGCHLD)
	defer signal.Stop(sigCh)
	defer signal.Stop(chldCh)

	tick := time.Duration(s.cfg.TickMs) * time.Millisecond
	if tick <= 0 {
		tick = 500 * time.Millisecond
	}
	ticker := time.NewTicker(tick)
	defer ticker.Stop()

	for !s.done {
		select {
		case sig := <-sigCh:
			switch sig {
			case syscall.SIGHUP:
				// Documented no-op: config changes flow through restart.
				s.logf("SIGHUP ignored (supervisor self-reload is not supported)")
			case syscall.SIGTERM, syscall.SIGINT, syscall.SIGQUIT:
				s.RequestShutdown(s.deps.clock.Now(), "signal:"+sig.String())
			}
		case <-chldCh:
			// Drained below via Reap(); SIGCHLD is only the wake-up.
		case <-ticker.C:
		}
		exits := s.deps.procs.Reap()
		s.Advance(s.deps.clock.Now(), exits)
	}

	// Final orphan sweep: bounded reap so no zombie or grandchild survives
	// a container shutdown.
	deadline := s.deps.clock.Now().Add(time.Duration(s.cfg.Shutdown.OrphanSweepMs) * time.Millisecond)
	for {
		exits := s.deps.procs.Reap()
		if len(exits) == 0 || !s.deps.clock.Now().Before(deadline) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	code := s.exitCode
	s.logf("shutdown complete (exit %d)", code)
	return code
}
