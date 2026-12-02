//go:build !linux

package supervisor

// Non-Linux stubs keep the package buildable for editor tooling on macOS.
// The supervisor contract is Linux-only (container PID 1).

import (
	"errors"
	"runtime"
)

var errNotLinux = errors.New("lucy-supervisor: resource budget enforcement requires linux; current GOOS=" + runtime.GOOS)

// LaunchAndExec always fails off Linux.
func LaunchAndExec(cpu, nice int, argv []string, env []string) error {
	return errNotLinux
}

func launcherArgv(selfPath string, cpu, nice int, argv []string) []string {
	return append([]string{}, argv...)
}

// SelfPath resolves the current executable path on this platform.
func SelfPath() (string, error) {
	return "", errNotLinux
}
