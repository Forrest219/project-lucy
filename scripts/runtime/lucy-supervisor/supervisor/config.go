// Package supervisor implements the Lucy single-container PID 1 supervisor.
//
// Contract summary (full text in the module README):
//   - independently owns the three named children ktx-daemon,
//     lucy-mcp-proxy and lucy-control-plane with per-child liveness probes,
//     restart backoff and a rolling 30-minute circuit breaker persisted
//     under <ipcDir>/supervisor/*.state.json
//   - replaces ONLY lucy-control-plane on liveness stall, V8 heap exhaustion
//     or process-tree RSS crossing the replace threshold; ktx-daemon and
//     lucy-mcp-proxy keep their identity (pid + generation) untouched
//   - drains lucy-mcp-proxy and lucy-control-plane before stopping
//     ktx-daemon on shutdown
//   - preserves the Spec 191 ktx-reload file channel and the P1-63
//     lucy-process-drain channel inside <ipcDir> (default
//     <projectRoot>/.ktx-ui)
//
// The control-plane resource budget is a *soft* contract enforced through
// launch-time CPU affinity, nice and V8 heap flags plus RSS supervision.
// It does not install or claim a hard cgroup memory cap; whole-container
// OOM remains a shared failure domain.
package supervisor

import (
	"errors"
	"fmt"
	"time"
)

// Named children owned by the supervisor. The names are part of the
// external contract (state files, events and flags use them verbatim).
const (
	ChildKtxDaemon = "ktx-daemon"
	ChildMCPProxy  = "lucy-mcp-proxy"
	ChildControl   = "lucy-control-plane"
)

// NamedChildren lists the three children in startup order: the data path
// comes up before the control plane.
var NamedChildren = []string{ChildKtxDaemon, ChildMCPProxy, ChildControl}

// Probe kinds.
const (
	ProbeTCP  = "tcp"
	ProbeHTTP = "http"
	ProbeNone = "none"
)

// ProbeConfig describes one child's independent liveness probe. Duration
// fields are milliseconds so the JSON contract stays unambiguous.
type ProbeConfig struct {
	// Kind is tcp | http | none.
	Kind string `json:"kind"`
	// Address is the tcp probe target, "host:port".
	Address string `json:"address,omitempty"`
	// URL is the http probe target.
	URL string `json:"url,omitempty"`
	// IntervalMs is the probe cadence once running.
	IntervalMs int `json:"intervalMs"`
	// TimeoutMs is the per-attempt timeout.
	TimeoutMs int `json:"timeoutMs"`
	// StartupTimeoutMs is the spawn -> ready budget.
	StartupTimeoutMs int `json:"startupTimeoutMs"`
	// FailureLimit is the consecutive failure count before replacement.
	FailureLimit int `json:"failureLimit"`
	// ExpectStatus is the expected http status; zero defaults to 200.
	ExpectStatus int `json:"expectStatus,omitempty"`
	// ExpectJSONField, when set, must exist as a top-level JSON field.
	ExpectJSONField string `json:"expectJsonField,omitempty"`
}

// RestartConfig is the per-child backoff + rolling circuit breaker contract.
type RestartConfig struct {
	BackoffInitialMs int `json:"backoffInitialMs"`
	BackoffMaxMs     int `json:"backoffMaxMs"`
	// CircuitWindowMs is the rolling window; default 30 min.
	CircuitWindowMs int `json:"circuitWindowMs"`
	// CircuitFailureLimit opens the circuit inside the window.
	CircuitFailureLimit int `json:"circuitFailureLimit"`
	// RecoveryDeadlineMs is the exit-detected -> ready budget; a breach is
	// recorded as evidence, not treated as another failure.
	RecoveryDeadlineMs int `json:"recoveryDeadlineMs"`
}

// BudgetConfig is the lucy-control-plane Linux resource budget. MiB values
// are expanded to bytes when loaded. BudgetConfig never maps to a cgroup
// write: it is supervision only.
type BudgetConfig struct {
	// CPU is the single allowed logical CPU for the whole control-plane
	// subtree (threads and workers included, inherited at exec). -1 means
	// "pick the highest-numbered logical CPU the supervisor itself may run
	// on" at launch time.
	CPU int `json:"cpu"`
	// Nice is the scheduling niceness applied at launch. Default 10.
	Nice int `json:"nice"`
	// V8OldSpaceMiB pins --max-old-space-size for node control-plane argv.
	V8OldSpaceMiB int `json:"v8OldSpaceMiB"`
	// RSSPauseMiB pauses admission of heavy governance tasks (marker file)
	// when the control-plane process-tree RSS reaches it.
	RSSPauseMiB int64 `json:"rssPauseMiB"`
	// RSSPauseHysteresisMiB releases the pause marker only after the tree
	// RSS falls this far below RSSPauseMiB.
	RSSPauseHysteresisMiB int64 `json:"rssPauseHysteresisMiB"`
	// RSSReplaceMiB replaces ONLY lucy-control-plane when the process-tree
	// RSS reaches it.
	RSSReplaceMiB int64 `json:"rssReplaceMiB"`
	// VerifyTimeoutMs bounds the post-launch affinity/nice verification
	// performed before the child may be admitted ready.
	VerifyTimeoutMs int `json:"verifyTimeoutMs"`
}

