package supervisor

// REQ-0171 pre-T05 coverage: UDS namespace ownership — fresh per-run 0700
// runtime dir, enum-derived owned leaves, env hand-off only to the two
// Node children, stale-leaf cleanup before replacement, fail-closed
// refusal of live/symlink/regular/unexpected leaves, preservation of the
// other owner's leaf, and drained-exit teardown. Everything here runs on
// the deterministic lifecycle harness; real fork/exec coverage lives in
// integration_linux_test.go.

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// envValues returns every KEY= value in env (to assert exact dedupe).
func envValues(env []string, key string) []string {
	var out []string
	for _, kv := range env {
		if strings.HasPrefix(kv, key+"=") {
			out = append(out, kv[len(key)+1:])
		}
	}
	return out
}

// makeStaleSocket leaves a bound-but-ownerless unix socket file behind:
// listener created, unlink-on-close disabled, socket closed. This is the
// "crashed previous generation" artifact the supervisor must be able to
// clean for its own child's leaf.
func makeStaleSocket(t *testing.T, path string) {
	t.Helper()
	ln, err := net.Listen("unix", path)
	if err != nil {
		t.Fatalf("bind %s: %v", path, err)
	}
	if ul, ok := ln.(*net.UnixListener); ok {
		ul.SetUnlinkOnClose(false)
	}
	if err := ln.Close(); err != nil {
		t.Fatalf("close %s: %v", path, err)
	}
}

// killReplaceAndMature queues the proxy exit, processes it and steps past
// the first backoff hop so Advance triggers the respawn attempt.
func killReplaceAndMature(env *testEnv, pid int) {
	env.procs.kill(pid, -1, "KILL")
	env.advance()
	env.step(1500 * time.Millisecond)
	env.step(0)
}

func conflictEvent(env *testEnv) *Event {
	for i := range env.events {
		if env.events[i].Type == EvIPCSocketConflict {
			return &env.events[i]
		}
	}
	return nil
}

// A fresh allocation is a private 0700 dir below the secure tmp area with
// short leaf paths; two allocations never collide.
func TestIPCRuntimeDirAlloc(t *testing.T) {
	dir, err := allocIPCRuntimeDir()
	if err != nil {
		t.Fatalf("alloc: %v", err)
	}
	defer os.RemoveAll(dir)
	st, err := os.Lstat(dir)
	if err != nil {
		t.Fatalf("lstat: %v", err)
	}
	if !st.IsDir() || st.Mode()&0o777 != 0o700 {
		t.Fatalf("mode = %v, want 0700 private dir", st.Mode())
	}
	if st.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		t.Fatal("runtime dir must be owned by the supervisor euid")
	}
	for _, leaf := range []string{"control.sock", "proxy.sock"} {
		if p := filepath.Join(dir, leaf); len(p) > maxIPCPathBytes {
			t.Fatalf("leaf path %q exceeds %d bytes", p, maxIPCPathBytes)
		}
	}
	other, err := allocIPCRuntimeDir()
	if err != nil {
		t.Fatalf("second alloc: %v", err)
	}
	defer os.RemoveAll(other)
	if other == dir {
		t.Fatal("consecutive runs must allocate isolated directories")
	}
}

// An absurdly long TMPDIR is rejected at allocation time and leaves no
// residue behind.
func TestIPCRuntimeDirAllocRejectsLongTmp(t *testing.T) {
	base := t.TempDir()
	long := filepath.Join(base, strings.Repeat("lucy-ipc-pad-", 6))
	if err := os.MkdirAll(long, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TMPDIR", long)
	if _, err := allocIPCRuntimeDir(); err == nil {
		t.Fatal("an over-long runtime dir must fail fast at startup")
	}
	entries, err := os.ReadDir(long)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ipcDirPrefix) {
			t.Fatalf("residue dir left after rejection: %s", e.Name())
		}
	}
}

// The leaf mapping is derived from the child enum only; nothing else in
// the system can pick or repoint a removal path.
func TestIPCLeafDerivedFromChildEnum(t *testing.T) {
	leaf, ok := ipcSockLeaf(ChildControl)
	if !ok || leaf != "control.sock" {
		t.Fatalf("control leaf = %q, %v", leaf, ok)
	}
	leaf, ok = ipcSockLeaf(ChildMCPProxy)
	if !ok || leaf != "proxy.sock" {
		t.Fatalf("proxy leaf = %q, %v", leaf, ok)
	}
	for _, name := range []string{ChildKtxDaemon, "bogus", ""} {
		if leaf, ok := ipcSockLeaf(name); ok || leaf != "" {
			t.Fatalf("%q must own no leaf, got %q", name, leaf)
		}
	}
}

