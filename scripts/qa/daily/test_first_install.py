"""Synthetic first-admission tests. No /opt changes or live service calls."""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import shlex
import socket
import sqlite3
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import first_admission as admission
import first_install as first
from write_fence import Fence


class Installation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.parent = Path(tmp.name).resolve()
        self.root = self.parent / 'private'
        self.raw = first.pack()
        self.sha = first.digest(self.raw)

    def install(self):
        return first.install(self.root, self.raw, self.sha)

    def test_pin_and_no_controller(self):
        src = first.validate(self.raw, self.sha)
        self.assertNotIn('import restore_guard', src['site_collector'])
        self.assertNotIn('def collect(', src['site_collector'])
        self.assertIn('sys.exit(passive())', src['site_collector'])
        self.assertNotIn('host', src)
        for name, code in src.items():
            compile(code, name, 'exec')

    def test_fixed_command(self):
        output = StringIO()
        with redirect_stdout(output):
            first.main(['command', 'inspect-stdin', self.sha])
        command = shlex.split(output.getvalue())
        self.assertEqual(command[:6], ['sudo', '-n', '/usr/bin/python3', '-I', '-B', '-c'])
        self.assertEqual(command[-2:], ['inspect-stdin', self.sha])
        self.assertEqual(command[6], Path(first.__file__).read_text())
        for op, digest in (('apply', self.sha), ('install', self.sha+';false')):
            with self.assertRaises(first.Blocked):
                first.main(['command', op, digest])

    def test_rejected_before_mkdir_even_if_upload_rehashed(self):
        files = json.loads(self.raw)
        files['first_admission'] += '\nprint(1)'
        altered = first.canonical(files)
        for data, sha in ((self.raw, '0'*64), (altered, first.digest(altered))):
            with self.assertRaises(first.Blocked):
                first.install(self.root, data, sha)
            self.assertFalse(self.root.exists())

    def test_installs_once(self):
        self.assertEqual(self.install(), 'INSTALLED')
        file = self.root / first.NAME
        self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o400)
        inode = file.stat().st_ino
        self.assertEqual(self.install(), 'UNCHANGED')
        self.assertEqual(file.stat().st_ino, inode)
        self.assertEqual(os.listdir(self.root), [first.NAME])
        file.chmod(0o600)
        file.write_text('unexpected')
        file.chmod(0o400)
        with self.assertRaises(first.Blocked):
            self.install()
        self.assertEqual(file.read_text(), 'unexpected')

    def test_unknown_files_or_unsafe_parent(self):
        self.parent.chmod(0o770)
        with self.assertRaises(first.Blocked):
            self.install()
        self.parent.chmod(0o700)
        self.root.mkdir(mode=0o700)
        other = self.root / 'operator'
        other.write_text('untouched')
        with self.assertRaises(first.Blocked):
            self.install()
        self.assertEqual(other.read_text(), 'untouched')
        self.assertEqual(os.listdir(self.root), ['operator'])

    def test_link_rejected(self):
        self.root.symlink_to(self.parent)
        with self.assertRaises(first.Blocked):
            self.install()

    def test_timeout_and_false_pass_do_not_mask_later_results(self):
        good = SimpleNamespace(stdout=b'{"result":"OBSERVED","switchAuthorized":false}',
                               returncode=0)
        bad = SimpleNamespace(stdout=b'{"result":"OBSERVED","switchAuthorized":true}',
                              returncode=0)
        with patch.object(first.subprocess, 'run', side_effect=[TimeoutError(), bad, good, good]):
            result = first.inspect(first.validate(self.raw, self.sha))
        self.assertEqual(result['result'], 'BLOCKED')
        self.assertEqual(result['failed'], ['site_preflight', 'media_preflight'])


class Admission(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir='/tmp')
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.fence = self.base/'fence'
        self.run = self.base/'run'
        for path in (self.fence, self.run):
            path.mkdir(mode=0o700)
        clock = patch('restore_guard.host_clock', return_value=('fixture', 100))
        clock.start()
        self.addCleanup(clock.stop)
        self.gate = Fence(self.fence, '7'*64)
        self.gate.initialize()
        self.path = self.fence/'admission.sqlite'
        self.lines = []
        for route in admission.ROUTES:
            for path in (self.fence/(route+'.sock'), self.run/('site-'+route+'.sock')):
                sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                self.addCleanup(sock.close)
                sock.bind(str(path))
                path.chmod(0o600)
                sock.listen()
                self.lines.append('0: 0 0 00010000 0001 01 112 '+str(path)+'\n')

    def observe(self):
        return admission.inspect(self.fence, self.run, self.lines)

    def test_probe_is_not_business_history_and_pending_blocks(self):
        self.gate.admit('direct-http', '5'*64)
        ticket = self.gate.admit('background')
        report = self.observe()
        self.assertIn('no-writer-history/direct-http', report['blockers'])
        self.assertIn('unsettled/background', report['blockers'])
        self.assertNotIn(ticket, json.dumps(report))

    def test_history_is_not_switch_authorization(self):
        for route in admission.ROUTES:
            self.gate.settle(route, self.gate.admit(route), 'committed')
        before = self.path.read_bytes()
        report = self.observe()
        self.assertEqual(report['result'], 'INVENTORY_ONLY')
        self.assertIs(report['coverageVerified'], False)
        self.assertIs(report['switchAuthorized'], False)
        self.assertEqual(self.path.read_bytes(), before)
        self.assertFalse(Path(str(self.path)+'-journal').exists())

    def test_stale_socket_cannot_replace_listener(self):
        self.lines = [r for r in self.lines if 'site-direct-mcp' not in r]
        self.assertIn('provider/direct-mcp', self.observe()['blockers'])

    def test_unknown_ledger_state_or_missing_db(self):
        db = sqlite3.connect(self.path)
        with db:
            db.execute('UPDATE gate SET closed=5')
        db.close()
        self.assertIn('ledger-unavailable-or-unsafe', self.observe()['blockers'])
        self.path.unlink()
        self.assertIn('ledger-unavailable-or-unsafe', self.observe()['blockers'])
        self.assertFalse(self.path.exists())


if __name__ == '__main__':
    unittest.main()
