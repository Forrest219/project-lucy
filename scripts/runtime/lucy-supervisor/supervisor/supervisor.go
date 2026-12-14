package supervisor

// Core supervisor: owns the three named children, drives the per-child
// lifecycle state machine and enforces the shutdown drain order.
//
// The state machine is deliberately tick-driven (Advance) with injected
// clock, process table and prober so the lifecycle contract is exercised
// by deterministic unit tests; Run wires the same machine to real timers,
// signals and fork/exec.

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

// deps are the injectable seams.
type deps struct {
	clock    Clock
	procs    processTable
	pr       procReader
	probe    probeFunc
	procRoot string
	selfPath string
	// allowNonLinux skips the platform gate for budget enforcement. Tests
	// set it; production Linux never needs it.
	allowNonLinux bool
}

// childRT is the runtime half of one child (persisted half is st).
type childRT struct {
	cfg *ChildConfig
	st  *ChildState

	h         childHandle
	spawning  bool
	startedAt time.Time // current attempt spawn time

	backoffLevel int
	nextStartAt  time.Time

	// probe bookkeeping
	lastProbeAt time.Time

	// recovery bookkeeping (wall durations come from clock)
	recoveryOutstanding time.Time

	// budget bookkeeping (control plane only)
	budgetPending bool
	budgetDone    bool
	budgetAskAt   time.Time
	lastRSSAt     time.Time
	rssTreeBytes  int64
	rssTreeProcs  int
	// replaceStreak counts consecutive RSS samples >= the replace line
	// (Spec lucy-20261202 §5 v1.1: replace needs 2 in a row).
	replaceStreak int

	// stop bookkeeping
	stopAskedAt   time.Time
	stopEscalated bool
	stopReason    string

	// reload bookkeeping (ktx only)
	rl *reloadFSM
}

// Supervisor is the whole machine.
type Supervisor struct {
	cfg   *Config
	deps  deps
	logf  func(string, ...any)
	event func(Event)

	startedAt time.Time
	children  map[string]*childRT
	rc        *reloadChannel
	drain     drainFSM
	done      bool
	exitCode  int

	lastHeartbeat time.Time
	lastOOMKills  int64

	// ipcRuntimeDir is the supervisor-owned, per-run private UDS
	// directory (0700; see ipcunix.go). Empty until Init allocates it;
	// tests may preset a deterministic directory instead.
	ipcRuntimeDir string
}

// New validates cfg and assembles defaults for the injectable seams.
func New(cfg *Config) (*Supervisor, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	selfPath, err := SelfPath()
	if err != nil && cfg.Child(ChildControl).Budget != nil {
		return nil, fmt.Errorf("control-plane budget requires linux: %w", err)
	}
	d := deps{
		clock:    realClock{},
		procs:    newOSProcessTable(cfg.ProcRoot),
		pr:       newProcReader(cfg.ProcRoot),
		probe:    runProbe,
		procRoot: cfg.ProcRoot,
		selfPath: selfPath,
	}
	return newWithDeps(cfg, d), nil
}

func newWithDeps(cfg *Config, d deps) *Supervisor {
	s := &Supervisor{
		cfg:      cfg,
		deps:     d,
		children: map[string]*childRT{},
	}
	s.logf = func(format string, args ...any) {
		fmt.Fprintf(os.Stderr, "[lucy-supervisor] "+format+"\n", args...)
	}
	s.event = func(ev Event) {
		if err := appendEvent(cfg.StateDir, d.clock.Now(), ev); err != nil {
			s.logf("event append failed (type=%s): %v", ev.Type, err)
		}
	}
	return s
}

