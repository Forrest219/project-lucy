#!/usr/bin/env python3
"""Read-only, single-connection review. Exit 0 static match, 1 needs review, 2 failed."""
import argparse
import json
import re
import runpy
import sys
from pathlib import Path

import yaml


class StrictLoader(yaml.SafeLoader):
    """Keep identifiers such as 'on' textual, reject ambiguous mappings."""
    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value) or not all(isinstance(k, str) for k in result):
            raise ValueError('duplicate or non-string keys')
        return result


StrictLoader.yaml_implicit_resolvers = {
    k: [entry for entry in entries if not entry[0].endswith(':bool')]
    for k, entries in yaml.SafeLoader.yaml_implicit_resolvers.items()
}
StrictLoader.add_implicit_resolver('tag:yaml.org,2002:bool', re.compile('^(true|false)$', re.I), list('tTfF'))
LINT = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                          'lucy-semantic-author/scripts/lint-semantic-yaml.py'))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def names(items, label):
    require(isinstance(items, list) and all(text(s) for s in items), label)
    require(len(set(items)) == len(items), label)
    return items


def load(path, markdown=False):
    require(path.is_file() and not path.is_symlink(), 'expected regular file')
    raw = path.read_text(encoding='utf-8-sig')
    if markdown:
        match = re.fullmatch(r'---\n(.*?)\n---\n(.+)', raw, re.S)
        require(match and match[2].strip(), 'missing frontmatter or body')
        raw = match[1]
    doc = yaml.load(raw, Loader=StrictLoader)
    require(isinstance(doc, dict) and doc, 'expected non-empty mapping')
    return doc


def weak(name, value):
    compact = lambda s: re.sub(r'[\W_]+', '', s).casefold()
    return (not text(value) or compact(value) in ('', compact(name), '待确认', '暂无', 'todo', 'tbd')
            or '以统一契约为准' in value)


