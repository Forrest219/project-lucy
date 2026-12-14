package supervisor

// Independent per-child liveness probes. Probes run synchronously inside a
// housekeeping step with a hard per-attempt timeout: three bounded probes
// (defaults <= 1s each) never block signal handling meaningfully, and the
// single-threaded loop keeps pid/state races impossible.

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"
)

type probeFunc func(cfg ProbeConfig, timeout time.Duration) error

// runProbe is the production prober (tcp dial / http GET).
func runProbe(cfg ProbeConfig, timeout time.Duration) error {
	if timeout <= 0 {
		timeout = time.Second
	}
	switch cfg.Kind {
	case ProbeTCP:
		conn, err := net.DialTimeout("tcp", cfg.Address, timeout)
		if err != nil {
			return err
		}
		_ = conn.Close()
		return nil
	case ProbeHTTP:
		client := &http.Client{Timeout: timeout}
		resp, err := client.Get(cfg.URL)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		if err != nil {
			return err
		}
		want := cfg.ExpectStatus
		if want == 0 {
			want = 200
		}
		if resp.StatusCode != want {
			return fmt.Errorf("http status %d, want %d", resp.StatusCode, want)
		}
		if cfg.ExpectJSONField != "" {
			var doc map[string]any
			if err := json.Unmarshal(body, &doc); err != nil {
				return fmt.Errorf("probe body not json: %w", err)
			}
			if _, ok := doc[cfg.ExpectJSONField]; !ok {
				return fmt.Errorf("probe body missing field %q", cfg.ExpectJSONField)
			}
		}
		return nil
	case ProbeNone:
		return nil
	}
	return fmt.Errorf("unknown probe kind %q", cfg.Kind)
}

// advanceStarting drives spawn -> (budget verify) -> ready with the
// per-child startup budget.
func (s *Supervisor) advanceStarting(rt *childRT, now time.Time) {
	// Earlier children may have spent their probe budgets in this same
	// housekeeping step. Never carry Advance's entry time across that work.
	now = s.deps.clock.Now()
	if rt.h.PID <= 0 {
		return
	}
	if !s.deps.procs.Alive(rt.h) {
		// Exit event may lag one tick; nothing to do here.
		return
	}

	// Gate 1: launch-budget verification (Spec §5 CPU row). The control
	// plane may not be admitted ready before its actual affinity and
	// niceness match the contract.
	if rt.budgetPending {
		b := rt.cfg.Budget
		res := verifyBudget(s.deps.pr, rt.h.PID, rt.st.Budget.CPU, b.Nice)
		now = s.deps.clock.Now()
		if res.AffinityOK && res.NiceOK {
			rt.budgetPending = false
			rt.budgetDone = true
			rt.st.Budget.Verified = true
			rt.st.Budget.VerifiedAt = utcMillis(now)
			rt.st.Budget.CPU = bCPU(rt, res)
			rt.st.Budget.Nice = res.Nice
			s.event(Event{Type: EvBudgetVerify, Child: rt.cfg.Name, PID: rt.h.PID,
				Generation: rt.st.Generation, Detail: map[string]any{
					"cpus": res.CPUList, "nice": res.Nice, "threads": res.ThreadsScanned,
				}})
			s.persist(rt)
		} else if now.Sub(rt.budgetAskAt) > time.Duration(b.VerifyTimeoutMs)*time.Millisecond {
			s.logf("%s budget verification failed (cpus=%s nice=%d, want cpu=%d nice=%d); replacing",
				rt.cfg.Name, res.CPUList, res.Nice, rt.st.Budget.CPU, b.Nice)
			s.failAttempt(rt, now, "budget-verify-failed")
			return
		} else {
			return // keep waiting for launch attributes to land
		}
	}

	// Gate 2: liveness probe at the configured cadence.
	startupBudget := time.Duration(rt.cfg.Probe.StartupTimeoutMs) * time.Millisecond
	boundedStartup := startupBudget > 0
	remaining := startupBudget - now.Sub(rt.startedAt)
	if boundedStartup && remaining <= 0 {
		s.logf("%s did not become ready within %dms", rt.cfg.Name, rt.cfg.Probe.StartupTimeoutMs)
		s.failAttempt(rt, now, "startup-timeout")
		return
	}
	if now.Sub(rt.lastProbeAt) < rt.cfg.Probe.interval() {
		return
	}
	started := s.deps.clock.Now()
	if boundedStartup {
		// Budget-verification persistence can itself take time. The actual
		// probe must use the budget left now, not before that disk work.
		remaining = startupBudget - started.Sub(rt.startedAt)
		if remaining <= 0 {
			s.failAttempt(rt, started, "startup-timeout")
			return
		}
	}
	rt.lastProbeAt = started
	timeout := rt.cfg.Probe.timeout()
	if timeout <= 0 {
		timeout = time.Second // keep runProbe's default while capping the startup budget
	}
	if boundedStartup && remaining < timeout {
		timeout = remaining
	}
	err := s.deps.probe(rt.cfg.Probe, timeout)
	now = s.deps.clock.Now()
	s.recordProbe(rt, now, s.deps.clock.Since(started), err)
	if err == nil && (!boundedStartup || now.Sub(rt.startedAt) <= startupBudget) {
		s.markReady(rt, now)
		return
	}
	if now.Sub(rt.startedAt) >= startupBudget {
		s.logf("%s did not become ready within %dms (last probe: %v)", rt.cfg.Name, rt.cfg.Probe.StartupTimeoutMs, err)
		s.failAttempt(rt, now, "startup-timeout")
		return
	}
	s.persist(rt)
}