// Init loads persisted state, prepares dirs and spawns the three children
// in contract order.
func (s *Supervisor) Init(now time.Time) error {
	s.startedAt = now
	for _, dir := range []string{s.cfg.IpcDir, s.cfg.StateDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("mkdir %s: %w", dir, err)
		}
	}
	// A new supervisor starts fresh children and owns the pause marker.
	s.dropAdmissionPause()
	if s.ipcRuntimeDir == "" {
		dir, err := allocIPCRuntimeDir()
		if err != nil {
			return err
		}
		s.ipcRuntimeDir = dir
	}
	s.rc = newReloadChannel(s.cfg.IpcDir, s.cfg.KtxYAMLPath, now)
	if err := s.rc.writeSupervisorPID(os.Getpid()); err != nil {
		return err
	}
	s.event(Event{Type: EvStartup, Detail: map[string]any{"pid": os.Getpid()}})
	for _, name := range NamedChildren {
		cc := s.cfg.Child(name)
		rt := &childRT{cfg: cc, st: &ChildState{
			Name: name, Phase: PhaseInit,
			Recovery: RecoveryState{DeadlineMs: cc.Restart.RecoveryDeadlineMs},
		}}
		if prev, err := loadChildState(s.cfg.StateDir, name); err == nil {
			// Resume ONLY counters that are still meaningful: generation,
			// restart window and circuit. Never adopt old pids.
			rt.st.Generation = prev.Generation
			rt.st.Restarts = prev.Restarts
			rt.st.Circuit = prev.Circuit
			rt.st.Recovery.BreachCount = prev.Recovery.BreachCount
			rt.st.Restarts = pruneWindow(rt.st.Restarts, now, cc.Restart.circuitWindow())
			rt.st.Circuit.FailureTimes = pruneStringTimes(rt.st.Circuit.FailureTimes, now, cc.Restart.circuitWindow())
			s.event(Event{Type: EvStateRecover, Child: name, Detail: map[string]any{
				"generation": prev.Generation, "circuitOpen": prev.Circuit.Open,
			}})
		}
		s.children[name] = rt
		if name == ChildKtxDaemon {
			rt.rl = newReloadFSM(s.rc)
		}
	}
	for _, name := range NamedChildren {
		rt := s.children[name]
		if rt.st.Circuit.Open {
			// REQ-0171 D171-04: a breaker persisted by a previous supervisor
			// process must not strand the child. Operators fix the cause
			// (config, volume, image) and restart the container; a skipped spawn
			// would then wait up to the full 30-minute window with no way to
			// clear it. Grant exactly one boot trial. FailureTimes are kept, so a
			// further failure re-opens the circuit at once only while the rolling
			// window still holds CircuitFailureLimit failures (circuitFailure); after
			// a long gap the child restarts with normal backoff and must re-accumulate.
			// Every supervisor process start grants one new trial by design: an
			// operator restart is the repair action, not an automatic retry loop.
			rt.st.Circuit.Open = false
			s.event(Event{Type: EvCircuitHalfOpen, Child: name, Detail: map[string]any{"reason": "supervisor_boot"}})
		}
		if err := s.spawnChild(s.children[name], now, "boot"); err != nil {
			s.logf("initial spawn of %s failed: %v", name, err)
			rt.st.Phase = PhaseBackoff
			rt.nextStartAt = now.Add(time.Duration(rt.cfg.Restart.BackoffInitialMs) * time.Millisecond)
			rt.st.NextStartAt = utcMillis(rt.nextStartAt)
			s.persist(rt)
		}
	}
	s.publishHeartbeat(now)
	return nil
}

