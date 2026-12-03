package supervisor

// REQ-0171 pre-T05 slice: Unix Domain Socket namespace ownership.
//
// The supervisor is the single owner of the local IPC namespace shared by
// the two Node children of the Spec lucy-20261202 §1 topology:
//
//   - Clean startup allocates ONE fresh private runtime directory below
//     the secure tmp area (os.MkdirTemp; mode 0700, randomized per run,
//     e.g. /tmp/lucy-ipc-XXXXXXXXX). The path must stay short: Linux
//     socket paths are hard-capped near 103-108 bytes.
//   - The directory carries exactly two socket leaves, one bound by its
//     owning child: lucy-control-plane -> control.sock and
//     lucy-mcp-proxy -> proxy.sock. The leaf name is derived from the
//     child enum inside this file; no child config, flag or environment
//     value can supply an arbitrary removal path. ktx-daemon owns no
//     leaf (TCP 7878 only).
//   - Both Node children receive the SAME trusted directory through the
//     EnvIPCRuntimeDir environment variable. T05 entry wiring consumes
//     it as follows: control-plane listens on <dir>/control.sock while
//     the proxy dials that leaf; the proxy listens on <dir>/proxy.sock
//     while the control plane dials that one. Wire schema/Auth are the
//     T03 transport contract (webui/server/ipc/uds-provider.ts), which
//     declares that the transport itself never removes existing leaves.
//   - Before spawning a replacement generation, the supervisor removes
//     ONLY that child's own leaf, and only when it is a dead socket:
//     the previous process is always reaped first (handleExit -> backoff
//     -> spawn ordering), and a live probe then verifies that no
//     descendant of the old generation still listens. A regular file,
//     symlink, directory, other unexpected type, live listener or
//     ambiguous probe is left untouched with an ipc_socket_conflict
//     diagnostic event, and the spawn is aborted (backoff/circuit
//     accounting applies).
//   - On shutdown the supervisor removes its own stale sockets and
//     the empty namespace after the children have settled.
//
// Race model, narrowed deliberately: the 0700 private directory admits
// only the supervisor UID, and the sole authorized binder of each leaf
// is the current generation of its owning child. Generations never
// overlap the cleanup window (reaped before respawn; probed before
// unlink), so the probe->unlink sequence cannot race a legitimate new
// binder. No TCP admin endpoint is introduced by this slice.

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// EnvIPCRuntimeDir names the environment variable that carries the
// supervisor-owned private IPC directory to the two Node children.
// Consumed by the T05 entry wiring; never read back by the supervisor.
const EnvIPCRuntimeDir = "LUCY_IPC_RUNTIME_DIR"

// ipcDirPrefix prefixes the per-run MkdirTemp directory name.
const ipcDirPrefix = "lucy-ipc-"

// ipcProbeTimeout bounds the live-listener dial. A stale socket answers
// with ECONNREFUSED immediately; the timeout only caps pathological
// backlog stalls and is treated as fail-closed (refusal).
const ipcProbeTimeout = 250 * time.Millisecond

// maxIPCPathBytes mirrors the transport's MAX_SOCKET_PATH_BYTES guard
// (webui/server/ipc/uds-provider.ts): beyond ~103 bytes a Linux socket
// bind is impossible, so allocation fails fast instead of producing a
// directory no child could ever use.
const maxIPCPathBytes = 103

// ipcSockLeaf derives the owned socket leaf from the child enum. The
// second return value is false for children without an IPC leaf (ktx,
// unknown names): they get neither environment injection nor cleanup.
func ipcSockLeaf(child string) (string, bool) {
	switch child {
	case ChildControl:
		return "control.sock", true
	case ChildMCPProxy:
		return "proxy.sock", true
	default:
		return "", false
	}
}

// ipcRefusalError is the fail-closed cleanup refusal. kind is one of
// regular | symlink | directory | unexpected-type | live-listener |
// probe-error | lstat-error.
type ipcRefusalError struct {
	kind   string
	leaf   string
	detail string
}

func (e *ipcRefusalError) Error() string {
	if e.detail != "" {
		return fmt.Sprintf("ipc leaf %q untouched (%s): %s", e.leaf, e.kind, e.detail)
	}
	return fmt.Sprintf("ipc leaf %q untouched (%s)", e.leaf, e.kind)
}

// allocIPCRuntimeDir creates the fresh private directory for one
// supervisor run. The path length of every derivable leaf is validated
// eagerly so an absurd TMPDIR fails at startup, not mid-fly.
func allocIPCRuntimeDir() (string, error) {
	base, err := filepath.Abs(os.TempDir())
	if err != nil {
		return "", fmt.Errorf("ipc runtime base: %w", err)
	}
	dir, err := os.MkdirTemp(base, ipcDirPrefix)
	if err != nil {
		return "", fmt.Errorf("ipc runtime dir: %w", err)
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		_ = os.Remove(dir)
		return "", fmt.Errorf("ipc runtime dir permissions: %w", err)
	}
	for _, name := range []string{ChildControl, ChildMCPProxy} {
		leaf, _ := ipcSockLeaf(name)
		if p := filepath.Join(dir, leaf); len(p) > maxIPCPathBytes {
			_ = os.Remove(dir)
			return "", fmt.Errorf("ipc leaf path %q exceeds %d bytes (shorten TMPDIR)", p, maxIPCPathBytes)
		}
	}
	return dir, nil
}

