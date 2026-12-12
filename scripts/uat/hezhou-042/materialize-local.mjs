#!/usr/bin/env node
// Materialize only reviewed synthetic ORC assets in a new owned local Compose stack.
// No Docker lifecycle, baseline-volume writes, native INSERTs or fixed-view claims.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO } from './prepare.mjs';
import { compareRows } from './protocol.mjs';
import { validateComposeFile } from './materialize-plan.mjs';

const OWNER = 'hezhou-042-site-v2';
const ASSET_OWNER = 'hezhou-042-synthetic-v2';
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const REQUIRED_SERVICES = { hdfs: ['hdfs-data','/hdfs'], hms: ['metastore','/metastore'],
  fe: ['fe-meta','/opt/apache-doris/fe/doris-meta'], be: ['be-data','/opt/apache-doris/be/storage'], hs2: null };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a],[b]) => a.localeCompare(b))) : v);
const q = identifier => { if (!IDENTIFIER.test(identifier)) throw new Error('Unsafe SQL identifier'); return '`' + identifier + '`'; };
const literal = text => { if (typeof text !== 'string' || !TOKEN.test(text) || text.includes('..')) throw new Error('Unsafe partition token'); return "'" + text + "'"; };

function safeFile(root, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative)) throw new Error('Expected a relative owned asset file');
  const base = fs.realpathSync(root), file = path.resolve(base, relative);
  if (!file.startsWith(base + path.sep)) throw new Error('Asset escapes owned directory');
  let walk = base;
  for (const part of path.relative(base, file).split(path.sep)) {
    walk = path.join(walk, part);
    if (fs.lstatSync(walk).isSymbolicLink()) throw new Error('Asset symlinks are not allowed');
  }
  if (!fs.lstatSync(file).isFile() || !fs.realpathSync(file).startsWith(base + path.sep)) throw new Error('Not an owned regular file');
  return file;
}
function hiveType(type) {
  const normalized = String(type).toLowerCase().replace(/\s+/g, '');
  if (/^(?:string|boolean|tinyint|smallint|int|bigint|float|double|date|timestamp)$/.test(normalized)) return normalized;
  const decimal = /^decimal\((\d+),(\d+)\)$/.exec(normalized);
  if (decimal && +decimal[1] > 0 && +decimal[1] <= 38 && +decimal[2] <= +decimal[1]) return normalized;
  const character = /^(?:var)?char\((\d+)\)$/.exec(normalized);
  if (character && +character[1] > 0 && +character[1] <= 65535) return normalized;
  throw new Error('Unsupported exact Hive physical type');
}
function configSnapshot(directory) {
  const resolved = fs.realpathSync(directory);
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('Fixture configuration symlink is not allowed');
  const required = ['core-site.xml','hdfs-site.xml','hive-site.xml','hdfs-entrypoint.sh','hs2-entrypoint.sh','swapon','log4j.properties'];
  return { directory: resolved, files: required.map(name => ({ name, sha256: sha(fs.readFileSync(safeFile(resolved, name))) })) };
}

export function buildHiveDdl(source, destination, planSha256) {
  if (!/^\/fixtures\/hezhou-042-site-v2\/live\/[A-Za-z0-9_/-]+$/.test(destination) || destination.includes('..')
    || !/^[0-9a-f]{64}$/.test(planSha256)) throw new Error('Unsafe owned Hive location or plan hash');
  const [schema, table, extra] = source.physicalTable.split('.');
  if (extra || !IDENTIFIER.test(schema) || !IDENTIFIER.test(table)) throw new Error('Expected exact schema.table identity');
  const partitions = source.structure.partitionKeys;
  const columns = source.structure.columns;
  if (!columns.length || new Set(columns.map(c => c.name)).size !== columns.length) throw new Error('Missing or duplicate columns');
  if (columns.some(c => !IDENTIFIER.test(c.name) || c.nullable !== true)) throw new Error('Hive nullable/identifier contract is not supported');
  if (new Set(partitions).size !== partitions.length || partitions.some(k => !columns.some(c => c.name === k))) throw new Error('Invalid partition contract');
  const dataColumns = columns.filter(c => !partitions.includes(c.name));
  if (!dataColumns.length || (partitions.length && columns.slice(-partitions.length).map(c => c.name).join('/') !== partitions.join('/'))) throw new Error('Partition columns must preserve their exact trailing order');
  const ddl = `CREATE EXTERNAL TABLE ${q(schema)}.${q(table)} (${dataColumns.map(c => `${q(c.name)} ${hiveType(c.type)}`).join(', ')})`
    + (partitions.length ? ` PARTITIONED BY (${partitions.map(k => `${q(k)} ${hiveType(columns.find(c => c.name === k).type)}`).join(', ')})` : '')
    + ` STORED AS ORC LOCATION 'hdfs://hdfs:8020${destination}' TBLPROPERTIES ('lucy.fixture.owner'='${OWNER}', 'lucy.fixture.plan'='${planSha256}');`;
  const statements = source.files.map(file => {
    const spec = partitions.map(k => `${q(k)}=${literal(String(file.partitionValues[k]))}`).join(', ');
    const suffix = partitions.map(k => `${k}=${String(file.partitionValues[k])}`).join('/');
    return `ALTER TABLE ${q(schema)}.${q(table)} ADD IF NOT EXISTS PARTITION (${spec}) LOCATION 'hdfs://hdfs:8020${destination}/${suffix}';`;
  });
  return { schema, table, create: ddl, partitions: statements };
}

