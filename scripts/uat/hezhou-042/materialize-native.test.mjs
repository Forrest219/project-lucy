import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { REPO } from './prepare.mjs';
import { inspectNativeDdl, parseGeneratedInsert, makeNativeReviewPlan, applyNativePlan, assertNativeOwnedRuntime } from './materialize-native.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const project = 'lucy-h42-native-test', owner = 'hezhou-042-site-v2';
const selected = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json'))).importReceipt.selectedSources;
const defaults = { 'hive-1': 'hive.dw', 'hive-jd': 'hive_jd.app', 'doris-main': 'chatbi' };
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 }); return file; };

function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-native-'));
  const repositoryRoot = path.join(root, 'repo'), assetsDir = path.join(root, 'assets');
  const composeFile = 'deploy/compose/native.yml'; write(path.join(repositoryRoot, composeFile), 'services: {}\n');
  const sources = selected.map(source => ({ connectionId: source.connection, sourceName: source.name,
    physicalTable: `${source.schema}.${source.name}`, catalog: { 'hive-1': 'hive', 'hive-jd': 'hive_jd', 'doris-main': 'internal' }[source.connection] ?? null,
    qualifiedPhysicalTable: [{ 'hive-1': 'hive', 'hive-jd': 'hive_jd', 'doris-main': 'internal' }[source.connection], source.schema, source.name].filter(Boolean).join('.'),
    originalDefaultDatabase: defaults[source.connection] ?? source.schema, status: 'verified',
    columns: [{ name: 'id', type: 'int(11)', nullable: true, ordinal: 1, primaryKey: false }], partitionKeys: [], format: 'native' }));
  const byId = Object.fromEntries(sources.map(source => [source.connectionId, source]));
  const admin = byId['admin_vip-1'], tblu = byId.tblu, doris = byId['doris-main'];
  admin.columns = [{ name: 'id', type: 'int(11)', nullable: false, ordinal: 1, primaryKey: true }, { name: 'note', type: 'varchar(20)', nullable: true, ordinal: 2, primaryKey: false }];
  tblu.columns = [{ name: 'id', type: 'int(11)', nullable: true, ordinal: 1, primaryKey: false }, { name: 'dau', type: 'decimal(10,5)', nullable: true, ordinal: 2, primaryKey: false }];
  doris.columns = [{ name: 'dt', type: 'date', nullable: false, ordinal: 1, primaryKey: false }, { name: 'uid', type: 'bigint', nullable: true, ordinal: 2, primaryKey: false }];
  const raw = {
    'admin_vip-1': "CREATE TABLE `tj_app_vip_ac` (`id` int(11) NOT NULL AUTO_INCREMENT, `note` varchar(20) DEFAULT NULL, PRIMARY KEY (`id`)) ENGINE=InnoDB COMMENT='original business comment';\n",
    tblu: 'CREATE TABLE `qm_dau_weather_month` (`id` int(11) DEFAULT NULL, `dau` decimal(10,5) DEFAULT NULL) ENGINE=InnoDB;\n',
    'doris-main': 'CREATE TABLE `dm_uid_info_i_d` (`dt` date NOT NULL, `uid` bigint NULL) ENGINE=OLAP DUPLICATE KEY(`dt`,`uid`)\nPARTITION BY RANGE(`dt`) (PARTITION p20261103 VALUES [(\'2026-11-03\'), (\'2026-11-04\')))\nDISTRIBUTED BY HASH(`uid`) BUCKETS 2 PROPERTIES ("replication_allocation"="tag.location.default: 3", "dynamic_partition.replication_allocation"="tag.location.default: 3", "dynamic_partition.enable"="true");\n'
  };
  if (options.unknownAdminNullable) raw['admin_vip-1'] = raw['admin_vip-1'].replace('varchar(20) DEFAULT NULL', "varchar(20) DEFAULT 'fallback'");
  if (options.integerType) {
    admin.columns[0].type = options.integerType;
    raw['admin_vip-1'] = raw['admin_vip-1'].replace('int(11) NOT NULL', options.integerType + ' NOT NULL');
  }
  const supplemental = [];
  for (const source of [admin, tblu, doris]) {
    const isDoris = source === doris;
    source.evidenceScope = isDoris ? 'current-remote-readonly-structure' : 'historical-customer-provided-ddl';
    source.sourceKeyModel = source === admin ? 'PRIMARY' : isDoris ? 'DUPLICATE' : null;
    source.sourceKeyColumns = source === admin ? ['id'] : isDoris ? ['dt', 'uid'] : [];
    source.sourceEngine = isDoris ? 'OLAP' : 'InnoDB';
    source.ddlSha256 = sha(raw[source.connectionId]);
    source.supplementalReceiptSha256 = 'prior-evidence';
    const file = write(path.join(root, source.connectionId + '.sql'), '-- supplied historical DDL\n' + raw[source.connectionId]);
    const facts = inspectNativeDdl(raw[source.connectionId], source);
    supplemental.push({ connectionId: source.connectionId, sourceName: source.sourceName, status: 'verified',
      evidenceScope: source.evidenceScope, columns: structuredClone(source.columns), partitionKeys: isDoris ? ['dt'] : [],
      ddlSha256: source.ddlSha256, sourceFile: file, sourceFileSha256: sha(fs.readFileSync(file)), currentSourceVerified: isDoris,
      nativePartitioning: facts.nativePartitioning, dynamicPartitionProperties: isDoris ? { 'dynamic_partition.enable': 'true' } : null,
      distribution: isDoris ? { clause: 'HASH(`uid`)', buckets: '2' } : null });
  }
  const dorisDdlFile = write(path.join(root, 'doris.json'), { capturedAt: '2026-12-12T00:00:00Z', ddl: raw['doris-main'] });
  supplemental.find(source => source.connectionId === 'doris-main').privateRawDdlSha256 = sha(fs.readFileSync(dorisDdlFile));
  const oldPlan = { schemaVersion: 1, profile: 'site-v2-nonempty', sources };
  const fixturePlan = write(path.join(root, 'old-plan.json'), oldPlan), planHash = sha(fs.readFileSync(fixturePlan));
  const generated = [];
  const inserts = {
    'admin_vip-1': "INSERT INTO `admin_vip`.`tj_app_vip_ac` (`id`,`note`) VALUES (1,'a,b(c)'),(2,NULL);\n",
    tblu: 'INSERT INTO `tblu`.`qm_dau_weather_month` (`id`,`dau`) VALUES (1,0.00001),(1,0.00001),(NULL,0.00002);\n',
    'doris-main': "INSERT INTO `dm`.`dm_uid_info_i_d` (`dt`,`uid`) VALUES ('2026-11-03',1),('2026-11-03',1),('2026-11-03',NULL);\n"
  };
  for (const source of [admin, tblu, doris]) {
    const relative = `${source.connectionId}/${source.sourceName}/synthetic-insert.sql`, filename = write(path.join(assetsDir, relative), inserts[source.connectionId]);
    const parsed = parseGeneratedInsert(inserts[source.connectionId], source);
    generated.push({ connectionId: source.connectionId, sourceName: source.sourceName, structure: structuredClone(source), syntheticRows: parsed.rows.length,
      files: [{ path: relative, bytes: fs.readFileSync(filename).length, rows: parsed.rows.length, sha256: sha(fs.readFileSync(filename)) }] });
  }
  write(path.join(assetsDir, '.hezhou-042-fixture-owner.json'), { owner: 'hezhou-042-synthetic-v2', planSha256: planHash, generatorSha256: 'a'.repeat(64) });
  write(path.join(assetsDir, 'assets.json'), { owner: 'hezhou-042-synthetic-v2', planSha256: planHash, generatorSha256: 'a'.repeat(64), customerRowsUsed: 0, sources: generated });
  const manifest = structuredClone({ schemaVersion: 1, sources }); const newDoris = manifest.sources.find(source => source.connectionId === 'doris-main');
  newDoris.partitionKeys = ['dt']; newDoris.partitionScheme = 'RANGE'; newDoris.partitionMetadata = supplemental[2].nativePartitioning;
  newDoris.dynamicPartitionProperties = { 'dynamic_partition.enable': 'true' };
  const supplementFile = write(path.join(root, 'supplement-v3.json'), { sources: supplemental });
  newDoris.supplementalReceiptSha256 = sha(fs.readFileSync(supplementFile));
  const manifestFile = write(path.join(root, 'manifest-v3.json'), manifest);
  const password = write(path.join(root, 'mysql-root'), 'f'.repeat(48));
  const bindingsFile = write(path.join(root, 'bindings.json'), { schemaVersion: 1, project, connections: [admin, tblu, doris].map(source => ({
    connectionId: source.connectionId, container: source === doris ? 'owned-fe' : 'owned-mysql', host: '127.0.0.1',
    port: source === doris ? 19230 : 19236, internalPort: source === doris ? 9030 : 3306,
    adapter: source === doris ? 'doris' : 'mysql', database: source.originalDefaultDatabase, user: 'root',
    ...(source === doris ? {} : { passwordFile: password }) })) });
  return { root, options: { assetsDir, fixturePlan, manifestFile, supplementFile, dorisDdlFile, bindingsFile, project, composeFile, repositoryRoot }, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function runtime(plan, options = {}) {
  const tables = new Map(), writes = [], reads = [];
  const sourceFor = sql => plan.sources.find(source => sql.includes(source.physicalTable.split('.').map(name => `\`${name}\``).join('.')));
  const container = service => ({ Id: ({ fe: 'a', mysql: 'b', be: 'c' }[service]).repeat(64), Image: 'sha256:' + 'd'.repeat(64),
    Config: { Labels: { 'com.docker.compose.project': project, 'com.docker.compose.service': service, 'io.lucy.fixture.owner': owner } },
    State: { Running: true, StartedAt: '2026-12-12T00:00:00Z' },
    Mounts: [{ Type: 'volume', Name: `${project}_${{ fe: 'fe-meta', mysql: 'mysql-data', be: 'be-data' }[service]}`, Destination: { fe: '/opt/apache-doris/fe/doris-meta', mysql: '/var/lib/mysql', be: '/opt/apache-doris/be/storage' }[service], RW: true }],
    NetworkSettings: { Ports: { [service === 'mysql' ? '3306/tcp' : '9030/tcp']: [{ HostIp: '127.0.0.1', HostPort: service === 'mysql' ? '19236' : '19230' }] } } });
  const adapters = { inspect: name => { const result = container(name === 'owned-mysql' ? 'mysql' : 'fe'); options.modifyContainer?.(result); return result; },
    inspectService: service => container(service), inspectVolume: name => ({ Name: name, Labels: { 'com.docker.compose.project': project, 'io.lucy.fixture.owner': owner } }),
    marker: () => `${owner}:${project}`,
    connect: async config => { assert.equal(config.multipleStatements, false); assert.equal(config.decimalNumbers, false);
      return { async query(query, parameters) {
        const sql = query.sql;
        if (sql.startsWith('SWITCH ')) return [[], []];
        if (sql === 'SELECT VERSION() AS version') { reads.push(sql); return [[{ version: options.version ?? '8.0.36' }], []]; }
        const source = sourceFor(sql);
        if (sql.startsWith('SHOW CREATE TABLE')) {
          reads.push(sql); const table = tables.get(source.physicalTable);
          if (!table) throw Object.assign(new Error('not found'), { errno: 1146 });
          return [[{ Table: source.sourceName, 'Create Table': table.ddl }], []];
        }
        if (sql.startsWith('DESCRIBE ')) {
          reads.push(sql);
          const rows = source.structure.columns.map(column => ({ Field: column.name, Type: column.type, Null: column.nullable ? 'YES' : 'NO' }));
          options.modifyDescribe?.(rows, source); return [rows, []];
        }
        if (sql.startsWith('CREATE DATABASE')) { writes.push(sql); return [[], []]; }
        if (sql.startsWith('CREATE TABLE')) {
          assert.ok(source); writes.push(sql); checkAbsent(source.physicalTable);
          const shown = options.changeDisplayWidth ? sql.replace(/int\(11\)/g, 'int') : sql;
          tables.set(source.physicalTable, { ddl: options.rewriteDdl ? options.rewriteDdl(shown, source) : shown, rows: [] });
          if (options.loseCreateResponse && !options.createLost) { options.createLost = true; throw Object.assign(new Error('lost create response'), { code: 'ETIMEDOUT' }); }
          return [[], []];
        }
        if (sql.startsWith('SELECT ')) { reads.push(sql); assert.match(sql, / LIMIT \d+$/); const table = tables.get(source.physicalTable);
          return [table.rows.map(row => Object.fromEntries(source.structure.columns.map((column, index) => [column.name, row[index]]))), []]; }
        assert.match(sql, /^INSERT INTO /); assert.ok(parameters); writes.push(sql);
        const width = source.structure.columns.length, rows = [];
        for (let index = 0; index < parameters.length; index += width) rows.push(parameters.slice(index, index + width));
        if (!options.loseWithoutApplying) tables.get(source.physicalTable).rows.push(...rows);
        if (options.loseResponse && !options.lost) { options.lost = true; throw Object.assign(new Error('secret response lost'), { code: 'ETIMEDOUT' }); }
        return [{ affectedRows: rows.length }, []];
      }, async end() {} };
    } };
  function checkAbsent(name) { if (tables.has(name)) throw new Error('table already exists'); }
  return { adapters, tables, writes, reads };
}

test('review binds original historical/current scopes, native keys and complete RANGE definitions without writing', () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options);
    assert.equal(plan.sources.length, 3); assert.equal(plan.sources.find(source => source.connectionId === 'admin_vip-1').currentCustomerVerified, false);
    const doris = plan.sources.find(source => source.connectionId === 'doris-main');
    assert.equal(doris.keyModel, 'DUPLICATE'); assert.equal(doris.nativePartitioning.declaredPartitionCount, 1);
    assert.equal(doris.topologyAdaptations.length, 2); assert.match(doris.createSql, /"dynamic_partition.replication_num" = "1"/);
    assert.match(plan.sources[0].createSql, /original business comment/);
    assert.equal(doris.metadataCorrection.dataPlanAndAssetBytesUnchanged, true);
  } finally { f.cleanup(); }
});