// spawnChild launches one new attempt of the child.
func (s *Supervisor) spawnChild(rt *childRT, now time.Time, reason string) error {
	argv := rt.cfg.Argv
	dir := rt.cfg.Dir
	env := append(os.Environ(), rt.cfg.Env...)

	rt.budgetPending = false
	rt.budgetDone = false
	if b := rt.cfg.Budget; b != nil {
		argv = injectHeapFlag(argv, b.V8OldSpaceMiB)
		if b.V8OldSpaceMiB > 0 {
			env = envPut(env, EnvV8OldSpaceMiB, strconv.Itoa(b.V8OldSpaceMiB))
		}
		cpu, err := chooseCPU(s.allowedCPUs(), b.CPU)
		if err != nil {
			return fmt.Errorf("%s budget cpu: %w", rt.cfg.Name, err)
		}
		if s.deps.allowNonLinux || len(s.deps.selfPath) > 0 {
			argv = launcherArgv(s.deps.selfPath, cpu, b.Nice, argv)
		}
		rt.st.Budget = &BudgetState{CPU: cpu, Nice: b.Nice}
		rt.budgetPending = true
		rt.budgetAskAt = now
	}

	// UDS namespace: clean ONLY this child's own stale leaf (after the
	// prior generation was reaped and probed dead) and hand the trusted
	// private directory to the two Node children. Fail-closed: a live,
	// foreign or unexpected leaf refuses the spawn.
	var ipcDir string
	if leaf, ok := ipcSockLeaf(rt.cfg.Name); ok {
		if err := s.prepareOwnedIPCLeaf(rt, leaf, now, reason); err != nil {
			return err
		}
		ipcDir = s.ipcRuntimeDir
	}
	env = envPut(env, EnvIPCRuntimeDir, ipcDir)

	h, err := s.deps.procs.Spawn(spawnSpec{argv: argv, dir: dir, env: env})
	if err != nil {
		rt.backoffLevel++
		rt.recordRestart(now, "spawn-failed:"+reason)
		return err
	}
	rt.h = h
	rt.startedAt = now
	rt.st.PID = h.PID
	rt.st.PGID = h.PGID
	rt.st.Generation++
	rt.st.StartTicks = strconv.FormatUint(h.StartTicks, 10)
	rt.st.StartedAt = utcMillis(now)
	rt.st.ReadyAt = ""
	rt.st.Phase = PhaseStarting
	rt.st.Probe = ProbeState{}
	rt.lastProbeAt = time.Time{}
	s.persist(rt)
	s.event(Event{Type: EvChildSpawn, Child: rt.cfg.Name, PID: h.PID, Generation: rt.st.Generation,
		Detail: map[string]any{"reason": reason}})
	s.logf("spawned %s pid=%d generation=%d (%s)", rt.cfg.Name, h.PID, rt.st.Generation, reason)
	if rt.cfg.Name == ChildKtxDaemon {
		_ = s.rc.writeKtxPID(h.PID)
	}
	s.writeChildPIDFile(rt)
	return nil
}

func (s *Supervisor) writeChildPIDFile(rt *childRT) {
	name := rt.cfg.Name + ".pid"
	_ = writeAtomic(filepath.Join(s.cfg.IpcDir, name),
		[]byte(strconv.Itoa(rt.h.PID)+"\n"), 0o644)
}

func (s *Supervisor) dropChildPIDFile(rt *childRT) {
	_ = os.Remove(filepath.Join(s.cfg.IpcDir, rt.cfg.Name+".pid"))
}

func (s *Supervisor) persist(rt *childRT) {
	if err := saveChildState(s.cfg.StateDir, rt.st); err != nil {
		s.logf("state persist for %s failed: %v", rt.cfg.Name, err)
	}
}

func (s *Supervisor) allowedCPUs() []int {
	cpus, err := s.deps.pr.allowedCPUs(0)
	if err != nil || len(cpus) == 0 {
		// Fallback: single-cpu containers or constrained procfs views.
		return []int{0}
	}
	return cpus
}

func (s *Supervisor) publishHeartbeat(now time.Time) {
	s.lastHeartbeat = now
	if err := s.rc.publishCapability(now); err != nil {
		s.logf("capability heartbeat failed: %v", err)
	}
}

// recordRestart appends to the rolling restart window.
func (rt *childRT) recordRestart(now time.Time, reason string) {
	rt.st.Restarts = append(rt.st.Restarts, RestartRecord{At: utcMillis(now), Reason: reason})
}