func bCPU(rt *childRT, res budgetVerifyResult) int {
	if len(res.CPUs) == 1 {
		return res.CPUs[0]
	}
	return rt.st.Budget.CPU
}

// markReady transitions starting -> ready and closes recovery bookkeeping.
func (s *Supervisor) markReady(rt *childRT, now time.Time) {
	rt.st.Phase = PhaseReady
	rt.st.ReadyAt = utcMillis(now)
	rt.backoffLevel = 0
	if !rt.recoveryOutstanding.IsZero() {
		elapsed := now.Sub(rt.recoveryOutstanding)
		deadline := rt.cfg.Restart.recoveryDeadline()
		rt.st.Recovery.LastDetectedAt = utcMillis(rt.recoveryOutstanding)
		rt.st.Recovery.LastRecoveredAt = utcMillis(now)
		rt.st.Recovery.LastBreached = elapsed > deadline
		if rt.st.Recovery.LastBreached {
			rt.st.Recovery.BreachCount++
			s.event(Event{Type: EvRecoveryBreached, Child: rt.cfg.Name, Generation: rt.st.Generation,
				Detail: map[string]any{
					"elapsedMs": elapsed.Milliseconds(), "deadlineMs": rt.cfg.Restart.RecoveryDeadlineMs,
				}})
			s.logf("RECOVERY DEADLINE BREACHED: %s took %dms (> %dms)", rt.cfg.Name, elapsed.Milliseconds(), rt.cfg.Restart.RecoveryDeadlineMs)
		}
		rt.recoveryOutstanding = time.Time{}
		rt.st.Recovery.OutstandingSince = ""
	}
	if len(rt.st.Circuit.FailureTimes) > 0 && !rt.st.Circuit.Open {
		// A clean ready after a half-open trial closes the circuit.
		rt.st.Circuit.FailureTimes = nil
		s.event(Event{Type: EvCircuitClosed, Child: rt.cfg.Name})
	}
	s.event(Event{Type: EvChildReady, Child: rt.cfg.Name, PID: rt.h.PID, Generation: rt.st.Generation,
		Detail: map[string]any{"afterMs": now.Sub(rt.startedAt).Milliseconds()}})
	s.logf("%s pid=%d generation=%d is ready", rt.cfg.Name, rt.h.PID, rt.st.Generation)
	if rt.cfg.Name == ChildKtxDaemon {
		_ = s.rc.writeKtxPID(rt.h.PID)
		_ = s.rc.markReady(os.Getpid())
	}
	s.persist(rt)
}

// failAttempt kills the current attempt; the exit event drives backoff.
func (s *Supervisor) failAttempt(rt *childRT, now time.Time, reason string) {
	if rt.recoveryOutstanding.IsZero() {
		rt.recoveryOutstanding = now
		rt.st.Recovery.OutstandingSince = utcMillis(now)
	}
	rt.recordRestart(now, reason)
	s.circuitFailure(rt, now)
	rt.st.Phase = PhaseStopping
	s.stopChild(rt, now, reason)
	s.persist(rt)
}

// advanceReady keeps the per-child liveness watch; crossing FailureLimit
// triggers scoped replacement of exactly this child.
func (s *Supervisor) advanceReady(rt *childRT, now time.Time) {
	now = s.deps.clock.Now()
	if rt.h.PID <= 0 || !s.deps.procs.Alive(rt.h) {
		return
	}
	if now.Sub(rt.lastProbeAt) < rt.cfg.Probe.interval() {
		return
	}
	started := s.deps.clock.Now()
	rt.lastProbeAt = started
	hadFailures := rt.st.Probe.ConsecutiveFailures != 0
	err := s.deps.probe(rt.cfg.Probe, rt.cfg.Probe.timeout())
	now = s.deps.clock.Now()
	s.recordProbe(rt, now, s.deps.clock.Since(started), err)
	if err == nil {
		if hadFailures {
			s.persist(rt)
		}
		return
	}
	s.logf("%s probe failed (%d/%d): %v", rt.cfg.Name,
		rt.st.Probe.ConsecutiveFailures, rt.cfg.Probe.FailureLimit, err)
	s.persist(rt)
	if rt.st.Probe.ConsecutiveFailures >= rt.cfg.Probe.FailureLimit {
		s.replaceChild(rt, now, "probe-stall")
	}
}

func (s *Supervisor) recordProbe(rt *childRT, now time.Time, latency time.Duration, err error) {
	rt.st.Probe.At = utcMillis(now)
	rt.st.Probe.OK = err == nil
	rt.st.Probe.LatencyMs = latency.Milliseconds()
	if err == nil {
		rt.st.Probe.ConsecutiveFailures = 0
	} else {
		rt.st.Probe.ConsecutiveFailures++
	}
}