export function makeLocalMaterializationPlan({ assetsDir, fixturePlan, project, composeFile,
  fixtureRoot = process.env.LUCY_ORC_FIXTURE_ROOT, repositoryRoot = REPO }) {
  if (!/^lucy-h42-[a-z0-9-]+$/.test(project)) throw new Error('Use a new explicit lucy-h42-* project');
  if (!fixtureRoot) throw new Error('An explicit reviewed ORC fixture root is required');
  composeFile = validateComposeFile(composeFile, repositoryRoot);
  const directory = fs.realpathSync(assetsDir);
  if (fs.lstatSync(assetsDir).isSymbolicLink()) throw new Error('Asset root symlink is not allowed');
  const marker = load(safeFile(directory, '.hezhou-042-fixture-owner.json'));
  const assetsFile = safeFile(directory, 'assets.json'), assets = load(assetsFile), planBytes = fs.readFileSync(fixturePlan), plan = JSON.parse(planBytes);
  if (marker.owner !== ASSET_OWNER || assets.owner !== ASSET_OWNER || marker.planSha256 !== sha(planBytes)
    || assets.planSha256 !== marker.planSha256 || assets.generatorSha256 !== marker.generatorSha256
    || plan.profile !== 'site-v2-nonempty' || assets.profile !== plan.profile) throw new Error('Asset ownership/plan fingerprint mismatch');
  const frozen = load(path.join(repositoryRoot, 'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json')).importReceipt.selectedSources;
  const expected = new Set(frozen.map(s => `${s.connection}/${s.name}/${s.schema}.${s.name}`));
  if (plan.sources?.length !== 17 || expected.size !== 17 || new Set(plan.sources.map(s => `${s.connectionId}/${s.sourceName}/${s.physicalTable}`)).size !== 17
    || plan.sources.some(s => !expected.has(`${s.connectionId}/${s.sourceName}/${s.physicalTable}`))) throw new Error('Frozen 17-source plan identity mismatch');
  const frozenDefaults = { 'hive-1': 'hive.dw', 'hive-jd': 'hive_jd.app' };
  for (const [connectionId, database] of Object.entries(frozenDefaults)) {
    if (plan.sources.some(source => source.connectionId === connectionId && source.originalDefaultDatabase !== database)) throw new Error('Frozen connection default database differs');
  }
  if (!Array.isArray(assets.sources) || !Array.isArray(assets.blocked)) throw new Error('Invalid generated asset inventory');
  const inventoryKeys = assets.sources.map(s => `${s.connectionId}/${s.sourceName}`).concat(assets.blocked.map(s => s.source));
  const expectedKeys = new Set(frozen.map(s => `${s.connection}/${s.name}`));
  if (inventoryKeys.length !== 17 || new Set(inventoryKeys).size !== 17 || inventoryKeys.some(k => !expectedKeys.has(k))) throw new Error('Asset inventory omits or duplicates frozen identities');
  const output = { schemaVersion: 1, owner: OWNER, project, composeFile, composeSha256: sha(fs.readFileSync(path.join(repositoryRoot, composeFile))),
    codeFingerprints: ['materialize-local.mjs','protocol.mjs','materialize-plan.mjs','prepare.mjs'].map(name => ({ name, sha256: sha(fs.readFileSync(new URL(name, import.meta.url))) })),
    fixtureConfig: configSnapshot(path.join(fixtureRoot, 'config')), assetsDirectory: directory, assetsSha256: sha(fs.readFileSync(assetsFile)),
    fixturePlanSha256: marker.planSha256, sourceCount: 17, customerRowsUsed: 0, hdfsRoot: '/fixtures/hezhou-042-site-v2',
    sourceDefaults: Object.fromEntries(plan.sources.map(s => [s.connectionId, s.originalDefaultDatabase])), sources: [],
    defaultSchemas: Object.entries(frozenDefaults).map(([connectionId, database]) => ({ connectionId,
      catalog: database.split('.')[0], schema: database.split('.')[1], statement: `CREATE DATABASE IF NOT EXISTS ${q(database.split('.')[1])};` })),
    blocked: assets.blocked.map(s => ({ source: s.source, reason: 'exact_source_ddl_required' })),
    qualification: 'Raw synthetic fixture materialization only; no fixed-view, publication, query UAT or release PASS' };
  let totalRows = 0;
  for (const source of assets.sources) {
    const key = `${source.connectionId}/${source.sourceName}`;
    const original = plan.sources.find(s => s.connectionId === source.connectionId && s.sourceName === source.sourceName);
    if (!original || canonical(source.structure) !== canonical(original) || source.physicalTable !== original.physicalTable
      || source.originalDefaultDatabase !== original.originalDefaultDatabase || original.status !== 'verified' || !original.ddlSha256) throw new Error('Asset physical contract differs from reviewed plan');
    if (!Array.isArray(source.files) || !source.files.length || !Number.isSafeInteger(source.syntheticRows) || source.syntheticRows <= 0) throw new Error('Invalid bounded source rows');
    let sourceRows = 0;
    for (const file of source.files) {
      const real = safeFile(directory, file.path), bytes = fs.readFileSync(real);
      if (!Number.isSafeInteger(file.rows) || file.rows <= 0 || file.rows > 100000 || file.bytes !== bytes.length || file.sha256 !== sha(bytes)) throw new Error('Generated asset bytes/count changed');
      const keys = original.partitionKeys;
      if (Object.keys(file.partitionValues).length !== keys.length || keys.some(k => !Object.hasOwn(file.partitionValues, k))) throw new Error('File partition identity mismatch');
      const suffix = keys.map(k => { q(k); const token = String(file.partitionValues[k]); literal(token); return `${k}=${token}`; });
      const expectedPath = path.posix.join(source.connectionId, source.sourceName, ...suffix, original.format === 'orc' ? 'seed.orc' : original.format === 'text' ? 'seed.txt' : 'synthetic-insert.sql');
      if (file.path !== expectedPath) throw new Error('Unexpected generated asset path');
      sourceRows += file.rows;
    }
    if (sourceRows !== source.syntheticRows) throw new Error('Source row counts disagree');
    totalRows += sourceRows;
    if (!['hive-1','hive-jd'].includes(source.connectionId) || original.format !== 'orc'
      || source.serializationQualification !== 'LOCAL_COLUMNAR_READBACK_ONLY') {
      output.blocked.push({ source: key, reason: original.format === 'text' ? 'source_serde_field_line_null_encoding_required' : 'native_create_and_key_constraints_review_required' });
      continue;
    }
    const destination = `${output.hdfsRoot}/live/${key}`;
    const ddl = buildHiveDdl(source, destination, marker.planSha256);
    output.sources.push({ ...source, destination, ddl, catalog: source.connectionId === 'hive-1' ? 'hive' : 'hive_jd' });
  }
  if (totalRows !== assets.syntheticRows || totalRows > 100000 || !output.sources.length) throw new Error('Synthetic profile exceeds its row budget or has no qualified source');
  output.syntheticRows = output.sources.reduce((sum, s) => sum + s.syntheticRows, 0);
  output.planFingerprint = sha(canonical(output));
  return output;
}