func pruneWindow(in []RestartRecord, now time.Time, window time.Duration) []RestartRecord {
	var out []RestartRecord
	for _, r := range in {
		if t, err := time.Parse("2006-01-02T15:04:05.000Z07:00", r.At); err == nil && now.Sub(t) <= window {
			out = append(out, r)
		}
	}
	return out
}

func pruneStringTimes(in []string, now time.Time, window time.Duration) []string {
	var out []string
	for _, r := range in {
		if t, err := time.Parse("2006-01-02T15:04:05.000Z07:00", r); err == nil && now.Sub(t) <= window {
			out = append(out, r)
		}
	}
	return out
}

// circuitFailure registers one failure inside the rolling window and opens
// the circuit when the limit is reached.
func (s *Supervisor) circuitFailure(rt *childRT, now time.Time) {
	times := pruneStringTimes(rt.st.Circuit.FailureTimes, now, rt.cfg.Restart.circuitWindow())
	times = append(times, utcMillis(now))
	rt.st.Circuit.FailureTimes = times
	if len(times) >= rt.cfg.Restart.CircuitFailureLimit && !rt.st.Circuit.Open {
		rt.st.Circuit.Open = true
		rt.st.Circuit.OpenedAt = utcMillis(now)
		rt.st.Phase = PhaseCircuitOpen
		s.event(Event{Type: EvCircuitOpen, Child: rt.cfg.Name, Generation: rt.st.Generation,
			Detail: map[string]any{
				"windowMs": rt.cfg.Restart.CircuitWindowMs,
				"failures": len(times),
			}})
		s.logf("circuit OPEN for %s after %d failures in %dms", rt.cfg.Name, len(times), rt.cfg.Restart.CircuitWindowMs)
	}
}

// maybeHalfOpen lets a single trial through once every failure inside the
// window has aged out; the circuit closes on the first clean ready.
func (s *Supervisor) maybeHalfOpen(rt *childRT, now time.Time) {
	if !rt.st.Circuit.Open {
		return
	}
	times := pruneStringTimes(rt.st.Circuit.FailureTimes, now, rt.cfg.Restart.circuitWindow())
	rt.st.Circuit.FailureTimes = times
	if len(times) == 0 {
		rt.st.Circuit.Open = false
		s.event(Event{Type: EvCircuitHalfOpen, Child: rt.cfg.Name})
		s.persist(rt)
		if err := s.spawnChild(rt, now, "circuit-half-open"); err != nil {
			rt.nextStartAt = now.Add(rt.backoff())
			rt.st.NextStartAt = utcMillis(rt.nextStartAt)
			rt.st.Phase = PhaseBackoff
			s.circuitFailure(rt, now)
			s.persist(rt)
		}
	}
}

func (rt *childRT) backoff() time.Duration {
	d := time.Duration(rt.cfg.Restart.BackoffInitialMs) * time.Millisecond
	max := rt.cfg.Restart.backoffMax()
	for i := 0; i < rt.backoffLevel && d < max; i++ {
		d *= 2
	}
	if d > max {
		d = max
	}
	return d
}

// stopChild requests the child tree to exit (TERM; escalation to KILL is
// driven by observeStops on later ticks).
func (s *Supervisor) stopChild(rt *childRT, now time.Time, reason string) {
	if rt.h.PID <= 0 || !s.deps.procs.Alive(rt.h) {
		return
	}
	if rt.stopAskedAt.IsZero() {
		rt.stopAskedAt = now
		rt.stopReason = reason
		if err := s.deps.procs.SignalTree(rt.h, syscall.SIGTERM); err != nil {
			s.logf("TERM %s (pgid %d) failed: %v", rt.cfg.Name, rt.h.PGID, err)
		}
		s.logf("stopping %s pid=%d generation=%d (%s)", rt.cfg.Name, rt.h.PID, rt.st.Generation, reason)
	}
}

