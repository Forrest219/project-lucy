"""Offline tests. Real Unix admissions, temporary keys, synthetic providers and Docker records."""
import base64
import copy
import json
import secrets
import sqlite3
import unittest
from unittest.mock import patch
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import restore_guard as g
import site_collector as c
import test_write_fence as gates
from site_writer import Writer


def site(logs):
    return dict(actual=dict(running=True), health='healthy', pidPresent=True,
                heartbeat=dict(fresh=True, pid=42), oom=False, restarts=0, logs=c.summary(logs))


def logs(url, status):
    return ['2026-12-27T05:01:24.123456789Z ' + json.dumps(dict(pid=42, reqId='one', **body))
            for body in [dict(req=dict(method='GET', url=url)), dict(res=dict(statusCode=status))]]


class Passive(unittest.TestCase):
    def test_healthy_probes_cannot_hide_audit_503(self):
        rows = logs('/api/readyz', 200) + logs('/api/admin/audit/turns?omitted=private', 503)
        result = site(rows)
        self.assertFalse(c.clean(result))
        self.assertEqual(result['logs']['auditTurns503'], 1)
        self.assertNotIn('private', json.dumps(result))
        with self.assertRaises(c.Denied):
            c.controlled(result, {}, {})

    def test_unplanned_replacement_502_and_missing_logs(self):
        ok = logs('/api/health', 200)
        self.assertTrue(c.clean(site(ok)))
        self.assertFalse(c.clean(site([])))
        for extra in (['[lucy] webui-replace: KILL pid=6'], logs('/api/readyz', 502),
                      ['pad'] * c.LIMIT, logs('/api/readyz', 504)):
            self.assertFalse(c.clean(site(ok+extra)))
        for field in ('oom', 'restarts'):
            self.assertFalse(c.clean(dict(site(ok), **{field: True})))

    def test_only_observed_controlled_readyz_eligible(self):
        result = site(logs('/api/readyz?qa_check=opaque', 503))
        rows = result['logs']['readyz503']
        stamp = rows[0]['ms']
        rule = dict(reason='draining', limit=1, fromMs=stamp, untilMs=stamp+100)
        proof = dict(reason='draining', rows=rows, responsesSha256='f'*64)
        self.assertFalse(c.clean(result))
        c.controlled(result, dict(controlledReady=rule), dict(controlledReady=proof))
        for bad in [dict(limit=0), dict(reason='other'), dict(fromMs=stamp+1)]:
            with self.assertRaises(c.Denied):
                c.controlled(result, dict(controlledReady=rule | bad), dict(controlledReady=proof))
        with self.assertRaises(c.Denied):
            c.controlled(result, dict(controlledReady=rule), dict(controlledReady=dict(proof, rows=[])))

    def test_stopped_logs_still_block_candidate_on_unexpected_failure(self):
        good = site(logs('/api/health', 200))
        good['actual']['running'] = False
        c.controlled(good, {}, {}, stopped=True)
        bad = site(logs('/api/admin/audit/turns', 503))
        bad['actual']['running'] = False
        with self.assertRaises(c.Denied):
            c.controlled(bad, {}, {}, stopped=True)

    def test_instance_drift_denied(self):
        good = site(logs('/', 200))
        actual = dict(container='c'*64, running=True)
        before = dict(actual=actual, pid=1)
        after = dict(actual=dict(actual, container='d'*64), pid=2)
        with patch.object(c, 'read_instance', side_effect=[before, after]), \
             patch.object(c, 'heartbeat', return_value=good['heartbeat']), \
             patch.object(c, 'contains_pid', return_value=True), patch.object(c, 'docker', return_value=''):
            with self.assertRaisesRegex(c.Denied, 'instance-drift'):
                c.inspect_site()


