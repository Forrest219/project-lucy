package supervisor

// ktx-daemon reload state machine: serves ktx-reload.request while the
// daemon is running, preserving the Spec 191 receipt semantics:
//
//	idle -> (request) -> stopping -> starting -> (digest compare) -> receipt
//
// Expired requests and drain-in-progress are answered with a failed
// receipt WITHOUT touching the daemon, mirroring the legacy behavior.

import "time"

// reload steps.
const (
	rlIdle     = "idle"
	rlStopping = "stopping"
	rlStarting = "starting"
)

type reloadFSM struct {
	rc       *reloadChannel
	step     string
	req      *ReloadRequest
	deadline time.Time
	// loadedDigest is the ktx.yaml digest observed between stop and start;
	// a change during startup voids the "loaded" confirmation.
	loadedDigest string
	stopSentAt   time.Time
}

func newReloadFSM(rc *reloadChannel) *reloadFSM {
	return &reloadFSM{rc: rc, step: rlIdle}
}

// tick is called from the supervisor's housekeeping loop.
func (f *reloadFSM) tick(s *Supervisor, rt *childRT, now time.Time) {
	switch f.step {
	case rlIdle:
		req, err := f.rc.consumeRequest()
		if err != nil {
			s.logf("ktx-reload: %v", err)
			return
		}
		if req == nil {
			return
		}
		s.event(Event{Type: EvReloadRequest, Child: ChildKtxDaemon,
			Detail: map[string]any{"requestId": req.RequestID}})
		deadline := time.UnixMilli(f.rc.deadlineMs(req, now))
		// Expired or draining work must never restart KTX later.
		if s.drain.active || now.After(deadline) {
			f.fail(now, req.RequestID, "执行层重载请求已过期或服务正在停止；未停止执行层")
			s.publishHeartbeat(now)
			return
		}
		f.req = req
		f.deadline = deadline
		f.rc.state = "reloading"
		f.rc.currentRequestID = req.RequestID
		s.publishHeartbeat(now)
		if rt.h.PID > 0 && s.deps.procs.Alive(rt.h) {
			f.step = rlStopping
			f.stopSentAt = now
			rt.st.Phase = PhaseReplacing
			s.stopChild(rt, now, "reload")
			s.persist(rt)
		} else {
			f.beginStart(s, rt, now)
		}
	case rlStopping:
		if rt.h.PID <= 0 || !s.deps.procs.Alive(rt.h) {
			f.beginStart(s, rt, now)
			return
		}
		if now.After(f.deadline) {
			f.fail(now, f.req.RequestID, "执行层重载请求已过期或服务正在停止；未停止执行层")
			f.reset()
			return
		}
		// observeStops escalates to SIGKILL inside the stop budget.
	case rlStarting:
		if now.After(f.deadline) {
			f.fail(now, f.req.RequestID, "KTX MCP upstream did not become ready after the reload")
			f.reset()
			return
		}
		if rt.h.PID <= 0 {
			return // spawn in flight or crashed; next ticks observe
		}
		if s.ktxReady(rt) {
			f.finishIfDigestStable(s, now)
		}
	}
}

// beginStart snapshots the digest and spawns the replacement daemon.
func (f *reloadFSM) beginStart(s *Supervisor, rt *childRT, now time.Time) {
	f.loadedDigest = f.rc.digest()
	f.step = rlStarting
	rt.st.Phase = PhaseBackoff
	rt.nextStartAt = now
	rt.st.NextStartAt = utcMillis(now)
	if err := s.spawnChild(rt, now, "reload"); err != nil {
		s.logf("ktx-reload: respawn failed: %v", err)
	}
}

// ktxReady reports whether the freshly spawned daemon passed its probe.
func (s *Supervisor) ktxReady(rt *childRT) bool {
	return rt.st.Phase == PhaseReady
}

// finishIfDigestStable writes the success receipt only when the config did
// not change under the restart; otherwise it honestly reports uncertainty.
func (f *reloadFSM) finishIfDigestStable(s *Supervisor, now time.Time) {
	actual := f.rc.digest()
	if actual == f.loadedDigest {
		f.succeed(now, f.req.RequestID, actual)
	} else {
		f.failWithDigest(now, f.req.RequestID, actual, "配置在执行层启动期间发生变化，未确认加载")
	}
	f.reset()
	s.publishHeartbeat(now)
}

func (f *reloadFSM) succeed(now time.Time, requestID, digest string) {
	_ = f.rc.writeResult(now, requestID, digest, "succeeded", "")
	f.rc.state = "idle"
	f.rc.currentRequestID = ""
}

func (f *reloadFSM) fail(now time.Time, requestID, detail string) {
	f.failWithDigest(now, requestID, f.rc.digest(), detail)
	f.reset()
}

func (f *reloadFSM) failWithDigest(now time.Time, requestID, digest, detail string) {
	_ = f.rc.writeResult(now, requestID, digest, "failed", detail)
	f.rc.state = "idle"
	f.rc.currentRequestID = ""
}

func (f *reloadFSM) reset() {
	f.step = rlIdle
	f.req = nil
	f.loadedDigest = ""
	f.stopSentAt = time.Time{}
}
