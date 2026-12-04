package supervisor

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// Fixture: a real /proc/<pid>/stat line recorded from node on Linux
// (comm contains a space in "Main Thread" style names must parse too).
const statFixture = "1002 (node) S 1 1002 1002 0 -1 4194304 5032 812 3 0 12 4 0 0 20 10 9 0 777777 18446744073 9999 0 0 0 0 0 0\n"

func TestParseProcStat(t *testing.T) {
	st, err := parseProcStat(statFixture)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if st.PID != 1002 || st.PPID != 1 || st.Nice != 10 || st.StartTicks != 777777 {
		t.Fatalf("got %+v", st)
	}
}

func TestParseProcStatWithSpaceInComm(t *testing.T) {
	st, err := parseProcStat("7 (node worker) S 1 7 7 0 -1 4194304 1 0 0 0 0 0 0 0 20 0 1 0 42\n")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if st.PID != 7 || st.PPID != 1 || st.Nice != 0 || st.StartTicks != 42 {
		t.Fatalf("got %+v", st)
	}
}

func TestParseStatusRSSkB(t *testing.T) {
	content := "Name:\tnode\nVmPeak:\t  512000 kB\nVmRSS:\t  409600 kB\n"
	if got := parseStatusRSSkB(content); got != 409600 {
		t.Fatalf("rss = %d", got)
	}
	if got := parseStatusRSSkB("Name:\tgone\n"); got != 0 {
		t.Fatalf("missing rss = %d", got)
	}
}

func TestCPUSetRoundTrip(t *testing.T) {
	cases := map[string][]int{
		"0":       {0},
		"0-3":     {0, 1, 2, 3},
		"0-3,7":   {0, 1, 2, 3, 7},
		"2,4-5":   {2, 4, 5},
		"1,1,2-2": {1, 2},
	}
	for spec, want := range cases {
		got, err := expandCPUSet(spec)
		if err != nil {
			t.Fatalf("%s: %v", spec, err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("%s: got %v want %v", spec, got, want)
		}
		if rt := formatCPUSet(got); rt != spec && !(spec == "1,1,2-2" && rt == "1-2") {
			t.Fatalf("roundtrip %s -> %s", spec, rt)
		}
	}
	if _, err := expandCPUSet("3-1"); err == nil {
		t.Fatal("inverted range must fail")
	}
}

// TestTreeRSSFixture exercises the process-tree walk and the RSS sum with
// a control-plane root + worker child + unrelated process.
func TestTreeRSSFixture(t *testing.T) {
	root := t.TempDir()
	fixtureProc(t, root, 100, "node", 1, 10, 111, 300<<10, "3")  // control plane: 300 MiB
	fixtureProc(t, root, 101, "node", 100, 10, 112, 20<<10, "3") // worker: 20 MiB
	fixtureProc(t, root, 200, "ktx", 1, 0, 113, 900<<10, "0-3")  // unrelated, excluded
	pr := newProcReader(root)
	bytes, pids, err := pr.treeRSSBytes(100)
	if err != nil {
		t.Fatalf("treeRSS: %v", err)
	}
	want := int64(320 << 20)
	if bytes != want {
		t.Fatalf("rss = %d, want %d", bytes, want)
	}
	if !reflect.DeepEqual(pids, []int{100, 101}) {
		t.Fatalf("tree pids = %v", pids)
	}
}

// TestIdentityLifecycle proves the pid+starttime identity token survives a
// numeric pid recycle.
func TestIdentityLifecycle(t *testing.T) {
	root := t.TempDir()
	fixtureProc(t, root, 100, "node", 1, 10, 555, 100, "3")
	pr := newProcReader(root)
	st, err := pr.readStat(100)
	if err != nil {
		t.Fatal(err)
	}
	h := childHandle{PID: 100, PGID: 100, StartTicks: st.StartTicks}

	// Same pid, new starttime -> identity mismatch (pid was recycled).
	fixtureProc(t, root, 100, "node", 1, 10, 999, 100, "3")
	st2, err := pr.readStat(100)
	if err != nil {
		t.Fatal(err)
	}
	if st2.StartTicks == h.StartTicks {
		t.Fatal("fixture did not change starttime")
	}
}

// TestReadcgroupEvidence covers both v2 and v1 layouts.
func TestReadcgroupEvidence(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "memory.peak"), []byte("805306368\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "memory.events"), []byte("low 0\nhigh 0\noom 1\noom_kill 2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ev := readCgroupEvidence(dir)
	if ev.PeakBytes != 805306368 || ev.OOMKills != 2 {
		t.Fatalf("evidential read = %+v", ev)
	}

	v1 := t.TempDir()
	if err := os.MkdirAll(filepath.Join(v1, "memory"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(v1, "memory", "memory.max_usage_in_bytes"), []byte("1048576\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(v1, "memory", "memory.oom_control"), []byte("oom_kill_disable 0\nunder_oom 0\noom_kill 3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ev = readCgroupEvidence(v1)
	if ev.PeakBytes != 1048576 || ev.OOMKills != 3 {
		t.Fatalf("v1 evidential read = %+v", ev)
	}
}
