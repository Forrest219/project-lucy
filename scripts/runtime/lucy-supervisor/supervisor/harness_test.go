package supervisor

// Deterministic test harness: fake clock, fake process table, scripted
// prober and a temp-dir /proc fixture writer.

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// fakeClock is a manually stepped clock.
type fakeClock struct {
	t time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{t: time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time                  { return c.t }
func (c *fakeClock) Since(t time.Time) time.Duration { return c.t.Sub(t) }
func (c *fakeClock) Add(d time.Duration)             { c.t = c.t.Add(d) }

type fakeSignal struct {
	pgid int
	sig  syscall.Signal
}

// fakeProcs is a scripted process table. TERM and KILL optionally retire
// the tree immediately and queue the reap event (termExits).
type fakeProcs struct {
	next      int
	alive     map[int]bool
	ticks     map[int]uint64
	argv      [][]string
	envs      [][]string
	signals   []fakeSignal
	queue     []exitEvent
	termExits bool
}

func newFakeProcs() *fakeProcs {
	return &fakeProcs{next: 1000, alive: map[int]bool{}, ticks: map[int]uint64{}, termExits: true}
}

func (f *fakeProcs) Spawn(spec spawnSpec) (childHandle, error) {
	pid := f.next
	f.next++
	f.alive[pid] = true
	f.ticks[pid] = uint64(pid * 10)
	f.argv = append(f.argv, append([]string(nil), spec.argv...))
	f.envs = append(f.envs, append([]string(nil), spec.env...))
	return childHandle{PID: pid, PGID: pid, StartTicks: f.ticks[pid]}, nil
}

func (f *fakeProcs) SignalTree(h childHandle, sig syscall.Signal) error {
	f.signals = append(f.signals, fakeSignal{pgid: h.PGID, sig: sig})
	if f.termExits && (sig == syscall.SIGTERM || sig == syscall.SIGKILL) {
		name := "TERM"
		code := 143
		if sig == syscall.SIGKILL {
			name, code = "KILL", 137
		}
		f.alive[h.PID] = false
		f.queue = append(f.queue, exitEvent{PID: h.PID, Code: code, Signal: name})
	}
	return nil
}

func (f *fakeProcs) Reap() []exitEvent {
	out := f.queue
	f.queue = nil
	return out
}

func (f *fakeProcs) Alive(h childHandle) bool {
	return f.alive[h.PID] && f.ticks[h.PID] == h.StartTicks
}

// kill queues an unexpected exit, e.g. SIGKILL.
func (f *fakeProcs) kill(pid, code int, sig string) {
	f.alive[pid] = false
	f.queue = append(f.queue, exitEvent{PID: pid, Code: code, Signal: sig})
}

// recycle simulates PID reuse: same numeric pid, new identity token.
func (f *fakeProcs) recycle(pid int) {
	f.alive[pid] = true
	f.ticks[pid]++
}

// scriptedProbe returns queued errors per child address/url; default is
// success.
type scriptedProbe struct {
	errs map[string][]error
	key  func(ProbeConfig) string
}

func newScriptedProbe() *scriptedProbe {
	return &scriptedProbe{
		errs: map[string][]error{},
		key: func(c ProbeConfig) string {
			if c.Kind == ProbeHTTP {
				return c.URL
			}
			return c.Address
		},
	}
}

func (p *scriptedProbe) push(key string, err error) { p.errs[key] = append(p.errs[key], err) }

func (p *scriptedProbe) run(cfg ProbeConfig, _ time.Duration) error {
	k := p.key(cfg)
	if q := p.errs[k]; len(q) > 0 {
		err := q[0]
		p.errs[k] = q[1:]
		return err
	}
	return nil
}

// fixtureProc writes one /proc fixture entry.
func fixtureProc(t *testing.T, root string, pid int, comm string, ppid int, nice int, startTicks uint64, rssKB int64, cpus string) {
	t.Helper()
	dir := filepath.Join(root, fmt.Sprint(pid))
	if err := os.MkdirAll(filepath.Join(dir, "task", fmt.Sprint(pid)), 0o755); err != nil {
		t.Fatal(err)
	}
	// stat: pid (comm) STATE ppid ... with fields up to starttime (22);
	// nice sits at rest index 16, starttime at rest index 19.
	stat := fmt.Sprintf("%d (%s) S %d 1 1 0 -1 4194304 100 0 0 0 10 5 0 0 20 %d 1 0 %d\n",
		pid, comm, ppid, nice, startTicks)
	if err := os.WriteFile(filepath.Join(dir, "stat"), []byte(stat), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "task", fmt.Sprint(pid), "stat"), []byte(stat), 0o644); err != nil {
		t.Fatal(err)
	}
	status := fmt.Sprintf("Name:\t%s\nVmRSS:\t  %d kB\nCpus_allowed_list:\t%s\n", comm, rssKB, cpus)
	if err := os.WriteFile(filepath.Join(dir, "status"), []byte(status), 0o644); err != nil {
		t.Fatal(err)
	}
}

// testEnv assembles a fully fake supervisor in temp dirs.
type testEnv struct {
	t       *testing.T
	clock   *fakeClock
	procs   *fakeProcs
	probe   *scriptedProbe
	procDir string
	ipcDir  string
	sup     *Supervisor
	events  []Event
}

func newTestEnv(t *testing.T, tune func(*Config)) *testEnv {
	t.Helper()
	tmp := t.TempDir()
	ipcDir := filepath.Join(tmp, ".ktx-ui")
	cfg := DefaultConfig(ipcDir, tmp)
	cfg.TickMs = 500
	cfg.CgroupDir = ""
	argv := map[string][]string{
		ChildKtxDaemon: {"ktx", "mcp", "start", "--foreground"},
		ChildMCPProxy:  {"node", "proxy.js"},
		ChildControl:   {"node", "server/index.ts"},
	}
	for name, a := range argv {
		cfg.Child(name).Argv = a
	}
	if tune != nil {
		tune(cfg)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("config: %v", err)
	}
	procDir := filepath.Join(tmp, "proc")
	if err := os.MkdirAll(procDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// Own allowed CPU set for chooseCPU: 0-3 (control plane takes 3).
	if err := os.MkdirAll(filepath.Join(procDir, "self"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(procDir, "self", "status"),
		[]byte("Name:\tlucy-supervisor\nCpus_allowed_list:\t0-3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	clk := newFakeClock()
	fp := newFakeProcs()
	sp := newScriptedProbe()
	s := newWithDeps(cfg, deps{
		clock:         clk,
		procs:         fp,
		pr:            newProcReader(procDir),
		probe:         sp.run,
		procRoot:      procDir,
		selfPath:      "/fake/lucy-supervisor",
		allowNonLinux: true,
	})
	// Pre-provision the IPC runtime dir deterministically under the test
	// temp root (t.TempDir auto-cleans it; production Init allocates a
	// fresh os.MkdirTemp dir when the field is empty instead).
	ipcRT := filepath.Join(tmp, "ipc-runtime")
	if err := os.Mkdir(ipcRT, 0o700); err != nil {
		t.Fatal(err)
	}
	s.ipcRuntimeDir = ipcRT
	env := &testEnv{t: t, clock: clk, procs: fp, probe: sp, procDir: procDir, ipcDir: ipcDir, sup: s}
	s.event = func(ev Event) { env.events = append(env.events, ev) }
	s.logf = func(string, ...any) {}
	return env
}

// initSpawns runs Init: ktx=1000, proxy=1001, control-plane=1002.
func (e *testEnv) initSpawns() {
	e.t.Helper()
	if err := e.sup.Init(e.clock.Now()); err != nil {
		e.t.Fatalf("init: %v", err)
	}
}

func (e *testEnv) advance() {
	e.t.Helper()
	exits := e.procs.Reap()
	e.sup.Advance(e.clock.Now(), exits)
}

func (e *testEnv) step(d time.Duration) {
	e.clock.Add(d)
	e.advance()
}

// markAllReady admits all children through probes (no budget fixtures for
// cp unless the test wrote them).
func (e *testEnv) markAllReady() {
	e.t.Helper()
	// control-plane budget fixture: single CPU 3, nice 10.
	fixtureProc(e.t, e.procDir, 1002, "node", 1, 10, 10020, 100<<10, "3")
	e.advance()
	for _, name := range NamedChildren {
		st, _ := e.sup.ChildStateSnapshot(name)
		if st.Phase != PhaseReady {
			e.t.Fatalf("%s not ready: phase=%s", name, st.Phase)
		}
	}
}

func (e *testEnv) eventTypes() []string {
	out := make([]string, 0, len(e.events))
	for _, ev := range e.events {
		out = append(out, ev.Type)
	}
	return out
}

func hasEvent(types []string, want string) bool {
	for _, ty := range types {
		if ty == want {
			return true
		}
	}
	return false
}
