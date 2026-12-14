#!/usr/bin/env python3
"""Generate NEW local synthetic files only; never connect, seed a DB or modify WIP.

Uses PyArrow from the maintained fixture Python environment. Unknown source DDL
is recorded BLOCKED, never converted to guessed physical types.
"""
import argparse
import datetime
import decimal
import hashlib
import itertools
import json
import math
from pathlib import Path
import re
import sys


REPO = Path(__file__).resolve().parents[3]
BASELINE_TARGETS = REPO / 'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json'
IDENTIFIER = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')
PARTITION_TOKEN = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$')


def safe_partition_token(value):
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise ValueError('Unsafe partition value type')
    text = str(value)
    if not PARTITION_TOKEN.fullmatch(text) or '..' in text:
        raise ValueError('Unsafe partition path token')
    return text


def safe_child(root, *parts):
    base = root.resolve()
    destination = root.joinpath(*parts)
    try:
        destination.resolve().relative_to(base)
    except ValueError:
        raise ValueError('Generated path escapes owned fixture directory')
    if destination.is_symlink():
        raise ValueError('Generated asset symlinks are not allowed')
    return destination


def validate_plan(plan):
    selected = json.loads(BASELINE_TARGETS.read_text())['importReceipt']['selectedSources']
    expected = {(s['connection'], s['name'], s['schema'] + '.' + s['name']) for s in selected}
    if plan.get('profile') != 'site-v2-nonempty' or len(plan.get('sources', [])) != 17:
        raise ValueError('Only the reviewed 17-target new profile is allowed')
    seen = set()
    for source in plan['sources']:
        identity = (source.get('connectionId'), source.get('sourceName'), source.get('physicalTable'))
        if identity not in expected or identity in seen:
            raise ValueError('Source identity is missing, duplicated or outside the frozen 17 targets')
        seen.add(identity)
        columns = source.get('columns', [])
        names = [c.get('name') for c in columns]
        if len(names) != len(set(names)) or any(not isinstance(n, str) or not IDENTIFIER.fullmatch(n) for n in names):
            raise ValueError('Unsafe or duplicate physical column name')
        partitions = source.get('partitionKeys', [])
        if len(partitions) != len(set(partitions)) or any(not isinstance(n, str) or not IDENTIFIER.fullmatch(n) or n not in names for n in partitions):
            raise ValueError('Unsafe/unverified partition column')
        for column in columns:
            if not isinstance(column.get('type'), str) or len(column['type']) > 128 or not re.fullmatch(r'[A-Za-z0-9_(),<> :]+', column['type']):
                raise ValueError('Unsafe or unbounded physical type')
        for name, values in source.get('originalFilterValues', {}).items():
            if not isinstance(name, str) or not IDENTIFIER.fullmatch(name) or not isinstance(values, list) or len(values) > 32:
                raise ValueError('Unsafe original filter shape')
            if any(not isinstance(v, (str, int, float, bool)) or (isinstance(v, float) and not math.isfinite(v)) or (isinstance(v, str) and (len(v) > 512 or any(ord(c) < 32 for c in v))) for v in values):
                raise ValueError('Unsafe original filter literal')
            if name in partitions:
                tokens = [safe_partition_token(v) for v in values]
                if len(tokens) != len(set(tokens)):
                    raise ValueError('Duplicate partition path values')
    if seen != expected:
        raise ValueError('Frozen target identity set differs')
    expected_fixed = {('hive-jd', 'app_user_tail_dau_new_i_d'), ('hive-jd', 'app_ad_feed_ad_word_cloud_i_d'),
                      ('hive-jd', 'app_ad_inner_page_stock_i_d'), ('hive-1', 'rpt_feed_ad_video_stock')}
    fixed = plan.get('fixedViews', [])
    if len(fixed) != 4 or {(v.get('connectionId'), v.get('sourceName')) for v in fixed} != expected_fixed:
        raise ValueError('Frozen four-source fixed-view identity set differs')
    total = 0
    for view in fixed:
        partitions = view.get('partitionRows', {})
        if not isinstance(partitions, dict) or not partitions or len(partitions) > 32:
            raise ValueError('Unsafe fixed partition row plan')
        for day, count in partitions.items():
            safe_partition_token(day)
            datetime.date.fromisoformat(day)
            if type(count) is not int or count <= 0 or count > 100000:
                raise ValueError('Unbounded fixed partition row count')
            total += count
    if total > 100000:
        raise ValueError('This lean fixture plan exceeds its bounded row budget')
    return True


