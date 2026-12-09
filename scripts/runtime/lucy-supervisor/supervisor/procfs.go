package supervisor

// Linux /proc parsing for identity, affinity and RSS evidence. All parsing
// is pure string handling so fixtures can exercise it on any platform via
// a procRoot override; only the live readers touch the real filesystem.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// procStat carries the /proc/<pid>/stat fields the supervisor relies on.
type procStat struct {
	PID        int
	PPID       int
	Nice       int
	StartTicks uint64
}

// parseProcStat parses one /proc/<pid>/stat line. comm may contain spaces
// and parentheses, so the field cursor starts after the LAST ')'.
func parseProcStat(line string) (procStat, error) {
	var st procStat
	closeIdx := strings.LastIndex(line, ")")
	openIdx := strings.Index(line, "(")
	if openIdx < 0 || closeIdx < 0 || closeIdx < openIdx {
		return st, fmt.Errorf("malformed stat line")
	}
	pid, err := strconv.Atoi(strings.TrimSpace(line[:openIdx]))
	if err != nil {
		return st, fmt.Errorf("stat pid: %w", err)
	}
	rest := strings.Fields(line[closeIdx+1:])
	// rest[0] is field 3 (state). We need field 4 (ppid), 19 (nice) and
	// 22 (starttime).
	if len(rest) < 20 {
		return st, fmt.Errorf("stat line too short: %d fields", len(rest)+2)
	}
	ppid, err := strconv.Atoi(rest[1])
	if err != nil {
		return st, fmt.Errorf("stat ppid: %w", err)
	}
	nice, err := strconv.Atoi(rest[16])
	if err != nil {
		return st, fmt.Errorf("stat nice: %w", err)
	}
	startTicks, err := strconv.ParseUint(rest[19], 10, 64)
	if err != nil {
		return st, fmt.Errorf("stat starttime: %w", err)
	}
	return procStat{PID: pid, PPID: ppid, Nice: nice, StartTicks: startTicks}, nil
}

// parseStatusValue pulls "VmRSS:\t  12345 kB" or "Cpus_allowed_list:\t0-3"
// style fields out of /proc/<pid>/status.
func parseStatusValue(content, key string) (string, bool) {
	for _, line := range strings.Split(content, "\n") {
		if idx := strings.Index(line, ":"); idx > 0 && line[:idx] == key {
			return strings.TrimSpace(line[idx+1:]), true
		}
	}
	return "", false
}

// parseStatusRSSkB returns VmRSS in kibibytes (0 when the field is absent).
func parseStatusRSSkB(content string) int64 {
	v, ok := parseStatusValue(content, "VmRSS")
	if !ok {
		return 0
	}
	fields := strings.Fields(v)
	if len(fields) == 0 {
		return 0
	}
	kb, err := strconv.ParseInt(fields[0], 10, 64)
	if err != nil {
		return 0
	}
	return kb
}

// expandCPUSet expands the Cpus_allowed_list form "0-3,7,9-10" into a
// sorted set of logical CPU ids.
func expandCPUSet(spec string) ([]int, error) {
	spec = strings.TrimSpace(spec)
	if spec == "" {
		return nil, errors.New("empty cpu list")
	}
	seen := map[int]bool{}
	var out []int
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			return nil, fmt.Errorf("malformed cpu list %q", spec)
		}
		lo, hi := part, part
		if dash := strings.IndexByte(part, '-'); dash >= 0 {
			lo, hi = part[:dash], part[dash+1:]
		}
		a, err := strconv.Atoi(lo)
		if err != nil {
			return nil, fmt.Errorf("malformed cpu list %q: %w", spec, err)
		}
		b, err := strconv.Atoi(hi)
		if err != nil {
			return nil, fmt.Errorf("malformed cpu list %q: %w", spec, err)
		}
		if a < 0 || b < a {
			return nil, fmt.Errorf("malformed cpu range %q", part)
		}
		for c := a; c <= b; c++ {
			if !seen[c] {
				seen[c] = true
				out = append(out, c)
			}
		}
	}
	sort.Ints(out)
	return out, nil
}

// formatCPUSet renders the inverse of expandCPUSet ("0,1,3" -> "0-1,3").
func formatCPUSet(cpus []int) string {
	if len(cpus) == 0 {
		return ""
	}
	sorted := append([]int(nil), cpus...)
	sort.Ints(sorted)
	var b strings.Builder
	start, prev := sorted[0], sorted[0]
	flush := func() {
		if b.Len() > 0 {
			b.WriteByte(',')
		}
		b.WriteString(strconv.Itoa(start))
		if prev != start {
			b.WriteByte('-')
			b.WriteString(strconv.Itoa(prev))
		}
	}
	for _, c := range sorted[1:] {
		if c == prev+1 {
			prev = c
			continue
		}
		flush()
		start, prev = c, c
	}
	flush()
	return b.String()
}

// procReader reads the live procfs. procRoot is a parameter so tests can
// point it at fixtures.
type procReader struct {
	root string // default "/proc"
}

func newProcReader(root string) procReader {
	if root == "" {
		root = "/proc"
	}
	return procReader{root: root}
}