test('INSERT parser treats punctuation as literal data and rejects expressions, wrong targets and extra statements', () => {
  const source = { physicalTable: 'db.t', columns: [{ name: 's' }] };
  assert.deepEqual(parseGeneratedInsert("INSERT INTO `db`.`t` (`s`) VALUES ('a,b(c)'),('it''s\\\\ok');", source).rows,
    [['a,b(c)'], ["it's\\ok"]]);
  for (const sql of ["INSERT INTO `db`.`t` (`s`) VALUES (now());", "INSERT INTO `db`.`other` (`s`) VALUES ('x');", "INSERT INTO `db`.`t` (`s`) VALUES ('x'); DROP TABLE `db`.`t`;"])
    assert.throws(() => parseGeneratedInsert(sql, source), /generated_/);
});

test('review rejects changed native literals, different known columns and extra SQL in original DDL', () => {
  for (const mutate of [f => fs.appendFileSync(path.join(f.options.assetsDir, 'tblu/qm_dau_weather_month/synthetic-insert.sql'), '\n'),
    f => { const manifest = JSON.parse(fs.readFileSync(f.options.manifestFile)); manifest.sources.find(source => source.connectionId === 'doris-main').columns[0].type = 'datetime'; write(f.options.manifestFile, manifest); },
    f => fs.appendFileSync(path.join(f.root, 'admin_vip-1.sql'), 'DROP TABLE `tj_app_vip_ac`;')]) {
    const f = fixture(); try { mutate(f); assert.throws(() => makeNativeReviewPlan(f.options)); } finally { f.cleanup(); }
  }
});

