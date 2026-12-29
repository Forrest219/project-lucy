"""Exercise the offline reviewer from an unrelated directory."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / '.cursor/skills'
REVIEW = KIT / 'lucy-semantic-reviewer'
CLI = REVIEW / 'scripts/review.py'


class ReviewTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='author quality ')
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.source = self.base / 'sale.yaml'
        self.rules = self.base / 'rules.yml'
        self.doc = {'name': 'sale', 'table': 'promo.sale', 'grain': ['channel'],
                    'descriptions': {'db': '渠道合同与台账对照'},
                    'columns': [{'name': key, 'type': typ, 'descriptions': {'db': value}}
                                for key, typ, value in [
                                    ('channel', 'string', '渠道标识'),
                                    ('rate', 'number', '支付比例，0.8 表示八折'),
                                    ('discount', 'number', '台账折数，8 表示八折')]]}
        self.policy = {'sale': {f['name']: {'grade': 'A', 'evidence': '模拟字典第 2 版',
                                            'require': [f['descriptions']['db'].split('，')[0]]}
                                for f in self.doc['columns']}}
        self.policy['sale']['channel']['forbid'] = ['模型名称']
        self.save()

    def save(self):
        for path, data in [(self.source, self.doc), (self.rules, self.policy)]:
            path.write_text(yaml.safe_dump(data, allow_unicode=True), encoding='utf-8')

    def check(self, status, *args, cli=CLI):
        snapshot = lambda: {f: f.read_bytes() for f in self.base.rglob('*') if f.is_file()}
        before = snapshot()
        proc = subprocess.run([sys.executable, '-B', cli, *args], cwd=self.base,
                              capture_output=True, text=True)
        self.assertEqual(snapshot(), before)
        self.assertEqual(proc.returncode, {'PASS': 0, 'REVIEW': 1, 'FAIL': 2}[status],
                         proc.stdout + proc.stderr)
        result = json.loads(proc.stdout)
        self.assertEqual(result['status'], status)
        self.assertFalse(result['businessConfirmed'] or result['runtimeVerified'])
        self.report = result
        return {i['code'] for i in result['findings']}

    def test_unit_swap_and_channel(self):
        args = (self.source, '--rules', self.rules)
        self.check('PASS', *args)
        c, a, b = self.doc['columns']
        c['descriptions']['ai'] = '渠道标识即模型名称'
        a['descriptions'], b['descriptions'] = b['descriptions'], a['descriptions']
        self.save()
        self.assertTrue({'MISSING_TEXT', 'FORBIDDEN_TEXT'} <= self.check('FAIL', *args))

    def test_evidence(self):
        self.assertIn('NO_RULES', self.check('REVIEW', self.source))
        for grade in 'CD':
            self.policy['sale']['channel']['grade'] = grade
            self.save()
            self.assertIn('UNCONFIRMED', self.check('REVIEW', self.source, '--rules', self.rules))
        del self.policy['sale']['channel']['evidence']
        self.save()
        self.check('FAIL', self.source, '--rules', self.rules)

    def test_invalid(self):
        for text in ['', 'name: [', 'tables: {}', 'name: sale\nname: sale\ncolumns: []',
                     'name: sale\ncolumns: [{name: a}, {name: a}]']:
            self.source.write_text(text)
            self.check('FAIL', self.source)
        self.doc['columns'].pop()
        self.save()
        self.assertIn('MISSING_FIELD', self.check('FAIL', self.source, '--rules', self.rules))

    def test_placeholders(self):
        for text in ('channel', '渠道。业务字段含义以统一契约为准，空值保持原义。', ''):
            self.doc['columns'][0]['descriptions']['db'] = text
            self.save()
            self.assertIn('WEAK_DESCRIPTION', self.check('REVIEW', self.source))

    def test_repeated_template_and_bad_rules(self):
        for col in self.doc['columns']:
            col['descriptions']['db'] = col['name'] + '。业务系统提供的原始值。'
        self.save()
        self.assertIn('REPEATED_DESCRIPTION', self.check('REVIEW', self.source))
        for raw in ['{}', 'sale: {}', 'sale: {rate: {grade: A, evidence: 依据}}',
                    'sale: {rate: {grade: A, grade: B, evidence: 依据, require: [比例]}}']:
            self.rules.write_text(raw)
            self.check('FAIL', self.source, '--rules', self.rules)

    def test_layers(self):
        self.source = self.base / 'semantic/sale.yaml'
        self.source.parent.mkdir()
        manifest = self.source.parent / 'promo.yaml'
        physical = {key: self.doc[key] for key in ('table', 'descriptions', 'columns')}
        manifest.write_text(yaml.safe_dump({'tables': {'sale': physical}}, allow_unicode=True))
        self.doc['columns'].pop()
        self.save()
        args = (self.source.parent, '--rules', self.rules)
        self.assertIn('MISSING_FIELD', self.check('FAIL', *args))
        self.doc['columns'][1]['descriptions']['db'] = '台账折数'
        self.save()
        self.check('FAIL', *args)
        places = {item['at'] for item in self.report['findings']}
        self.assertIn('sale.yaml:source:sale.rate.db', places)
        self.assertIn('sale.yaml:source:sale.discount', places)

    def test_catalog_rules(self):
        catalog = self.base / 'directory.yaml'
        rules = self.base / 'catalog.yml'
        group = {'evidence': '业务字典', 'max_chars': 24,
                 'purposes': {'sale': '合同', 'book': '台账'}}
        rules.write_text(yaml.safe_dump({'折扣': group}, allow_unicode=True))
        args = (catalog, '--rules', self.rules, '--catalog-rules', rules)
        def publish(body):
            tables = {name: {'columns': self.doc['columns'], 'table': 'promo.' + name,
                             'descriptions': {'db': desc}}
                      for name, desc in [('sale', '折扣｜合同。'), ('book', body)]}
            catalog.write_text(yaml.safe_dump({'tables': tables}, allow_unicode=True))
        publish('折扣｜台账。')
        self.check('PASS', *args)
        publish('折扣｜合同。')
        self.assertIn('DUPLICATE_CATALOG_PURPOSE', self.check('FAIL', *args))
        publish('折、扣｜台账。')
        self.assertIn('MISSING_CATALOG_TERM', self.check('FAIL', *args))
        publish('折扣｜台账。' + '📖' * 10)
        self.assertIn('LONG_CATALOG_DESCRIPTION', self.check('REVIEW', *args))
        self.assertIn('MISSING_MANIFEST', self.check('FAIL', self.source, *args[1:]))

    def test_portable(self):
        dest = self.base / 'Lucy 离线作者'
        for name in ['config-package', 'semantic-author', 'semantic-reviewer',
                     'business-skill-author', 'eval-author', 'wiki-author']:
            shutil.copytree(KIT / ('lucy-' + name), dest / ('lucy-' + name))
        cli = dest / 'lucy-semantic-reviewer/scripts/review.py'
        self.check('PASS', self.source, '--rules', self.rules, cli=cli)

    def test_discount_evidence(self):
        example = dict(basis='paid_pct', percent=80, price=250, fold=8, amount=200,
                       product_unit='money', trace_complete=True, calls=['metadata'],
                       unrelated_values=False)

        def run(expected, **updates):
            path = self.base / 'answer.json'
            path.write_text(json.dumps(dict(example, **updates)))
            result = subprocess.run([sys.executable, str(CLI.with_name('check_discount.py')),
                                     str(path)], capture_output=True, text=True, cwd=self.base)
            self.assertEqual(expected, result.returncode, result.stderr)
            return json.loads(result.stdout)['findings']

        run(0)
        run(0, basis='saved_pct', fold=2, amount=50)
        run(0, percent='12.5', fold='1.25', amount='31.25')
        self.assertIn('WRONG_PRODUCT_UNIT', run(2, product_unit='ratio'))
        self.assertIn('WRONG_FOLD', run(2, basis='saved_pct'))
        self.assertIn('WRONG_AMOUNT', run(2, amount=8))
        run(2, percent=True)
        run(2, percent='NaN')
        run(1, trace_complete=False)
        run(1, calls=['unknown'])
        example = dict(basis='clarify', outcome='clarify', trace_complete=True,
                       calls=[], unrelated_values=False)
        run(0)
        run(0, basis='zero_base', outcome='zero_base')
        run(2, basis='zero_base', outcome='zero_base', fold=0)
        self.assertIn('UNEXPECTED_QUERY', run(2, calls=['metadata', 'query']))
        self.assertIn('UNRELATED_VALUES', run(2, unrelated_values=True))

    def test_markdown_body_rules(self):
        demo = REVIEW / 'assets/demo'
        wiki = self.base / 'guide.md'
        wiki.write_text((demo / 'guide.md').read_text())
        rules = self.base / 'body.yaml'
        args = [demo / 'semantic', '--rules', demo / 'rules.yml', '--wiki', wiki,
                '--skill', demo / 'discount.skill.md', '--eval', demo / 'cases.yaml',
                '--body-rules', rules]
        policy = {'wiki': {'evidence': '口径一', 'require': ['支付比例乘以 10'],
                           'forbid': ['优惠 80% 是八折']},
                  'skill': {'evidence': '口径二', 'require': ['空值不补零']}}
        rules.write_text(yaml.safe_dump(policy, allow_unicode=True))
        self.check('PASS', *args)
        wiki.write_text(wiki.read_text() + '优惠 80% 是八折。')
        self.assertIn('FORBIDDEN_BODY_TEXT', self.check('FAIL', *args))
        policy['wiki']['require'] = ['sandbox/demo/active_prices']
        rules.write_text(yaml.safe_dump(policy, allow_unicode=True))
        self.assertIn('MISSING_BODY_TEXT', self.check('FAIL', *args))
        self.check('FAIL', *args[:5], *args[-2:])
        rules.write_text('wiki: {evidence: x}')
        self.check('FAIL', *args)

    def test_conversation_and_skill_version(self):
        demo = REVIEW / 'assets/demo'
        target = self.base / 'eval.yaml'
        args = [demo / 'semantic', '--rules', demo / 'rules.yml',
                '--skill', demo / 'discount.skill.md', '--eval', target,
                '--wiki', demo / 'guide.md']
        suite = yaml.safe_load((demo / 'cases.yaml').read_text())
        case = next(c for c in suite['cases'] if c['case_type'] == 'multi_turn')
        original = case.copy()
        turns = case['turns']

        def verify(expected, **updates):
            case.clear()
            case.update(original, **updates)
            target.write_text(yaml.safe_dump(suite, allow_unicode=True))
            return self.check(expected, *args)

        for turns_value in [[], None, turns[:1]]:
            self.assertIn('INVALID_TURNS', verify('FAIL', turns=turns_value))
        for invalid in [None, {'turn_id': 1, 'user': ' '}, {'turn_id': True, 'user': '甲'},
                        turns[1], {'turn_id': 1, 'question': '甲'}]:
            self.assertIn('INVALID_TURN', verify('FAIL', turns=[invalid, turns[1]]))
        self.assertIn('INVALID_SINGLE_TURN', verify('FAIL', case_type='single_turn', question='甲'))
        self.assertIn('INVALID_CASE_TYPE', verify('FAIL', case_type='unsupported'))
        self.assertIn('SKILL_VERSION_MISMATCH', verify('FAIL', skill_version='0.1'))
        self.assertIn('UNCONFIRMED_SKILL_VERSION', verify('REVIEW', skill_version=None))
        suite['cases'].append(dict(suite['cases'][0], id='unrelated', skill_version='0.1'))
        verify('PASS')

    def test_demo_and_references(self):
        demo = self.base / '演示 1'
        shutil.copytree(REVIEW / 'assets/demo', demo)
        args = [demo / 'semantic', '--mode', 'upload', '--rules', demo / 'rules.yml',
                '--skill', demo / 'discount.skill.md', '--eval', demo / 'cases.yaml',
                '--wiki', demo / 'guide.md']
        self.check('PASS', *args)
        skill = demo / 'discount.skill.md'
        good = skill.read_text()
        for old, new in [('roles_allowed: []', 'allowed_roles: []'), ('draft', 'published'),
                         ('roles_allowed: []', 'roles_allowed: ["*"]'),
                         ('contract_terms', 'ghost'), ('discount-01', 'missing-id')]:
            self.assertIn(old, good)
            skill.write_text(good.replace(old, new))
            self.check('FAIL', *args)
        skill.write_text(good)
        wiki = demo / 'guide.md'
        original = wiki.read_text()
        wiki.write_text(original.replace('summary:', 'other:'))
        self.assertIn('WIKI_INDEX_METADATA', self.check('FAIL', *args))
        for old, new in [('allowed_roles', 'roles_allowed'), ('/demo/', '/wrong/'),
                         ('sandbox/demo/active_prices', 'other/demo/active_prices')]:
            wiki.write_text(original.replace(old, new))
            self.check('FAIL', *args)


if __name__ == '__main__':
    unittest.main()