// ShutdownConfig bounds the orderly drain. Defaults mirror the legacy bash
// budgets: drain 20s, per-child stop 10s, orphan sweep 5s, wrap-up 5s
// (total <= 40s so a 45s docker stop grace is sufficient).
type ShutdownConfig struct {
	DrainRequestWaitMs int `json:"drainRequestWaitMs"` // wait for drain ack after TERM
	DrainBudgetMs      int `json:"drainBudgetMs"`      // proxy + control-plane drain bound
	StopTimeoutMs      int `json:"stopTimeoutMs"`      // per-child TERM->KILL escalation
	OrphanSweepMs      int `json:"orphanSweepMs"`      // final reap bound
}

// ChildConfig is one child's full contract.
type ChildConfig struct {
	Name    string        `json:"name"`
	Argv    []string      `json:"argv"`
	Dir     string        `json:"dir,omitempty"`
	Env     []string      `json:"env,omitempty"` // appended to inherited environment
	Probe   ProbeConfig   `json:"probe"`
	Restart RestartConfig `json:"restart"`
	// Budget is only meaningful for lucy-control-plane; it is rejected on
	// other children to keep the resource contract single-sourced.
	Budget *BudgetConfig `json:"budget,omitempty"`
}

// Config is the validated supervisor configuration.
type Config struct {
	// IpcDir hosts the contract files: ktx-reload.*, ktx.pid,
	// ktx-supervisor.pid, ktx-ready, lucy-process-drain.*,
	// lucy-control-plane.admission-pause and <child>.pid.
	IpcDir string `json:"ipcDir"`
	// StateDir persists per-child state and the events log. It must live on
	// the same durable volume as the project root so backoff/circuit
	// memory survives a container recreate.
	StateDir string `json:"stateDir"`
	// KtxYAMLPath is only read to compute the sha256 digest echoed by the
	// ktx-reload receipts.
	KtxYAMLPath string `json:"ktxYamlPath"`
	// HeartbeatMs is the capability heartbeat cadence.
	HeartbeatMs int `json:"heartbeatMs"`
	// TickMs is the internal housekeeping cadence (500ms default).
	TickMs   int            `json:"tickMs"`
	Shutdown ShutdownConfig `json:"shutdown"`
	Children []ChildConfig  `json:"children"`
	// CgroupDir is best-effort evidence collection (memory.peak /
	// memory.events); empty disables. Never written to.
	CgroupDir string `json:"cgroupDir,omitempty"`
	// ProcRoot overrides the procfs root (tests only; default /proc).
	ProcRoot string `json:"procRoot,omitempty"`
}

// DefaultRestart returns the shared backoff/circuit defaults (mirrors the
// legacy KTX_RELOAD_BACKOFF_* values: 1s doubling to 16s, limit 5/30min).
func DefaultRestart(recoveryDeadlineMs int) RestartConfig {
	return RestartConfig{
		BackoffInitialMs:    1000,
		BackoffMaxMs:        16000,
		CircuitWindowMs:     30 * 60 * 1000,
		CircuitFailureLimit: 5,
		RecoveryDeadlineMs:  recoveryDeadlineMs,
	}
}

// DefaultBudget returns the Spec lucy-20261202 §5 control-plane budget.
func DefaultBudget() *BudgetConfig {
	return &BudgetConfig{
		CPU:                   -1,
		Nice:                  10,
		V8OldSpaceMiB:         384,
		RSSPauseMiB:           576,
		RSSPauseHysteresisMiB: 32,
		RSSReplaceMiB:         640,
		VerifyTimeoutMs:       2000,
	}
}

// DefaultChildren returns the three named children with contract probes and
// restart policies. argv is left empty and must be filled by flags or the
// config file. Probe/ports default to the legacy layout (7878, 7879, 5174).
func DefaultChildren(ktxAddr, proxyAddr, controlHealthURL string) []ChildConfig {
	return []ChildConfig{
		{
			Name: ChildKtxDaemon,
			Probe: ProbeConfig{
				Kind: ProbeTCP, Address: ktxAddr,
				IntervalMs: 2000, TimeoutMs: 1000, StartupTimeoutMs: 60000, FailureLimit: 5,
			},
			Restart: DefaultRestart(60000), // SC-01: ktx recovers within 60s
		},
		{
			Name: ChildMCPProxy,
			Probe: ProbeConfig{
				Kind: ProbeTCP, Address: proxyAddr,
				IntervalMs: 1000, TimeoutMs: 1000, StartupTimeoutMs: 30000, FailureLimit: 5,
			},
			Restart: DefaultRestart(15000), // SC-01: proxy recovers within 15s
		},
		{
			Name: ChildControl,
			Probe: ProbeConfig{
				Kind: ProbeHTTP, URL: controlHealthURL, ExpectStatus: 200,
				IntervalMs: 2000, TimeoutMs: 1000, StartupTimeoutMs: 60000, FailureLimit: 10,
			},
			Restart: DefaultRestart(60000),
			Budget:  DefaultBudget(),
		},
	}
}

