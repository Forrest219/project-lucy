"""Cross-module drill. The site, clock, frozen mount and Docker are synthetic."""
import base64
import copy
import os
from pathlib import Path
import secrets
import shutil
import tempfile
import threading
import unittest
from unittest.mock import patch

import backup
import host
import observer
import restore_guard as g
import test_host
import test_restore_guard
import write_fence as f


class Chain(unittest.TestCase):
    def setUp(self):
        x = self.fx = test_restore_guard.BindDrill()
        self.addCleanup(x.doCleanups)
        x.setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        r = self.root = Path(tmp.name).resolve()
        for d in ['fence', 'scratch']:
            (r/d).mkdir(mode=0o700)
        (r/'backup.key').write_bytes(x.key)
        for mock in [patch.object(host, 'CONFIG', r), patch.object(host, 'trusted', lambda p:p),
                     patch.object(backup, 'check_frozen_mount')]:
            mock.start()
            self.addCleanup(mock.stop)
        x.policy['lockPath'] = str(r/'lock')
        self.p = dict(copy.deepcopy(x.policy), target='f'*40)
        self.engine = test_host.FakeCompose()
        self.engine.now.update(container=self.p['instance'], image=self.p['oldImage'])
        self.inputs = test_host.FakeHooks()
        gate = f.Fence(r/'fence', self.p['instance'])
        gate.initialize()
        for route in f.ROUTES:
            server = f.Broker(gate, route)
            self.addCleanup(server.server_close)
            thread = threading.Thread(target=server.serve_forever, args=(0.01,))
            thread.start()
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)
        self.witness = observer.Witness(self.p, x.signer, self.collect, r)
        self.key = x.public
        self.controller = host.Controller(r, self.engine, self)
        self.fault = None

    def ask(self, op, **context):
        req = dict(op=op, nonce=secrets.token_hex(32), context=context, policy=self.witness.binding)
        reply = self.witness.respond(req)
        body = reply['body']
        self.fx.signer.public_key().verify(base64.b64decode(reply['signature']),
                                           host.PREFIX + g.encoded(body))
        self.assertEqual(body['request'], g.digest(g.encoded(req)))
        return body['facts']

    def collect(self, req):
        ctx, op = req['context'], req['op']
        x = self.fx
        if op == 'probe':
            facts = f.request(self.root/'fence', ctx['route'], dict(op='probe', id=ctx['probeId']))
        elif op == 'snapshot':
            snap = self.root/ctx['stage']
            if ctx['stage'] == 'stopped':
                x.db.execute("UPDATE tasks SET state='done' WHERE id=3")
                x.db.commit()
                x.controls()
            shutil.copytree(x.source, snap)
            facts = dict(copy.deepcopy(x.policy), stage=ctx['stage'], challenge=ctx['challenge'],
                         source=str(snap), sourcePathHash=g.digest(os.fsencode(snap)),
                         snapshot=dict(frozen=True, encryptedScratch=True,
                                       device=snap.stat().st_dev, inode=snap.stat().st_ino))
            if ctx['base']:
                facts['baseArchiveSha256'] = ctx['base']
        elif op == 'guard':
            p = ctx['policy']
            now = host.wall_ms()
            facts = dict(copy.deepcopy(ctx['observation']),
                         policySha256=ctx['measured']['policySha256'],
                         archiveSha256=ctx['measured']['archiveSha256'],
                         affectedMonoMs=21000, issuedMonoMs=21000, bootId=x.boot,
                         issuedAtMs=now, expiresAtMs=now+25000, stopGraceMs=45000,
                         stopArgv=['stop', '--timeout', '45', 'lucy'],
                         rollbackReserveMs=100000, candidateRemainingMs=120000,
                         oldReadsCandidateState='verified', oldWritesCandidateState='verified',
                         externalEffects='reversible', externalBefore=p['external'],
                         externalAfter=p['external'], oldImageRestored=p['oldImage'],
                         restoreTrial=p['rehearsal'], instances=1, stopEvents=[],
                         forcedStops=[], unexpectedExits=[])
            if p['stage'] == 'stopped':
                events = ['term','drain-ack','settled-exit','zero-instances','snapshot-sealed']
                facts.update(instances=0, actualStopGraceMs=45000, candidateRemainingMs=75000,
                             stopEvents=[dict(event=v, atMonoMs=21000) for v in events])
                if self.fault == 'term':
                    facts['stopEvents'][0]['atMonoMs'] -= 1
            if self.fault == 'coverage':
                del facts['coverage']['direct-mcp']
        else:
            if self.fault == 'drift' and op == 'effect' and ctx['effect'] == 'stop':
                with self.controller.base.open('ab') as archive:
                    archive.write(b'unexpected')
            facts = self.inputs.ask(op, **ctx)
        if op == 'maintenance' and self.fault in ('waiting','mix','timeout','substitute'):
            m = ctx['measured']
            facts = dict(pendingRestore=True, archiveSha256=m['archiveSha256'],
                         policySha256=m['policySha256'])
            if self.fault == 'substitute':
                facts['archiveSha256'] = 'a'*64
            if self.fault == 'mix':
                facts['backupVerified'] = True
            if self.fault == 'waiting':
                self.fault = None
        return dict(request=g.digest(g.encoded(req)), at=host.wall_ms(), facts=facts)

    def test_both_signed_barriers(self):
        self.assertEqual(self.controller.run(self.p)['result'], 'CHANGE')
        for stage in ('prestop','stopped'):
            self.assertIn('guard-'+stage, g.load(self.controller.state))
        self.assertEqual(self.engine.actions, ['stop','start-'+self.p['candidateImage'][0]])
        self.assertFalse(list((self.root/'scratch').iterdir()))

    def test_missing_mcp_keeps_old(self):
        self.fault = 'coverage'
        with self.assertRaisesRegex(g.Blocked, 'independent-observation'):
            self.controller.run(self.p)
        self.assertEqual(self.engine.actions, [])
        self.assertTrue(g.load(self.controller.state)['recovered'])

    def test_unrelated_term_only_recovers_old(self):
        self.fault = 'term'
        with self.assertRaisesRegex(g.Blocked, 'term-binding'):
            self.controller.run(self.p)
        self.assertEqual(self.engine.actions, ['stop','start-'+self.p['oldImage'][0]])
        self.assertEqual(self.engine.now['image'], self.p['oldImage'])

    def test_archive_drift_after_signing_keeps_old(self):
        self.fault = 'drift'
        with self.assertRaisesRegex(g.Blocked, 'archive-drift'):
            self.controller.run(self.p)
        self.assertEqual(self.engine.actions, [])

    def test_wait_before_fence_then_recheck_main(self):
        self.fault = 'waiting'
        self.p['timing']['restoreWaitMs'] = 10000
        self.fx.policy['timing']['restoreWaitMs'] = 10000
        self.witness.binding = g.digest(g.encoded(self.p))
        def waiting(_):
            self.assertEqual(self.engine.actions, [])
            self.assertNotIn('probe', self.inputs.ops)
            self.assertNotIn('anchor', g.load(self.controller.state))
        with patch.object(host.time, 'sleep', side_effect=waiting) as pause:
            self.assertEqual(self.controller.run(self.p)['result'], 'CHANGE')
            pause.assert_called_once_with(5)
        self.assertEqual(self.inputs.ops.count('ci'), 5)

    def test_pending_is_not_permission(self):
        self.fault = 'timeout'
        with self.assertRaisesRegex(g.Blocked, 'restore-timeout'):
            self.controller.run(self.p)
        self.assertEqual(self.engine.actions, [])
        self.assertNotIn('anchor', g.load(self.controller.state))

    def test_pending_cannot_include_approval(self):
        self.fault = 'mix'
        with self.assertRaisesRegex(g.Blocked, 'restore-binding'):
            self.controller.run(self.p)
        self.assertEqual(self.engine.actions, [])

    def test_pending_wrong_archive(self):
        self.fault = 'substitute'
        with self.assertRaisesRegex(g.Blocked, 'restore-binding'):
            self.controller.run(self.p)
        self.assertEqual(self.engine.actions, [])

    def test_replay_and_other_policy(self):
        req = dict(op='ci', nonce=secrets.token_hex(32), policy=self.witness.binding,
                   context=dict(runId=self.p['runId'], epoch=self.p['epoch'],
                                target=self.p['target'], requireMain=True))
        self.witness.respond(req)
        with self.assertRaisesRegex(g.Blocked, 'request-identity'):
            self.witness.respond(req)
        with self.assertRaisesRegex(g.Blocked, 'request'):
            self.witness.respond(dict(req, policy='0'*64, nonce=secrets.token_hex(32)))
