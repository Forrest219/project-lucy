package supervisor

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestIPCTeardownPreservesUnexpectedLeaf(t *testing.T) {
	dir, err := allocIPCRuntimeDir()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	foreign := filepath.Join(dir, "control.sock")
	if err := os.WriteFile(foreign, []byte("fixture inode"), 0o600); err != nil {
		t.Fatal(err)
	}
	stale := filepath.Join(dir, "proxy.sock")
	socket, err := net.ListenUnix("unix", &net.UnixAddr{Name: stale, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	socket.SetUnlinkOnClose(false)
	if err := socket.Close(); err != nil {
		t.Fatal(err)
	}

	supervisor := &Supervisor{ipcRuntimeDir: dir, logf: t.Logf}
	supervisor.teardownIPCRuntimeDir()
	if got, err := os.ReadFile(foreign); err != nil || string(got) != "fixture inode" {
		t.Fatalf("unexpected inode changed: bytes=%q err=%v", got, err)
	}
	if _, err := os.Lstat(stale); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("owned dead socket should be removed: %v", err)
	}
}

func TestIPCEnvironmentRejectsInheritedNamespace(t *testing.T) {
	inherited := []string{"OTHER=retained", EnvIPCRuntimeDir + "=/wrong", EnvIPCRuntimeDir + "=/duplicate"}
	if got := envPut(inherited, EnvIPCRuntimeDir, ""); !reflect.DeepEqual(got, []string{"OTHER=retained"}) {
		t.Fatalf("environment for an IPC-unrelated child contains inherited state: %v", got)
	}
}
