package supervisor

// Control-plane process-tree RSS supervision and best-effort container
// evidence (cgroup memory.peak / memory.events). Read-only: the supervisor
// deliberately does NOT write cgroup limits - the budget is a supervised
// soft contract, never a hard cgroup cap.

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// admissionPauseFile is the integration point T05 control-plane code polls
// to stop admitting heavy governance tasks. Presence == paused.
const admissionPauseFile = "lucy-control-plane.admission-pause"

// rssMonitorInterval aligns the legacy 2s supervisor tick.
const rssMonitorInterval = 2 * time.Second

// Spec lucy-20261202 §5 v1.1 replacement policy: the control plane is replaced
// only after rssReplaceSamples consecutive samples at or above the replace
// line, and never inside the startup grace (over-line there only pauses).
// Short-lived helper children (diagnostic collector, ktx status) overlap the
// main process for ~1 s; a single sample must not turn that into a replacement.
const (
	rssReplaceSamples = 2
	rssReplaceGrace   = 90 * time.Second
)

// advanceRSSMonitor samples the control-plane tree RSS and applies the
// 576 MiB pause / 640 MiB replace ladder.
func (s *Supervisor) advanceRSSMonitor(rt *childRT, now time.Time) {
	if rt.h.PID <= 0 || !rt.stopAskedAt.IsZero() || now.Sub(rt.lastRSSAt) < rssMonitorInterval {
		return
	}
	if !s.deps.procs.Alive(rt.h) {
		return
	}
	// During drain the tree is going away anyway.
	if s.drain.active {
		return
	}
	rt.lastRSSAt = now
	treeBytes, procs, err := s.deps.pr.treeRSSDetail(rt.h.PID)
	if err != nil {
		// Process vanished between probes; the exit event will catch up.
		return
	}
	rt.rssTreeBytes = treeBytes
	rt.rssTreeProcs = len(procs)
	if rt.st.Budget == nil {
		rt.st.Budget = &BudgetState{CPU: -1, Nice: -1}
	}
	rt.st.Budget.RSSTreeBytes = treeBytes
	rt.st.Budget.RSSTreeProcs = len(procs)
	if treeBytes > rt.st.Budget.RSSPeakBytes {
		rt.st.Budget.RSSPeakBytes = treeBytes
	}

	b := rt.cfg.Budget
	pauseAt := mib(b.RSSPauseMiB)
	replaceAt := mib(b.RSSReplaceMiB)
	hysteresis := mib(b.RSSPauseHysteresisMiB)
	verdict := decideRSS(treeBytes, pauseAt, replaceAt, hysteresis, rt.st.Budget.AdmissionPaused)

	if verdict.Paused && !rt.st.Budget.AdmissionPaused {
		rt.st.Budget.AdmissionPaused = true
		rt.st.Budget.AdmissionReason = "rss-tree"
		s.writeAdmissionPause(now, treeBytes, pauseAt)
		s.event(Event{Type: EvBudgetPause, Child: rt.cfg.Name, PID: rt.h.PID, Generation: rt.st.Generation,
			Detail: map[string]any{
				"rssTreeBytes": treeBytes, "pauseAtBytes": pauseAt, "procs": len(procs),
				"procBreakdown": procBreakdown(procs),
			}})
		s.logf("ADMISSION PAUSE %s: tree RSS %d MiB >= %d MiB", rt.cfg.Name, treeBytes/(1024*1024), b.RSSPauseMiB)
		s.persist(rt)
	}
	if !verdict.Paused && rt.st.Budget.AdmissionPaused {
		rt.st.Budget.AdmissionPaused = false
		rt.st.Budget.AdmissionReason = ""
		s.dropAdmissionPause()
		s.event(Event{Type: EvBudgetResume, Child: rt.cfg.Name, Generation: rt.st.Generation,
			Detail: map[string]any{"rssTreeBytes": treeBytes}})
		s.logf("admission resumed %s: tree RSS %d MiB", rt.cfg.Name, treeBytes/(1024*1024))
		s.persist(rt)
	}
	if verdict.Replace {
		rt.replaceStreak++
	} else {
		rt.replaceStreak = 0
	}
	if verdict.Replace && rt.replaceStreak < rssReplaceSamples {
		s.logf("RSS over replace line on %s (%d MiB, sample %d/%d); waiting for confirmation",
			rt.cfg.Name, treeBytes/(1024*1024), rt.replaceStreak, rssReplaceSamples)
	} else if verdict.Replace && now.Sub(rt.startedAt) < rssReplaceGrace {
		s.logf("RSS over replace line on %s (%d MiB) inside the %s startup grace; pause only",
			rt.cfg.Name, treeBytes/(1024*1024), rssReplaceGrace)
	} else if verdict.Replace {
		rt.replaceStreak = 0
		s.event(Event{Type: EvBudgetReplace, Child: rt.cfg.Name, PID: rt.h.PID, Generation: rt.st.Generation,
			Detail: map[string]any{
				"rssTreeBytes": treeBytes, "replaceAtBytes": replaceAt, "procs": len(procs),
				"procBreakdown": procBreakdown(procs),
			}})
		s.logf("RSS REPLACE %s: tree RSS %d MiB >= %d MiB; only %s is replaced",
			rt.cfg.Name, treeBytes/(1024*1024), b.RSSReplaceMiB, rt.cfg.Name)
		s.replaceChild(rt, now, "rss-replace")
	}
}

