"""Offline backup and verification for Lucy description-only maintenance. Never apply."""
import argparse
import json
import re
from pathlib import Path

import yaml

from maintenance import (check_preview, document, fingerprint, parse, plan,
                         protected, require, snapshot, unique, warning_codes)


def access(files):
    value = json.loads(files['access.json'], object_pairs_hook=unique)
    require(type(value) is dict and set(value) <= {'instance', 'roles', 'skills', 'wiki', 'sources', 'git'},
            'UNEXPECTED_ACCESS_KEYS')
    require(type(value.get('sources', {})) is dict and
            all(re.fullmatch('[0-9a-f]{64}', digest) for digest in value.get('sources', {}).values()),
            'BAD_SOURCE_DIGEST')
    require('git' not in value or re.fullmatch('[0-9a-f]{7,64}', value['git']), 'BAD_VERSION')
    require(all(re.fullmatch('[0-9a-f]{64}', value.get(k, ''))
                for k in ('instance', 'roles', 'skills', 'wiki')), 'ACCESS_OR_INSTANCE_MISSING')
    # Source details may legitimately change during edits. Verify them on final readback.
    return {k: v for k, v in value.items() if k != 'sources'}


def inventory(folder):
    files = snapshot(folder)
    access(files)
    paths = set(files) - {'access.json'}
    matches = [re.fullmatch(r'semantic-layer/([\w-]+)/(_schema/)?[\w-]+\.yaml', p)
               for p in paths]
    require(all(matches) and len({m[1] for m in matches}) == 1 and
            any(m[2] for m in matches), 'EXPECTED_SINGLE_CONNECTION')
    for p in paths:
        document(files[p])
    return files


def backup(source, destination):
    files = inventory(source)
    require(source.resolve() not in destination.resolve().parents, 'NESTED_BACKUP')
    destination.mkdir(mode=0o700)
    for name, data in files.items():
        path = destination / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('xb') as out:
            out.write(data)
    require(inventory(destination) == files == inventory(source), 'BACKUP_DRIFT')
    return dict(status='BACKED_UP', baseline=fingerprint(files), yamlFiles=len(files)-1)


def compare(expected, actual):
    require(set(expected) == set(actual), 'FILE_SET_CHANGED')
    require(access(expected) == access(actual), 'ACCESS_OR_INSTANCE_CHANGED')
    changed = []
    for key in sorted(expected):
        if key != 'access.json' and expected[key] != actual[key]:
            protected(document(expected[key]), document(actual[key]), key)
            changed.append(key)
    return changed


def forward(original, operations):
    """Replay approved single-table previews byte-for-byte, retaining ordered undo targets."""
    require(type(operations) is list and operations, 'NO_OPERATIONS')
    files = original.copy()
    steps = []
    for op in operations:
        spec = op['spec']
        # access.json may include updated per-source digests for each forward operation.
        if 'access' in op:
            files['access.json'] = op['access'].encode()
            require(access(original) == access(files), 'ACCESS_CHANGED')
        result, expected = plan(files, spec)
        require(expected, 'EMPTY_EDIT')
        check_preview(result, op['preview'], expected)
        require(not result['risks'], 'REVIEW_FORWARD_WARNINGS')
        conn, schema, table = result['target']
        for item in op['preview']['files']:
            path = item['filePath']
            old = document(files[path])
            if '/_schema/' in path:
                # Restore the single original table in its native manifest representation.
                snippet = {'tables': {table: old['tables'][table]}}
                request = dict(dryRun=True, yaml=json.dumps(snippet, ensure_ascii=False, allow_nan=False))
                method = 'POST'
            else:
                kinds = {e['kind']+'s' for e in result['changes']
                         if e['kind'] in ('measure', 'segment')}
                request = dict(dryRun=True, patch={k: old[k] for k in sorted(kinds)})
                method = 'PUT'
            steps.append((path, old, dict(method=method, target=[conn, schema, table],
                                          request=request)))
            files[path] = item['proposedYaml'].encode()
    return files, list(reversed(steps))


def approve_step(files, step, preview):
    path, expected, _ = step
    require(not any(preview.get(k) for k in ('written', 'writtenFiles', 'published', 'noChanges')),
            'NOT_A_PREVIEW')
    require(not warning_codes(preview) and preview.get('ok') is not False
            and preview.get('valid') is not False and not preview.get('error'), 'RESTORE_WARNING')
    require(len(preview['files']) == 1 and preview['files'][0]['filePath'] == path,
            'RESTORE_SCOPE')
    raw = preview['files'][0]['proposedYaml'].encode()
    protected(expected, document(raw), path)
    files[path] = raw


def undo(original, ledger, current, preview=None):
    files, steps = forward(original, ledger['operations'])
    approved = ledger['restored']
    require(type(approved) is list and len(approved) <= len(steps), 'BAD_HISTORY')
    for step, past in zip(steps, approved):
        approve_step(files, step, past)
    require(not compare(files, current), 'STALE_OR_REFORMATTED')
    count = len(approved)
    if count == len(steps):
        require(preview is None, 'UNEXPECTED_PREVIEW')
        return verify(original, current)
    step = steps[count]
    if preview is None:
        return dict(status='PREVIEW_REQUIRED', step=count+1, steps=len(steps),
                    filePath=step[0], **step[2])
    approve_step(files, step, preview)
    return dict(status='PREVIEW_MATCH', step=count+1, steps=len(steps),
                logicalOnly=True, filePath=step[0], byteExact=files[step[0]] == original[step[0]])


def verify(original, current):
    changed = compare(original, current)
    require(original['access.json'] == current['access.json'], 'DETAILS_OR_DIGEST_DRIFT')
    return dict(status='REVIEW' if changed else 'EXACT', byteDifferences=changed,
                scope='offline_files_only')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    subs = cli.add_subparsers(dest='action', required=True)
    for action in ['backup', 'verify', 'undo']:
        p = subs.add_parser(action)
        p.add_argument('source', type=Path)
        p.add_argument('other', type=Path)
        if action != 'backup':
            p.add_argument('baseline')
        if action == 'undo':
            p.add_argument('ledger', type=Path)
            p.add_argument('--preview', type=Path)
    args = cli.parse_args()
    try:
        if args.action == 'backup':
            result = backup(args.source, args.other)
        else:
            orig = inventory(args.source)
            require(fingerprint(orig) == args.baseline, 'BACKUP_CHANGED')
            require(args.source.resolve() != args.other.resolve(), 'INDEPENDENT_READBACK_REQUIRED')
            current = inventory(args.other)
            result = (verify(orig, current) if args.action == 'verify' else
                      undo(orig, parse(args.ledger), current,
                           parse(args.preview) if args.preview else None))
    except (ValueError, OSError, KeyError, TypeError, AttributeError, IndexError,
            RecursionError, yaml.YAMLError) as exc:
        result = dict(status='BLOCKED', reason=str(exc) if type(exc) is ValueError else 'INVALID_INPUT')
    print(json.dumps(dict(result, publishAuthorized=False), ensure_ascii=False, indent=2))
    return {'BLOCKED': 2, 'REVIEW': 1}.get(result['status'], 0)


if __name__ == '__main__':
    raise SystemExit(main())