// probeIPCListener attempts one bounded dial of the leaf. nil means a
// live listener answered; ECONNREFUSED means the inode is a dead socket
// left by a reaped generation; anything else is ambiguous.
func probeIPCListener(path string) error {
	conn, err := net.DialTimeout("unix", path, ipcProbeTimeout)
	if err != nil {
		return err
	}
	_ = conn.Close()
	return nil
}

// cleanOwnedIPCSocket removes a dead socket leaf that belongs to the
// previous generation of its owning child. It reports whether it removed
// anything. Everything that could belong to someone else — a live
// listener, a symlink, a regular file, a directory, any other node — is
// refused and left exactly as found.
func cleanOwnedIPCSocket(path string) (bool, error) {
	st, err := os.Lstat(path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return false, nil
	case err != nil:
		return false, &ipcRefusalError{kind: "lstat-error", leaf: path, detail: err.Error()}
	}
	if st.Mode().Type() != os.ModeSocket {
		kind := "unexpected-type"
		switch {
		case st.Mode().IsRegular():
			kind = "regular"
		case st.Mode()&os.ModeSymlink != 0:
			kind = "symlink"
		case st.IsDir():
			kind = "directory"
		}
		return false, &ipcRefusalError{kind: kind, leaf: path, detail: st.Mode().String()}
	}
	if err := probeIPCListener(path); err == nil {
		return false, &ipcRefusalError{kind: "live-listener", leaf: path}
	} else if !errors.Is(err, syscall.ECONNREFUSED) {
		return false, &ipcRefusalError{kind: "probe-error", leaf: path, detail: err.Error()}
	}
	// Dead socket inode from a reaped generation: unlink it so the
	// successor bind cannot collide (EADDRINUSE).
	latest, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, &ipcRefusalError{kind: "lstat-error", leaf: path, detail: err.Error()}
	}
	if latest.Mode().Type() != os.ModeSocket || !os.SameFile(st, latest) {
		return false, &ipcRefusalError{kind: "leaf-changed", leaf: path}
	}
	err = os.Remove(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("remove stale ipc leaf %q: %w", path, err)
	}
	return true, nil
}

// prepareOwnedIPCLeaf enforces the stale-leaf contract before one spawn
// attempt (boot is a no-op: the fresh per-run directory starts empty).
// A refusal is recorded like a spawn failure and aborts the attempt.
func (s *Supervisor) prepareOwnedIPCLeaf(rt *childRT, leaf string, now time.Time, reason string) error {
	if s.ipcRuntimeDir == "" {
		return nil
	}
	path := filepath.Join(s.ipcRuntimeDir, leaf)
	removed, err := cleanOwnedIPCSocket(path)
	if err != nil {
		rt.backoffLevel++
		rt.recordRestart(now, "spawn-failed-ipc:"+reason)
		kind := "error"
		var refusal *ipcRefusalError
		if errors.As(err, &refusal) {
			kind = refusal.kind
		}
		s.event(Event{Type: EvIPCSocketConflict, Child: rt.cfg.Name, Generation: rt.st.Generation,
			Detail: map[string]any{"leaf": leaf, "kind": kind, "reason": err.Error()}})
		s.logf("%s: %v — spawn aborted, leaf left in place", rt.cfg.Name, err)
		return err
	}
	if removed {
		s.event(Event{Type: EvIPCSocketCleaned, Child: rt.cfg.Name, Generation: rt.st.Generation,
			Detail: map[string]any{"leaf": leaf}})
		s.logf("%s: removed stale ipc leaf %s before respawn", rt.cfg.Name, leaf)
	}
	return nil
}

// envPut removes every prior assignment. An empty value omits the key
// entirely for children that do not participate in this IPC namespace.
func envPut(env []string, key, value string) []string {
	prefix := key + "="
	out := make([]string, 0, len(env)+1)
	for _, kv := range env {
		if strings.HasPrefix(kv, prefix) {
			continue
		}
		out = append(out, kv)
	}
	if value == "" {
		return out
	}
	return append(out, prefix+value)
}

// teardownIPCRuntimeDir releases its own dead leaves after drain. It leaves
// unexpected objects in place for diagnosis and only removes an empty directory.
func (s *Supervisor) teardownIPCRuntimeDir() {
	if s.ipcRuntimeDir == "" {
		return
	}
	for _, name := range []string{ChildControl, ChildMCPProxy} {
		leaf, _ := ipcSockLeaf(name)
		if _, err := cleanOwnedIPCSocket(filepath.Join(s.ipcRuntimeDir, leaf)); err != nil {
			s.logf("ipc runtime shutdown cleanup: %v", err)
		}
	}
	if err := os.Remove(s.ipcRuntimeDir); err != nil && !errors.Is(err, os.ErrNotExist) {
		s.logf("ipc runtime dir cleanup %s failed: %v", s.ipcRuntimeDir, err)
	}
	s.ipcRuntimeDir = ""
}
