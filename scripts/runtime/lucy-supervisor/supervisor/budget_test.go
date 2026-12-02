package supervisor

import "testing"

func TestChooseCPU(t *testing.T) {
	allowed := []int{0, 1, 2, 3}
	if cpu, err := chooseCPU(allowed, -1); err != nil || cpu != 3 {
		t.Fatalf("auto = %d, %v", cpu, err)
	}
	if cpu, err := chooseCPU(allowed, 1); err != nil || cpu != 1 {
		t.Fatalf("pinned = %d, %v", cpu, err)
	}
	if _, err := chooseCPU(allowed, 7); err == nil {
		t.Fatal("cpu outside allowed set must fail")
	}
	if _, err := chooseCPU(nil, -1); err == nil {
		t.Fatal("empty allowed set must fail")
	}
}

func TestDecideRSSLadder(t *testing.T) {
	pauseAt := mib(576)
	replaceAt := mib(640)
	hyst := mib(32)

	// Below pause: nothing happens.
	if v := decideRSS(pauseAt-1, pauseAt, replaceAt, hyst, false); v.Paused || v.Replace {
		t.Fatalf("below pause: %+v", v)
	}
	// At pause: pause, no replace.
	if v := decideRSS(pauseAt, pauseAt, replaceAt, hyst, false); !v.Paused || v.Replace {
		t.Fatalf("at pause: %+v", v)
	}
	// Between pause and replace: stays paused (hysteresis, no flap).
	if v := decideRSS(replaceAt-1, pauseAt, replaceAt, hyst, true); !v.Paused || v.Replace {
		t.Fatalf("mid band: %+v", v)
	}
	// Above pause-hysteresis while paused: stays paused.
	if v := decideRSS(pauseAt-1, pauseAt, replaceAt, hyst, true); !v.Paused || v.Replace {
		t.Fatalf("hysteresis band: %+v", v)
	}
	// Below release point: resumes.
	if v := decideRSS(pauseAt-hyst-1, pauseAt, replaceAt, hyst, true); v.Paused || v.Replace {
		t.Fatalf("release: %+v", v)
	}
	// At replace: replace. Only the control plane ever passes here.
	if v := decideRSS(replaceAt, pauseAt, replaceAt, hyst, false); !v.Paused || !v.Replace {
		t.Fatalf("at replace: %+v", v)
	}
}

func TestHeapFlagContract(t *testing.T) {
	argv := []string{"node", "--import", "tsx", "server/index.ts"}
	if err := checkNodeHeapFlag(argv, 384); err != nil {
		t.Fatalf("absent flag must be injectable: %v", err)
	}
	got := injectHeapFlag(argv, 384)
	want := []string{"node", "--max-old-space-size=384", "--import", "tsx", "server/index.ts"}
	if len(got) != len(want) {
		t.Fatalf("injected argv = %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("injected argv[%d] = %q want %q", i, got[i], want[i])
		}
	}

	ok := []string{"node", "--max-old-space-size=384", "server/index.ts"}
	if err := checkNodeHeapFlag(ok, 384); err != nil {
		t.Fatalf("matching pin must pass: %v", err)
	}
	conflict := []string{"node", "--max-old-space-size=512", "server/index.ts"}
	if err := checkNodeHeapFlag(conflict, 384); err == nil {
		t.Fatal("conflicting pin must fail config validation")
	}
	// Non-node argv is out of scope.
	if err := checkNodeHeapFlag([]string{"python", "app.py"}, 384); err != nil {
		t.Fatalf("non-node argv: %v", err)
	}
	// Flag appearing after the script name is a script argument, not a node
	// flag; it must not be mistaken for the heap pin.
	scriptArg := []string{"node", "server/index.ts", "--max-old-space-size=512"}
	if err := checkNodeHeapFlag(scriptArg, 384); err != nil {
		t.Fatalf("script arg must not count: %v", err)
	}
	got = injectHeapFlag(scriptArg, 384)
	if got[1] != "--max-old-space-size=384" {
		t.Fatalf("injection for script argv = %v", got)
	}
}