// writeAdmissionPause publishes the marker atomically.
func (s *Supervisor) writeAdmissionPause(now time.Time, rssBytes, pauseAt int64) {
	content := []byte(`{"paused":true,"reason":"rss-tree","rssTreeBytes":` +
		strconv.FormatInt(rssBytes, 10) +
		`,"pauseAtBytes":` + strconv.FormatInt(pauseAt, 10) +
		`,"at":"` + utcMillis(now) + `"}` + "\n")
	if err := writeAtomic(filepath.Join(s.cfg.IpcDir, admissionPauseFile), content, 0o644); err != nil {
		s.logf("admission pause marker write failed: %v", err)
	}
}

func (s *Supervisor) dropAdmissionPause() {
	_ = os.Remove(filepath.Join(s.cfg.IpcDir, admissionPauseFile))
}

// cgroupEvidence is the best-effort container-level memory evidence.
type cgroupEvidence struct {
	PeakBytes int64
	OOMKills  int64
}

// readCgroupEvidence reads cgroup v2 files first, falling back to v1.
// Everything is read-only and failures are simply absent evidence.
func readCgroupEvidence(dir string) cgroupEvidence {
	var ev cgroupEvidence
	if dir == "" {
		return ev
	}
	if raw, err := os.ReadFile(filepath.Join(dir, "memory.peak")); err == nil {
		if v, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64); err == nil {
			ev.PeakBytes = v
		}
	} else if raw, err := os.ReadFile(filepath.Join(dir, "memory", "memory.max_usage_in_bytes")); err == nil {
		if v, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64); err == nil {
			ev.PeakBytes = v
		}
	}
	if raw, err := os.ReadFile(filepath.Join(dir, "memory.events")); err == nil {
		ev.OOMKills = parseKeyedCounter(string(raw), "oom_kill")
	} else if raw, err := os.ReadFile(filepath.Join(dir, "memory", "memory.oom_control")); err == nil {
		for _, line := range strings.Split(string(raw), "\n") {
			if v, ok := strings.CutPrefix(line, "oom_kill "); ok {
				if n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64); err == nil {
					ev.OOMKills = n
				}
			}
		}
	}
	return ev
}

func parseKeyedCounter(content, key string) int64 {
	for _, line := range strings.Split(content, "\n") {
		fields := strings.Fields(line)
		if len(fields) == 2 && fields[0] == key {
			if v, err := strconv.ParseInt(fields[1], 10, 64); err == nil {
				return v
			}
		}
	}
	return 0
}

// sampleContainerEvidence attaches container-level facts to the control
// plane budget state and raises an event when the OOM counter moves.
func (s *Supervisor) sampleContainerEvidence(now time.Time) {
	if s.cfg.CgroupDir == "" {
		return
	}
	ev := readCgroupEvidence(s.cfg.CgroupDir)
	rt, ok := s.children[ChildControl]
	if !ok || rt.st.Budget == nil {
		return
	}
	rt.st.Budget.ContainerPeakB = ev.PeakBytes
	rt.st.Budget.ContainerOOMKills = ev.OOMKills
	if ev.OOMKills > s.lastOOMKills {
		s.event(Event{Type: EvContainerOOM, Detail: map[string]any{
			"oomKills": ev.OOMKills,
			"previous": s.lastOOMKills,
			"note":     "whole-container OOM is a shared failure domain; NOT a control-plane budget kill",
		}})
		s.logf("container OOM counter increased: %d -> %d", s.lastOOMKills, ev.OOMKills)
	}
	s.lastOOMKills = ev.OOMKills
}

// procBreakdown trims the per-process list to the event bound (largest RSS
// first; the list is already sorted by treeRSSDetail).
func procBreakdown(procs []procRSS) []procRSS {
	if len(procs) > maxProcBreakdown {
		return procs[:maxProcBreakdown]
	}
	return procs
}