class Integration(unittest.TestCase):
    def setUp(self):
        x = self.x = gates.GateTest()
        self.addCleanup(x.doCleanups)
        x.setUp()
        self.writers = {route: Writer(route, x.root) for route in c.ROUTES}
        self.keys = {role: Ed25519PrivateKey.generate()
                     for role in set(c.ROLES.values()) | set(c.ROUTES) | {'offhost'}}
        self.public = {role: key.public_key().public_bytes_raw() for role,key in self.keys.items()}
        self.policy = dict(x.p, siteKeySha256={k:g.digest(v) for k,v in self.public.items()})
        self.operator = {}
        self.signer = None
        self.replay = None
        observer = x.root/'observer.pub'
        observer.write_bytes(secrets.token_bytes(32))
        for mock in (patch.object(c, 'trusted', return_value=observer),
                     patch.object(c, 'public_key', side_effect=self.public.__getitem__),
                     patch.object(c, 'read_gate', return_value=(x.gate, x.p)),
                     patch.object(c, 'channel', side_effect=self.channel)):
            mock.start()
            self.addCleanup(mock.stop)
        x.gate.probe = lambda route, pid: self.ask('probe', route=route, probeId=pid)['result']

    def channel(self, role, query):
        if self.replay is not None:
            return self.replay
        if role in c.ROUTES:
            probe = query['request']['context']['probeId']
            result = self.writers[role].challenge(probe)
            facts = dict(probeId=probe, result=result, route=role, dispatches=0,
                         ingressSha256='a'*64)
        else:
            facts = copy.deepcopy(self.operator)
        now = c.wall_ms()
        body = dict(role=role, request=g.digest(g.encoded(query)), issued=now,
                    expires=now+5000, facts=facts)
        key = self.keys[self.signer or role]
        signature = base64.b64encode(key.sign(c.PREFIX + g.encoded(body))).decode()
        self.last = dict(signature=signature, body=body)
        return self.last

    def ask(self, op, **kwargs):
        context = dict(epoch=self.policy['epoch'], runId=self.policy['runId'], **kwargs)
        request = dict(op=op, nonce=secrets.token_hex(32),
                       policy=g.digest(g.encoded(self.policy)), context=context)
        return c.collect(request, self.policy)['facts']

    def test_site_failure_survives_missing_checks(self):
        bad = site(logs('/api/health', 502))
        bad['actual']['image'] = self.policy['oldImage']
        with patch.object(c, 'inspect_site', return_value=bad), patch.object(
                c, 'channel', side_effect=AssertionError):
            self.assertEqual(self.ask('observe', mode='SAME', attempt=1),
                             dict(siteFailed=True, complete=False))

    def test_real_dispatch_fence_and_reopen(self):
        db = sqlite3.connect(self.x.root/'data.sqlite')
        self.addCleanup(db.close)
        db.execute('CREATE TABLE events(route TEXT)')
        for route, writer in self.writers.items():
            ticket = writer.begin()
            db.execute('INSERT INTO events VALUES(?)', (route,))
            db.commit()
            writer.terminal(ticket, 'committed')
        ticket = self.writers['background'].begin()
        self.x.close()
        for writer in self.writers.values():
            with self.assertRaisesRegex(g.Blocked, 'writes-fenced'):
                writer.begin()
        with self.assertRaisesRegex(g.Blocked, 'unresolved-write'):
            self.x.gate.reopen(self.x.p)
        self.writers['background'].terminal(ticket, 'aborted')
        observation = self.x.gate.observe(self.x.p, self.x.anchor)
        self.assertEqual(set(observation['coverage']), set(c.ROUTES))
        self.x.gate.reopen(self.x.p)
        for writer in self.writers.values():
            writer.terminal(writer.begin(), 'aborted')
        self.assertEqual(db.execute('SELECT count(*) FROM events').fetchone(), (4,))

    def test_probe_claim_without_gate_denied(self):
        with patch.object(self.writers['gateway'], 'challenge', return_value='accepted'):
            with self.assertRaisesRegex(c.Denied, 'unobserved-probe'):
                self.x.close()
        self.writers['gateway'].terminal(self.writers['gateway'].begin(), 'aborted')

    def test_sqlite_adapter_four_routes_and_unknown_commit(self):
        db = sqlite3.connect(self.x.root/'dispatch.sqlite')
        self.addCleanup(db.close)
        db.execute('PRAGMA synchronous=FULL')
        db.execute('CREATE TABLE events(route TEXT, admitted TEXT)')
        for route, writer in self.writers.items():
            with writer.sqlite(db) as admission:
                db.execute('INSERT INTO events VALUES(?, ?)', (route, admission))
            with self.assertRaisesRegex(ValueError, 'abort'):
                with writer.sqlite(db):
                    db.execute('DELETE FROM events')
                    raise ValueError('abort')
        self.assertEqual(db.execute('SELECT count(*) FROM events').fetchone(), (4,))
        with self.assertRaisesRegex(g.Blocked, 'unknown-terminal'):
            with self.writers['background'].sqlite(db):
                db.commit()
        self.x.close()
        for writer in self.writers.values():
            with self.assertRaisesRegex(g.Blocked, 'writes-fenced'):
                with writer.sqlite(db):
                    self.fail('dispatch while fenced')
        with self.assertRaisesRegex(g.Blocked, 'unresolved-write'):
            self.x.gate.reopen(self.x.p)

    def test_replacement_transaction_never_proves_abort_or_commit(self):
        db = sqlite3.connect(self.x.root/'changed.sqlite')
        self.addCleanup(db.close)
        db.execute('PRAGMA synchronous=FULL')
        db.execute('CREATE TABLE events(value INTEGER)')
        for failed in (True, False):
            with self.assertRaisesRegex(sqlite3.OperationalError, 'savepoint'):
                with self.writers['direct-mcp'].sqlite(db):
                    db.execute('INSERT INTO events VALUES(1)')
                    db.commit()
                    db.execute('BEGIN')
                    if failed:
                        raise RuntimeError('post-commit exception')
            db.rollback()
        self.assertEqual(db.execute('SELECT count(*) FROM events').fetchone(), (2,))
        self.x.close()
        with self.x.gate._db() as gate:
            self.assertEqual(gate.execute('SELECT count(*) FROM writes WHERE state IS NULL')
                             .fetchone()[0], 2)
        with self.assertRaisesRegex(g.Blocked, 'unresolved-write'):
            self.x.gate.reopen(self.x.p)

    def test_candidate_before_and_after_reopen_requires_actual_container(self):
        self.x.close()
        actual = dict(container='5'*64, image=self.policy['candidateImage'], running=True)
        evidence = dict(site(logs('/api/health', 200)), actual=actual)
        with patch.object(c, 'inspect_site', return_value=evidence):
            self.assertEqual(c.site_check('minimum', dict(actual=actual), self.policy), evidence)
            with self.assertRaisesRegex(c.Denied, 'not-reopened'):
                c.site_check('entry', dict(actual=actual), self.policy)
            with self.assertRaisesRegex(c.Denied, 'drift'):
                c.site_check('minimum', dict(actual=dict(actual, container='6'*64)), self.policy)
            self.x.gate.reopen(self.x.p)
            self.assertEqual(c.site_check('entry', dict(actual=actual), self.policy), evidence)
            with self.assertRaisesRegex(g.Blocked, 'not-owner'):
                c.site_check('minimum', dict(actual=actual), self.policy)

    def test_restore_uses_separate_verifier_and_measured_archive(self):
        import media_restore as media
        import test_backup
        drill = test_backup.BackupDrill()
        self.addCleanup(drill.doCleanups)
        drill.setUp()
        measured = drill.seal()
        p = drill.policy
        job = dict(sourceHost='a'*64, recoveryHost='b'*64, scratchIdentity='d'*64,
                   archiveSha256=measured['archiveSha256'], policySha256=measured['policySha256'])
        with patch.object(media, 'machine', return_value=job['recoveryHost']), \
             patch.object(media, 'encrypted_mount', return_value=job['scratchIdentity']):
            envelope = media.restore(p, drill.archive, drill.key, self.keys['offhost'], job,
                                     drill.scratch)
        self.policy.update(p, recoveryHost=job['recoveryHost'])
        self.operator = dict(offhostReceipt=envelope, backupVerified=True)
        with patch.object(media, 'machine', return_value=job['sourceHost']), \
             patch.object(c, 'site_check', return_value={}), patch.object(g, 'load', return_value=p):
            self.assertEqual(self.ask('maintenance', measured=measured), dict(backupVerified=True))
            with self.assertRaisesRegex(g.Blocked, 'restore-receipt'):
                self.ask('maintenance', measured=dict(measured, archiveSha256='0'*64))
            self.operator['offhostReceipt']['body']['archiveSha256'] = '0'*64
            with self.assertRaises(InvalidSignature):
                self.ask('maintenance', measured=measured)

    def test_signature_substitution_and_replay(self):
        self.signer = 'background'
        with self.assertRaises(InvalidSignature):
            self.ask('probe', route='gateway', probeId='1'*64)
        self.signer = None
        self.ask('probe', route='gateway', probeId='2'*64)
        self.replay = self.last
        with self.assertRaisesRegex(c.Denied, 'unrelated'):
            self.ask('probe', route='gateway', probeId='3'*64)

    def test_same_issuer_different_roles_denied(self):
        self.public['gateway'] = self.public['direct-http']
        with self.assertRaisesRegex(c.Denied, 'issuer'):
            self.x.close()

    def test_pending_is_exactly_bound_and_never_approves(self):
        measured = dict(archiveSha256='c'*64, policySha256='d'*64)
        self.operator = dict(measured, pendingRestore=True)
        with patch.object(c, 'site_check', return_value={}):
            self.assertEqual(self.ask('maintenance', measured=measured), self.operator)
            for change in [dict(backupVerified=True), dict(archiveSha256='d'*64),
                           dict(pendingRestore=False)]:
                self.operator = dict(measured, pendingRestore=True) | change
                with self.assertRaisesRegex(c.Denied, 'pending-binding'):
                    self.ask('maintenance', measured=measured)


if __name__ == '__main__':
    unittest.main()
