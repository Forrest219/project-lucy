"""Isolated host-side integration fixture. No site paths, identities or credentials."""
import os
from pathlib import Path
import sys
import time
import tempfile
import threading
from contextlib import ExitStack

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / 'scripts/qa/daily'))
import write_fence
import writer_relay

if sys.platform == 'darwin':
    # Linux uses the real host clock. Darwin is a protocol exercise only.
    write_fence.g.host_clock = lambda: ('synthetic', int(time.monotonic() * 1000))

with tempfile.TemporaryDirectory(prefix='lucy-327-', dir=Path('/tmp').resolve()) as temp:
    host = Path(temp) / 'host'
    relay = Path(temp) / 'relay'
    host.mkdir(mode=0o700)
    relay.mkdir(mode=0o700)
    # Synthetic control-plane probes are a fixture, never site evidence.
    def probe(route, nonce):
        return write_fence.request(host, route, dict(op="probe", id=nonce))["result"]

    fence = write_fence.Fence(host, 'a' * 64, probe)
    policy = dict(instance=fence.instance, epoch=1, runId="integration", oldImage="2"*64,
                  candidateImage="3"*64, mounts="4"*64, config="5"*64,
                  rehearsal="6"*64, timing={}, stage="prestop",
                  lockPath="unit-test", challenge="7"*64)
    fence.initialize()
    with ExitStack() as stack:
        for route in write_fence.ROUTES:
            for server in (write_fence.Broker(fence, route),
                           writer_relay.Relay(relay, host, fence.instance, route, os.geteuid())):
                stack.enter_context(server)
                thread = threading.Thread(target=server.serve_forever, args=(.05,), daemon=True)
                thread.start()
                stack.callback(thread.join)
                stack.callback(server.shutdown)
        print(temp, flush=True)
        anchor = None
        for command in sys.stdin:
            if command.strip() == "close" and anchor is None:
                boot, now = write_fence.g.host_clock()
                anchor = dict(bootId=boot, affectedMonoMs=now,
                              identity=write_fence.g.anchor_identity(policy))
                fence.fence(policy, anchor)
                fence.observe(policy, anchor)
                print("closed", flush=True)
            elif command.strip() == "reopen" and anchor:
                fence.reopen(policy)
                print("opened", flush=True)
            else:
                raise ValueError("bad transition")
