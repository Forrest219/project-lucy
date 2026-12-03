package supervisor

// Persisted per-child state and the NDJSON event log. Both contract files
// live on the project-root volume so backoff/circuit memory survives a
// container recreate; writes are atomic (tmp + rename).

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// Child phases.
const (
	PhaseInit        = "init"
	PhaseBackoff     = "backoff"
	PhaseStarting    = "starting"
	PhaseReady       = "ready"
	PhaseReplacing   = "replacing"
	PhaseDraining    = "draining"
	PhaseStopping    = "stopping"
	PhaseStopped     = "stopped"
	PhaseCircuitOpen = "circuit-open"
)

// ExitRecord captures one observed child exit.
type ExitRecord struct {
	At     string `json:"at"`
	Code   int    `json:"code"`   // exit code when exited, -1 when signalled
	Signal string `json:"signal"` // signal name when killed, empty otherwise
	Reason string `json:"reason"` // unexpected | reload | replace | drain | probe-stall | rss-replace | startup-timeout
}

// RestartRecord feeds the rolling circuit-breaker window.
type RestartRecord struct {
	At     string `json:"at"`
	Reason string `json:"reason"`
}

// CircuitState is the persisted rolling 30-minute breaker.
type CircuitState struct {
	Open         bool     `json:"open"`
	OpenedAt     string   `json:"openedAt,omitempty"`
	FailureTimes []string `json:"failureTimes"` // pruned to the window on every write
}

// RecoveryState records the SC-01 recovery-deadline bookkeeping.
type RecoveryState struct {
	LastDetectedAt   string `json:"lastDetectedAt,omitempty"`
	LastRecoveredAt  string `json:"lastRecoveredAt,omitempty"`
	DeadlineMs       int    `json:"deadlineMs"`
	LastBreached     bool   `json:"lastBreached"`
	BreachCount      int    `json:"breachCount"`
	OutstandingSince string `json:"outstandingSince,omitempty"` // exit detected, not yet ready
}

// ProbeState mirrors the last liveness sample.
type ProbeState struct {
	OK                  bool   `json:"ok"`
	At                  string `json:"at,omitempty"`
	LatencyMs           int64  `json:"latencyMs,omitempty"`
	ConsecutiveFailures int    `json:"consecutiveFailures"`
}

// BudgetState is the verified control-plane resource evidence.
type BudgetState struct {
	CPU               int    `json:"cpu"`
	Nice              int    `json:"nice"`
	Verified          bool   `json:"verified"`
	VerifiedAt        string `json:"verifiedAt,omitempty"`
	RSSTreeBytes      int64  `json:"rssTreeBytes"`
	RSSTreeProcs      int    `json:"rssTreeProcs"`
	RSSPeakBytes      int64  `json:"rssPeakBytes"`
	AdmissionPaused   bool   `json:"admissionPaused"`
	AdmissionReason   string `json:"admissionReason,omitempty"`
	ContainerPeakB    int64  `json:"containerPeakBytes,omitempty"`
	ContainerOOMKills int64  `json:"containerOOMKills,omitempty"`
}

// ChildState is the on-disk contract: <stateDir>/<name>.state.json.
type ChildState struct {
	Version     int             `json:"version"`
	Name        string          `json:"name"`
	Phase       string          `json:"phase"`
	PID         int             `json:"pid"`
	PGID        int             `json:"pgid"`
	Generation  int             `json:"generation"`
	StartTicks  string          `json:"startTimeTicks,omitempty"` // /proc identity token
	StartedAt   string          `json:"startedAt,omitempty"`
	ReadyAt     string          `json:"readyAt,omitempty"`
	NextStartAt string          `json:"nextStartAt,omitempty"` // backoff visibility
	LastExit    *ExitRecord     `json:"lastExit,omitempty"`
	Restarts    []RestartRecord `json:"restarts"`
	Circuit     CircuitState    `json:"circuit"`
	Recovery    RecoveryState   `json:"recovery"`
	Probe       ProbeState      `json:"probe"`
	Budget      *BudgetState    `json:"budget,omitempty"`
}