// envPut forces exactly one supervisor-owned value.
func TestEnvPutDeduplicates(t *testing.T) {
	env := []string{"A=1", "LUCY_IPC_RUNTIME_DIR=/old", "B=2"}
	got := envPut(env, "LUCY_IPC_RUNTIME_DIR", "/new")
	vals := envValues(got, "LUCY_IPC_RUNTIME_DIR")
	if len(vals) != 1 || vals[0] != "/new" {
		t.Fatalf("env = %v", got)
	}
	if len(got) != 3 || got[0] != "A=1" || got[1] != "B=2" {
		t.Fatalf("untouched keys must survive in order: %v", got)
	}
}

// Both Node children receive the same trusted dir; ktx receives nothing;
// a config-supplied override is stripped and replaced.
func TestIPCEnvInjectedIntoNodeChildrenOnly(t *testing.T) {
	t.Setenv(EnvIPCRuntimeDir, "/foreign-inherited-path")
	env := newTestEnv(t, func(cfg *Config) {
		cfg.Child(ChildMCPProxy).Env = []string{EnvIPCRuntimeDir + "=/attacker"}
	})
	env.initSpawns()

	if vals := envValues(env.procs.envs[0], EnvIPCRuntimeDir); len(vals) != 0 {
		t.Fatalf("ktx must not receive the ipc dir: %v", vals)
	}
	for i, name := range []string{ChildMCPProxy, ChildControl} {
		vals := envValues(env.procs.envs[i+1], EnvIPCRuntimeDir)
		if len(vals) != 1 || vals[0] != env.sup.ipcRuntimeDir {
			t.Fatalf("%s env injection = %v, want exactly [%s]", name, vals, env.sup.ipcRuntimeDir)
		}
	}
	if strings.Contains(strings.Join(env.procs.envs[1], "\x00"), "/attacker") {
		t.Fatal("config-supplied ipc dir must be overridden by the supervisor")
	}
}

// Respawn of the proxy cleans ONLY its own stale leaf and proceeds.
func TestIPCStaleOwnedSocketCleanedOnReplacement(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	stale := filepath.Join(env.sup.ipcRuntimeDir, "proxy.sock")
	makeStaleSocket(t, stale)

	killReplaceAndMature(env, 1001)
	if got := len(env.procs.argv); got != 4 {
		t.Fatalf("proxy replacement spawn count = %d, want 4", got)
	}
	st := stateOf(t, env.sup, ChildMCPProxy)
	if st.PID != 1003 || st.Generation != 2 {
		t.Fatalf("replacement identity = %+v", st)
	}
	if _, err := os.Lstat(stale); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("stale owned leaf must be unlinked before respawn: %v", err)
	}
	if vals := envValues(env.procs.envs[3], EnvIPCRuntimeDir); len(vals) != 1 || vals[0] != env.sup.ipcRuntimeDir {
		t.Fatalf("respawn env injection = %v", vals)
	}
	if !hasEvent(env.eventTypes(), EvIPCSocketCleaned) {
		t.Fatalf("missing %s event: %v", EvIPCSocketCleaned, env.eventTypes())
	}
}

// The other owner's leaf is preserved byte-for-byte when only the proxy
// generation is replaced.
func TestIPCOtherOwnerSocketPreserved(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	proxyStale := filepath.Join(env.sup.ipcRuntimeDir, "proxy.sock")
	controlLeaf := filepath.Join(env.sup.ipcRuntimeDir, "control.sock")
	makeStaleSocket(t, proxyStale)
	makeStaleSocket(t, controlLeaf)
	before, err := os.Lstat(controlLeaf)
	if err != nil {
		t.Fatal(err)
	}

	killReplaceAndMature(env, 1001)

	if _, err := os.Lstat(proxyStale); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("proxy leaf must be cleaned: %v", err)
	}
	after, err := os.Lstat(controlLeaf)
	if err != nil {
		t.Fatalf("control leaf must be preserved: %v", err)
	}
	if after.ModTime() != before.ModTime() || after.Mode() != before.Mode() {
		t.Fatalf("control leaf touched: %v -> %v", before.Mode(), after.Mode())
	}
	for _, ev := range env.events {
		if ev.Type == EvIPCSocketConflict && ev.Child == ChildMCPProxy {
			t.Fatalf("unexpected conflict event: %+v", ev)
		}
	}
	if st := stateOf(t, env.sup, ChildControl); st.Generation != 1 || st.PID != 1002 {
		t.Fatalf("control plane identity changed: %+v", st)
	}
}