test('apply creates owned empty targets, performs one parameterized INSERT and verifies full duplicate-preserving multisets', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan), ledgerFile = path.join(f.root, 'ledger.json');
    const ledger = await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(ledger.status, 'MATERIALIZED'); assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT')).length, 3);
    assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT')).some(sql => sql.includes('a,b(c)')), false);
    assert.equal(ledger.sources['tblu/qm_dau_weather_month'].multiset.fullMultisetEqual, true);
    assert.equal(ledger.runtimeUat, 'NOT RUN');
    assert.match(mock.writes.find(sql => sql.includes('CREATE DATABASE') && sql.includes('chatbi')), /chatbi/);
  } finally { f.cleanup(); }
});

test('completed owned targets are only re-read and are never inserted a second time', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan), ledgerFile = path.join(f.root, 'ledger.json');
    await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    const writes = mock.writes.length;
    const again = await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(mock.writes.length, writes); assert.equal(again.status, 'MATERIALIZED');
    assert.equal(Object.values(again.sources).every(source => source.status === 'VERIFIED_EXISTING_READ_ONLY'), true);
  } finally { f.cleanup(); }
});

test('existing unowned or nonempty unfinished tables are refused without INSERT', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan), ledgerFile = path.join(f.root, 'ledger.json');
    for (const source of plan.sources) mock.tables.set(source.physicalTable, { ddl: source.createSql.replace(source.ownerMarker, 'foreign'), rows: [[1, 'foreign']] });
    const ledger = await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(mock.writes.length, 0); assert.equal(ledger.status, 'PARTIAL');
    assert.equal(Object.values(ledger.sources).every(source => source.reason === 'existing_native_table_not_owned_by_review'), true);
  } finally { f.cleanup(); }
});

