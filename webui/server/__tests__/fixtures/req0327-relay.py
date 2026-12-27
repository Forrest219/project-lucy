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
    fence = write_fence.Fence(host, 'a' * 64)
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
        sys.stdin.readline()
