//go:build linux

package supervisor

// Linux launch-time enforcement: the supervisor re-executes itself as
// `lucy-supervisor launch --cpu N --nice M -- argv...`. The wrapper sets
// CPU affinity and niceness on its own thread BEFORE execve, so every
// thread and worker the control plane spawns afterwards inherits the same
// single logical CPU and priority. That is the "launch affinity" contract
// from Spec lucy-20261202 §5 — enforced at exec, not chased afterwards.

import (
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"syscall"
	"unsafe"
)

// cpuSet mirrors kernel cpu_set_t (1024 bits).
type cpuSet [16]uint64

func (m *cpuSet) set(cpu int) {
	if cpu < 0 || cpu >= 1024 {
		return
	}
	m[cpu/64] |= 1 << (uint(cpu) % 64)
}

func schedSetAffinity(mask *cpuSet) error {
	_, _, errno := syscall.RawSyscall(syscall.SYS_SCHED_SETAFFINITY, 0,
		unsafe.Sizeof(*mask), uintptr(unsafe.Pointer(mask)))
	if errno != 0 {
		return errno
	}
	return nil
}

func schedGetAffinity(mask *cpuSet) error {
	_, _, errno := syscall.RawSyscall(syscall.SYS_SCHED_GETAFFINITY, 0,
		unsafe.Sizeof(*mask), uintptr(unsafe.Pointer(mask)))
	if errno != 0 {
		return errno
	}
	return nil
}

// prioProcess is getpriority/setpriority "which" for per-process targets.
const prioProcess = 0

func setNice(nice int) error {
	_, _, errno := syscall.RawSyscall(syscall.SYS_SETPRIORITY, prioProcess, 0, uintptr(nice))
	if errno != 0 {
		return errno
	}
	return nil
}

// LaunchAndExec applies cpu/nice then execs argv. It never returns on
// success. unsignedNice is passed as-is; the kernel clamps >19 to 19.
func LaunchAndExec(cpu, nice int, argv []string, env []string) error {
	if len(argv) == 0 {
		return fmt.Errorf("launch: empty argv")
	}
	path, err := exec.LookPath(argv[0])
	if err != nil {
		return fmt.Errorf("launch: %w", err)
	}
	// Affinity and niceness apply to the calling Linux thread.
	runtime.LockOSThread()
	if cpu >= 0 {
		var mask cpuSet
		mask.set(cpu)
		if err := schedSetAffinity(&mask); err != nil {
			return fmt.Errorf("launch: sched_setaffinity cpu=%d: %w", cpu, err)
		}
	}
	if err := setNice(nice); err != nil {
		return fmt.Errorf("launch: setpriority nice=%d: %w", nice, err)
	}
	return syscall.Exec(path, argv, env)
}

// launcherArgv wraps a child argv with the self re-exec launcher when the
// child carries a budget. selfPath should be /proc/self/exe resolved.
func launcherArgv(selfPath string, cpu, nice int, argv []string) []string {
	out := []string{selfPath, "launch", "--cpu", strconv.Itoa(cpu), "--nice", strconv.Itoa(nice), "--"}
	return append(out, argv...)
}

// SelfPath resolves the current executable for the launcher re-exec.
func SelfPath() (string, error) {
	return os.Readlink("/proc/self/exe")
}