test('foreign/baseline mounts, wrong project and missing ownership marker cannot authorize writes', () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan);
    const container = mock.adapters.inspect('owned-mysql'), volume = mock.adapters.inspectVolume(`${project}_mysql-data`);
    assertNativeOwnedRuntime(plan, container, volume, `${owner}:${project}`, 'mysql');
    for (const mutate of [c => { c.Mounts[0].Name = 'lucy-data'; }, c => { c.Config.Labels['com.docker.compose.project'] = 'other'; }, c => { c.Mounts.push({ Type: 'bind', Source: '/baseline', Destination: '/write', RW: true }); }]) {
      const changed = structuredClone(container); mutate(changed);
      assert.throws(() => assertNativeOwnedRuntime(plan, changed, volume, `${owner}:${project}`, 'mysql'), /native_/);
    }
    assert.throws(() => assertNativeOwnedRuntime(plan, container, volume, '', 'mysql'), /native_/);
  } finally { f.cleanup(); }
});

test('integer display-width canonicalization is recorded as a structure difference and never silently normalized', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan, { changeDisplayWidth: true });
    const ledger = await applyNativePlan({ plan, ledgerFile: path.join(f.root, 'ledger.json'), expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(ledger.sources['admin_vip-1/tj_app_vip_ac'].status, 'BLOCKED_STRUCTURE_DIFFERENCE');
    assert.equal(ledger.sources['tblu/qm_dau_weather_month'].status, 'BLOCKED_STRUCTURE_DIFFERENCE');
    assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT')).length, 1);
  } finally { f.cleanup(); }
});