class Review:
    def __init__(self, capacity_thresholds=None):
        self.findings = []
        self.sources = {}
        self.locations = {}
        self.fields = self.checked = 0
        self.body_checked = []
        self.capacity_thresholds = capacity_thresholds or LINT['load_capacity_thresholds']()
        self.capacity_files = []

    def issue(self, code, at, level='FAIL'):
        self.findings.append(dict(level=level, code=code, at=at))

    def check_capacity(self, path, label):
        cap = LINT['assess_file_capacity'](path, self.capacity_thresholds)
        self.capacity_files.append({**cap, 'path': label})
        if cap['state'] == 'cliff_risk':
            self.issue('CAPACITY_CLIFF_RISK', f"{label} ({cap['estTokens']}>{cap['cliffTokens']} estTokens)", 'REVIEW')
        elif cap['state'] == 'advise':
            self.issue('CAPACITY_ADVISE', f"{label} ({cap['estTokens']}>{cap['recommendTokens']} estTokens)", 'REVIEW')

    def source_file(self, path, mode):
        self.check_capacity(path, path.name)
        doc = load(path)
        errors, warnings = [], []
        entries = LINT['lint_manifest_or_overlay'](doc, Path(path.name), errors, warnings, mode)
        for msg in errors:
            self.issue('STRUCTURE', msg)
        for msg in warnings:
            self.issue('STRUCTURE', msg, 'REVIEW')
        if errors:
            return
        require(entries, 'no sources')
        for entry in entries:
            name = entry['name']
            key = (name, entry['manifest'])
            require(text(name) and key not in self.sources, 'ambiguous source within one layer')
            source = doc['tables'][name] if entry['manifest'] else doc
            require(entry['columns'], 'no columns to inspect, supply materialized definitions')
            layer = 'manifest' if entry['manifest'] else 'source'
            self.locations[key] = f'{path.name}:{layer}:{name}'
            self.sources[key] = source
            self.fields += len(entry['columns'])
            templates = {}
            for item in [source, *entry['columns'].values()]:
                label = name if item is source else item['name']
                at = self.locations[key] + ('' if item is source else '.' + label)
                desc = item.get('descriptions', {})
                require(isinstance(desc, dict), 'invalid descriptions')
                for channel in ('db', 'ai'):
                    if channel == 'db' or channel in desc:
                        if weak(label, desc.get(channel)):
                            self.issue('WEAK_DESCRIPTION', at + '.' + channel, 'REVIEW')
                        elif item is not source:
                            body = desc[channel].strip()
                            if body.startswith(label):
                                body = body[len(label):].lstrip(' ：:，。')
                            templates.setdefault((channel, body), []).append(at + '.' + channel)
            # Shared prose is a review hint, never a business error.
            for places in templates.values():
                if len(places) >= 3:
                    for place in places:
                        self.issue('REPEATED_DESCRIPTION', place, 'REVIEW')

    def body_rules(self, path, wiki, skill):
        if path is None:
            return
        files = {'wiki': wiki, 'skill': skill}
        for kind, rule in load(path).items():
            require(kind in files and files[kind] is not None, 'missing or unknown body target')
            require(isinstance(rule, dict) and set(rule) <= {'evidence', 'require', 'forbid'}
                    and text(rule.get('evidence')), 'invalid body evidence')
            required = names(rule.get('require', []), kind)
            forbidden = names(rule.get('forbid', []), kind)
            require(required or forbidden, 'empty body rule')
            # references() has already validated the regular file and its frontmatter.
            body = files[kind].read_text(encoding='utf-8-sig').split('\n---\n', 1)[1]
            self.body_checked.append(kind)
            for index, phrase in enumerate(required):
                if phrase not in body:
                    self.issue('MISSING_BODY_TEXT', f'{kind}.require[{index}]')
            for index, phrase in enumerate(forbidden):
                if phrase in body:
                    self.issue('FORBIDDEN_BODY_TEXT', f'{kind}.forbid[{index}]')

    def rules(self, rules):
        if rules is None:
            self.issue('NO_RULES', 'rules', 'REVIEW')
            return
        for source, fields in load(rules).items():
            require(text(source) and isinstance(fields, dict) and fields, 'empty field rules')
            layers = [key for key in self.sources if key[0] == source]
            for field, rule in fields.items():
                where = f'{source}.{field}'
                require(text(field) and isinstance(rule, dict)
                        and set(rule) <= {'grade', 'evidence', 'require', 'forbid'}
                        and rule.get('grade') in ('A', 'B', 'C', 'D')
                        and text(rule.get('evidence')), f'invalid evidence: {where}')
                required = names(rule.get('require', []), where)
                forbidden = names(rule.get('forbid', []), where)
                provisional = rule['grade'] in ('C', 'D')
                require(required or provisional, f'empty rule: {where}')
                if provisional:
                    self.issue('UNCONFIRMED', where, 'REVIEW')
                if not layers:
                    self.issue('MISSING_FIELD', where)
                for key in layers:
                    where = f'{self.locations[key]}.{field}'
                    col = next((c for c in self.sources[key]['columns'] if c['name'] == field), None)
                    if col is None:
                        # Manifest contains physical fields only. Derived fields belong to the source.
                        other = self.sources.get((source, False), {})
                        if key[1] and any(c['name'] == field and c.get('expr')
                                          for c in other.get('columns', [])):
                            continue
                        self.issue('MISSING_FIELD', where)
                        continue
                    if provisional:
                        continue
                    self.checked += 1
                    desc = col.get('descriptions', {})
                    db = desc.get('db')
                    if not text(db) or any(word not in db for word in required):
                        self.issue('MISSING_TEXT', where + '.db')
                    for channel in ('db', 'ai'):
                        value = desc.get(channel)
                        if text(value) and any(word in value for word in forbidden):
                            self.issue('FORBIDDEN_TEXT', where + '.' + channel)

    def catalog(self, rules):
        """Check only discoverable manifest text against independent, approved groups."""
        if not rules:
            return
        for term, group in load(rules).items():
            require(text(term) and term == term.strip() and isinstance(group, dict)
                    and set(group) == {'evidence', 'max_chars', 'purposes'}
                    and text(group['evidence']), 'invalid catalog evidence')
            limit, purposes = group['max_chars'], group['purposes']
            require(type(limit) is int and 1 <= limit <= 8192 and isinstance(purposes, dict)
                    and purposes, 'invalid catalog group')
            seen = {}
            for name, expected in purposes.items():
                require(text(name) and text(expected), 'invalid catalog purpose')
                key = (name, True)
                if key not in self.sources:
                    self.issue('MISSING_MANIFEST', name)
                    continue
                at = self.locations[key] + '.db'
                value = self.sources[key].get('descriptions', {}).get('db')
                value = value if text(value) else ''
                if term.lower() not in value.lower():
                    self.issue('MISSING_CATALOG_TERM', at)
                if len(value.encode('utf-16-le')) // 2 > limit:
                    self.issue('LONG_CATALOG_DESCRIPTION', at, 'REVIEW')
                first = re.split(r'[。\r\n]', value, maxsplit=1)[0]
                heading, _, purpose = first.partition('｜')
                purpose = purpose.partition('｜')[0].strip()
                if term.lower() not in heading.lower() or expected not in purpose:
                    self.issue('CATALOG_PURPOSE_MISMATCH', at)
                if purpose and seen.setdefault(purpose, expected) != expected:
                    self.issue('DUPLICATE_CATALOG_PURPOSE', at)

    def references(self, args):
        sources = {name for name, _ in self.sources}
        measures = {m['name'] for doc in self.sources.values()
                    for m in doc.get('measures') or [] if isinstance(m, dict) and text(m.get('name'))}
        wiki_keys, case_versions = set(), {}
        if args.wiki:
            self.check_capacity(args.wiki, args.wiki.name)
            connections = set()
            wiki = load(args.wiki, True)
            if not all(text(wiki.get(k)) for k in ('title', 'summary')):
                self.issue('WIKI_INDEX_METADATA', args.wiki.name)
            require(wiki.get('allowed_roles') == [] and 'roles_allowed' not in wiki
                    and wiki.get('visibility') == 'private', 'new Wiki must be private with empty ACL')
            wiki_keys.add(args.wiki.stem)
            for ref in names(wiki.get('sl_refs', []), 'sl_refs'):
                parts = ref.split('/')
                require(len(parts) == 3 and all(parts) and parts[-1] in sources, 'invalid Wiki source')
                connections.add(parts[0])
                require(len(connections) == 1, 'multiple Wiki connections')
                for (name, _), definition in self.sources.items():
                    table = definition.get('table')
                    if name == parts[-1] and text(table) and '.' in table:
                        require(table.split('.')[-2] == parts[1], 'Wiki schema mismatch')
        if args.eval:
            suite = load(args.eval)
            cases = suite.get('cases')
            require(suite.get('kind') == 'eval_suite' and type(suite.get('eval_schema_version')) is int
                    and suite['eval_schema_version'] == 1 and text(suite.get('suite_id'))
                    and isinstance(cases, list) and cases, 'invalid Eval header or cases')
            for case in cases:
                require(isinstance(case, dict) and text(case.get('id'))
                        and case['id'] not in case_versions, 'invalid or duplicate case')
                case_id = case['id']
                case_versions[case_id] = case.get('skill_version')
                kind = case.get('case_type')
                if kind == 'single_turn':
                    if not text(case.get('question')) or 'turns' in case:
                        self.issue('INVALID_SINGLE_TURN', case_id)
                elif kind == 'multi_turn':
                    turns = case.get('turns')
                    if not isinstance(turns, list) or len(turns) < 2:
                        self.issue('INVALID_TURNS', case_id)
                        continue
                    for index, turn in enumerate(turns, 1):
                        if not (isinstance(turn, dict) and type(turn.get('turn_id')) is int
                                and turn['turn_id'] == index and text(turn.get('user'))):
                            self.issue('INVALID_TURN', f'{case_id}.turns[{index - 1}]')
                else:
                    self.issue('INVALID_CASE_TYPE', case_id)
        if args.skill:
            self.check_capacity(args.skill, args.skill.name)
            skill = load(args.skill, True)
            require(skill.get('status') == 'draft' and skill.get('roles_allowed') == []
                    and 'allowed_roles' not in skill, 'new Skill must be draft with empty ACL')
            for key in ['name', 'domain', 'title', 'version', 'description']:
                require(text(skill.get(key)), f'invalid {key}')
            owner = skill.get('owner')
            require(isinstance(owner, str) and len(owner.strip()) <= 80
                    and not re.search(r'[\x00-\x1f\x7f-\x9f]', owner), 'invalid owner')
            require(names(skill.get('triggers'), 'triggers'), 'empty triggers')
            deps = skill.get('prerequisites')
            require(isinstance(deps, dict) and set(deps) == {'sources', 'measures', 'wiki_docs'},
                    'invalid prerequisites')
            for key, allowed in [('sources', sources), ('measures', measures),
                                 ('wiki_docs', wiki_keys), ('eval_cases', case_versions)]:
                refs = skill if key == 'eval_cases' else deps
                for ref in names(refs.get(key), key):
                    if ref not in allowed:
                        self.issue('UNRESOLVED_REFERENCE', f'{key}.{ref}')
                    elif key == 'eval_cases':
                        version = case_versions[ref]
                        if version is None:
                            self.issue('UNCONFIRMED_SKILL_VERSION', ref, 'REVIEW')
                        elif version != skill['version']:
                            self.issue('SKILL_VERSION_MISMATCH', ref)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('semantic', type=Path)
    parser.add_argument('--mode', choices=['project', 'upload'], default='project')
    for name in ['rules', 'catalog-rules', 'body-rules', 'skill', 'wiki', 'eval', 'capacity-config']:
        parser.add_argument('--' + name, type=Path)
    args = parser.parse_args()
    thresholds = LINT['load_capacity_thresholds'](args.capacity_config)
    review = Review(thresholds)
    location = 'semantic'
    try:
        require(not args.semantic.is_symlink(), 'symlink root')
        files = LINT['iter_yaml_files'](args.semantic)
        require(files, 'no semantic files')
        for path in files:
            location = path.name
            review.source_file(path, args.mode)
        location = 'rules'
        review.rules(args.rules)
        location = 'catalog-rules'
        review.catalog(args.catalog_rules)
        location = 'references'
        review.references(args)
        location = "body-rules"
        review.body_rules(args.body_rules, args.wiki, args.skill)
    except (yaml.YAMLError, OSError, UnicodeError, TypeError, AttributeError, RecursionError, KeyError, IndexError):
        review.issue('INVALID_INPUT', location)
    except ValueError as exc:
        review.issue('INVALID_INPUT', f'{location}: {exc}')
    levels = ['PASS', 'REVIEW', 'FAIL']
    code = max((levels.index(f['level']) for f in review.findings), default=0)
    exceeded_cap = sorted(
        [c for c in review.capacity_files if c['state'] != 'ok'],
        key=lambda c: (-c['estTokens'], c['path']),
    )
    cap_summary = {
        'estimatorDivisor': thresholds['estimatorDivisor'],
        'recommendTokens': thresholds['recommendTokens'],
        'cliffTokens': thresholds['cliffTokens'],
        'totalExceeded': len(exceeded_cap),
        'cliffRiskCount': sum(1 for c in exceeded_cap if c['state'] == 'cliff_risk'),
        'exceeded': exceeded_cap[:5],
    }
    print(json.dumps(dict(status=levels[code], scope='static_only', businessConfirmed=False,
                          runtimeVerified=False, fields=review.fields, checked=review.checked,
                          bodyRulesChecked=review.body_checked, capacity=cap_summary,
                          findings=review.findings), ensure_ascii=False, indent=2))
    return code


if __name__ == '__main__':
    sys.exit(main())
