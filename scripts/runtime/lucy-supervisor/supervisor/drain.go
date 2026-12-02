package supervisor

// Orderly drain (P1-63 contract preserved): on TERM/INT the supervisor
// writes the drain request marker, tells the data plane and control plane
// to drain, waits (bounded) for the ack and their exit, and only then
// stops ktx-daemon. Budgets default to the legacy 20/5/10/5s ladder so the
// whole shutdown stays under the 45s docker stop grace.

import (
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// Drain channel files (inside Config.IpcDir) — same names as the legacy
// bash entrypoint; the request file carries no credentials.
const (
	drainRequestFile = "lucy-process-drain.request"
	drainAckFile     = "lucy-process-drain.ack"
)

// drainFSM tracks one shutdown pass.
type drainFSM struct {
	active         bool
	reason         string
	beganAt        time.Time
	requestWritten bool
	ack            bool
	ackAt          time.Time
	planesAsked    bool
	planesSettled  time.Time
	ktxAsked       bool
	forceSweepAt   time.Time
}

// beginDrain arms the FSM, publishes the drain request and TERMs the two
// planes. ktx-daemon stays up so in-flight dependency work can settle.
func (s *Supervisor) beginDrain(now time.Time, reason string) {
	s.drain = drainFSM{active: true, reason: reason, beganAt: now}
	s.event(Event{Type: EvDrainBegin, Detail: map[string]any{"reason": reason}})
	s.logf("drain: begin (%s)", reason)
	// Revoke the KTX reload channel: no reload may start during drain.
	s.rc.revokeCapability()
	_ = os.Remove(filepath.Join(s.cfg.IpcDir, drainAckFile))
	if err := writeAtomic(filepath.Join(s.cfg.IpcDir, drainRequestFile), []byte("phase=DRAIN\n"), 0o644); err != nil {
		s.logf("drain: request marker write failed: %v", err)
	}
	s.drain.requestWritten = true
	s.askPlanesToStop(now)
}

// askPlanesToStop TERMs lucy-mcp-proxy and lucy-control-plane.
func (s *Supervisor) askPlanesToStop(now time.Time) {
	for _, name := range []string{ChildMCPProxy, ChildControl} {
		rt := s.children[name]
		if rt != nil && rt.h.PID > 0 {
			rt.st.Phase = PhaseDraining
			s.stopChild(rt, now, "drain")
			s.persist(rt)
		}
	}
	s.drain.planesAsked = true
}

// advanceDrain walks the drain FSM. The recorded order is both asserted in
// tests and auditable through the events log.
func (s *Supervisor) advanceDrain(now time.Time, exits []exitEvent) {
	d := &s.drain

	// Ack watch: the planes ack by writing lucy-process-drain.ack.
	if !d.ack {
		if _, err := os.Stat(filepath.Join(s.cfg.IpcDir, drainAckFile)); err == nil {
			d.ack = true
			d.ackAt = now
			s.event(Event{Type: EvDrainAck, Detail: map[string]any{
				"afterMs": now.Sub(d.beganAt).Milliseconds(),
			}})
			s.logf("drain: ack received")
		}
	}

	planes := []*childRT{s.children[ChildMCPProxy], s.children[ChildControl]}
	planesGone := true
	for _, rt := range planes {
		if rt != nil && (rt.h.PID > 0 && s.deps.procs.Alive(rt.h)) {
			planesGone = false
		}
	}
	drainElapsed := now.Sub(d.beganAt)
	ackWait := time.Duration(s.cfg.Shutdown.DrainRequestWaitMs) * time.Millisecond
	drainBudget := time.Duration(s.cfg.Shutdown.DrainBudgetMs) * time.Millisecond

	if d.planesSettled.IsZero() {
		switch {
		case planesGone:
			d.planesSettled = now
		case drainElapsed >= drainBudget:
			s.logf("drain: %dms budget reached; escalating", s.cfg.Shutdown.DrainBudgetMs)
			for _, rt := range planes {
				if rt != nil && rt.h.PID > 0 && s.deps.procs.Alive(rt.h) {
					_ = s.deps.procs.SignalTree(rt.h, syscall.SIGKILL)
				}
			}
			d.planesSettled = now
		case !d.ack && drainElapsed >= ackWait:
			// No ack within the handoff window: keep waiting for exit up to
			// the full drain budget, exactly like the legacy parent.
		}
		return
	}

	// Planes settled -> now stop ktx-daemon.
	if !d.ktxAsked {
		d.ktxAsked = true
		if rt := s.children[ChildKtxDaemon]; rt != nil && rt.h.PID > 0 {
			rt.st.Phase = PhaseStopping
			s.stopChild(rt, now, "drain-ktx")
			s.persist(rt)
		}
		return
	}

	ktxGone := true
	if rt := s.children[ChildKtxDaemon]; rt != nil && rt.h.PID > 0 && s.deps.procs.Alive(rt.h) {
		ktxGone = false
	}
	if !planesGone || !ktxGone {
		return // observeStops escalates any stragglers to SIGKILL
	}

	s.finishDrain(now, 0)
}

// finishDrain reaps leftovers within the orphan budget concept (bounded by
// the caller's total loop), drops contract files and finalizes.
func (s *Supervisor) finishDrain(now time.Time, code int) {
	s.dropAdmissionPause()
	s.rc.dropRuntimeFiles()
	_ = os.Remove(filepath.Join(s.cfg.IpcDir, drainRequestFile))
	_ = os.Remove(filepath.Join(s.cfg.IpcDir, drainAckFile))
	for _, name := range NamedChildren {
		if rt := s.children[name]; rt != nil {
			rt.st.Phase = PhaseStopped
			s.persist(rt)
			s.dropChildPIDFile(rt)
		}
	}
	s.event(Event{Type: EvDrainComplete, Detail: map[string]any{
		"totalMs": now.Sub(s.drain.beganAt).Milliseconds(),
		"ack":     s.drain.ack,
	}})
	s.event(Event{Type: EvShutdown, Detail: map[string]any{"code": code}})
	s.logf("drain: complete in %dms (exit %d)", now.Sub(s.drain.beganAt).Milliseconds(), code)
	s.drain.active = false
	s.done = true
	s.exitCode = code
}
