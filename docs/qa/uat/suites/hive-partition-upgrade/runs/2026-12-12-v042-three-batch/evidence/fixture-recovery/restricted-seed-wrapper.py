#!/usr/bin/env python3
"""Run maintained ORC setup/check with shared-directory writes removed.

No source editing, site collection/reseed, container startup, or credentials.
All persistent new HDFS paths are confined to the dedicated fixture root.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['setup', 'check'])
    parser.add_argument('--target', type=Path, required=True)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--operation-log', type=Path, required=True)
    args = parser.parse_args()
    if args.operation_log.exists():
        raise SystemExit('Refuse to overwrite operation log')
    args.operation_log.parent.mkdir(parents=True, exist_ok=True)

    def log(event):
        with args.operation_log.open('a') as out:
            out.write(json.dumps({'at': time.strftime('%Y-%m-%dT%H:%M:%S%z'), **event}, ensure_ascii=False) + '\n')

    source = args.target / 'scripts/02-seed.py'
    generation_path = args.data / 'generation.json'
    generation = json.loads(generation_path.read_text())
    if generation.get('version') != 'hezhou-orc-detail-v1' or not generation.get('synthetic'):
        raise SystemExit('Unexpected fixture generation')
    for entry in generation['files']:
        local = (args.data / entry['file']).resolve()
        if args.data.resolve() not in local.parents:
            raise SystemExit('Unexpected local input path')
        if hashlib.sha256(local.read_bytes()).hexdigest() != entry['sha256']:
            raise SystemExit('Fixture input hash mismatch')
    log({'event': 'source-binding', 'action': args.action,
         'sourceRelativePath': '20-datasets/orc-raw-detail/scripts/02-seed.py',
         'sourceSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
         'wrapperSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
         'generationSha256': hashlib.sha256(generation_path.read_bytes()).hexdigest(),
         'verifiedInputFileCount': len(generation['files']),
         'dedicatedRoot': '/fixtures/hezhou-orc-v1',
         'sharedDirectoryChmodOmitted': True, 'siteObjectsModified': False})
    spec = importlib.util.spec_from_file_location('maintained_orc_seed', source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    original_hdfs, original_hive = module.hdfs, module.hive

    def restricted_hdfs(*values, user='root', allowed=(0,)):
        if values[:3] == ('dfs', '-mkdir', '-p'):
            paths = values[3:]
            values = values[:3] + tuple(p for p in paths if p not in ['/warehouse', '/tmp/hive'])
            if not all(p.startswith('/fixtures/hezhou-orc-v1/') for p in values[3:]):
                raise RuntimeError('Unexpected mkdir scope')
        if values[:3] == ('dfs', '-chmod', '777'):
            if values[3:] != ('/warehouse', '/tmp', '/tmp/hive'):
                raise RuntimeError('Unexpected shared chmod request')
            log({'event': 'omitted-shared-chmod', 'paths': list(values[3:])})
            return subprocess.CompletedProcess([], 0, stdout=b'', stderr=b'')
        log({'event': 'hdfs-operation', 'arguments': list(values), 'effectiveUser': user})
        return original_hdfs(*values, user=user, allowed=allowed)

    def restricted_hive(sql):
        databases = ['hezhou_orc_v1', 'hezhou_orc_fixed_v1']
        if sql != 'SHOW DATABASES;':
            expected = [database for database in databases if sql.startswith('CREATE DATABASE IF NOT EXISTS ' + database + ';')]
            if len(expected) != 1:
                raise RuntimeError('Unexpected Hive write scope')
            database = expected[0]
            old = 'CREATE DATABASE IF NOT EXISTS ' + database + ';'
            database_path = '/fixtures/hezhou-orc-v1/databases/' + database
            # HMS runs as hive. Prepare only the two dedicated empty database
            # directories; do not chmod shared /warehouse or /tmp.
            restricted_hdfs('dfs', '-mkdir', '-p', database_path)
            restricted_hdfs('dfs', '-chown', 'hive:hive', database_path)
            restricted_hdfs('dfs', '-chmod', '755', database_path)
            location = 'hdfs://hdfs:8020' + database_path
            sql = sql.replace(old, 'CREATE DATABASE IF NOT EXISTS ' + database + " LOCATION '" + location + "';", 1)
            log({'event': 'hive-registration', 'database': database,
                 'databaseLocation': location, 'sqlSha256': hashlib.sha256(sql.encode()).hexdigest()})
        return original_hive(sql)

    module.hdfs = restricted_hdfs
    module.hive = restricted_hive
    # The maintained Compose uses external doris-hive-mysql-lab and engine-scoped
    # existing volumes. Only exec/cp are called; this wrapper never starts services.
    log({'event': 'compose-binding', 'commandPrefix': module.COMPOSE,
         'network': 'doris-hive-mysql-lab', 'serviceStartupPerformed': False})
    sys.argv = [str(source), args.action, '--data', str(args.data)]
    try:
        module.main()
    except Exception as error:
        log({'event': 'failed', 'errorType': type(error).__name__, 'message': str(error)[-2500:]})
        raise
    log({'event': 'completed', 'action': args.action})


if __name__ == '__main__':
    main()