test('lost INSERT response is recovered by full readback and never by duplicate retry', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan, { loseResponse: true }), ledgerFile = path.join(f.root, 'ledger.json');
    await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    const inserts = mock.writes.filter(sql => sql.startsWith('INSERT')).length;
    const recovered = await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(recovered.status, 'MATERIALIZED'); assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT')).length, inserts);
  } finally { f.cleanup(); }
});

test('an unknown empty INSERT outcome is blocked rather than retried', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan, { loseResponse: true, loseWithoutApplying: true }), ledgerFile = path.join(f.root, 'ledger.json');
    await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    const inserts = mock.writes.filter(sql => sql.startsWith('INSERT')).length;
    const result = await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(result.sources['admin_vip-1/tj_app_vip_ac'].reason, 'indeterminate_native_insert_not_retried');
    assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT')).length, inserts);
  } finally { f.cleanup(); }
});

test('rehashed hand-edited review plans, changed inputs and a wrong approved fingerprint are rejected', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan), ledgerFile = path.join(f.root, 'ledger.json');
    await assert.rejects(applyNativePlan({ plan, ledgerFile, expectedFingerprint: 'wrong', adapters: mock.adapters }), /fingerprint/);
    const changed = structuredClone(plan); changed.sources[0].createSql = 'DROP DATABASE `admin_vip`;';
    const { planFingerprint: ignored, ...unsigned } = changed;
    const stable = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
    changed.planFingerprint = sha(stable(unsigned));
    await assert.rejects(applyNativePlan({ plan: changed, ledgerFile, expectedFingerprint: changed.planFingerprint, adapters: mock.adapters }), /derived_from_bound_inputs/);
    fs.appendFileSync(f.options.manifestFile, '\n');
    await assert.rejects(applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters }), /input_changed/);
    assert.equal(mock.writes.length, 0);
  } finally { f.cleanup(); }
});

