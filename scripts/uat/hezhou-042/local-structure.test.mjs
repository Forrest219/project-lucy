import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { validateManifest, validateLocalBindings, normalizePhysicalType, parseCreateTableStructure,
  compareSourceStructure, compareRuntimeSourceStructure, collectLocalStructures, assessStructureReceipt } from './local-structure.mjs';
import { REPO } from './prepare.mjs';
import { assessPreflight } from './preflight.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const project = 'lucy-h42-structure-test';
const at = Date.parse('2026-12-12T04:00:00Z');
const catalogs = { 'hive-1': 'hive', 'hive-jd': 'hive_jd', 'doris-main': 'internal' };
const selected = JSON.parse(fs.readFileSync(path.join(REPO,
  'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json')))
  .importReceipt.selectedSources;
const defaults = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(REPO,
  'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/site-diagnostics/safe-paths-and-runtime-hashes-initial.json')))
  .connections.map(connection => [connection.id, connection.database]));
for (const source of selected) defaults[source.connection] ??= source.schema;

function fixture() {
  const sources = selected.map(source => ({ connectionId: source.connection, sourceName: source.name,
    physicalTable: `${source.schema}.${source.name}`, catalog: catalogs[source.connection] ?? null,
    qualifiedPhysicalTable: [catalogs[source.connection], source.schema, source.name].filter(Boolean).join('.'),
    originalDefaultDatabase: defaults[source.connection], status: 'verified',
    columns: [{ name: 'id', type: 'bigint', nullable: true, ordinal: 1 }, { name: 'amount', type: 'decimal(20,4)', nullable: false, ordinal: 2 }],
    partitionKeys: [] }));
  sources[0].columns.push({ name: 'dt', type: 'date', nullable: true, ordinal: 3 });
  sources[0].partitionKeys = ['dt'];
  const manifest = { schemaVersion: 1, sources };
  const bindings = { schemaVersion: 1, project, connections: [...new Set(sources.map(source => source.connectionId))].map(connectionId => ({
    connectionId, container: catalogs[connectionId] ? 'owned-fe' : 'owned-mysql', host: '127.0.0.1',
    port: catalogs[connectionId] ? 19230 : 19306, internalPort: catalogs[connectionId] ? 9030 : 3306,
    adapter: catalogs[connectionId] ? 'doris' : 'mysql', database: defaults[connectionId], user: 'root' })) };
  return { manifest, bindings, manifestBytes: Buffer.from(JSON.stringify(manifest)) };
}
function inspected(name, overrides = {}) {
  const fe = name === 'owned-fe';
  return { Id: (fe ? 'a' : 'b').repeat(64), Image: `sha256:${(fe ? 'c' : 'd').repeat(64)}`,
    Config: { Labels: { 'com.docker.compose.project': project, 'com.docker.compose.service': fe ? 'fe' : 'mysql' } },
    State: { Running: true, StartedAt: '2026-12-12T03:00:00Z' },
    Mounts: [{ Type: 'volume', Name: fe ? 'owned-fe-meta' : 'owned-mysql-data', Destination: '/data', RW: true }],
    NetworkSettings: { Ports: { [fe ? '9030/tcp' : '3306/tcp']: [{ HostIp: '127.0.0.1', HostPort: fe ? '19230' : '19306' }] } },
    ...overrides };
}
function ddl(source, { noNulls = false, changeType = false } = {}) {
  const regular = source.columns.filter(column => !source.partitionKeys.includes(column.name));
  const declaration = column => `\`${column.name}\` ${changeType && column.name === 'amount' ? 'decimal(20,3)' : column.type}${noNulls ? '' : column.nullable ? ' NULL' : ' NOT NULL'}`;
  return `CREATE ${source.catalog && source.catalog !== 'internal' ? 'EXTERNAL ' : ''}TABLE ${source.qualifiedPhysicalTable.split('.').map(name => `\`${name}\``).join('.')} (\n${regular.map(declaration).join(',\n')}\n)`
    + (source.partitionKeys.length ? `\nPARTITIONED BY (${source.columns.filter(column => source.partitionKeys.includes(column.name)).map(declaration).join(',')})\nSTORED AS ORC` : ' ENGINE=InnoDB');
}
function mockConnect(manifest, options = {}) {
  const calls = [];
  const connect = async configuration => {
    options.onConnect?.(configuration);
    let showCount = 0;
    return { async query(query) {
      calls.push(query);
      assert.equal(typeof query, 'object'); assert.ok(query.timeout > 0 && query.timeout <= 15000);
      if (query.sql === 'SELECT VERSION() AS version') return [[{ version: options.mysqlVersion ?? '8.0.36' }], []];
      assert.match(query.sql, /^(SHOW CREATE TABLE|DESCRIBE) `/);
      const name = query.sql.replace(/`/g, '').replace(/^(SHOW CREATE TABLE|DESCRIBE) /, '');
      const source = manifest.sources.find(entry => entry.qualifiedPhysicalTable === name);
      assert.ok(source, `query escaped frozen manifest: ${query.sql}`);
      if (query.sql.startsWith('DESCRIBE')) {
        const rows = source.columns.map(column => ({ Field: column.name, Type: column.type,
          Null: column.nullable ? 'YES' : 'NO', Key: '', Default: null, Extra: '' }));
        options.changeDescribe?.(rows, source); return [rows, []];
      }
      showCount++;
      let text = ddl(source, { noNulls: options.noNulls, changeType: options.changeAfter && showCount === 2 });
      if (options.rewriteDdl) text = options.rewriteDdl(text, source);
      return [[{ Table: source.sourceName, 'Create Table': text }], []];
    }, async end() { options.onEnd?.(); } };
  };
  return { connect, calls };
}
async function collect(options = {}) {
  const input = options.input ?? fixture();
  const fake = mockConnect(input.manifest, options);
  const receipt = await collectLocalStructures({ manifestBytes: input.manifestBytes, bindings: input.bindings,
    project, inspect: options.inspect ?? inspected, connect: fake.connect, clock: () => at, ...options.collectOptions });
  return { ...input, receipt, calls: fake.calls };
}

test('only the exact 17 source identities, physical catalogs and original defaults are accepted', () => {
  const { manifest, manifestBytes } = fixture();
  assert.equal(validateManifest(manifestBytes).manifestSha256, sha(manifestBytes));
  for (const mutate of [m => { m.sources.pop(); }, m => { m.sources[1] = m.sources[0]; },
    m => { m.sources[0].physicalTable = 'app.other'; }, m => { m.sources[0].catalog = 'other'; },
    m => { m.sources.find(source => source.connectionId === 'hive-1').originalDefaultDatabase = 'hive.dm'; }]) {
    const changed = structuredClone(manifest); mutate(changed);
    assert.throws(() => validateManifest(JSON.stringify(changed)), /manifest_/);
  }
});

test('injected metadata reads can satisfy all bound structural checks without business queries', async () => {
  const { receipt, calls, manifest } = await collect();
  assert.equal(receipt.assessment.verdict, 'PASS');
  assert.equal(receipt.assessment.sources.filter(source => source.localRuntimeVerified).length, 17);
  assert.equal(calls.length, 17 * 3 + manifest.sources.filter(source => !source.catalog).length);
  assert.equal(receipt.queryRowsRequested, false); assert.equal(receipt.dataSnapshotClaim, false);
  assert.equal(receipt.sources.every(source => source.ddlBeforeSha256 === source.ddlAfterSha256), true);
  assert.equal(receipt.runtimeBindingsBefore[0].containerId.length, 64);
  assert.match(receipt.runtimeBindingsBefore[0].imageId, /^sha256:/);
  assert.equal(receipt.runtimeBindingsBefore[0].mounts[0].name, 'owned-fe-meta');
});

test('physical types retain decimal precision, scale, varchar length, signedness and time type differences', () => {
  assert.equal(normalizePhysicalType(' DECIMAL ( 20 , 4 ) '), 'decimal(20,4)');
  assert.notEqual(normalizePhysicalType('decimal(20,4)'), normalizePhysicalType('decimal(20,3)'));
  assert.notEqual(normalizePhysicalType('varchar(32)'), normalizePhysicalType('varchar(64)'));
  assert.notEqual(normalizePhysicalType('bigint unsigned'), normalizePhysicalType('bigint'));
  for (const [a, b] of [['float', 'double'], ['date', 'timestamp'], ['string', 'varchar(65533)']])
    assert.notEqual(normalizePhysicalType(a), normalizePhysicalType(b));
  const source = fixture().manifest.sources[2];
  const unsigned = parseCreateTableStructure(ddl(source).replace('bigint NULL', 'bigint unsigned NULL'), source);
  assert.equal(unsigned.columns[0].type, 'bigint unsigned');
  assert.equal(compareSourceStructure(source, unsigned).verdict, 'BLOCKED');
});

test('a source with decimal scale, order, nullability or partition changes cannot compare as equal', () => {
  const source = fixture().manifest.sources[0];
  const expected = { columns: source.columns, partitionKeys: source.partitionKeys };
  assert.equal(compareSourceStructure(source, expected).verdict, 'PASS');
  for (const mutate of [actual => { actual.columns[1].type = 'decimal(20,3)'; },
    actual => { [actual.columns[0], actual.columns[1]] = [actual.columns[1], actual.columns[0]]; },
    actual => { actual.columns[1].nullable = true; }, actual => { actual.partitionKeys = []; }]) {
    const changed = structuredClone(expected); mutate(changed);
    assert.equal(compareSourceStructure(source, changed).verdict, 'BLOCKED');
  }
});

test('Hive partition columns are appended in declaration order; quoted comments do not supply nullability', () => {
  const source = fixture().manifest.sources[0];
  const text = 'CREATE EXTERNAL TABLE `app_user_tail_dau_new_i_d` (`id` bigint COMMENT "NOT NULL, data (x)", `amount` decimal(20,4) NOT NULL) PARTITIONED BY (`dt` date) STORED AS ORC';
  const parsed = parseCreateTableStructure(text, source);
  assert.deepEqual(parsed.partitionKeys, ['dt']);
  assert.deepEqual(parsed.columns.map(column => column.name), ['id', 'amount', 'dt']);
  assert.deepEqual(parsed.columns.map(column => column.nullable), [null, false, null]);
  assert.equal(compareSourceStructure(source, parsed).verdict, 'BLOCKED');
});

test('ambiguous native partition grammar and wrong returned table identity are blocked', () => {
  const source = fixture().manifest.sources[2];
  assert.throws(() => parseCreateTableStructure(ddl(source) + ' PARTITION BY RANGE(year(`id`)) ()', source), /unsupported_native_range/);
  assert.throws(() => parseCreateTableStructure(ddl(source).replace('`dm_uid_info_i_d`', '`other`'), source), /identity_mismatch/);
  assert.throws(() => parseCreateTableStructure('CREATE VIEW `v` AS SELECT 1', source), /unsupported_create/);
});

test('commas and parentheses in defaults or ordinary comments do not change column boundaries', () => {
  const source = fixture().manifest.sources[2];
  const text = 'CREATE TABLE `dm_uid_info_i_d` (`id` bigint /* ,)( */ NULL, /* ,)( */ `amount` decimal(20,4) NOT NULL DEFAULT \'a,b(c)\', CHECK (`id` > 0))';
  const parsed = parseCreateTableStructure(text, source);
  assert.deepEqual(parsed.columns.map(column => [column.name, normalizePhysicalType(column.type), column.nullable]),
    [['id', 'bigint', true], ['amount', 'decimal(20,4)', false]]);
  assert.equal(compareSourceStructure(source, parsed).verdict, 'PASS');
  const versionedPartition = parseCreateTableStructure(ddl(source) + ' /*!50100 PARTITION BY RANGE(`id`) () */', source);
  assert.deepEqual(versionedPartition.partitionKeys, ['id']);
  assert.equal(compareSourceStructure(source, versionedPartition).verdict, 'BLOCKED');
});

test('physical column proof never upgrades PRIMARY or DUPLICATE syntax into business grain or snapshot qualification', async () => {
  const source = fixture().manifest.sources[2];
  const primary = parseCreateTableStructure(ddl(source).replace(') ENGINE=', ', PRIMARY KEY (`id`)) ENGINE='), source);
  const duplicate = parseCreateTableStructure(ddl(source).replace(' ENGINE=InnoDB', ' DUPLICATE KEY (`id`) PROPERTIES ("replication_num"="1")'), source);
  assert.deepEqual(primary.columns, duplicate.columns);
  assert.equal(Object.hasOwn(primary, 'primaryKey'), false);
  const { receipt } = await collect();
  assert.equal(receipt.keyConstraintsVerified, false);
  assert.equal(receipt.assessment.keyConstraintsVerified, false);
  assert.equal(receipt.dataSnapshotClaim, false);
});

test('DESCRIBE can prove omitted NULL clauses, but unknown or conflicting Null metadata blocks', async () => {
  const accepted = await collect({ noNulls: true });
  assert.equal(accepted.receipt.assessment.verdict, 'PASS');
  assert.equal(accepted.receipt.sources[0].columns.every(column => column.nullableEvidence === 'DESCRIBE.Null'), true);
  const unknown = await collect({ changeDescribe: rows => { delete rows[0].Null; } });
  assert.equal(unknown.receipt.assessment.verdict, 'BLOCKED');
  assert.equal(unknown.receipt.sources[0].errorCode, 'describe_nullability_unknown');
  const conflicting = await collect({ changeDescribe: rows => { rows[0].Null = 'NO'; } });
  assert.equal(conflicting.receipt.sources[0].errorCode, 'describe_nullability_conflicts_with_ddl');
});

test('DESCRIBE column order and source DDL changes during collection are rejected', async () => {
  const reordered = await collect({ changeDescribe: rows => { rows.reverse(); } });
  assert.equal(reordered.receipt.sources[0].errorCode, 'describe_column_order_or_identity_mismatch');
  const changing = await collect({ changeAfter: true });
  assert.equal(changing.receipt.sources[0].errorCode, 'ddl_changed_during_observation');
  assert.equal(changing.receipt.assessment.sources.every(source => !source.localRuntimeVerified), true);
});

test('unknown expected physical contracts never borrow inferred columns or become locally verified', async () => {
  const input = fixture();
  input.manifest.sources[0].status = 'unknown'; input.manifest.sources[0].columns = [];
  input.manifest.sources[0].inferredColumnsNotEligibleForValidation = [{ name: 'id', type: 'bigint' }];
  input.manifestBytes = Buffer.from(JSON.stringify(input.manifest));
  const result = await collect({ input });
  assert.equal(result.receipt.assessment.verdict, 'BLOCKED');
  assert.equal(result.calls.length, 16 * 3 + input.manifest.sources.filter(source => !source.catalog).length);
  assert.equal(result.receipt.assessment.sources[0].contractKnown, false);
  assert.equal(result.receipt.assessment.sources[0].localRuntimeVerified, false);
});

test('numeric loopback and the selected container published address-family binding are required', async () => {
  for (const mutate of [route => { route.host = 'localhost'; }, route => { route.host = '172.16.19.21'; },
    route => { route.host = '::1'; }, route => { route.port = 19231; },
    route => { route.internalPort = 3306; }, route => { route.database = 'hive_jd.other'; }]) {
    const { manifestBytes, bindings } = fixture(); mutate(bindings.connections[0]);
    const result = await validateLocalBindings({ manifestBytes, bindings, project, inspect: inspected });
    assert.equal(result.blockedBindings.some(binding => binding.connectionId === bindings.connections[0].connectionId), true);
  }
});

test('project, service, stable running state, full image/container ID and mounts are actual Docker facts', async () => {
  const { manifestBytes, bindings } = fixture();
  for (const mutate of [container => { container.Config.Labels['com.docker.compose.project'] = 'old-project'; },
    container => { container.State.Running = false; }, container => { container.State.Restarting = true; },
    container => { container.Id = 'a-short-id'; }, container => { container.Image = 'tag:latest'; },
    container => { container.Mounts = []; }]) {
    const result = await validateLocalBindings({ manifestBytes, bindings, project, inspect: name => {
      const container = inspected(name); mutate(container); return container;
    } });
    assert.equal(result.runtimeBindings.length, 0); assert.equal(result.blockedBindings.length, bindings.connections.length);
  }
});

test('missing bindings give a partial per-connection block while foreign or duplicate routes are rejected', async () => {
  const { manifestBytes, bindings } = fixture();
  const withoutOne = structuredClone(bindings); const missing = withoutOne.connections.pop();
  const result = await validateLocalBindings({ manifestBytes, bindings: withoutOne, project, inspect: inspected });
  assert.deepEqual(result.blockedBindings, [{ connectionId: missing.connectionId, reason: 'binding_missing' }]);
  const extra = structuredClone(bindings); extra.connections.push({ ...extra.connections[0], connectionId: 'unauthorized' });
  await assert.rejects(validateLocalBindings({ manifestBytes, bindings: extra, project, inspect: inspected }), /identity_mismatch/);
  const duplicate = structuredClone(bindings); duplicate.connections.push(duplicate.connections[0]);
  await assert.rejects(validateLocalBindings({ manifestBytes, bindings: duplicate, project, inspect: inspected }), /identity_mismatch/);
});

test('wrong Docker endpoint blocks before password reads or DB connections', async () => {
  const input = fixture();
  input.bindings.connections.forEach(route => { route.port = 65000; route.passwordFile = '/this/file/must/not/be/read'; });
  let connected = false;
  const result = await collect({ input, onConnect: () => { connected = true; } });
  assert.equal(result.calls.length, 0); assert.equal(connected, false);
  assert.equal(result.receipt.assessment.verdict, 'BLOCKED');
  assert.equal(result.receipt.sources.every(source => source.errorCode === 'docker_published_endpoint_mismatch'), true);
});

test('arbitrary password file bytes remain unchanged and absent from the receipt', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-structure-secret-'));
  try {
    const secret = '  arbitrary-local-password\n'; const file = path.join(directory, 'password'); fs.writeFileSync(file, secret);
    const input = fixture(); input.bindings.connections.forEach(route => { route.passwordFile = file; });
    let verified = 0;
    const result = await collect({ input, onConnect: configuration => { assert.equal(configuration.password, secret); verified++; } });
    assert.equal(verified, 17);
    const encoded = JSON.stringify(result.receipt);
    assert.equal(encoded.includes('arbitrary-local-password'), false); assert.equal(encoded.includes(file), false);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('container replacement, restart or mount rebinding after reads invalidates observed structures', async () => {
  for (const mutate of [container => { container.Id = 'e'.repeat(64); },
    container => { container.State.StartedAt = '2026-12-12T03:30:00Z'; },
    container => { container.Mounts[0].Name = 'different-volume'; }]) {
    let inspections = 0;
    const result = await collect({ inspect: name => {
      const container = inspected(name);
      if (++inspections > 2) mutate(container);
      return container;
    } });
    assert.equal(result.receipt.assessment.verdict, 'BLOCKED');
    assert.equal(result.receipt.assessment.sources.every(source => source.reasons.includes('runtime_binding_changed_or_missing')), true);
  }
});

test('a saved receipt must match current manifest bytes, actual runtime bindings and observation time', async () => {
  const { manifestBytes, bindings, receipt } = await collect();
  const currentBindings = await validateLocalBindings({ manifestBytes, bindings, project, inspect: inspected });
  const assess = (overrides = {}) => assessStructureReceipt({ manifestBytes, receipt, project, currentBindings, now: at, ...overrides });
  assert.equal(assess().verdict, 'PASS');
  assert.equal(assess({ now: at + 300001 }).verdict, 'BLOCKED');
  assert.equal(assess({ now: at - 1 }).verdict, 'BLOCKED');
  assert.equal(assess({ manifestBytes: Buffer.from(manifestBytes.toString() + '\n') }).verdict, 'BLOCKED');
  assert.equal(assess({ currentBindings: null }).verdict, 'BLOCKED');
  const changed = structuredClone(receipt); changed.sources[0].physicalTable = 'app.other';
  assert.equal(assess({ receipt: changed }).sources[0].localRuntimeVerified, false);
});

test('manual verified booleans, missing operation proofs and mismatched partition declarations never pass', async () => {
  const { manifestBytes, bindings, receipt } = await collect();
  const currentBindings = await validateLocalBindings({ manifestBytes, bindings, project, inspect: inspected });
  for (const mutate of [source => { delete source.operations; }, source => { delete source.ddlBeforeSha256; },
    source => { source.partitionKeys = []; }, source => { source.columns[0].type = 'int'; }]) {
    const changed = structuredClone(receipt); changed.sources[0].localRuntimeVerified = true; changed.sources[0].status = 'verified';
    mutate(changed.sources[0]);
    const result = assessStructureReceipt({ manifestBytes, receipt: changed, project, currentBindings, now: at });
    assert.equal(result.sources[0].localRuntimeVerified, false);
  }
  const invented = { ...receipt, sources: receipt.sources.map(source => ({ ...source, localRuntimeVerified: true, columns: undefined })) };
  assert.equal(assessStructureReceipt({ manifestBytes, receipt: invented, project, currentBindings, now: at }).verdict, 'BLOCKED');
});

test('driver errors do not leak SQL/credentials and clients are closed on metadata failures', async () => {
  const input = fixture(); let closed = 0;
  const receipt = await collectLocalStructures({ manifestBytes: input.manifestBytes, bindings: input.bindings,
    project, inspect: inspected, clock: () => at, connect: async () => ({
      async query() { throw Object.assign(new Error('raw-password-sensitive-ddl'), { code: 'ER_ACCESS_DENIED_ERROR' }); },
      async end() { closed++; }
    }) });
  assert.equal(closed, 17); assert.equal(receipt.assessment.verdict, 'BLOCKED');
  assert.equal(JSON.stringify(receipt).includes('raw-password-sensitive-ddl'), false);
  assert.equal(receipt.sources.every(source => source.errorCode === 'metadata_read_failed'), true);
});

function readyPreflightObservation(manifest, receipt) {
  return { capturedAt: new Date(at).toISOString(), dataProject: project,
    candidate: { imageId: 'sha256:approved', project: 'lucy-h42-candidate' }, endpointBinding: { status: 'PASS' },
    dataServices: ['fe', 'hms', 'hdfs'].map(service => ({ service, running: true, mounts: [{ name: `owned-${service}` }] })),
    doris: { status: 'PASS', catalogs: [{ name: 'hive' }, { name: 'hive_jd' }] }, hdfs: { status: 'PASS' },
    authority: { state: 'proven' }, runtime: { requestedDigest: 'current', verifiedDigest: 'current' },
    initialize: { instructionsLength: 100 }, resources: { availableBytes: 200, lowWaterBytes: 100 },
    sources: manifest.sources.map(source => ({ connectionId: source.connectionId, sourceName: source.sourceName,
      canary: 'PASS', contractKnown: false, localRuntimeVerified: false })),
    structureReceipt: receipt };
}

test('the full 17-source metadata collection path can pass preflight while saved flags and wrong/stale routes cannot', async () => {
  const { manifest, manifestBytes, bindings, receipt } = await collect();
  const currentBindings = await validateLocalBindings({ manifestBytes, bindings, project, inspect: inspected });
  const observation = readyPreflightObservation(manifest, receipt);
  const options = { imageDigest: 'sha256:approved', project: 'lucy-h42-candidate', expectedSources: manifest.sources,
    structureContext: { manifestBytes, currentBindings }, now: at };
  const result = assessPreflight(observation, options);
  assert.equal(result.verdict, 'PASS');
  assert.equal(result.structures.sources.filter(source => source.localRuntimeVerified).length, 17);
  // Display flags are deliberately false above: the bound collector evidence is recomputed instead.
  assert.equal(assessPreflight(observation, { ...options, structureContext: undefined }).verdict, 'BLOCKED');
  assert.equal(assessPreflight(observation, { ...options, structureContext: {
    manifestBytes, currentBindings: JSON.parse(JSON.stringify(currentBindings)) } }).verdict, 'BLOCKED');
  assert.equal(assessPreflight(observation, { ...options, structureContext: {
    manifestBytes: Buffer.from(manifestBytes.toString() + '\n'), currentBindings } }).checks
    .find(check => check.id === 'exact-target-structures').verdict, 'BLOCKED');
  const later = structuredClone(observation); later.capturedAt = new Date(at + 300001).toISOString();
  assert.equal(assessPreflight(later, { ...options, now: at + 300001 }).checks
    .find(check => check.id === 'exact-target-structures').verdict, 'BLOCKED');
  const wrongRoutes = structuredClone(bindings); wrongRoutes.connections[0].port++;
  const changedBindings = await validateLocalBindings({ manifestBytes, bindings: wrongRoutes, project, inspect: inspected });
  const changed = assessPreflight(observation, { ...options, structureContext: { manifestBytes, currentBindings: changedBindings } });
  assert.equal(changed.checks.find(check => check.id === 'exact-target-structures').verdict, 'BLOCKED');
  assert.equal(changed.structures.sources[0].localRuntimeVerified, false);
});

test('offline observations remain analysis-only even with a full saved receipt and verified flags', async () => {
  const { manifest, manifestBytes, bindings, receipt } = await collect();
  const currentBindings = await validateLocalBindings({ manifestBytes, bindings, project, inspect: inspected });
  const observation = readyPreflightObservation(manifest, receipt);
  observation.sources.forEach(source => { source.contractKnown = source.localRuntimeVerified = true; });
  const result = assessPreflight(observation, { imageDigest: 'sha256:approved', project: 'lucy-h42-candidate',
    expectedSources: manifest.sources, structureContext: { manifestBytes, currentBindings }, now: at, analysisOnly: true });
  assert.equal(result.verdict, 'BLOCKED');
  assert.equal(result.structures.reason, 'offline_observation_cannot_create_runtime_proof');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-offline-preflight-'));
  try {
    const manifestFile = path.join(directory, 'manifest.json'), observationsFile = path.join(directory, 'observation.json'), out = path.join(directory, 'receipt.json');
    fs.writeFileSync(manifestFile, manifestBytes); fs.writeFileSync(observationsFile, JSON.stringify(observation));
    const run = spawnSync(process.execPath, [path.join(REPO, 'scripts/uat/hezhou-042/preflight.mjs'), '--manifest', manifestFile,
      '--observations', observationsFile, '--project', 'lucy-h42-candidate', '--image-digest', 'sha256:approved', '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 2, run.stderr);
    const recorded = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(recorded.observation.analysisOnly, true);
    assert.equal(recorded.assessment.structures.reason, 'offline_observation_cannot_create_runtime_proof');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('native RANGE identifier keys are proven separately from partition bounds, physical keys or snapshots', () => {
  const source = fixture().manifest.sources[2]; source.partitionKeys = ['id'];
  const text = ddl({ ...source, partitionKeys: [] }).replace(' ENGINE=InnoDB',
    ' ENGINE=OLAP DUPLICATE KEY (`id`) PARTITION BY RANGE(`id`) (PARTITION p VALUES [(1),(2))) DISTRIBUTED BY HASH(`id`) BUCKETS 2');
  const actual = parseCreateTableStructure(text, source);
  assert.deepEqual(actual.partitionKeys, ['id']); assert.equal(compareSourceStructure(source, actual).verdict, 'PASS');
  assert.deepEqual(actual.columns.map(column => column.name), ['id', 'amount']);
  for (const changed of [text.replace('RANGE(`id`)', 'RANGE(year(`id`))'), text.replace('RANGE(`id`)', 'RANGE(`missing`)'),
    text.replace('RANGE(`id`)', 'LIST(`id`)')]) assert.throws(() => parseCreateTableStructure(changed, source), /unsupported_/);
});

test('only a live bound MySQL8.4 version read can approve integer-width equivalence with raw type disclosure', async () => {
  const input = fixture(); input.manifest.sources.filter(source => !source.catalog).forEach(source => { source.columns[0].type = 'int(11)'; });
  input.manifestBytes = Buffer.from(JSON.stringify(input.manifest));
  const rewriteDdl = text => text.replace(/\bint\(11\)/g, 'int');
  const accepted = await collect({ input, mysqlVersion: '8.4.13', rewriteDdl });
  assert.equal(accepted.receipt.assessment.verdict, 'PASS');
  const proofs = accepted.receipt.assessment.sources.filter(source => source.typeMatchKind === 'CANONICAL_EQUIVALENT');
  assert.equal(proofs.length, 4); assert.equal(proofs.every(source => source.exactNativeType === false), true);
  assert.deepEqual(proofs[0].rawTypeEvidence[0], { name: 'id', expectedRawType: 'int(11)', observedRawType: 'int' });
  assert.equal(proofs[0].typeEquivalences[0].engineEvidence.version, '8.4.13');
  assert.equal(accepted.receipt.assessment.partitionDefinitionsVerified, false);
  assert.equal(accepted.receipt.assessment.keyConstraintsVerified, false);
  const strict = await collect({ input, mysqlVersion: '8.0.36', rewriteDdl });
  assert.equal(strict.receipt.assessment.verdict, 'BLOCKED');
  const expected = input.manifest.sources.find(source => !source.catalog), observed = accepted.receipt.sources.find(source => source.connectionId === expected.connectionId);
  assert.equal(compareRuntimeSourceStructure(expected, { ...observed, engineEvidence: JSON.parse(JSON.stringify(observed.engineEvidence)) },
    { bindingFingerprint: observed.runtimeBindingFingerprint }).verdict, 'BLOCKED');
  const currentBindings = await validateLocalBindings({ manifestBytes: input.manifestBytes, bindings: input.bindings, project, inspect: inspected });
  const copiedReceipt = JSON.parse(JSON.stringify(accepted.receipt));
  assert.equal(assessStructureReceipt({ manifestBytes: input.manifestBytes, receipt: copiedReceipt, project, currentBindings, now: at }).verdict, 'BLOCKED');
});

test('bound MySQL8.4 equivalence preserves unsigned/zerofill/tinyint(1), decimal precision and varchar length', async () => {
  for (const [expectedType, replacement, columnIndex] of [
    ['int(11) unsigned', 'int', 0], ['int(11) zerofill', 'int zerofill', 0], ['tinyint(1)', 'tinyint', 0],
    ['decimal(20,4)', 'decimal(20,3)', 1], ['varchar(20)', 'varchar(21)', 1]
  ]) {
    const input = fixture(), target = input.manifest.sources.find(source => !source.catalog);
    target.columns[columnIndex].type = expectedType; input.manifestBytes = Buffer.from(JSON.stringify(input.manifest));
    const result = await collect({ input, mysqlVersion: '8.4.13', rewriteDdl: (text, source) => source.connectionId === target.connectionId
      ? text.replace(expectedType, replacement) : text });
    const proof = result.receipt.assessment.sources.find(source => source.connectionId === target.connectionId);
    assert.equal(proof.localRuntimeVerified, false); assert.equal(proof.typeMatchKind, 'DIFFERENT');
  }
});
