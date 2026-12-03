package main

import "testing"

func TestCheckMode(t *testing.T) {
	dir := t.TempDir()
	code := realMain([]string{
		"-ipc-dir", dir + "/.ktx-ui",
		"-ktx-daemon-argv", `["ktx","mcp","start","--foreground"]`,
		"-lucy-mcp-proxy-argv", `["node","proxy.js"]`,
		"-lucy-control-plane-argv", `["node","server/index.ts"]`,
		"-check",
	})
	if code != 0 {
		t.Fatalf("-check exit = %d", code)
	}
}

func TestMissingArgvFails(t *testing.T) {
	code := realMain([]string{"-check"})
	if code != 2 {
		t.Fatalf("missing argv must exit 2, got %d", code)
	}
}

func TestConflictingHeapPinFails(t *testing.T) {
	dir := t.TempDir()
	code := realMain([]string{
		"-ipc-dir", dir + "/.ktx-ui",
		"-ktx-daemon-argv", `["ktx"]`,
		"-lucy-mcp-proxy-argv", `["node","proxy.js"]`,
		"-lucy-control-plane-argv", `["node","--max-old-space-size=512","server/index.ts"]`,
		"-check",
	})
	if code != 2 {
		t.Fatalf("conflicting heap pin must exit 2, got %d", code)
	}
}
