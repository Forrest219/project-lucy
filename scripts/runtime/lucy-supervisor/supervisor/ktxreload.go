package supervisor

// Spec 191 §4/§9 integration hook: the ktx execution-layer reload channel.
// The Go supervisor serves the exact file contract the bash supervisor
// exposed so Node-side callers (REQ-0143/Spec 191 hooks, unchanged) keep
// working after the T05 entrypoint switch:
//
//	ktx-reload.capability  supervisor publishes protocol + heartbeat
//	ktx-reload.request     caller writes one reload request
//	ktx-reload.result      supervisor writes the matching receipt
//	ktx.pid                current ktx-daemon pid
//	ktx-supervisor.pid     the supervisor pid
//	ktx-ready              present iff ktx-daemon is ready
//
// ktx-reload.request is consumed by rename so a caller can never overwrite
// a request that is already being served.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// KTXReloadProtocol must match the Node-side expectation verbatim.
const KTXReloadProtocol = "lucy-ktx-reload/1"

// Reload channel file basenames (inside Config.IpcDir).
const (
	reloadCapabilityFile = "ktx-reload.capability"
	reloadRequestFile    = "ktx-reload.request"
	reloadResultFile     = "ktx-reload.result"
	ktxPIDFile           = "ktx.pid"
	ktxSupervisorPIDFile = "ktx-supervisor.pid"
	ktxReadyFile         = "ktx-ready"
)

// ReloadRequest mirrors the caller-written request document.
type ReloadRequest struct {
	RequestID       string `json:"requestId"`
	RequestedAt     string `json:"requestedAt,omitempty"`
	RequestedDigest string `json:"requestedDigest,omitempty"`
	// DeadlineAt is epoch milliseconds; absent means requestedAt+60s, and
	// both are capped at now+60s exactly like the legacy implementation.
	DeadlineAt int64 `json:"deadlineAt,omitempty"`
}

// ReloadResult is the receipt document.
type ReloadResult struct {
	RequestID    string `json:"requestId"`
	ActualDigest string `json:"actualDigest"`
	Status       string `json:"status"` // succeeded | failed
	Detail       string `json:"detail,omitempty"`
	FinishedAt   string `json:"finishedAt"`
}

// reloadCapability is the heartbeat document.
type reloadCapability struct {
	Protocol           string `json:"protocol"`
	SupervisorPID      int    `json:"supervisorPid"`
	StartedAt          string `json:"startedAt"`
	HeartbeatAt        string `json:"heartbeatAt"`
	State              string `json:"state"` // idle | reloading
	CurrentRequestID   string `json:"currentRequestId"`
	CompletedRequestID string `json:"completedRequestId"`
}

// reloadChannel owns the file-level protocol state for ktx-daemon.
type reloadChannel struct {
	dir              string
	ktxYAMLPath      string
	startedAt        time.Time
	state            string
	currentRequestID string
	completedID      string
}

func newReloadChannel(ipcDir, ktxYAMLPath string, startedAt time.Time) *reloadChannel {
	return &reloadChannel{
		dir:         ipcDir,
		ktxYAMLPath: ktxYAMLPath,
		startedAt:   startedAt,
		state:       "idle",
	}
}

// publishCapability rewrites the heartbeat document atomically.
func (rc *reloadChannel) publishCapability(now time.Time) error {
	doc := reloadCapability{
		Protocol:           KTXReloadProtocol,
		SupervisorPID:      os.Getpid(),
		StartedAt:          utcMillis(rc.startedAt),
		HeartbeatAt:        utcMillis(now),
		State:              rc.state,
		CurrentRequestID:   rc.currentRequestID,
		CompletedRequestID: rc.completedID,
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(rc.dir, reloadCapabilityFile), append(raw, '\n'), 0o644)
}

// revokeCapability drops the capability file (supervisor stopped).
func (rc *reloadChannel) revokeCapability() {
	_ = os.Remove(filepath.Join(rc.dir, reloadCapabilityFile))
}

// consumeRequest atomically claims the pending request, or nil when none
// is pending. Unparseable requests are dropped with an error so one bad
// write cannot wedge the channel.
func (rc *reloadChannel) consumeRequest() (*ReloadRequest, error) {
	src := filepath.Join(rc.dir, reloadRequestFile)
	if _, err := os.Stat(src); err != nil {
		return nil, nil // no request pending (or unreadable; next tick retries)
	}
	tmp := fmt.Sprintf("%s.consume.%d", src, os.Getpid())
	if err := os.Rename(src, tmp); err != nil {
		return nil, nil
	}
	defer os.Remove(tmp)
	raw, err := os.ReadFile(tmp)
	if err != nil {
		return nil, nil
	}
	var req ReloadRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		return nil, fmt.Errorf("reload request was not readable JSON; ignored")
	}
	if req.RequestID == "" {
		return nil, fmt.Errorf("reload request had no requestId; ignored")
	}
	return &req, nil
}

// deadlineMs resolves the caller deadline the same way the bash
// implementation did: deadlineAt or requestedAt+60s, capped at now+60s.
func (rc *reloadChannel) deadlineMs(req *ReloadRequest, now time.Time) int64 {
	limit := now.Add(60 * time.Second).UnixMilli()
	deadline := req.DeadlineAt
	if deadline <= 0 {
		if t, err := time.Parse(time.RFC3339, req.RequestedAt); err == nil {
			deadline = t.UnixMilli() + 60000
		}
	}
	if deadline <= 0 || deadline > limit {
		deadline = limit
	}
	return deadline
}

// writeResult publishes the receipt.
func (rc *reloadChannel) writeResult(now time.Time, requestID, digest, status, detail string) error {
	doc := ReloadResult{
		RequestID:    requestID,
		ActualDigest: digest,
		Status:       status,
		FinishedAt:   utcMillis(now),
	}
	if detail != "" {
		doc.Detail = detail
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	rc.completedID = requestID
	return writeAtomic(filepath.Join(rc.dir, reloadResultFile), append(raw, '\n'), 0o644)
}

// digest reads the current ktx.yaml sha256 hex, matching the bash
// ktx_sha256 (empty string when the file is missing).
func (rc *reloadChannel) digest() string {
	f, err := os.Open(rc.ktxYAMLPath)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (rc *reloadChannel) writeKtxPID(pid int) error {
	return writeAtomic(filepath.Join(rc.dir, ktxPIDFile), []byte(strconv.Itoa(pid)+"\n"), 0o644)
}

func (rc *reloadChannel) writeSupervisorPID(pid int) error {
	return writeAtomic(filepath.Join(rc.dir, ktxSupervisorPIDFile), []byte(strconv.Itoa(pid)+"\n"), 0o644)
}

// markReady drops ktx-ready; presence is the signal (legacy content is the
// supervisor pid).
func (rc *reloadChannel) markReady(pid int) error {
	return writeAtomic(filepath.Join(rc.dir, ktxReadyFile), []byte(strconv.Itoa(pid)+"\n"), 0o644)
}

func (rc *reloadChannel) dropRuntimeFiles() {
	for _, f := range []string{ktxPIDFile, ktxSupervisorPIDFile, ktxReadyFile} {
		_ = os.Remove(filepath.Join(rc.dir, f))
	}
}
