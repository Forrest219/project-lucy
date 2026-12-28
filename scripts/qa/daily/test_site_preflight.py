"""Metadata inventory must stay aligned with the installed site protocol."""
import json
from pathlib import Path
import socket
import tempfile
import threading
from unittest import TestCase
from unittest.mock import patch

import site_preflight as pre
import site_collector as site


class Inventory(TestCase):
    def test_no_broker_can_substitute_for_a_provider(self):
        # Simulate an installation with its admission sockets intact but no
        # independent proof producers. No production file contents are read.
        def metadata(path, *args, **kwargs):
            return not path.name.startswith('site-') or path.name == 'site-collector'
        with patch.object(pre, 'private', side_effect=metadata), \
                patch.object(Path, 'stat') as info:
            info.return_value.st_size = 1
            info.return_value.st_mode = 0o100700
            result = pre.inspect()
        self.assertEqual(result['result'], 'BLOCKED')
        self.assertFalse(result['switchAuthorized'])
        missing = set(result['missingOrUnsafe'])
        roles = set(site.ROLES.values()) | set(site.ROUTES)
        self.assertEqual({x.split('/')[1] for x in missing if x.startswith('provider/')}, roles)
        self.assertEqual({x.split('/')[1] for x in missing if x.startswith('publicKey/')},
                         roles | {'offhost'})


class ChecksCapability(TestCase):
    def test_probe_requires_minimum_read_capability(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as base:
            path = Path(base).resolve() / "site-checks.sock"
            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            server.bind(str(path))
            server.listen(3)
            replies = [b'{"capabilities":["minimumRead"]}\n',
                       b'{"capabilities":["other"]}\n', b"not-json\n"]

            def serve():
                for reply in replies:
                    conn, _ = server.accept()
                    conn.recv(4096)
                    conn.sendall(reply)
                    conn.close()
                server.close()

            thread = threading.Thread(target=serve)
            thread.start()
            try:
                with patch.object(pre, "private", return_value=True):
                    results = [pre.checks_capability(path) for _ in replies]
                self.assertEqual(results, [True, False, False])
            finally:
                thread.join()
