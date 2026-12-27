"""Temp directories only. Device graph, mount namespace and swap are fixtures."""
import os
from pathlib import Path
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import media_attach as a
import media_preflight as m
import media_restore as r


class Attach(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.work = self.root/'work'
        self.work.mkdir(mode=0o700)
        self.volume = self.work/'volume'
        self.volume.mkdir(mode=0o700)
        self.scratch = self.volume/'scratch'
        self.tag = b'CRYPT-LUKS2-enrolled'
        self.id = a.digest(self.tag)
        self.src = '1'*64
        self.dev = a.device(self.volume)
        self.host = dict(host='2'*64, encryptedVolumes=[self.id], swap={'unverified':0})
        self.records = [(self.dev,'/',self.volume,True)]
        self.backing = {'sys': {'vda'}, self.dev: {'vdb'}}
        self.top = self.volume
        self.swap = ['Filename Type Size Used Priority']
        for mock in (
            patch.object(a, 'LIVE', self.root/'live'),
            patch.object(a, 'RECOVERY', self.work), patch.object(a, 'SOURCE', self.work),
            patch.object(a, 'SOURCE_VOLUME', self.root/'source-volume'),
            patch.object(a, 'inventory', return_value=self.host),
            patch.object(a, 'mounts', side_effect=lambda:iter(self.records)),
            patch.object(a, 'mapping', return_value=self.id),
            patch.object(a, 'device', side_effect=lambda p:self.dev if p==self.top else 'sys'),
            patch.object(a, 'disks', side_effect=lambda d:self.backing[d]),
            patch.object(a, 'current_swap', return_value=a.swap_state(self.swap))):
            mock.start()
            self.addCleanup(mock.stop)

    def attach(self, prepare=True, role='recovery', needed=1024):
        return a.attach(role, self.src, self.id, needed, 5, prepare)

    def test_prepare_private_empty_repeat_and_verifier_compatible(self):
        with self.assertRaisesRegex(a.Blocked, 'scratch-not-prepared'):
            self.attach(False)
        self.assertFalse(self.scratch.exists())
        (self.volume/'lost+found').mkdir(mode=0o700)
        result = self.attach()
        self.assertEqual(stat.S_IMODE(self.scratch.stat().st_mode), 0o700)
        self.assertEqual(self.attach(False)['scratchIdentity'], result['scratchIdentity'])
        with patch.object(m, 'mounts', return_value=[(self.dev,self.volume,False)]), \
                patch.object(Path, 'read_bytes', return_value=self.tag):
            self.assertEqual(r.encrypted_mount(self.scratch), result['scratchIdentity'])
        self.assertEqual(self.attach()['scratchIdentity'], result['scratchIdentity'])

    def test_wrong_host_swap_wrong_mapping_shared_disk_space(self):
        for bad, reason in [({'host': self.src}, 'wrong-host'),
                            ({'swap':{'unverified':1}}, 'swap-unverified'),
                            ({'encryptedVolumes':[]}, 'volume-unavailable'),
                            ({'encryptedVolumes':[self.id]*2}, 'volume-unavailable')]:
            with patch.dict(self.host, bad), self.assertRaisesRegex(a.Blocked, reason):
                self.attach()
        with patch.object(a, 'mapping', return_value='3'*64), \
                self.assertRaisesRegex(a.Blocked, 'volume-identity'):
            self.attach()
        with patch.dict(self.backing, {self.dev:{'vda'}}), \
                self.assertRaisesRegex(a.Blocked, 'shared-disk'):
            self.attach()
        with self.assertRaisesRegex(a.Blocked, 'capacity'):
            self.attach(needed=1<<62)
        self.assertFalse(self.scratch.exists())

    def test_recovery_rejects_live_path(self):
        a.LIVE.mkdir()
        with self.assertRaisesRegex(a.Blocked, 'live-on-verifier'):
            self.attach()
        self.assertFalse(self.scratch.exists())

    def test_missing_readonly_nested_or_alias(self):
        for records in [[], [(self.dev,'/',self.volume,False)],
                        self.records+[(self.dev,'/',self.work/'other',True)],
                        self.records+[('other','/',self.scratch,True)]]:
            with patch.object(a,'mounts',return_value=records), self.assertRaises(a.Blocked):
                self.attach()
        self.assertFalse(self.scratch.exists())

    def test_refuse_symlink_nonempty_and_unrelated_data(self):
        other = self.root/'other'
        other.mkdir(mode=0o700)
        self.scratch.symlink_to(other)
        with self.assertRaises(a.Blocked):
            self.attach()
        self.scratch.unlink()
        (self.volume/'unknown').write_text('retain')
        with self.assertRaisesRegex(a.Blocked, 'not-dedicated'):
            self.attach()
        self.assertEqual((self.volume/'unknown').read_text(), 'retain')
        (self.volume/'unknown').unlink()
        self.attach()
        (self.scratch/'state').write_text('retain')
        with self.assertRaisesRegex(a.Blocked, 'scratch-not-empty'):
            self.attach()
        self.assertEqual((self.scratch/'state').read_text(), 'retain')

    def test_source_direct_and_separate_private_subdirectory(self):
        self.host['host'] = self.src
        self.top = self.work/'scratch'
        self.top.mkdir(mode=0o700)
        self.records[:] = [(self.dev, '/', self.top, True)]
        self.assertEqual(self.attach(role='source')['result'], 'SCRATCH_CHECKED')
        self.top = a.SOURCE_VOLUME
        self.top.mkdir(mode=0o700)
        self.records[:] = [(self.dev, '/', self.top, True)]
        with self.assertRaisesRegex(a.Blocked, 'source-bind-required'):
            self.attach(role='source')
        self.assertTrue((self.top/'scratch').is_dir())
        self.records.append((self.dev,'/scratch', self.work/'scratch',True))
        with self.assertRaisesRegex(a.Blocked, 'source-bind-required'):
            self.attach(role='source')
        with patch.object(os,'path',wraps=os.path) as path:
            path.samestat.return_value = True
            self.assertEqual(self.attach(False,role='source')['result'], 'SCRATCH_CHECKED')


class Metadata(unittest.TestCase):
    def test_swapfile_and_encrypted_partition(self):
        lines=['Filename Type Size Used Priority',
               '/swapfile file 2000 0 -1','/dev/dm-3 partition 200 0 -2']
        with patch.object(Path, 'lstat', return_value=SimpleNamespace(st_mode=stat.S_IFREG)), \
             patch.object(Path, 'stat', return_value=SimpleNamespace(st_mode=stat.S_IFBLK, st_rdev=1)), \
             patch.object(a, 'device', return_value='plain'), \
             patch.object(a, 'mapping', side_effect=[a.Blocked('plain'),'verified']):
            self.assertEqual(a.swap_state(lines), dict(active=2, bytes=2200*1024,
                                                     dmCryptVerified=1, unverified=1))
        self.assertEqual(a.swap_state(lines[:1])['active'], 0)
        with self.assertRaises(a.Blocked):
            a.swap_state(['bad-header'])

    def test_disk_graph_detects_shared_parent_and_rejects_loop(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(a, 'SYS', Path(tmp)):
            disk = a.SYS/'vda'
            (disk/'slaves').mkdir(parents=True)
            (disk/'dev').write_text('1:0')
            (a.SYS/'1:0').symlink_to(disk)
            for index in (1,2):
                part = disk/f'vda{index}'
                part.mkdir()
                (part/'partition').write_text(str(index))
                (part/'dev').write_text(f'1:{index}')
                (a.SYS/f'1:{index}').symlink_to(part)
            dm = a.SYS/'dm-0'
            (dm/'slaves').mkdir(parents=True)
            (dm/'slaves'/'vda2').symlink_to(disk/'vda2')
            (a.SYS/'2:0').symlink_to(dm)
            self.assertEqual(a.disks('2:0'), a.disks('1:1'))
            (a.SYS/'loop0'/'slaves').mkdir(parents=True)
            with self.assertRaisesRegex(a.Blocked, 'unsupported-backing'):
                a.disks('loop0')

    def test_dm_target_and_tag_both_required(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(a, 'SYS', Path(tmp)):
            dm = a.SYS/'dm-0'
            (dm/'dm').mkdir(parents=True)
            (a.SYS/'1:2').symlink_to(dm)
            (dm/'size').write_text('1024')
            (dm/'dm/uuid').write_text('not-encrypted')
            with self.assertRaisesRegex(a.Blocked, 'not-dm-crypt'):
                a.mapping('1:2')
            (dm/'dm/uuid').write_text('CRYPT-test')
            orig = Path.lstat
            def lookup(path):
                if str(path)=='/dev/dm-0':
                    return SimpleNamespace(st_mode=stat.S_IFBLK,st_rdev=os.makedev(1,2))
                return orig(path)
            with patch.object(Path, 'lstat', lookup), patch.object(os, 'access', return_value=True), \
                    patch.object(a.subprocess, 'run') as command:
                for status in (b'0 1024 linear', b'0 512 crypt', b'0 1024 crypt\n1024 1 linear'):
                    command.return_value.stdout = status
                    with self.assertRaisesRegex(a.Blocked,'dm-target'):
                        a.mapping('1:2')
                command.return_value.stdout = b'0 1024 crypt\n'
                self.assertEqual(a.mapping('1:2'), a.digest(b'CRYPT-test'))
                self.assertIn('status', command.call_args.args[0])
                self.assertNotIn('table', command.call_args.args[0])
