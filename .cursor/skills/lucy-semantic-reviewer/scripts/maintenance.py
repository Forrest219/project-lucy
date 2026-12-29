"""Plan offline edits and check Lucy /api/sources dry runs. Never send or apply a patch."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

import yaml

from review import StrictLoader, require, text


def encode(value):
    # Type-sensitive. Python equality alone accepts True == 1.
    return json.dumps(value, allow_nan=False, ensure_ascii=False, sort_keys=True)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    require(path.is_file() and not path.is_symlink(), 'NOT_REGULAR')
    return path.read_bytes()


def unique(items):
    require(len(dict(items)) == len(items), 'DUPLICATE_JSON_KEY')
    return dict(items)


def parse(path):
    obj = json.loads(read(path).decode('utf-8-sig'), object_pairs_hook=unique)
    require(type(obj) is dict, 'EXPECTED_OBJECT')
    return obj


def document(raw):
    # Aliases or merges could change additional paths in the target serializer.
    for token in yaml.scan(raw):
        require(not isinstance(token, (yaml.AliasToken, yaml.AnchorToken, yaml.TagToken)),
                'UNSUPPORTED_YAML')
    doc = yaml.load(raw, Loader=StrictLoader)
    require(type(doc) is dict and doc, 'EXPECTED_MAPPING')
    encode(doc)
    return doc


def snapshot(folder):
    require(folder.is_dir() and not folder.is_symlink(), 'BAD_SNAPSHOT')
    files = {}
    for path in sorted(folder.rglob('*')):
        require(not path.is_symlink(), 'SYMLINK')
        if not path.is_dir():
            key = path.relative_to(folder).as_posix()
            require(key.endswith(('.yaml', '.yml', '.md')) or key == 'access.json',
                    'UNKNOWN_SNAPSHOT_FILE')
            files[key] = read(path)
    require(files, 'EMPTY_SNAPSHOT')
    return files


def fingerprint(files):
    return sha(encode({path: sha(raw) for path, raw in files.items()}).encode())


def by_name(items):
    require(isinstance(items, list), 'EXPECTED_LIST')
    index = {}
    for item in items:
        require(type(item) is dict and text(item.get('name')), 'INVALID_NAME')
        key = item['name']
        require(key not in index, 'DUPLICATE_NAME')
        index[key] = item
    return index


def protected(a, b, path=''):
    """Check the entire proposed logical document including siblings and unknown keys."""
    if type(a) is type(b) and isinstance(a, dict):
        for key in sorted(set(a) | set(b)):
            loc = path + '/' + key
            require(key in a and key in b, 'UNPLANNED_CHANGE ' + loc)
            protected(a[key], b[key], loc)
    elif type(a) is type(b) and isinstance(a, list):
        require(len(a) == len(b), 'UNPLANNED_CHANGE ' + path)
        for i, (old, new) in enumerate(zip(a, b)):
            protected(old, new, path + '/' + str(i))
    else:
        require(encode(a) == encode(b), 'UNPLANNED_CHANGE ' + path)


def warning_codes(data):
    codes = []
    for item in [data, *data.get('files', [])]:
        require(not item.get('errors'), 'PREVIEW_ERROR')
        warnings = item.get('warnings', [])
        require(isinstance(warnings, list), 'BAD_WARNINGS')
        for warning in warnings:
            code = warning.get('code') if isinstance(warning, dict) else None
            codes.append(code if text(code) else 'UNKNOWN_WARNING')
        if item.get('exists') or item.get('overwriteSet'):
            codes.append('TARGET_EXISTS')
        if item.get('queryBindRisks'):
            codes.append('QUERY_BIND_RISK')
    return codes


def screen(data):
    require(data.get('valid') is True, 'VALIDATION_FAILED')
    risks = sorted(set(warning_codes(data)))
    blocked = {'MANIFEST_SHADOW', 'TARGET_EXISTS', 'STRIPPED_MANIFEST_COLUMN_KEYS',
               'QUERY_BIND_REF_UNKNOWN', 'QUERY_BIND_RISK'}
    return dict(status='BLOCKED' if blocked.intersection(risks) else 'REVIEW',
                risks=risks, scope='upload_screen_only', publishAuthorized=False)


def check_preview(result, preview, expected):
    require(not preview.get('written') and not preview.get('writtenFiles')
            and not preview.get('published'), 'NOT_A_DRY_RUN')
    require(preview.get('noChanges') is (not expected), 'NO_CHANGE_MISMATCH')
    files = preview.get('files')
    require(isinstance(files, list), 'MISSING_PREVIEW_FILES')
    seen = set()
    warnings = warning_codes(preview)
    for item in files:
        path = item['filePath']
        require(path in expected and path not in seen, 'UNEXPECTED_PREVIEW_FILE')
        seen.add(path)
        raw = item['proposedYaml']
        require(text(raw), 'MISSING_PROPOSED_YAML')
        actual = document(raw)
        protected(expected[path], actual, path)
    require(seen == set(expected), 'MISSING_PREVIEW_FILE')
    result['previewMatched'] = True
    if warnings:
        result['risks'].extend(sorted(set(warnings)))
        result['warningCount'] = len(warnings)


def plan(files, spec):
    require(set(spec) == {'baseline', 'connection', 'schema', 'table', 'edits'},
            'BAD_PLAN_KEYS')
    require(spec['baseline'] == fingerprint(files), 'BASELINE_MISMATCH')
    conn, schema, table = (spec[k] for k in ('connection', 'schema', 'table'))
    for key in (conn, schema, table):
        require(text(key) and re.fullmatch(r'[\w-]+', key), 'UNSUPPORTED_IDENTITY')
    root = f'semantic-layer/{conn}/'
    manifest = root + '_schema/' + schema + '.yaml'
    overlay = root + table + '.yaml'
    require(manifest in files, 'MISSING_MANIFEST')
    require(not any(k.startswith(root) and k.endswith('.yml') for k in files),
            'AMBIGUOUS_YAML_EXTENSION')
    doc = document(files[manifest])
    require(table in doc['tables'], 'UNKNOWN_TABLE')
    source = doc['tables'][table]
    require(source.get('table') in (table, schema + '.' + table), 'PHYSICAL_TARGET_MISMATCH')
    columns = by_name(source['columns'])
    extra = document(files[overlay]) if overlay in files else {}
    if extra:
        require(extra.get('name') == table, 'OVERLAY_TARGET_MISMATCH')
        require('table' not in extra and 'sql' not in extra, 'MANIFEST_SHADOW')
        for k, data in files.items():
            if k.startswith(root + '_schema/') and k != manifest:
                require(table not in document(data)['tables'], 'SHARED_OVERLAY')
    require(type(spec['edits']) is list and spec['edits'], 'BAD_EDITS')
    patch, expected, delta, seen = {}, {}, [], set()
    for edit in spec['edits']:
        require(isinstance(edit, dict) and
                set(edit) == {'kind', 'name', 'before', 'after', 'evidence'}, 'BAD_EDIT_KEYS')
        kind, name, new = edit['kind'], edit['name'], edit['after']
        require(kind in ('table', 'column', 'measure', 'segment'), 'PROTECTED_EDIT')
        require(text(name) and (kind, name) not in seen, 'DUPLICATE_EDIT')
        seen.add((kind, name))
        require(text(edit['evidence']) and text(new) and re.search('[一-鿿]', new), 'MISSING_EVIDENCE_OR_TEXT')
        if kind in ('table', 'column'):
            require(kind != 'table' or name == table, 'TABLE_MISMATCH')
            if kind == 'table':
                require(not extra.get('descriptions'), 'REVIEW_OVERLAY_PRECEDENCE')
                target = source
            else:
                require(name in columns, 'UNKNOWN_COLUMN')
                require(name not in by_name(extra.get('column_overrides', [])),
                        'REVIEW_OVERLAY_PRECEDENCE')
                target = columns[name]
            dest, key = target.setdefault('descriptions', {}), 'human'
        else:
            require(extra, 'MISSING_OVERLAY')
            collection = kind + 's'
            members = by_name(extra.get(collection, []))
            require(name in members, 'UNKNOWN_MEMBER')
            dest, key = members[name], 'description'
        old = dest.get(key)
        require((old is None or type(old) is str) and old == edit['before'], 'OLD_TEXT_MISMATCH')
        if old == new:
            continue
        dest[key] = new
        delta.append(edit)
        if kind == 'table':
            patch['tableDescription'] = new
            expected[manifest] = doc
        elif kind == 'column':
            patch.setdefault('columns', []).append(dict(name=name, description=new))
            expected[manifest] = doc
        else:
            # Lucy replaces a collection. Never send only its changed member.
            allowed = {'name', 'expr', 'description'}
            if kind == 'measure':
                allowed.add('filter')
            require(all(set(item) <= allowed and text(item.get('expr')) and
                        all(type(v) is str for v in item.values()) for item in extra[collection]),
                    'UNSUPPORTED_COLLECTION_FIELDS')
            patch[collection] = extra[collection]
            expected[overlay] = extra
    result = dict(target=[conn, schema, table], changes=delta, expectedFiles=sorted(expected),
                  risks=[], previewMatched=False, currentMatched=False, scope='dry_run_only',
                  baseline=spec['baseline'], publishAuthorized=False)
    if patch:
        result['request'] = dict(dryRun=True, patch=patch)
    return result, expected


def header(data):
    match = re.fullmatch(rb'---\r?\n(.*?)\r?\n---\r?\n(.+)', data, re.S)
    require(match and match[2].decode().strip(), 'BAD_MARKDOWN')
    document(match[1])
    return data[:match.start(2)]


def verify_assets(original, proposed):
    require(set(original) == set(proposed), 'ASSET_SET_CHANGED')
    changed = []
    for path, raw in original.items():
        if raw == proposed[path]:
            continue
        require(path.endswith('.md') and path.startswith(('skills/', 'wiki/')),
                'PROTECTED_FILE_CHANGED')
        require(header(raw) == header(proposed[path]), 'FRONTMATTER_CHANGED')
        changed.append(path)
    return dict(status='REVIEW' if changed else 'NO_CHANGE', changedBodies=changed,
                scope='frontmatter_only', publishAuthorized=False)


def execute(args):
    if args.action == 'screen':
        return screen(parse(args.base))
    files = snapshot(args.base)
    if args.action == 'snapshot':
        return dict(status='SNAPSHOT', baseline=fingerprint(files), files=len(files))
    if args.action == 'assets':
        return verify_assets(files, snapshot(args.candidate))
    result, expected = plan(files, parse(args.spec))
    if args.action == 'check':
        require(args.current.resolve() != args.base.resolve(), 'FRESH_SNAPSHOT_REQUIRED')
        require(fingerprint(snapshot(args.current)) == result['baseline'], 'STALE_BASELINE')
        result['currentMatched'] = True
        access = json.loads(files.get('access.json', b'{}'), object_pairs_hook=unique)
        complete = all(re.fullmatch('[0-9a-f]{64}', access.get(k, ''))
                       for k in ('roles', 'skills', 'wiki'))
        result['accessDigestsMatched'] = complete
        if not complete:
            result['risks'].append('ACCESS_EVIDENCE_MISSING')
        check_preview(result, parse(args.preview), expected)
        result.pop('request', None)
    if not expected:
        result['status'] = 'NO_CHANGE'
    else:
        result['status'] = 'MATCH' if result['previewMatched'] else 'PLANNED'
    if result['risks']:
        result['status'] = 'REVIEW'
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    for action in ('snapshot', 'plan', 'check', 'assets', 'screen'):
        cmd = commands.add_parser(action)
        cmd.add_argument('base', type=Path)
        if action in ('plan', 'check'):
            cmd.add_argument('spec', type=Path)
        if action == 'check':
            cmd.add_argument('preview', type=Path)
            cmd.add_argument('current', type=Path)
        if action == 'assets':
            cmd.add_argument('candidate', type=Path)
    args = parser.parse_args()
    try:
        result = execute(args)
    except (ValueError, OSError, KeyError, AttributeError, IndexError, TypeError,
            yaml.YAMLError, RecursionError) as exc:
        reason = str(exc) if type(exc) is ValueError else 'INVALID_INPUT'
        result = dict(status='BLOCKED', reason=reason, publishAuthorized=False)
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
    return {'BLOCKED': 2, 'REVIEW': 1}.get(result['status'], 0)


if __name__ == '__main__':
    sys.exit(main())
