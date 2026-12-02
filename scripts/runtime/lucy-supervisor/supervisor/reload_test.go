package supervisor

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func readJSONFile(t *testing.T, path string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	return doc
}

func writeReloadRequest(t *testing.T, ipcDir, body string) {
	t.Helper()
	tmp := filepath.Join(ipcDir, reloadRequestFile+".tmp.test")
	if err := os.WriteFile(tmp, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmp, filepath.Join(ipcDir, reloadRequestFile)); err != nil {
		t.Fatal(err)
	}
}

func TestReloadCapabilityAndSuccess(t *testing.T) {
	env := newTestEnv(t, nil)
	yamlPath := filepath.Join(filepath.Dir(env.ipcDir), "ktx.yaml")
	if err := os.WriteFile(yamlPath, []byte("models:\n  - name: demo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	env.sup.cfg.KtxYAMLPath = yamlPath
	env.initSpawns()

	// Capability heartbeat published with the legacy shape.
	cap := readJSONFile(t, filepath.Join(env.ipcDir, reloadCapabilityFile))
	if cap["protocol"] != KTXReloadProtocol {
		t.Fatalf("protocol = %v", cap["protocol"])
	}
	if cap["state"] != "idle" {
		t.Fatalf("state = %v", cap["state"])
	}
	if _, ok := cap["supervisorPid"]; !ok {
		t.Fatal("supervisorPid missing")
	}
	if _, ok := cap["startedAt"]; !ok {
		t.Fatal("startedAt missing")
	}

	env.markAllReady()

	writeReloadRequest(t, env.ipcDir, `{"requestId":"reload-1","requestedAt":"`+utcMillis(env.clock.Now())+`"}`)
	env.advance()
	cap = readJSONFile(t, filepath.Join(env.ipcDir, reloadCapabilityFile))
	if cap["state"] != "reloading" || cap["currentRequestId"] != "reload-1" {
		t.Fatalf("capability during reload = %v", cap)
	}
	// ktx exit is queued by the fake; process it, then the FSM respawns.
	env.advance()
	if st := stateOf(t, env.sup, ChildKtxDaemon); st.Generation != 2 {
		t.Fatalf("reload must respawn ktx with gen 2: %+v", st)
	}
	env.advance() // probe -> ready -> receipt
	res := readJSONFile(t, filepath.Join(env.ipcDir, reloadResultFile))
	if res["requestId"] != "reload-1" {
		t.Fatalf("receipt requestId = %v", res["requestId"])
	}
	if res["status"] != "succeeded" {
		t.Fatalf("receipt status = %v (detail %v)", res["status"], res["detail"])
	}
	h := sha256.Sum256([]byte("models:\n  - name: demo\n"))
	if res["actualDigest"] != hex.EncodeToString(h[:]) {
		t.Fatalf("actualDigest = %v", res["actualDigest"])
	}
	if _, ok := res["finishedAt"]; !ok {
		t.Fatal("finishedAt missing")
	}
	cap = readJSONFile(t, filepath.Join(env.ipcDir, reloadCapabilityFile))
	if cap["state"] != "idle" || cap["completedRequestId"] != "reload-1" {
		t.Fatalf("capability after reload = %v", cap)
	}
	if _, err := os.Stat(filepath.Join(env.ipcDir, ktxReadyFile)); err != nil {
		t.Fatalf("ktx-ready must be restored: %v", err)
	}
	if !hasEvent(env.eventTypes(), EvReloadRequest) {
		t.Fatalf("missing reload_request: %v", env.eventTypes())
	}
}

func TestReloadExpiredRequest(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	past := env.clock.Now().Add(-61 * time.Second).UnixMilli()
	body, _ := json.Marshal(map[string]any{"requestId": "late-1", "deadlineAt": past})
	writeReloadRequest(t, env.ipcDir, string(body))
	signalsBefore := len(env.procs.signals)
	env.advance()
	res := readJSONFile(t, filepath.Join(env.ipcDir, reloadResultFile))
	if res["status"] != "failed" {
		t.Fatalf("expired request must fail: %v", res)
	}
	if len(env.procs.signals) != signalsBefore {
		t.Fatal("expired request must NOT touch the daemon")
	}
	if st := stateOf(t, env.sup, ChildKtxDaemon); st.Phase != PhaseReady {
		t.Fatalf("daemon must keep running: %s", st.Phase)
	}
}

func TestReloadRejectedWhileDraining(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	writeReloadRequest(t, env.ipcDir, `{"requestId":"drain-1"}`)
	// Race-level guard inside the FSM: drain already active.
	env.sup.drain.active = true
	rt := env.sup.children[ChildKtxDaemon]
	rt.rl.tick(env.sup, rt, env.clock.Now())
	res := readJSONFile(t, filepath.Join(env.ipcDir, reloadResultFile))
	if res["status"] != "failed" {
		t.Fatalf("drain-time request must fail: %v", res)
	}
	if len(env.procs.signals) != 0 {
		t.Fatalf("daemon must not be signalled for this receipt: %v", env.procs.signals)
	}
}

// deadlineMs parity with the bash rules.
func TestReloadDeadlineRules(t *testing.T) {
	rc := newReloadChannel(t.TempDir(), "", time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC))
	now := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	if got := rc.deadlineMs(&ReloadRequest{RequestID: "a"}, now); got != now.Add(60*time.Second).UnixMilli() {
		t.Fatalf("default deadline = %d", got)
	}
	far := now.Add(time.Hour).UnixMilli()
	if got := rc.deadlineMs(&ReloadRequest{RequestID: "b", DeadlineAt: far}, now); got != now.Add(60*time.Second).UnixMilli() {
		t.Fatalf("deadline must cap at now+60s: %d", got)
	}
	near := now.Add(10 * time.Second).UnixMilli()
	if got := rc.deadlineMs(&ReloadRequest{RequestID: "c", DeadlineAt: near}, now); got != near {
		t.Fatalf("deadline = %d", got)
	}
}