// Fail-closed refusals: live listener, symlink, regular file and
// directory leaves are diagnosed and left untouched; the spawn is
// aborted and the conflict is audible as an event.
func TestIPCRefusesForeignOrLiveLeaves(t *testing.T) {
	cases := []struct {
		name     string
		wantKind string
		setup    func(t *testing.T, path string) func(t *testing.T)
	}{
		{
			name:     "live-listener",
			wantKind: "live-listener",
			setup: func(t *testing.T, path string) func(t *testing.T) {
				ln, err := net.Listen("unix", path)
				if err != nil {
					t.Fatalf("bind: %v", err)
				}
				t.Cleanup(func() { ln.Close() })
				return func(t *testing.T) {
					conn, err := net.DialTimeout("unix", path, time.Second)
					if err != nil {
						t.Fatalf("live listener must still accept: %v", err)
					}
					conn.Close()
				}
			},
		},
		{
			name:     "symlink",
			wantKind: "symlink",
			setup: func(t *testing.T, path string) func(t *testing.T) {
				if err := os.Symlink("/etc/hostname", path); err != nil {
					t.Fatal(err)
				}
				return func(t *testing.T) {
					st, err := os.Lstat(path)
					if err != nil || st.Mode()&os.ModeSymlink == 0 {
						t.Fatalf("symlink must remain: %v %v", st, err)
					}
					if target, _ := os.Readlink(path); target != "/etc/hostname" {
						t.Fatalf("symlink target changed: %q", target)
					}
				}
			},
		},
		{
			name:     "regular",
			wantKind: "regular",
			setup: func(t *testing.T, path string) func(t *testing.T) {
				if err := os.WriteFile(path, []byte("user-data"), 0o600); err != nil {
					t.Fatal(err)
				}
				return func(t *testing.T) {
					raw, err := os.ReadFile(path)
					if err != nil || string(raw) != "user-data" {
						t.Fatalf("regular leaf must remain intact: %q %v", raw, err)
					}
				}
			},
		},
		{
			name:     "directory",
			wantKind: "directory",
			setup: func(t *testing.T, path string) func(t *testing.T) {
				if err := os.Mkdir(path, 0o700); err != nil {
					t.Fatal(err)
				}
				return func(t *testing.T) {
					st, err := os.Lstat(path)
					if err != nil || !st.IsDir() {
						t.Fatalf("directory leaf must remain: %v %v", st, err)
					}
				}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := newTestEnv(t, nil)
			env.initSpawns()
			env.markAllReady()

			path := filepath.Join(env.sup.ipcRuntimeDir, "proxy.sock")
			untouched := tc.setup(t, path)

			killReplaceAndMature(env, 1001)

			if got := len(env.procs.argv); got != 3 {
				t.Fatalf("refused spawn must not launch a successor: argv count = %d", got)
			}
			untouched(t)
			ev := conflictEvent(env)
			if ev == nil {
				t.Fatalf("missing %s event: %v", EvIPCSocketConflict, env.eventTypes())
			}
			if ev.Detail["kind"] != tc.wantKind || ev.Detail["leaf"] != "proxy.sock" {
				t.Fatalf("conflict detail = %+v, want kind %q on proxy.sock", ev.Detail, tc.wantKind)
			}
			st := stateOf(t, env.sup, ChildMCPProxy)
			if st.Generation != 1 || st.Phase != PhaseBackoff {
				t.Fatalf("refused attempt state = %+v", st)
			}
		})
	}
}

// After the conflicting leaf disappears by itself, the next backoff tick
// recovers — the refusal is a guard, not a wedge.
func TestIPCRespawnRecoversAfterConflictCleared(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()
	env.markAllReady()

	path := filepath.Join(env.sup.ipcRuntimeDir, "proxy.sock")
	if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	killReplaceAndMature(env, 1001)
	if got := len(env.procs.argv); got != 3 {
		t.Fatalf("first attempt must be refused: %d spawns", got)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	env.step(5 * time.Second)
	env.step(0)
	if got := len(env.procs.argv); got != 4 {
		t.Fatalf("retry must spawn once the leaf is gone: %d spawns", got)
	}
	if st := stateOf(t, env.sup, ChildMCPProxy); st.Generation != 2 {
		t.Fatalf("state = %+v", st)
	}
}

// Drained-exit teardown removes the supervisor's dead socket and empty directory.
func TestIPCTeardownRemovesPerRunDir(t *testing.T) {
	env := newTestEnv(t, nil)
	env.initSpawns()

	dir := env.sup.ipcRuntimeDir
	makeStaleSocket(t, filepath.Join(dir, "proxy.sock"))
	env.sup.teardownIPCRuntimeDir()
	if _, err := os.Lstat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("runtime dir must be removed after drain: %v", err)
	}
	if env.sup.ipcRuntimeDir != "" {
		t.Fatal("runtime dir field must be cleared")
	}
	env.sup.teardownIPCRuntimeDir() // idempotent
}