export function assertOwnedRuntime(plan, containers, volumes) {
  for (const [service, storage] of Object.entries(REQUIRED_SERVICES)) {
    const container = containers.find(c => c.Config?.Labels?.['com.docker.compose.service'] === service);
    const labels = container?.Config?.Labels;
    if (!container?.State?.Running || labels?.['com.docker.compose.project'] !== plan.project || labels?.['io.lucy.fixture.owner'] !== OWNER) throw new Error('Local fixture container ownership/running state mismatch');
    for (const mount of container.Mounts ?? []) {
      if (mount.RW && (mount.Type === 'bind' || (mount.Type === 'volume' && (!storage || mount.Name !== `${plan.project}_${storage[0]}`)))) {
        throw new Error('Refuse an unexpected writable/baseline mount');
      }
    }
    if (storage) {
      const expectedName = `${plan.project}_${storage[0]}`;
      const mount = container.Mounts?.find(m => m.Destination === storage[1]);
      const volume = volumes.find(v => v.Name === expectedName);
      if (mount?.Type !== 'volume' || mount.Name !== expectedName || !mount.RW || volume?.Labels?.['com.docker.compose.project'] !== plan.project
        || volume.Labels?.['io.lucy.fixture.owner'] !== OWNER) throw new Error('Refuse foreign/baseline storage volume');
    }
    if (['hdfs','hms','hs2'].includes(service)) {
      const conf = container.Mounts?.find(m => m.Destination === '/fixture-conf');
      if (conf?.Type !== 'bind' || conf.Source !== plan.fixtureConfig.directory || conf.RW !== false) throw new Error('Fixture configuration is not the reviewed readonly bind');
    }
  }
  return true;
}