def digest(data):
    return hashlib.sha256(data).hexdigest()


def arrow_type(pa, value):
    typ = value.lower().strip()
    integer = re.fullmatch(r'(tinyint|smallint|mediumint|int|integer|bigint)(?:\(\d+\))?', typ)
    if integer:
        return {'tinyint': pa.int8(), 'smallint': pa.int16(), 'mediumint': pa.int32(),
                'int': pa.int32(), 'integer': pa.int32(), 'bigint': pa.int64()}[integer[1]]
    if typ.startswith(('decimal', 'numeric')):
        m = re.fullmatch(r'(?:decimal(?:v[23])?|numeric)\((\d+),\s*(\d+)\)', typ)
        if not m:
            raise ValueError('Unbounded decimal type')
        return pa.decimal128(int(m[1]), int(m[2])) if int(m[1]) <= 38 else pa.decimal256(int(m[1]), int(m[2]))
    if typ in ['float', 'double', 'real']:
        return pa.float32() if typ == 'float' else pa.float64()
    if typ in ['bool', 'boolean']:
        return pa.bool_()
    if typ in ['date', 'datev2']:
        return pa.date32()
    if typ.startswith(('timestamp', 'datetime')):
        return pa.timestamp('us')
    if typ.startswith(('string', 'text', 'char(', 'varchar(')):
        return pa.string()
    raise ValueError('Unsupported exact physical type: ' + typ)


def value(pa, typ, index):
    if pa.types.is_integer(typ):
        return index + 1
    if pa.types.is_floating(typ):
        return index + 0.25
    if pa.types.is_decimal(typ):
        return decimal.Decimal(index % 3).scaleb(-typ.scale)
    if pa.types.is_boolean(typ):
        return bool(index % 2)
    if pa.types.is_date(typ):
        return datetime.date(2026, 11, 3)
    if pa.types.is_timestamp(typ):
        return datetime.datetime(2026, 11, 3, 0, 0, 0)
    return 'synthetic-' + str(index)