// DefaultConfig assembles the full default contract.
func DefaultConfig(ipcDir, projectRoot string) *Config {
	if ipcDir == "" && projectRoot != "" {
		ipcDir = projectRoot + "/.ktx-ui"
	}
	cfg := &Config{
		IpcDir:      ipcDir,
		StateDir:    ipcDir + "/supervisor",
		KtxYAMLPath: projectRoot + "/ktx.yaml",
		HeartbeatMs: 5000,
		TickMs:      500,
		Shutdown: ShutdownConfig{
			DrainRequestWaitMs: 5000,
			DrainBudgetMs:      20000,
			StopTimeoutMs:      10000,
			OrphanSweepMs:      5000,
		},
		CgroupDir: "/sys/fs/cgroup",
		ProcRoot:  "/proc",
	}
	cfg.Children = DefaultChildren(
		"127.0.0.1:7878",
		"127.0.0.1:7879",
		"http://127.0.0.1:5174/api/health",
	)
	return cfg
}

// Child returns the config for a named child or nil.
func (c *Config) Child(name string) *ChildConfig {
	for i := range c.Children {
		if c.Children[i].Name == name {
			return &c.Children[i]
		}
	}
	return nil
}

// Validate enforces the contract invariants before any child is spawned.
func (c *Config) Validate() error {
	if c.IpcDir == "" {
		return errors.New("ipcDir is required")
	}
	if c.StateDir == "" {
		return errors.New("stateDir is required")
	}
	for _, name := range NamedChildren {
		ch := c.Child(name)
		if ch == nil {
			return fmt.Errorf("child %q is missing from configuration", name)
		}
	}
	for i := range c.Children {
		ch := &c.Children[i]
		if len(ch.Argv) == 0 {
			return fmt.Errorf("child %q: argv is empty", ch.Name)
		}
		switch ch.Probe.Kind {
		case ProbeTCP:
			if ch.Probe.Address == "" {
				return fmt.Errorf("child %q: tcp probe needs address", ch.Name)
			}
		case ProbeHTTP:
			if ch.Probe.URL == "" {
				return fmt.Errorf("child %q: http probe needs url", ch.Name)
			}
		case ProbeNone:
		default:
			return fmt.Errorf("child %q: unknown probe kind %q", ch.Name, ch.Probe.Kind)
		}
		if ch.Restart.CircuitFailureLimit < 1 {
			return fmt.Errorf("child %q: circuitFailureLimit must be >= 1", ch.Name)
		}
		if ch.Budget != nil {
			if ch.Name != ChildControl {
				return fmt.Errorf("child %q: budget is only supported on %s", ch.Name, ChildControl)
			}
			b := ch.Budget
			if b.Nice < 0 || b.Nice > 19 {
				return fmt.Errorf("child %q: nice %d out of range 0..19", ch.Name, b.Nice)
			}
			if b.V8OldSpaceMiB < 0 {
				return fmt.Errorf("child %q: v8OldSpaceMiB must be >= 0", ch.Name)
			}
			if b.RSSPauseMiB <= 0 || b.RSSReplaceMiB <= b.RSSPauseMiB {
				return fmt.Errorf("child %q: need 0 < rssPauseMiB(%d) < rssReplaceMiB(%d)", ch.Name, b.RSSPauseMiB, b.RSSReplaceMiB)
			}
			if b.RSSPauseHysteresisMiB < 0 || b.RSSPauseHysteresisMiB >= b.RSSPauseMiB {
				return fmt.Errorf("child %q: rssPauseHysteresisMiB %d invalid", ch.Name, b.RSSPauseHysteresisMiB)
			}
			if err := checkNodeHeapFlag(ch.Argv, b.V8OldSpaceMiB); err != nil {
				return fmt.Errorf("child %q: %w", ch.Name, err)
			}
		}
	}
	return nil
}

// Duration helpers keep every millisecond contract in one place.
func (p *ProbeConfig) interval() time.Duration { return time.Duration(p.IntervalMs) * time.Millisecond }
func (p *ProbeConfig) timeout() time.Duration  { return time.Duration(p.TimeoutMs) * time.Millisecond }
func (r *RestartConfig) backoffMax() time.Duration {
	return time.Duration(r.BackoffMaxMs) * time.Millisecond
}
func (r *RestartConfig) circuitWindow() time.Duration {
	return time.Duration(r.CircuitWindowMs) * time.Millisecond
}
func (r *RestartConfig) recoveryDeadline() time.Duration {
	return time.Duration(r.RecoveryDeadlineMs) * time.Millisecond
}