func (r procReader) readStat(pid int) (procStat, error) {
	raw, err := os.ReadFile(filepath.Join(r.root, strconv.Itoa(pid), "stat"))
	if err != nil {
		return procStat{}, err
	}
	st, err := parseProcStat(string(raw))
	if err != nil {
		return procStat{}, fmt.Errorf("pid %d: %w", pid, err)
	}
	return st, nil
}

func (r procReader) readStatus(pid int) (string, error) {
	raw, err := os.ReadFile(filepath.Join(r.root, strconv.Itoa(pid), "status"))
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// allowedCPUs reads Cpus_allowed_list for a pid (0 means self).
func (r procReader) allowedCPUs(pid int) ([]int, error) {
	target := strconv.Itoa(pid)
	if pid <= 0 {
		target = "self"
	}
	raw, err := os.ReadFile(filepath.Join(r.root, target, "status"))
	if err != nil {
		return nil, err
	}
	v, ok := parseStatusValue(string(raw), "Cpus_allowed_list")
	if !ok {
		return nil, fmt.Errorf("Cpus_allowed_list missing for pid %d", pid)
	}
	return expandCPUSet(v)
}

// allStats returns stat lines for every numeric pid directory. Missing or
// raced-away pids are skipped, matching live /proc semantics.
func (r procReader) allStats() (map[int]procStat, error) {
	entries, err := os.ReadDir(r.root)
	if err != nil {
		return nil, err
	}
	out := map[int]procStat{}
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(r.root, e.Name(), "stat"))
		if err != nil {
			continue
		}
		st, err := parseProcStat(string(raw))
		if err != nil {
			continue
		}
		out[pid] = st
	}
	return out, nil
}

// treePIDs returns pid and all transitive descendants given a ppid map.
func treePIDs(stats map[int]procStat, rootPID int) []int {
	children := map[int][]int{}
	for pid, st := range stats {
		children[st.PPID] = append(children[st.PPID], pid)
	}
	var out []int
	stack := []int{rootPID}
	for len(stack) > 0 {
		pid := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if _, ok := stats[pid]; !ok {
			continue
		}
		out = append(out, pid)
		stack = append(stack, children[pid]...)
	}
	sort.Ints(out)
	return out
}

// procRSS is one process of the supervised tree (FUP-07 attribution).
type procRSS struct {
	PID      int    `json:"pid"`
	Comm     string `json:"comm,omitempty"`
	Cmd      string `json:"cmd,omitempty"`
	RSSBytes int64  `json:"rssBytes"`
}

// maxProcBreakdown bounds the per-process list written into events.
const maxProcBreakdown = 16

// treeRSSBytes sums VmRSS across the whole process subtree rooted at
// rootPID (threads live inside the same pid entry; node worker processes
// appear as separate pids and are counted).
func (r procReader) treeRSSBytes(rootPID int) (bytes int64, pids []int, err error) {
	bytes, procs, err := r.treeRSSDetail(rootPID)
	if err != nil {
		return 0, nil, err
	}
	for _, p := range procs {
		pids = append(pids, p.PID)
	}
	sort.Ints(pids)
	return bytes, pids, nil
}

// treeRSSDetail is treeRSSBytes plus the per-process breakdown, largest RSS
// first. comm/cmd are best effort (process may exit between reads).
func (r procReader) treeRSSDetail(rootPID int) (bytes int64, procs []procRSS, err error) {
	stats, err := r.allStats()
	if err != nil {
		return 0, nil, err
	}
	if _, ok := stats[rootPID]; !ok {
		return 0, nil, fmt.Errorf("root pid %d gone", rootPID)
	}
	for _, pid := range treePIDs(stats, rootPID) {
		status, err := r.readStatus(pid)
		if err != nil {
			continue // raced exit
		}
		rss := parseStatusRSSkB(status) * 1024
		bytes += rss
		comm, _ := parseStatusValue(status, "Name")
		procs = append(procs, procRSS{PID: pid, Comm: comm, Cmd: r.readCmdline(pid), RSSBytes: rss})
	}
	sort.Slice(procs, func(i, j int) bool { return procs[i].RSSBytes > procs[j].RSSBytes })
	return bytes, procs, nil
}

// readCmdline returns a short, NUL-flattened cmdline ("" when unreadable).
func (r procReader) readCmdline(pid int) string {
	raw, err := os.ReadFile(filepath.Join(r.root, strconv.Itoa(pid), "cmdline"))
	if err != nil {
		return ""
	}
	s := strings.TrimSpace(strings.ReplaceAll(string(raw), "\x00", " "))
	if len(s) > 90 {
		s = s[:90]
	}
	return s
}

// taskNices returns the nice value of every thread (task) of a pid.
func (r procReader) taskNices(pid int) (map[int]int, error) {
	dir := filepath.Join(r.root, strconv.Itoa(pid), "task")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := map[int]int{}
	for _, e := range entries {
		tid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name(), "stat"))
		if err != nil {
			continue
		}
		st, err := parseProcStat(string(raw))
		if err != nil {
			continue
		}
		out[tid] = st.Nice
	}
	return out, nil
}