/** A deliberately narrow recovery of creation intent after the HMS DNS fix.
 * The old ledger remains immutable evidence. No runtime verdict is inherited. */
export function makeTopologyReboundLedger({ priorLedgerBytes, priorReviewBytes, priorComposeBytes,
  nextPlan, nextComposeBytes, reason, now = new Date().toISOString() }) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 1000) throw new Error('A bounded explicit topology recovery reason is required');
  const prior = JSON.parse(priorLedgerBytes.toString()), previousPlan = JSON.parse(priorReviewBytes.toString());
  const unsigned = plan => { const { planFingerprint, ...rest } = plan; return rest; };
  if (sha(canonical(unsigned(previousPlan))) !== previousPlan.planFingerprint
    || sha(canonical(unsigned(nextPlan))) !== nextPlan.planFingerprint) throw new Error('Review plan fingerprint is invalid');
  if (prior.owner !== OWNER || nextPlan.owner !== OWNER || prior.project !== nextPlan.project || previousPlan.project !== nextPlan.project
    || prior.planFingerprint !== previousPlan.planFingerprint) throw new Error('Prior ledger owner/project/review binding differs');
  if (sha(priorComposeBytes) !== previousPlan.composeSha256 || sha(nextComposeBytes) !== nextPlan.composeSha256) throw new Error('Compose bytes do not match their reviewed fingerprints');
  const allowedLine = '    name: ${COMPOSE_PROJECT_NAME}-lab\n';
  const previousText = priorComposeBytes.toString(), nextText = nextComposeBytes.toString();
  if (previousText.includes(allowedLine) || nextText.split(allowedLine).length !== 2 || nextText.replace(allowedLine, '') !== previousText) {
    throw new Error('Only the explicit hyphenated network-name insertion is allowed');
  }
  const priorCode = previousPlan.codeFingerprints, nextCode = nextPlan.codeFingerprints;
  if (!Array.isArray(priorCode) || !Array.isArray(nextCode) || priorCode.length !== nextCode.length
    || priorCode.some((file, index) => file.name !== nextCode[index]?.name || (file.name !== 'materialize-local.mjs' && file.sha256 !== nextCode[index]?.sha256))) {
    throw new Error('Only the materializer recovery code fingerprint may differ');
  }
  const invariants = plan => { const { planFingerprint, composeSha256, codeFingerprints, ...rest } = plan; return rest; };
  if (canonical(invariants(previousPlan)) !== canonical(invariants(nextPlan))) throw new Error('Asset, configuration, source, default or DDL invariants changed');
  if (!prior.sources || Array.isArray(prior.sources) || typeof prior.sources !== 'object') throw new Error('Prior source ledger is invalid');
  const expected = new Map(nextPlan.sources.map(source => [`${source.connectionId}/${source.sourceName}`, source]));
  if (Object.keys(prior.sources).some(key => !expected.has(key))) throw new Error('Prior ledger contains an unreviewed source');
  const sources = {};
  for (const [key, source] of expected) {
    const old = prior.sources[key], record = { status: 'RECHECK_REQUIRED', rowsExpected: source.syntheticRows, createdByThisPlan: false };
    if (old) {
      if (old.rowsExpected !== undefined && old.rowsExpected !== source.syntheticRows) throw new Error('Prior source expected rows differ');
      if (old.createdByThisPlan === true) {
        if (old.createSha256 !== sha(source.ddl.create)) throw new Error('Creation intent lacks an identical reviewed DDL fingerprint');
        record.createdByThisPlan = true; record.createSha256 = old.createSha256;
      }
      record.priorRecordSha256 = sha(canonical(old));
    }
    sources[key] = record;
  }
  return { schemaVersion: 1, owner: OWNER, project: nextPlan.project, planFingerprint: nextPlan.planFingerprint,
    status: 'REBIND_RECHECK_REQUIRED', sources, blocked: nextPlan.blocked,
    migration: { kind: 'CODE_TOPOLOGY_ONLY_REBIND', reason: reason.trim(), createdAt: now,
      priorLedgerSha256: sha(priorLedgerBytes), priorReviewSha256: sha(priorReviewBytes), priorPlanFingerprint: previousPlan.planFingerprint,
      priorComposeSha256: previousPlan.composeSha256, nextComposeSha256: nextPlan.composeSha256,
      inheritedRuntimeVerdicts: false, requiredChecks: ['actual_container_volume_ownership','HDFS_owner_and_plan_marker',
        'every_file_SHA','Hive_table_owner_and_plan','default_schema_readback','independent_full_multiset_readback'] },
    runtimeUat: 'NOT RUN', fixedReadQualification: 'NOT_VERIFIED' };
}

