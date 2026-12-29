"""Exercise maintenance from an unrelated cwd, using only synthetic files."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import yaml

CLI = Path(__file__).resolve().parents[2] / '.cursor/skills/lucy-semantic-reviewer/scripts/maintenance.py'
MANIFEST = 'semantic-layer/shop/_schema/main.yaml'
OVERLAY = 'semantic-layer/shop/sale.yaml'


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False), encoding='utf-8')


class Maintenance(unittest.TestCase):
    def cli(self, *args, code=0):
        p = subprocess.run([sys.executable, '-B', CLI, *args], cwd=self.work,
                           text=True, capture_output=True)
        self.assertEqual(p.returncode, code, p.stdout + p.stderr)
        return json.loads(p.stdout)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='增量 试验 ')
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.base = self.work / 'base'
        self.live = self.work / 'current'
        self.source = {'table': 'sale', 'columns': [
            {'name': 'id', 'pk': True, 'visibility': 'hidden'},
            {'name': 'amount', 'descriptions': {'db': '原注释', 'ai': '保留'}}],
            'joins': [{'to': 'customer', 'on': 'sale.id = customer.id',
                       'relationship': 'many_to_one'}], 'extension': {'retain': True}}
        self.manifest = {'tables': {'sale': self.source, 'other': {'table': 'other'}}}
        self.overlay = {'name': 'sale', 'grain': ['id'], 'measures': [
            {'name': 'rows', 'expr': 'count(1)', 'filter': 'id > 0'},
            {'name': 'total', 'expr': 'sum(amount)', 'description': '原金额'}],
            'segments': [{'name': 'positive', 'expr': 'amount > 0'}]}
        save(self.base / MANIFEST, self.manifest)
        save(self.base / OVERLAY, self.overlay)
        save(self.base / 'access.json', {k: 'a'*64 for k in ('wiki', 'skills', 'roles')})
        shutil.copytree(self.base, self.live)
        self.spec = dict(connection='shop', schema='main', table='sale', edits=[
            dict(kind='column', name='amount', before=None, after='开票金额', evidence='字段字典'),
            dict(kind='measure', name='total', before='原金额', after='整票合计', evidence='票头定义')])
        self.freeze()
        self.source['columns'][1]['descriptions']['human'] = '开票金额'
        self.overlay['measures'][1]['description'] = '整票合计'
        self.preview = dict(noChanges=False, files=[
            dict(filePath=MANIFEST, proposedYaml=yaml.safe_dump(self.manifest)),
            dict(filePath=OVERLAY, proposedYaml=yaml.safe_dump(self.overlay))])

    def freeze(self):
        self.spec['baseline'] = self.cli('snapshot', 'base')['baseline']

    def plan(self, code=0):
        save(self.work / 'spec', self.spec)
        return self.cli('plan', 'base', 'spec', code=code)

    def check(self, code=0):
        save(self.work / 'spec', self.spec)
        save(self.work / 'preview', self.preview)
        return self.cli('check', 'base', 'spec', 'preview', 'current', code=code)

    def test_limited_patch(self):
        r = self.plan()
        self.assertTrue(r['request']['dryRun'])
        patch = r['request']['patch']
        self.assertEqual(set(patch), {'columns', 'measures'})
        self.assertEqual(patch['measures'], self.overlay['measures'])
        self.assertEqual(patch['columns'], [{'name': 'amount', 'description': '开票金额'}])
        self.assertEqual(self.check()['status'], 'MATCH')
        self.assertEqual(self.cli('snapshot', 'base')['baseline'], self.spec['baseline'])

    def test_protected_paths(self):
        import copy
        for path, key, value in [
                (['tables', 'sale'], 'joins', []),
                (['tables', 'sale', 'columns', 0], 'visibility', 'public'),
                (['tables', 'sale', 'columns', 0], 'pk', 1),
                (['tables', 'sale', 'columns', 1, 'descriptions'], 'ai', '覆盖'),
                (['tables', 'sale', 'extension'], 'retain', False),
                (['tables'], 'other', {}),
                (['measures', 0], 'filter', ''), (['measures', 1], 'expr', 'sum(amount)*2'),
                ([], 'grain', []), ([], 'segments', []), ([], 'table', 'main.sale')]:
            self.reset_preview_docs()
            i = int(not path or path[0] != 'tables')
            doc = copy.deepcopy([self.manifest, self.overlay][i])
            node = doc
            for name in path:
                node = node[name]
            node[key] = value
            self.preview['files'][i]['proposedYaml'] = yaml.safe_dump(doc)
            self.assertIn('UNPLANNED_CHANGE', self.check(2)['reason'])

    def reset_preview_docs(self):
        for f, doc in zip(self.preview['files'], [self.manifest, self.overlay]):
            f['proposedYaml'] = yaml.safe_dump(doc)

    def test_fail_closed(self):
        item = self.spec['edits'][0]
        for key, value in [('before', '已修改'), ('kind', 'joins'), ('kind', 'roles_allowed'),
                           ('name', 'missing'), ('evidence', '')]:
            old = item[key]
            item[key] = value
            self.plan(2)
            item[key] = old
        self.spec['edits'].append(item)
        self.plan(2)
        self.spec['edits'].pop()
        self.spec['baseline'] = 'bad'
        self.plan(2)

    def test_shadow_shared_and_alias(self):
        for data in ['name: sale\ntable: main.sale', 'name: sale\nname: sale',
                     'name: &id sale\nother: *id', 'name: sale\nsql: SELECT',
                     'name: sale\ncolumn_overrides: [{name: amount}]']:
            (self.base / OVERLAY).write_text(data)
            self.freeze()
            self.plan(2)
        save(self.base / OVERLAY, dict(name='sale'))
        save(self.base / MANIFEST.replace('main.yaml', 'more.yaml'), self.manifest)
        self.freeze()
        self.assertEqual(self.plan(2)['reason'], 'SHARED_OVERLAY')

    def test_noop_and_segment(self):
        self.spec['edits'] = [dict(kind='segment', name='positive', before=None,
                                   after='只取正金额', evidence='定义')]
        self.assertEqual(self.plan()['request']['patch']['segments'][0]['expr'], 'amount > 0')
        self.spec['edits'] = [dict(kind='measure', name='total', before='原金额',
                                   after='原金额', evidence='定义')]
        self.assertNotIn('request', self.plan())
        self.preview = dict(files=[], noChanges=True)
        self.assertEqual(self.check()['status'], 'NO_CHANGE')

    def test_stale_or_missing_auth(self):
        save(self.live / 'access.json', {'roles': 'b'*64})
        self.assertEqual(self.check(2)['reason'], 'STALE_BASELINE')
        for root in (self.live, self.base):
            (root / 'access.json').unlink()
        self.freeze()
        self.assertIn('ACCESS_EVIDENCE_MISSING', self.check(1)['risks'])
        (self.live / MANIFEST).write_text('modified')
        self.check(2)

    def test_file_scope_and_risks(self):
        self.preview['warnings'] = [dict(code='NEW_WARNING')]
        self.assertIn('NEW_WARNING', self.check(1)['risks'])
        self.preview['files'].append(self.preview['files'][0])
        self.check(2)
        self.preview['files'] = self.preview['files'][:1]
        self.check(2)
        self.preview['files'][0]['filePath'] = '../other.yaml'
        self.check(2)
        save(self.work / 'screen', dict(valid=True, files=[dict(exists=True)],
                                       warnings=[dict(code='MANIFEST_SHADOW')]))
        self.assertEqual(self.cli('screen', 'screen', code=2)['risks'],
                         ['MANIFEST_SHADOW', 'TARGET_EXISTS'])

    def test_asset_acl(self):
        for name, field in [('skills/domains/shop/a.skill.md', 'roles_allowed'),
                            ('wiki/global/a.md', 'allowed_roles')]:
            raw = '---\n' + field + ': [analyst]\nowner: 管理人\n---\n原文'
            for root in (self.base, self.live):
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text(raw)
            self.cli('assets', 'base', 'current')
            (self.live / name).write_text(raw.replace('原文', '新正文'))
            self.cli('assets', 'base', 'current', code=1)
            for change in [raw.replace('[analyst]', '[]'), raw.replace('[analyst]', '["*"]'),
                           raw.replace('管理人', '新负责人')]:
                (self.live / name).write_text(change)
                self.cli('assets', 'base', 'current', code=2)
            (self.live / name).write_text(raw)
        (self.live / name).unlink()
        self.cli('assets', 'base', 'current', code=2)

    def test_symlink(self):
        (self.base / 'extra.yaml').symlink_to(self.live / MANIFEST)
        self.cli('snapshot', 'base', code=2)


if __name__ == '__main__':
    unittest.main()