// replaceChild is the scoped recovery path: terminate ONLY this child and
// start a fresh generation; the other children are untouched.
func (s *Supervisor) replaceChild(rt *childRT, now time.Time, reason string) {
	s.event(Event{Type: EvReplace, Child: rt.cfg.Name, PID: rt.h.PID, Generation: rt.st.Generation,
		Detail: map[string]any{"reason": reason}})
	if s.deps.procs.Alive(rt.h) {
		rt.st.Phase = PhaseReplacing
		s.stopChild(rt, now, reason)
		rt.st.Phase = PhaseReplacing
		s.persist(rt)
		return
	}
	// Already gone: restart immediately.
	rt.st.Phase = PhaseBackoff
	rt.nextStartAt = now
	rt.st.NextStartAt = utcMillis(now)
	s.persist(rt)
}

// handleExit processes one reaped exit event.
func (s *Supervisor) handleExit(ev exitEvent, now time.Time) {
	for _, rt := range s.children {
		if rt.h.PID != ev.PID {
			continue
		}
		reason := rt.stopReason
		if reason == "" {
			reason = "unexpected"
		}
		rt.st.LastExit = &ExitRecord{
			At: utcMillis(now), Code: ev.Code, Signal: ev.Signal, Reason: reason,
		}
		pid := rt.h.PID
		rt.h = childHandle{}
		rt.st.PID = 0
		rt.st.PGID = 0
		rt.st.StartTicks = ""
		rt.stopReason = ""
		rt.stopAskedAt = time.Time{}
		rt.stopEscalated = false
		s.dropChildPIDFile(rt)
		if rt.cfg.Name == ChildKtxDaemon {
			_ = os.Remove(filepath.Join(s.cfg.IpcDir, ktxReadyFile))
		}
		if rt.cfg.Name == ChildControl && rt.st.Budget != nil && rt.st.Budget.AdmissionPaused {
			// A replacement/exit always re-admits: the new generation starts
			// with a fresh, smaller tree.
			rt.st.Budget.AdmissionPaused = false
			rt.st.Budget.AdmissionReason = ""
			s.dropAdmissionPause()
		}
		s.event(Event{Type: EvChildExit, Child: rt.cfg.Name, PID: pid, Generation: rt.st.Generation,
			Detail: map[string]any{"code": ev.Code, "signal": ev.Signal, "reason": reason}})

		switch rt.st.Phase {
		case PhaseReplacing:
			// Scoped recovery: respawn immediately; during a ktx reload the
			// reload FSM owns the respawn instead.
			if rt.rl != nil && rt.rl.step != rlIdle {
				rt.st.Phase = PhaseStopped
				s.persist(rt)
				return
			}
			rt.st.Phase = PhaseBackoff
			rt.nextStartAt = now
			rt.st.NextStartAt = utcMillis(now)
			s.persist(rt)
			return
		case PhaseStopping:
			// failAttempt already charged this startup failure before TERM.
			// Unlike an intentional drain, its reaped child still needs the
			// existing recovery backoff (or the circuit that failure opened).
			// Do not charge the same failure again when the exit arrives.
			if !s.drain.active && (reason == "startup-timeout" || reason == "budget-verify-failed") {
				if rt.st.Circuit.Open {
					rt.st.Phase = PhaseCircuitOpen
				} else {
					rt.st.Phase = PhaseBackoff
					rt.nextStartAt = now.Add(rt.backoff())
					rt.backoffLevel++
					rt.st.NextStartAt = utcMillis(rt.nextStartAt)
				}
				s.persist(rt)
				return
			}
			rt.st.Phase = PhaseStopped
			s.persist(rt)
			return
		case PhaseDraining:
			rt.st.Phase = PhaseStopped
			s.persist(rt)
			return
		}
		if s.drain.active {
			rt.st.Phase = PhaseStopped
			s.persist(rt)
			return
		}
		// RWD-FUP-05: an intentional drain stop must never feed the circuit,
		// even if phase bookkeeping raced the exit.
		if reason == "drain" {
			rt.st.Phase = PhaseStopped
			s.persist(rt)
			return
		}
		// Unexpected or reload-drove exit: scoped recovery path.
		rt.recoveryOutstanding = now
		rt.st.Recovery.OutstandingSince = utcMillis(now)
		rt.recordRestart(now, reason)
		s.circuitFailure(rt, now)
		if rt.st.Circuit.Open {
			s.persist(rt)
			return
		}
		rt.st.Phase = PhaseBackoff
		rt.nextStartAt = now.Add(rt.backoff())
		rt.backoffLevel++
		rt.st.NextStartAt = utcMillis(rt.nextStartAt)
		s.persist(rt)
		return
	}
	// Exit of an unknown/reparented orphan: reaped, nothing else to do.
}