test('a lost CREATE response with the exact unpredictable owner marker is recovered by metadata before one insert', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan, { loseCreateResponse: true }), ledgerFile = path.join(f.root, 'ledger.json');
    await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    const recovered = await applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(recovered.status, 'MATERIALIZED');
    assert.equal(recovered.sources['admin_vip-1/tj_app_vip_ac'].creationRecoveredReadOnly, true);
    assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT')).length, 3);
  } finally { f.cleanup(); }
});

test('a caller inline password is rejected and cannot leak through generated route metadata', async () => {
  const f = fixture(); try {
    const bindings = JSON.parse(fs.readFileSync(f.options.bindingsFile));
    bindings.connections[0].password = 'never-persist-this-inline-secret'; write(f.options.bindingsFile, bindings);
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan);
    const ledger = await applyNativePlan({ plan, ledgerFile: path.join(f.root, 'ledger.json'), expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(ledger.sources['admin_vip-1/tj_app_vip_ac'].reason, 'native_connection_not_bound');
    assert.equal(JSON.stringify(ledger).includes('never-persist-this-inline-secret'), false);
  } finally { f.cleanup(); }
});

test('omitted NULL clauses stay pending at review and require real DESCRIBE evidence before INSERT', async () => {
  const f = fixture({ unknownAdminNullable: true }); try {
    const plan = makeNativeReviewPlan(f.options), source = plan.sources.find(source => source.connectionId === 'admin_vip-1');
    assert.deepEqual(source.sourceNullabilityNeedsRuntimeDescribe, ['note']);
    const mock = runtime(plan);
    const ledger = await applyNativePlan({ plan, ledgerFile: path.join(f.root, 'ledger.json'), expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(ledger.status, 'MATERIALIZED');
    assert.equal(ledger.sources['admin_vip-1/tj_app_vip_ac'].describe.columns, 2);
  } finally { f.cleanup(); }
  const unknown = fixture({ unknownAdminNullable: true }); try {
    const plan = makeNativeReviewPlan(unknown.options), mock = runtime(plan, { modifyDescribe: (rows, source) => {
      if (source.connectionId === 'admin_vip-1') delete rows[1].Null;
    } });
    const ledger = await applyNativePlan({ plan, ledgerFile: path.join(unknown.root, 'ledger.json'), expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(ledger.sources['admin_vip-1/tj_app_vip_ac'].reason, 'native_describe_identity_or_nullable_unknown');
    assert.equal(mock.writes.filter(sql => sql.startsWith('INSERT') && sql.includes('admin_vip')).length, 0);
  } finally { unknown.cleanup(); }
});

test('live bound MySQL8.4 allows only recorded display-width equivalence without changing raw contracts', async () => {
  const f = fixture(); try {
    const plan = makeNativeReviewPlan(f.options), mock = runtime(plan, { changeDisplayWidth: true, version: '8.4.13' });
    const ledger = await applyNativePlan({ plan, ledgerFile: path.join(f.root, 'ledger.json'), expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
    assert.equal(ledger.status, 'MATERIALIZED');
    const proof = ledger.sources['admin_vip-1/tj_app_vip_ac'];
    assert.equal(proof.structureComparison.typeMatchKind, 'CANONICAL_EQUIVALENT');
    assert.equal(proof.structureComparison.exactNativeType, false);
    assert.equal(proof.rawColumnTypes[0].type, 'int'); assert.equal(plan.sources[0].structure.columns[0].type, 'int(11)');
    assert.equal(proof.engineEvidence.version, '8.4.13');
  } finally { f.cleanup(); }
});

test('display-width equivalence never removes unsigned/zerofill, tinyint(1), decimal scale or varchar length', async () => {
  for (const scenario of [
    { integerType: 'int(11) zerofill', rewrite: sql => sql.replace('int(11) zerofill', 'int zerofill'), connection: 'admin_vip-1/tj_app_vip_ac' },
    { integerType: 'tinyint(1)', rewrite: sql => sql.replace('tinyint(1)', 'tinyint'), connection: 'admin_vip-1/tj_app_vip_ac' },
    { rewrite: sql => sql.replace('int(11) NOT NULL', 'int unsigned NOT NULL'), connection: 'admin_vip-1/tj_app_vip_ac' },
    { rewrite: sql => sql.replace('decimal(10,5)', 'decimal(10,4)'), connection: 'tblu/qm_dau_weather_month' },
    { rewrite: sql => sql.replace('varchar(20)', 'varchar(21)'), connection: 'admin_vip-1/tj_app_vip_ac' }
  ]) {
    const f = fixture({ integerType: scenario.integerType }); try {
      const plan = makeNativeReviewPlan(f.options), mock = runtime(plan, { version: '8.4.13', rewriteDdl: scenario.rewrite });
      const ledger = await applyNativePlan({ plan, ledgerFile: path.join(f.root, 'ledger.json'), expectedFingerprint: plan.planFingerprint, adapters: mock.adapters });
      assert.equal(ledger.sources[scenario.connection].status, 'BLOCKED_STRUCTURE_DIFFERENCE');
    } finally { f.cleanup(); }
  }
});

test('live and dangling ledger symlinks are refused before bound input reads or Docker adapters', async () => {
  for (const dangling of [false, true]) {
    const f = fixture(); try {
      const plan = makeNativeReviewPlan(f.options), ledgerFile = path.join(f.root, 'ledger-link.json');
      const target = path.join(f.root, 'unowned-ledger.json');
      if (!dangling) write(target, { owner: 'foreign' });
      fs.symlinkSync(target, ledgerFile);
      // If validation reads any bound file before the ledger guard this would
      // fail with ENOENT instead of the expected ownership-path rejection.
      fs.unlinkSync(plan.inputs[0].path);
      let calls = 0;
      await assert.rejects(applyNativePlan({ plan, ledgerFile, expectedFingerprint: plan.planFingerprint,
        adapters: { inspect: () => { calls++; throw new Error('Docker must not be read'); } } }),
      error => error.code === 'native_ledger_path_invalid');
      assert.equal(calls, 0); assert.equal(fs.lstatSync(ledgerFile).isSymbolicLink(), true);
      assert.equal(fs.readlinkSync(ledgerFile), target);
    } finally { f.cleanup(); }
  }
});
