package supervisor

// Control-plane Linux resource budget: pure decision logic. Nothing here
// touches cgroups; thresholds are supervised, not hard caps.

import (
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
)

// mib converts mebibytes to bytes.
func mib(v int64) int64 { return v * 1024 * 1024 }

// chooseCPU resolves the single allowed logical CPU for the control-plane
// subtree. A configured cpu >= 0 must be inside the supervisor's own
// allowed set; -1 selects the highest-numbered allowed logical CPU so the
// data path keeps the lower ids.
func chooseCPU(allowed []int, configured int) (int, error) {
	if len(allowed) == 0 {
		return 0, fmt.Errorf("supervisor has no allowed CPUs to assign")
	}
	if configured < 0 {
		return allowed[len(allowed)-1], nil
	}
	for _, c := range allowed {
		if c == configured {
			return configured, nil
		}
	}
	return 0, fmt.Errorf("configured cpu %d not in supervisor allowed set %v", configured, allowed)
}

// rssDecision is the Spec lucy-20261202 §5 memory ladder:
//
//	treeRSS >= replaceAt          -> replace lucy-control-plane only
//	treeRSS >= pauseAt            -> pause admission of heavy governance tasks
//	paused && treeRSS < releaseAt -> resume admission (hysteresis)
type rssDecision struct {
	Paused  bool
	Replace bool
}

func decideRSS(treeBytes, pauseAt, replaceAt, hysteresis int64, paused bool) rssDecision {
	if replaceAt > 0 && treeBytes >= replaceAt {
		return rssDecision{Paused: true, Replace: true}
	}
	if !paused && treeBytes >= pauseAt {
		return rssDecision{Paused: true}
	}
	if paused && treeBytes < pauseAt-hysteresis {
		return rssDecision{Paused: false}
	}
	return rssDecision{Paused: paused}
}

// EnvV8OldSpaceMiB hands the enforced V8 old-gen budget to children whose
// argv[0] is a wrapper script (not node), so injectHeapFlag cannot reach the
// real node exec. The wrapper must turn it into --max-old-space-size.
const EnvV8OldSpaceMiB = "LUCY_V8_OLD_SPACE_MIB"

// nodeHeapFlag reports whether argv already pins --max-old-space-size and
// with what value.
func nodeHeapFlag(argv []string) (present bool, value int, err error) {
	for i, a := range argv {
		if strings.HasPrefix(a, "--max-old-space-size=") {
			v, convErr := strconv.Atoi(strings.TrimPrefix(a, "--max-old-space-size="))
			if convErr != nil {
				return true, 0, fmt.Errorf("invalid %q: %w", a, convErr)
			}
			return true, v, nil
		}
		// Only scan the executable + its node flags, never script args.
		if i > 0 && !strings.HasPrefix(a, "-") {
			break
		}
	}
	return false, 0, nil
}

func isNodeExecutable(argv0 string) bool {
	base := filepath.Base(argv0)
	return base == "node" || strings.HasPrefix(base, "node")
}

// checkNodeHeapFlag enforces the V8 old-gen budget contract: a node
// control-plane argv must either omit the flag (the supervisor injects it)
// or pin exactly the configured MiB.
func checkNodeHeapFlag(argv []string, wantMiB int) error {
	if len(argv) == 0 || !isNodeExecutable(argv[0]) || wantMiB <= 0 {
		return nil
	}
	present, value, err := nodeHeapFlag(argv)
	if err != nil {
		return err
	}
	if present && value != wantMiB {
		return fmt.Errorf("argv pins --max-old-space-size=%d but the budget requires %d MiB", value, wantMiB)
	}
	return nil
}

// injectHeapFlag returns argv with --max-old-space-size=<MiB> guaranteed
// right after the node executable. It only runs after checkNodeHeapFlag.
func injectHeapFlag(argv []string, wantMiB int) []string {
	if len(argv) == 0 || !isNodeExecutable(argv[0]) || wantMiB <= 0 {
		return argv
	}
	present, _, err := nodeHeapFlag(argv)
	if err != nil || present {
		return argv
	}
	out := make([]string, 0, len(argv)+1)
	out = append(out, argv[0], "--max-old-space-size="+strconv.Itoa(wantMiB))
	return append(out, argv[1:]...)
}

// budgetVerifyResult explains the post-launch affinity/nice evidence that
// the supervisor must confirm before admitting the control plane ready
// (Spec lucy-20261202 §5 CPU row).
type budgetVerifyResult struct {
	CPUs           []int
	CPUList        string
	Nice           int
	AffinityOK     bool
	NiceOK         bool
	ThreadsScanned int
}

// verifyBudget reads /proc evidence for the freshly spawned child.
func verifyBudget(pr procReader, pid, wantCPU, wantNice int) budgetVerifyResult {
	res := budgetVerifyResult{}
	cpus, err := pr.allowedCPUs(pid)
	if err == nil {
		res.CPUs = cpus
		res.CPUList = formatCPUSet(cpus)
		res.AffinityOK = len(cpus) == 1 && cpus[0] == wantCPU
	}
	if st, err := pr.readStat(pid); err == nil {
		res.Nice = st.Nice
		res.NiceOK = st.Nice == wantNice
	}
	if tasks, err := pr.taskNices(pid); err == nil {
		res.ThreadsScanned = len(tasks)
		for _, n := range tasks {
			if n != wantNice {
				res.NiceOK = false
			}
		}
	}
	return res
}