// RequestShutdown begins the orderly drain (idempotent).
func (s *Supervisor) RequestShutdown(now time.Time, reason string) {
	if s.drain.active || s.done {
		return
	}
	s.beginDrain(now, reason)
}

// Advance is one housekeeping step. Tests drive it directly with a fake
// clock; Run calls it on every tick and on every signal.
func (s *Supervisor) Advance(now time.Time, exits []exitEvent) {
	for _, ev := range exits {
		s.handleExit(ev, now)
	}
	for _, name := range NamedChildren {
		s.observeStops(s.children[name], now)
	}
	if s.drain.active {
		s.advanceDrain(now, exits)
		return
	}
	for _, name := range NamedChildren {
		rt := s.children[name]
		s.maybeHalfOpen(rt, now)
		switch rt.st.Phase {
		case PhaseBackoff:
			if !rt.nextStartAt.After(now) {
				if err := s.spawnChild(rt, now, "backoff"); err != nil {
					rt.nextStartAt = now.Add(rt.backoff())
					rt.st.NextStartAt = utcMillis(rt.nextStartAt)
					s.circuitFailure(rt, now)
					s.persist(rt)
				}
			}
		case PhaseStarting:
			s.advanceStarting(rt, now)
		case PhaseReady:
			s.advanceReady(rt, now)
		}
	}
	// ktx reload channel (only while ktx is up or being reloaded).
	if rt := s.children[ChildKtxDaemon]; rt.rl != nil {
		rt.rl.tick(s, rt, now)
	}
	// Control-plane RSS supervision.
	if rt := s.children[ChildControl]; rt.cfg.Budget != nil {
		s.advanceRSSMonitor(rt, now)
	}
	// Container-wide evidence sample (memory.peak / OOM counters).
	if now.Sub(s.lastHeartbeat) >= time.Duration(s.cfg.HeartbeatMs)*time.Millisecond {
		s.publishHeartbeat(now)
		s.sampleContainerEvidence(now)
	}
}

// observeStops escalates TERM -> KILL for children that overstay their stop
// budget (10s default aligns the legacy stop timeout).
func (s *Supervisor) observeStops(rt *childRT, now time.Time) {
	if rt.stopAskedAt.IsZero() || rt.h.PID <= 0 || rt.stopEscalated {
		return
	}
	budget := time.Duration(s.cfg.Shutdown.StopTimeoutMs) * time.Millisecond
	if s.drain.active {
		// During drain the per-child escalation uses the same bound.
	}
	if now.Sub(rt.stopAskedAt) >= budget && s.deps.procs.Alive(rt.h) {
		rt.stopEscalated = true
		s.logf("KILL %s pid=%d after %dms without exit", rt.cfg.Name, rt.h.PID, s.cfg.Shutdown.StopTimeoutMs)
		_ = s.deps.procs.SignalTree(rt.h, syscall.SIGKILL)
	}
}

// Done reports that every child is stopped and the supervisor may exit.
func (s *Supervisor) Done() (bool, int) { return s.done, s.exitCode }

// ChildStateSnapshot exposes one child's persisted state (diagnostics,
// -check output and tests).
func (s *Supervisor) ChildStateSnapshot(name string) (ChildState, bool) {
	rt, ok := s.children[name]
	if !ok {
		return ChildState{}, false
	}
	return *rt.st, true
}