function execute(args, { input, allowed = [0], timeout = 180000, maxBuffer = 64 * 1024 * 1024 } = {}) {
  const result = spawnSync(args[0], args.slice(1), { input, timeout, maxBuffer });
  if (result.error || !allowed.includes(result.status)) throw new Error('Local fixture command failed: ' + args[0] + ' (details retained only in the process, not echoed)');
  return result;
}
function writeLedger(file, ledger) {
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('Ledger symlink is not allowed');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.new';
  fs.writeFileSync(temporary, JSON.stringify(ledger, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporary, file);
}
function loadOracle(source, plan, python) {
  const code = `import json,sys,decimal,datetime\nimport pyarrow.orc as orc\nd=json.load(sys.stdin); rows=[]\nfor f in d['files']:\n for r in orc.ORCFile(d['root']+'/'+f['path']).read().to_pylist():\n  r.update(f['partitionValues']); rows.append([r[c['name']] for c in d['columns']])\nprint(json.dumps(rows,ensure_ascii=False,default=str,separators=(',',':')))\n`;
  const result = execute([python, '-c', code], { input: JSON.stringify({ root: plan.assetsDirectory, files: source.files, columns: source.structure.columns }) });
  return JSON.parse(result.stdout.toString('utf8'));
}

export async function applyLocalMaterialization(plan, { ledgerFile, confirmProject, reviewedPlan, dorisPort, python, passwordFile }) {
  if (confirmProject !== plan.project || reviewedPlan?.planFingerprint !== plan.planFingerprint) throw new Error('Explicit project and unchanged reviewed plan are required');
  // Virtual-environment Python entrypoints are commonly symlinks; preserve that
  // invocation path so Python can discover its pyvenv.cfg and installed PyArrow.
  if (!python || !path.isAbsolute(python) || !fs.statSync(python).isFile()) throw new Error('An explicit existing PyArrow Python executable is required');
  if (fs.lstatSync(ledgerFile, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Ledger symlink is not allowed');
  const compose = ['docker','compose','-p',plan.project,'-f',path.join(REPO, plan.composeFile)];
  const ids = execute(compose.concat(['ps','-q'])).stdout.toString().trim().split(/\s+/).filter(Boolean);
  if (!ids.length) throw new Error('Owned stack is not running; this tool never starts it');
  const containers = JSON.parse(execute(['docker','inspect',...ids]).stdout.toString());
  const volumeNames = Object.values(REQUIRED_SERVICES).filter(Boolean).map(s => `${plan.project}_${s[0]}`);
  const volumes = JSON.parse(execute(['docker','volume','inspect',...volumeNames]).stdout.toString());
  assertOwnedRuntime(plan, containers, volumes);
  const fe = containers.find(c => c.Config.Labels['com.docker.compose.service'] === 'fe');
  const port = Number(dorisPort);
  if (!Number.isInteger(port) || !(fe.NetworkSettings?.Ports?.['9030/tcp'] ?? []).some(p => p.HostIp === '127.0.0.1' && +p.HostPort === port)) throw new Error('Doris port is not the selected owned FE published loopback port');
  for (const [service, storage] of Object.entries(REQUIRED_SERVICES)) if (storage) {
    const marker = execute(compose.concat(['exec','-T',service,'cat',storage[1]+'/.lucy-h42-owner'])).stdout.toString();
    if (marker !== `${OWNER}:${plan.project}`) throw new Error('Storage ownership marker mismatch');
  }
  let ledger = fs.existsSync(ledgerFile) ? load(ledgerFile) : { schemaVersion: 1, owner: OWNER, project: plan.project, planFingerprint: plan.planFingerprint, sources: {} };
  if (ledger.owner !== OWNER || ledger.project !== plan.project || ledger.planFingerprint !== plan.planFingerprint) throw new Error('Refuse an unrelated or changed fixture ledger');
  ledger.status = 'IN_PROGRESS'; ledger.startedAt ??= new Date().toISOString(); ledger.blocked = plan.blocked;
  writeLedger(ledgerFile, ledger);
  const hdfs = (...args) => compose.concat(['exec','-T','-e','HADOOP_CONF_DIR=/fixture-conf','-e','HADOOP_HEAPSIZE_MAX=128','-e','HADOOP_USER_NAME=root','hdfs','/opt/hadoop/bin/hdfs',...args]);
  const exists = target => execute(hdfs('dfs','-test','-e',target), { allowed: [0,1] }).status === 0;
  const hive = sql => execute(compose.concat(['exec','-T','-e','HADOOP_CLIENT_OPTS=-Xmx192m -XX:ActiveProcessorCount=2','hs2','/opt/hive/bin/beeline','--silent=true','--showHeader=false','--outputformat=tsv2','-u','jdbc:hive2://localhost:10000/default','-n','hive','-e',sql])).stdout.toString();
  const require = createRequire(path.join(REPO,'webui/package.json')), mysql = require('mysql2/promise');
  // Arbitrary local credential bytes are preserved. No production credential is accepted or read.
  const password = passwordFile ? fs.readFileSync(passwordFile, 'utf8') : '';
  let connection;
  try {
    connection = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password, connectTimeout: 8000, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: false, dateStrings: true });
    const sql = async text => (await connection.query({ sql: text, timeout: 30000 }))[0];
    await sql('SET query_timeout=30');
    const marker = `${plan.hdfsRoot}/.owner`, expectedMarker = `${OWNER}:${plan.project}:${plan.fixturePlanSha256}`;
    if (exists(plan.hdfsRoot) && !exists(marker)) throw new Error('Refuse unowned HDFS namespace');
    if (!exists(marker)) {
      execute(hdfs('dfs','-mkdir','-p',plan.hdfsRoot));
      execute(hdfs('dfs','-put','-',marker), { input: expectedMarker });
    }
    if (execute(hdfs('dfs','-cat',marker)).stdout.toString() !== expectedMarker) throw new Error('HDFS owner/plan mismatch');
    ledger.defaultSchemasVerified = [];
    for (const defaultSchema of plan.defaultSchemas) {
      hive(defaultSchema.statement);
      const schemas = hive(`SHOW DATABASES LIKE '${defaultSchema.schema}';`).split(/\r?\n/).map(s => s.trim());
      if (!schemas.includes(defaultSchema.schema)) throw new Error('Original default schema was not created/readable');
      ledger.defaultSchemasVerified.push({ connectionId: defaultSchema.connectionId, catalog: defaultSchema.catalog,
        schema: defaultSchema.schema, statementSha256: sha(defaultSchema.statement), verifiedAt: new Date().toISOString() });
    }
    writeLedger(ledgerFile, ledger);
    const catalogs = await sql('SHOW CATALOGS');
    for (const catalog of [...new Set(plan.sources.map(s => s.catalog))]) {
      if (!catalogs.some(c => (c.CatalogName ?? c.Name) === catalog)) {
        await sql(`CREATE CATALOG ${q(catalog)} PROPERTIES ("type"="hms", "hive.metastore.uris"="thrift://hms:9083", "fs.defaultFS"="hdfs://hdfs:8020", "hadoop.username"="fixture_reader", "file.meta.cache.ttl-second"="0")`);
      }
      const create = JSON.stringify(await sql(`SHOW CREATE CATALOG ${q(catalog)}`));
      if (!create.includes('thrift://hms:9083') || !create.includes('hdfs://hdfs:8020')) throw new Error('Existing catalog does not bind the owned HMS/HDFS');
    }
    for (const source of plan.sources) {
      const key = `${source.connectionId}/${source.sourceName}`;
      const record = ledger.sources[key] ??= { status: 'STARTED', rowsExpected: source.syntheticRows };
      try {
        hive(`CREATE DATABASE IF NOT EXISTS ${q(source.ddl.schema)};`);
        const tables = hive(`SHOW TABLES IN ${q(source.ddl.schema)} LIKE '${source.ddl.table}';`).split(/\r?\n/).map(s => s.trim());
        const tableExists = tables.includes(source.ddl.table);
        if (tableExists) {
          const owner = hive(`SHOW TBLPROPERTIES ${q(source.ddl.schema)}.${q(source.ddl.table)} ('lucy.fixture.owner');`);
          const fingerprint = hive(`SHOW TBLPROPERTIES ${q(source.ddl.schema)}.${q(source.ddl.table)} ('lucy.fixture.plan');`);
          if (!owner.includes(OWNER) || !fingerprint.includes(plan.fixturePlanSha256) || !ledger.sources[key].createdByThisPlan) throw new Error('Refuse existing table without matching owned creation ledger');
        }
        for (const file of source.files) {
          const local = safeFile(plan.assetsDirectory, file.path), destination = `${plan.hdfsRoot}/live/${file.path}`;
          if (!exists(destination)) {
            execute(hdfs('dfs','-mkdir','-p',path.posix.dirname(destination)));
            execute(hdfs('dfs','-put','-',destination), { input: fs.readFileSync(local) });
          }
          if (sha(execute(hdfs('dfs','-cat',destination)).stdout) !== file.sha256) throw new Error('Existing/uploaded HDFS bytes differ; refusing overwrite');
        }
        if (!tableExists) {
          // Persist intent before creating a table; never infer ownership from a name alone.
          record.createdByThisPlan = true; record.createSha256 = sha(source.ddl.create); writeLedger(ledgerFile, ledger);
          hive(source.ddl.create);
        }
        hive(source.ddl.partitions.join('\n'));
        await sql(`REFRESH CATALOG ${q(source.catalog)}`);
        const names = source.structure.columns.map(c => c.name), qualified = [source.catalog,...source.physicalTable.split('.')].map(q).join('.');
        const actualObjects = await sql(`SELECT ${names.map(q).join(',')} FROM ${qualified} LIMIT ${source.syntheticRows + 1}`);
        const actualRows = actualObjects.map(row => names.map(name => row[name]));
        const oracle = loadOracle(source, plan, python);
        const verdict = compareRows(actualRows, names, oracle, names, Object.fromEntries(source.structure.columns.map(c => [c.name,c.type])), true);
        if (verdict.verdict !== 'PASS') throw new Error('Independent synthetic multiset readback did not pass');
        record.status = 'VERIFIED'; record.rowsObserved = actualRows.length; record.fileCount = source.files.length;
        record.fileHashesVerified = true; record.multisetComparison = verdict; record.verifiedAt = new Date().toISOString();
        record.fixedReadQualified = false; record.localStructureProof = 'SEPARATE_COLLECTOR_REQUIRED';
      } catch (error) {
        record.status = 'FAILED'; record.errorType = error.name; record.reason = error.message;
      }
      writeLedger(ledgerFile, ledger);
    }
    ledger.knownSourcesComplete = plan.sources.every(s => ledger.sources[`${s.connectionId}/${s.sourceName}`]?.status === 'VERIFIED');
    ledger.status = ledger.knownSourcesComplete ? (plan.blocked.length ? 'PARTIAL' : 'MATERIALIZED') : 'FAILED';
    ledger.completedAt = new Date().toISOString(); ledger.runtimeUat = 'NOT RUN'; ledger.fixedReadQualification = 'NOT_VERIFIED';
    ledger.actualContainers = containers.map(c => ({ service: c.Config.Labels['com.docker.compose.service'], id: c.Id, imageId: c.Image,
      mounts: c.Mounts.filter(m => m.Type === 'volume').map(m => ({ name: m.Name, destination: m.Destination })) }));
    ledger.routes = { schemaVersion: 1, project: plan.project, connections: [...new Set(plan.sources.map(s => s.connectionId))].map(connectionId => ({
      connectionId, container: fe.Id, host: '127.0.0.1', port, internalPort: 9030, adapter: 'doris',
      database: plan.sourceDefaults[connectionId], user: 'root', ...(passwordFile ? { passwordFile } : {})
    })) };
    writeLedger(ledgerFile, ledger);
    return ledger;
  } catch (error) {
    ledger.status = 'FAILED'; ledger.errorType = error.name; ledger.reason = error.message; writeLedger(ledgerFile, ledger); throw error;
  } finally { await connection?.end(); }
}

async function main() {
  const opts = {}, flags = new Set(['--apply','--rebind']);
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) { const key = args[i]; if (!key.startsWith('--')) throw new Error('Expected a named option'); opts[key] = flags.has(key) ? true : args[++i]; if (opts[key] === undefined) throw new Error('Missing option value'); }
  for (const key of ['--assets','--plan','--project','--compose-file']) if (!opts[key]) throw new Error('Required: '+key);
  const plan = makeLocalMaterializationPlan({ assetsDir: opts['--assets'], fixturePlan: opts['--plan'], project: opts['--project'], composeFile: opts['--compose-file'] });
  if (opts['--rebind']) {
    if (opts['--apply']) throw new Error('Rebind only creates a new host ledger; apply is a separate explicit step');
    for (const key of ['--ledger','--confirm-project','--review-plan','--prior-ledger','--prior-review-plan','--prior-compose-file','--reason']) if (!opts[key]) throw new Error('Rebind required: '+key);
    if (opts['--confirm-project'] !== plan.project || load(opts['--review-plan']).planFingerprint !== plan.planFingerprint) throw new Error('Current project/review confirmation differs');
    for (const key of ['--prior-ledger','--prior-review-plan','--prior-compose-file']) {
      if (!fs.lstatSync(opts[key]).isFile() || fs.lstatSync(opts[key]).isSymbolicLink()) throw new Error('Rebind input must be a preserved regular file');
    }
    const priorLedgerBytes = fs.readFileSync(opts['--prior-ledger']);
    const ledger = makeTopologyReboundLedger({ priorLedgerBytes, priorReviewBytes: fs.readFileSync(opts['--prior-review-plan']),
      priorComposeBytes: fs.readFileSync(opts['--prior-compose-file']), nextPlan: plan,
      nextComposeBytes: fs.readFileSync(path.join(REPO,plan.composeFile)), reason: opts['--reason'] });
    if (sha(fs.readFileSync(opts['--prior-ledger'])) !== ledger.migration.priorLedgerSha256) throw new Error('Prior ledger changed during recovery review');
    ledger.migration.priorLedgerPath = path.resolve(opts['--prior-ledger']);
    ledger.migration.priorReviewPath = path.resolve(opts['--prior-review-plan']);
    fs.writeFileSync(opts['--ledger'], JSON.stringify(ledger,null,2)+'\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ action: ledger.status, inheritedVerifiedSources: 0, sourcesRequiringRecheck: Object.keys(ledger.sources).length,
      priorLedgerSha256: ledger.migration.priorLedgerSha256, planFingerprint: plan.planFingerprint, databaseStateModified: false }));
    return;
  }
  if (!opts['--apply']) {
    if (!opts['--out']) throw new Error('Review mode requires a new --out plan file');
    fs.writeFileSync(opts['--out'], JSON.stringify(plan,null,2)+'\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ action: 'REVIEW_PLAN', qualifiedSources: plan.sources.length, blocked: plan.blocked.length, planFingerprint: plan.planFingerprint, stateModified: false }));
    return;
  }
  for (const key of ['--ledger','--confirm-project','--review-plan','--doris-port','--python']) if (!opts[key]) throw new Error('Apply required: '+key);
  const ledger = await applyLocalMaterialization(plan, { ledgerFile: path.resolve(opts['--ledger']), confirmProject: opts['--confirm-project'],
    reviewedPlan: load(opts['--review-plan']), dorisPort: opts['--doris-port'], python: opts['--python'], passwordFile: opts['--doris-password-file'] });
  console.log(JSON.stringify({ status: ledger.status, verifiedSources: Object.values(ledger.sources).filter(s => s.status === 'VERIFIED').length, blocked: ledger.blocked.length, runtimeUat: 'NOT RUN' }));
  process.exitCode = ledger.status === 'MATERIALIZED' ? 0 : 2;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
