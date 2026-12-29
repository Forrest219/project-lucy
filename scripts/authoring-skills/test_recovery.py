"""Round trips and negative controls. Only the synthetic fixtures are used."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2] / '.cursor/skills/lucy-semantic-reviewer'
sys.path.insert(0, str(ROOT/'scripts'))
import consumption
import recovery
from maintenance import fingerprint, plan


class Recovery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)/'base'
        self.vault = Path(tmp.name)/'vault'
        self.path = 'semantic-layer/shop/_schema/main.yaml'
        path = self.base/self.path
        path.parent.mkdir(parents=True)
        path.write_text('tables:\n  sale:\n    table: sale\n    columns: []\n    joins: []\n')
        self.acl = {k: 'a'*64 for k in ['roles', 'skills', 'wiki', 'instance']}
        (self.base/'access.json').write_text(json.dumps(self.acl))
        self.orig = recovery.inventory(self.base)
        spec = dict(connection='shop', schema='main', table='sale',
                    baseline=fingerprint(self.orig),
                    edits=[dict(kind='table', name='sale', before=None,
                                after='销售订单', evidence='字典')])
        _, expected = plan(self.orig, spec)
        self.new = json.dumps(expected[self.path])
        preview = dict(noChanges=False, files=[dict(filePath=self.path, proposedYaml=self.new)])
        self.log = dict(operations=[dict(spec=spec, preview=preview)], restored=[])
        self.live = {**self.orig, self.path: self.new.encode()}
        self.reverse = dict(files=[dict(filePath=self.path, proposedYaml=path.read_text())])

    def test_exclusive_backup(self):
        receipt = recovery.backup(self.base, self.vault)
        self.assertEqual(receipt['baseline'], fingerprint(self.orig))
        with self.assertRaises(FileExistsError):
            recovery.backup(self.base, self.vault)
        with self.assertRaises(ValueError):
            recovery.backup(self.base, self.base/'nested')

    def test_replay(self):
        result = recovery.undo(self.orig, self.log, self.live)
        self.assertTrue(result['request']['dryRun'])
        self.assertEqual(result['method'], 'POST')
        self.assertEqual(recovery.undo(self.orig, self.log, self.live, self.reverse)['status'],
                         'PREVIEW_MATCH')
        self.log['restored'].append(self.reverse)
        self.assertEqual(recovery.undo(self.orig, self.log, self.orig)['status'], 'EXACT')

    def test_changed_permissions(self):
        for key in self.acl:
            changed = dict(self.acl)
            changed[key] = 'b'*64
            with self.assertRaises(ValueError):
                recovery.undo(self.orig, self.log, {**self.live, 'access.json': json.dumps(changed).encode()})

    def test_stale_file(self):
        with self.assertRaises(ValueError):
            recovery.undo(self.orig, self.log, {**self.live, self.path: self.live[self.path]+b'\n'})

    def test_wrong_target_warning_or_join(self):
        for kind in ['path', 'warning', 'join', 'written']:
            wrong = deepcopy(self.reverse)
            item = wrong['files'][0]
            if kind == 'path':
                item['filePath'] = 'other.yaml'
            elif kind == 'warning':
                wrong['warnings'] = ['unsafe']
            elif kind == 'join':
                item['proposedYaml'] = item['proposedYaml'].replace('joins: []', 'joins: [other]')
            else:
                wrong['written'] = True
            with self.assertRaises(ValueError):
                recovery.undo(self.orig, self.log, self.live, wrong)

    def test_logical_only(self):
        changed = {**self.orig, self.path: self.orig[self.path] + b'\n'}
        self.assertEqual(recovery.verify(self.orig, changed)['status'], 'REVIEW')

    def test_missing_files_and_links(self):
        with self.assertRaises(ValueError):
            recovery.verify(self.orig, {})
        (self.base/'link.yaml').symlink_to(self.base/self.path)
        with self.assertRaises(ValueError):
            recovery.backup(self.base, self.vault)


class Consumption(unittest.TestCase):
    def setUp(self):
        data = json.loads((ROOT/'references/consumption-example.json').read_bytes())
        self.spec, self.log = data['contract'], data['evidence']

    def test_example(self):
        self.assertEqual(consumption.check(self.spec, self.log)['status'], 'MATCH')

    def test_role_mixup(self):
        self.log['roles']['limited']['run'] = self.log['roles']['full']['run']
        with self.assertRaises(ValueError):
            consumption.check(self.spec, self.log)

    def test_deny_is_not_transport_error(self):
        for body in ['HTTP 502', '当前身份不具备完成本次问询所需的访问权限 rows: 1', {'rows': [[1]]}]:
            self.log['roles']['limited']['calls'][1]['result'] = body
            with self.assertRaises(ValueError):
                consumption.check(self.spec, self.log)

    def test_scope_totals_or_text(self):
        for i, patch in [(0, dict(sources=[])), (0, dict(next_cursor='more')),
                         (1, dict(rows=[[99]])), (2, dict(sourceName='other')),
                         (2, dict(yaml='table: orders'))]:
            data = deepcopy(self.log)
            data['roles']['full']['calls'][i]['result'].update(patch)
            with self.assertRaises(ValueError):
                consumption.check(self.spec, data)


if __name__ == '__main__':
    unittest.main()