const stateVersion = 1

func statePath(stateDir, name string) string {
	return filepath.Join(stateDir, name+".state.json")
}

func eventsPath(stateDir string) string {
	return filepath.Join(stateDir, "events.ndjson")
}

// loadChildState resumes backoff/circuit memory from disk. A missing or
// corrupt file is not fatal: the child restarts with a clean slate and the
// incident is logged as an event by the caller.
func loadChildState(stateDir, name string) (*ChildState, error) {
	raw, err := os.ReadFile(statePath(stateDir, name))
	if err != nil {
		return nil, err
	}
	var st ChildState
	if err := json.Unmarshal(raw, &st); err != nil {
		return nil, fmt.Errorf("state %s: %w", name, err)
	}
	if st.Name != name {
		return nil, fmt.Errorf("state file %s carries unexpected name %q", name, st.Name)
	}
	return &st, nil
}

// saveChildState writes the state atomically.
func saveChildState(stateDir string, st *ChildState) error {
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		return err
	}
	st.Version = stateVersion
	raw, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(statePath(stateDir, st.Name), append(raw, '\n'), 0o644)
}

// writeAtomic is tmp + fsync + rename + dir sync, mirroring the legacy
// ktx_write_atomic contract so readers never see a torn file.
func writeAtomic(target string, content []byte, perm os.FileMode) error {
	tmp := fmt.Sprintf("%s.tmp.%d", target, os.Getpid())
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	if _, err := f.Write(content); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		os.Remove(tmp)
		return err
	}
	if d, err := os.Open(filepath.Dir(target)); err == nil {
		_ = d.Sync()
		_ = d.Close()
	}
	return nil
}

// Event is one NDJSON diagnostics record in events.ndjson. Fields beyond
// the common envelope are free-form so evidence can grow without a schema
// migration.
type Event struct {
	Ts         string         `json:"ts"`
	Type       string         `json:"type"`
	Child      string         `json:"child,omitempty"`
	PID        int            `json:"pid,omitempty"`
	Generation int            `json:"generation,omitempty"`
	Detail     map[string]any `json:"detail,omitempty"`
}

// Event types emitted by the supervisor.
const (
	EvChildSpawn        = "child_spawn"
	EvChildReady        = "child_ready"
	EvChildExit         = "child_exit"
	EvChildRestart      = "child_restart"
	EvReplace           = "child_replace"
	EvCircuitOpen       = "circuit_open"
	EvCircuitHalfOpen   = "circuit_half_open"
	EvCircuitClosed     = "circuit_closed"
	EvRecoveryBreached  = "recovery_deadline_breached"
	EvBudgetPause       = "budget_admission_pause"
	EvBudgetResume      = "budget_admission_resume"
	EvBudgetReplace     = "budget_rss_replace"
	EvBudgetVerify      = "budget_verify"
	EvReloadRequest     = "reload_request"
	EvReloadResult      = "reload_result"
	EvDrainBegin        = "drain_begin"
	EvDrainAck          = "drain_ack"
	EvDrainComplete     = "drain_complete"
	EvMemorySample      = "memory_sample" // control-plane tree RSS + container peak/OOM evidence
	EvContainerOOM      = "container_oom_observed"
	EvStateRecover      = "state_recovered"
	EvShutdown          = "shutdown"
	EvStartup           = "startup"
	EvIPCSocketCleaned  = "ipc_socket_cleaned"  // own dead leaf unlinked before a respawn
	EvIPCSocketConflict = "ipc_socket_conflict" // foreign/live/unexpected leaf left untouched
)

// appendEvent appends one NDJSON line. It is best-effort by design: a
// diagnostics write failure must never kill PID 1.
func appendEvent(stateDir string, now time.Time, ev Event) error {
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		return err
	}
	ev.Ts = utcMillis(now)
	raw, err := json.Marshal(ev)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(eventsPath(stateDir), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(append(raw, '\n'))
	return err
}