def coerce(pa, typ, value):
    if value is None:
        return None
    if pa.types.is_integer(typ):
        return int(value)
    if pa.types.is_floating(typ):
        return float(value)
    if pa.types.is_decimal(typ):
        return decimal.Decimal(str(value))
    if pa.types.is_boolean(typ):
        if not isinstance(value, bool):
            raise ValueError('No implicit truthiness conversion')
        return value
    if pa.types.is_date(typ):
        return datetime.date.fromisoformat(str(value))
    if pa.types.is_timestamp(typ):
        return datetime.datetime.fromisoformat(str(value).replace('Z', '+00:00')).replace(tzinfo=None)
    return str(value)


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, bool):
        return 'TRUE' if value else 'FALSE'
    if isinstance(value, (int, float, decimal.Decimal)):
        return str(value)
    return "'" + str(value).replace('\\', '\\\\').replace("'", "''") + "'"


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--plan', type=Path, required=True)
    p.add_argument('--out', type=Path)
    p.add_argument('--validate-only', action='store_true')
    args = p.parse_args()
    plan_bytes = args.plan.read_bytes()
    plan = json.loads(plan_bytes)
    validate_plan(plan)
    if args.validate_only:
        print(json.dumps({'status': 'VALIDATED', 'sources': 17, 'filesWritten': 0}))
        return 0
    if args.out is None:
        p.error('--out is required for generation')
    if args.out.exists() or args.out.is_symlink():
        raise SystemExit('Refuse existing output; select a new owned profile directory')
    import pyarrow as pa
    import pyarrow.orc as orc
    import pyarrow.parquet as parquet
    args.out.mkdir(parents=True)
    marker = {'owner': 'hezhou-042-synthetic-v2', 'planSha256': digest(plan_bytes),
              'generatorSha256': digest(Path(__file__).read_bytes()), 'customerRowsUsed': 0}
    (args.out / '.hezhou-042-fixture-owner.json').write_text(json.dumps(marker, indent=2) + '\n')
    result = {'schemaVersion': 1, **marker, 'runtimeSeeded': False, 'snapshotQualified': False,
              'profile': plan['profile'], 'sources': [], 'blocked': []}
    fixed = {(x['connectionId'], x['sourceName']): x for x in plan['fixedViews']}
    for source in plan['sources']:
        key = source['connectionId'] + '/' + source['sourceName']
        if source['status'] != 'verified' or not source.get('columns') or not source.get('ddlSha256'):
            result['blocked'].append({'source': key, 'reason': 'exact_source_ddl_required'})
            continue
        try:
            fields = {c['name']: arrow_type(pa, c['type']) for c in source['columns']}
            key_model = str(source.get('sourceKeyModel') or '').lower().replace(' key', '').strip()
            unique_keys = [c['name'] for c in source['columns'] if c.get('primaryKey')]
            if key_model in ('primary', 'unique'):
                unique_keys = source.get('sourceKeyColumns') or unique_keys
                if not unique_keys or any(k not in fields for k in unique_keys):
                    raise ValueError('Unique storage key needs exact physical key columns')
            partitions = source['partitionKeys']
            recipe = fixed.get((source['connectionId'], source['sourceName']))
            known_values = source.get('originalFilterValues', {})
            first_values = list((recipe or {}).get('partitionRows', {}).keys()) if recipe else known_values.get(partitions[0], []) if partitions else [None]
            if partitions and not first_values:
                raise ValueError('Original partition values unavailable')
            combinations = []
            if partitions:
                axes = [first_values] + [known_values.get(k) or ['0', '1'] for k in partitions[1:]]
                # The secondary 0/1 buckets are explicit synthetic data, not recovered source enumeration.
                combinations = [dict(zip(partitions, values)) for values in itertools.product(*axes)]
                if len(combinations) > 32:
                    raise ValueError('Too many partition combinations for this lean profile')
            else:
                combinations = [{}]
            entry = {'connectionId': source['connectionId'], 'sourceName': source['sourceName'],
                     'physicalTable': source['physicalTable'], 'originalDefaultDatabase': source['originalDefaultDatabase'],
                     'structure': source, 'files': [], 'syntheticRows': 0,
                     'nativeSourceConstraintsRequireReview': source['connectionId'] not in ['hive-1', 'hive-jd'],
                     'partitionValueProvenance': 'frozen original filter values; synthetic 0/1 for unconstrained secondary partitions',
                     'fixedViewProofs': 'NOT_VERIFIED'}
            entry['serializationQualification'] = 'NOT_VERIFIED' if source['format'] == 'text' else 'LOCAL_COLUMNAR_READBACK_ONLY' if source['connectionId'] in ['hive-1', 'hive-jd'] else 'DDL_KEY_REVIEW_REQUIRED'
            if source['format'] == 'text':
                entry['syntheticTextEncoding'] = {'fieldDelimiter': '\u0001', 'lineDelimiter': '\n', 'nullLiteral': '\\N',
                                                'sourceSerdeMatched': False, 'requiresSourceSerdeFieldLineNullEncodingReview': True}
            folder = safe_child(args.out, source['connectionId'], source['sourceName'])
            folder.mkdir(parents=True)
            native_sql = []
            for partition in combinations:
                day = str(partition.get(partitions[0])) if partitions else None
                rows_count = (recipe or {}).get('partitionRows', {}).get(day, 6) if partitions else 12
                generated = []
                for index in range(rows_count):
                    # Deliberate whole-row duplicate at 0/1 only when source storage permits it.
                    row_index = 0 if index == 1 and not unique_keys else index
                    row = {name: value(pa, typ, row_index) for name, typ in fields.items()}
                    for name, values in known_values.items():
                        if name in fields and name not in partitions and values:
                            # Keep one row in the original sentinel predicate;
                            # cycling its single key literal across every row
                            # would violate a real PRIMARY/UNIQUE storage key.
                            if name in unique_keys and index > 0:
                                continue
                            try:
                                row[name] = coerce(pa, fields[name], values[row_index % len(values)])
                            except (ValueError, TypeError):
                                raise ValueError('Original filter literal incompatible with verified physical type: ' + name)
                    for name, v in partition.items():
                        row[name] = coerce(pa, fields[name], v)
                    if source['sourceName'] == 'app_user_tail_dau_new_i_d' and 2 <= index < 207:
                        row['pkg'] = None
                    elif index == 2:
                        nullable = next((c['name'] for c in source['columns'] if c.get('nullable') and not c.get('primaryKey') and c['name'] not in partitions), None)
                        if nullable:
                            row[nullable] = None
                    for c in source['columns']:
                        match = re.match(r'(?:var)?char\((\d+)\)', c['type'], re.I)
                        if match and row[c['name']] is not None:
                            row[c['name']] = str(row[c['name']])[:int(match[1])]
                    generated.append(row)
                if unique_keys:
                    keys = [tuple(str(row[k]) if row[k] is not None else None for k in unique_keys) for row in generated]
                    if any(None in k for k in keys) or len(keys) != len(set(keys)):
                        raise ValueError('Generated rows violate the reviewed physical storage key')
                serialized = [json.dumps(row, sort_keys=True, ensure_ascii=False, default=str, separators=(',', ':')) for row in generated]
                suffix = [k + '=' + safe_partition_token(partition[k]) for k in partitions]
                destination = safe_child(folder, *suffix)
                destination.mkdir(parents=True, exist_ok=True)
                fmt = source['format']
                if source['connectionId'] in ['hive-1', 'hive-jd']:
                    file = safe_child(destination, 'seed.' + ('txt' if fmt == 'text' else str(fmt)))
                    data_names = [c['name'] for c in source['columns'] if c['name'] not in partitions]
                    schema = pa.schema([pa.field(name, fields[name], nullable=next(c.get('nullable', True) for c in source['columns'] if c['name'] == name)) for name in data_names])
                    table = pa.Table.from_pylist([{k: row[k] for k in data_names} for row in generated], schema=schema)
                    if fmt == 'orc':
                        orc.write_table(table, file, compression='zlib')
                        observed = orc.ORCFile(file).read()
                        if [(f.name, str(f.type)) for f in table.schema] != [(f.name, str(f.type)) for f in observed.schema] or table.to_pylist() != observed.to_pylist():
                            raise ValueError('Generated ORC readback mismatch')
                    elif fmt == 'parquet':
                        parquet.write_table(table, file, compression='snappy')
                        observed = parquet.read_table(file)
                        if [(f.name, str(f.type)) for f in table.schema] != [(f.name, str(f.type)) for f in observed.schema] or table.to_pylist() != observed.to_pylist():
                            raise ValueError('Generated Parquet readback mismatch')
                    elif fmt == 'text':
                        def cell(v):
                            return '\\N' if v is None else str(v).lower() if isinstance(v, bool) else str(v).replace('\x01', ' ').replace('\n', ' ')
                        file.write_text(''.join('\x01'.join(cell(row[name]) for name in data_names) + '\n' for row in generated))
                    else:
                        raise ValueError('Unverified Hive storage format')
                else:
                    file = safe_child(destination, 'synthetic-insert.sql')
                    names = [c['name'] for c in source['columns']]
                    table = '.'.join('`' + part + '`' for part in source['physicalTable'].split('.'))
                    file.write_text('INSERT INTO ' + table + ' (' + ','.join('`' + n + '`' for n in names) + ') VALUES\n' + ',\n'.join('(' + ','.join(literal(row[n]) for n in names) + ')' for row in generated) + ';\n')
                entry['files'].append({'path': str(file.relative_to(args.out)), 'partitionValues': partition,
                                       'rows': rows_count, 'bytes': file.stat().st_size, 'sha256': digest(file.read_bytes()),
                                       'multisetSha256': digest('\n'.join(sorted(serialized)).encode()),
                                       'duplicateRows': len(serialized) - len(set(serialized)),
                                       'nullCounts': {name: sum(row[name] is None for row in generated) for name in fields}})
                entry['syntheticRows'] += rows_count
            # Preserve an explicit empty partition separately from nonempty original-date partitions.
            entry['emptyPredicate'] = {'strategy': 'impossible same-partition scalar predicate after runtime field validation', 'status': 'NOT_EXECUTED'}
            result['sources'].append(entry)
        except Exception as error:
            result['blocked'].append({'source': key, 'reason': str(error)})
    result['status'] = 'PARTIAL' if result['blocked'] else 'ASSETS_GENERATED'
    result['syntheticRows'] = sum(s['syntheticRows'] for s in result['sources'])
    (args.out / 'assets.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'status': result['status'], 'sourcesGenerated': len(result['sources']),
                      'blocked': len(result['blocked']), 'syntheticRows': result['syntheticRows'], 'runtimeSeeded': False}, ensure_ascii=False))
    return 2 if result['blocked'] else 0


if __name__ == '__main__':
    sys.exit(main())
