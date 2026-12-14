#!/usr/bin/env node
// Explicit reviewed native fixture writes only. This tool never starts/stops Docker.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO } from './prepare.mjs';
import { validateComposeFile } from './materialize-plan.mjs';
import { validateManifest, validateLocalBindings, parseCreateTableStructure, compareSourceStructure, normalizePhysicalType } from './local-structure.mjs';
import { canonicalCell, compareRows } from './protocol.mjs';

const OWNER = 'hezhou-042-site-v2';
const NATIVES = new Set(['admin_vip-1/tj_app_vip_ac', 'tblu/qm_dau_weather_month', 'doris-main/dm_uid_info_i_d']);
const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const check = (condition, code) => { if (!condition) throw Object.assign(new Error(code), { code }); };
const identity = source => `${source.connectionId}/${source.sourceName}`;
const q = value => { check(/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value), 'invalid_identifier'); return `\`${value}\``; };
const tableName = source => source.physicalTable.split('.').map(q).join('.');
const literal = value => "'" + value.replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
const load = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
const liveEngineEvidence = new WeakMap();

async function readNativeEngine(client, binding) {
  if (binding.adapter !== 'mysql') return null;
  const statement = 'SELECT VERSION() AS version';
  const [rows] = await client.query({ sql: statement, timeout: 10000 });
  check(rows.length === 1 && typeof rows[0].version === 'string', 'mysql_engine_version_unproven');
  const evidence = Object.freeze({ adapter: 'mysql', version: rows[0].version, runtimeBindingFingerprint: binding.fingerprint,
    sqlSha256: sha(statement), capturedAt: new Date().toISOString(),
    reference: 'https://dev.mysql.com/doc/refman/8.4/en/numeric-type-attributes.html' });
  liveEngineEvidence.set(evidence, performance.now()); return evidence;
}

/** Default remains exact; only a live bound 8.4 server permits integer display-width equivalence. */
export function compareNativeRuntimeStructure(expected, actual, engineEvidence = null) {
  const rawComparison = compareSourceStructure(expected, actual);
  const equivalents = [];
  const allowed = engineEvidence && liveEngineEvidence.has(engineEvidence)
    && performance.now() - liveEngineEvidence.get(engineEvidence) <= 300000
    && engineEvidence.adapter === 'mysql' && /^8\.4\.\d+(?:[-+].*)?$/.test(engineEvidence.version);
  const adjusted = { ...actual, columns: actual.columns.map((column, index) => {
    const wanted = expected.columns[index]; if (!allowed || !wanted || column.name !== wanted.name) return column;
    const requested = normalizePhysicalType(wanted.type), observed = normalizePhysicalType(column.type);
    const match = /^(tinyint|smallint|mediumint|int|integer|bigint)\((\d+)\)( unsigned)?$/.exec(requested);
    if (!match || (match[1] === 'tinyint' && match[2] === '1') || observed !== match[1] + (match[3] ?? '')) return column;
    equivalents.push({ column: column.name, expectedRawType: wanted.type, observedRawType: column.type,
      rule: 'MYSQL_84_INTEGER_DISPLAY_WIDTH_ONLY', engineEvidence });
    return { ...column, type: wanted.type };
  }) };
  const comparison = equivalents.length ? compareSourceStructure(expected, adjusted) : rawComparison;
  return { ...comparison, exactNativeType: rawComparison.verdict === 'PASS', rawComparison,
    typeMatchKind: comparison.verdict !== 'PASS' ? 'DIFFERENT' : rawComparison.verdict === 'PASS' ? 'EXACT_NATIVE_TYPE' : 'CANONICAL_EQUIVALENT',
    typeEquivalences: equivalents };
}

function safeFile(root, relative) {
  check(typeof relative === 'string' && !path.isAbsolute(relative), 'asset_path_not_relative');
  const base = fs.realpathSync(root), filename = path.resolve(base, relative);
  check(filename.startsWith(base + path.sep), 'asset_path_escape');
  let cursor = base;
  for (const part of path.relative(base, filename).split(path.sep)) {
    cursor = path.join(cursor, part); check(!fs.lstatSync(cursor).isSymbolicLink(), 'asset_symlink');
  }
  check(fs.lstatSync(filename).isFile(), 'asset_not_file'); return filename;
}
function scanString(text, start) {
  const quote = text[start]; check(["'", '"', '`'].includes(quote), 'quoted_value_required');
  let value = '';
  for (let index = start + 1; index < text.length; index++) {
    const char = text[index];
    if (char === quote) {
      if (text[index + 1] === quote) { value += quote; index++; continue; }
      return { value, end: index + 1 };
    }
    if (char === '\\') {
      const next = text[++index]; check(next !== undefined, 'unterminated_escape');
      const escape = { n: '\n', r: '\r', t: '\t', '0': '\0', b: '\b', Z: '\x1a' };
      check(Object.hasOwn(escape, next) || ['\\', "'", '"', '`'].includes(next), 'unsupported_literal_escape');
      value += escape[next] ?? next;
    } else value += char;
  }
  throw Object.assign(new Error('unterminated_string'), { code: 'unterminated_string' });
}
// Masks literal/comment contents but keeps their byte positions for safe edits.
function visibleSql(text) {
  const out = text.split('');
  for (let index = 0; index < text.length; index++) {
    if (["'", '"', '`'].includes(text[index])) {
      const { end } = scanString(text, index);
      for (let i = index; i < end; i++) out[i] = ' ';
      index = end - 1;
    } else if (text.slice(index, index + 2) === '/*') {
      check(!/^\/\*(?:[Mm])?!/.test(text.slice(index)), 'executable_comment_not_allowed_in_native_input');
      const end = text.indexOf('*/', index + 2); check(end >= 0, 'unterminated_comment');
      for (let i = index; i < end + 2; i++) if (out[i] !== '\n') out[i] = ' ';
      index = end + 1;
    } else if (text[index] === '#' || (text.slice(index, index + 2) === '--' && /\s/.test(text[index + 2] ?? ''))) {
      const end = text.indexOf('\n', index);
      for (let i = index; i < (end < 0 ? text.length : end); i++) out[i] = ' ';
      index = end < 0 ? text.length : end;
    }
  }
  return out.join('');
}
function bodyBounds(ddl) {
  const header = /^\s*CREATE\s+TABLE\s+((?:`[^`]+`|[A-Za-z_$][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z_$][A-Za-z0-9_$]*))*)\s*\(/i.exec(ddl);
  check(header, 'single_create_table_required');
  const visible = visibleSql(ddl), start = header[0].length - 1;
  let depth = 0;
  for (let index = start; index < visible.length; index++) {
    if (visible[index] === '(') depth++;
    if (visible[index] === ')' && --depth === 0) return { start, end: index, header, visible };
  }
  throw Object.assign(new Error('unbalanced_create_columns'), { code: 'unbalanced_create_columns' });
}
function singleCreate(raw) {
  const masked = visibleSql(raw); const create = /\bCREATE\s+TABLE\b/i.exec(masked);
  check(create && !masked.slice(0, create.index).trim(), 'ddl_prefix_contains_other_sql');
  const ddl = raw.slice(create.index), visible = visibleSql(ddl);
  const semicolons = [...visible.matchAll(/;/g)];
  check(semicolons.length <= 1 && (!semicolons.length || !visible.slice(semicolons[0].index + 1).trim()), 'multiple_native_statements');
  bodyBounds(ddl); return ddl;
}
function nameList(text) {
  return text.split(',').map(part => { const name = part.trim().replace(/^`|`$/g, ''); q(name); return name; });
}

/** Exact chosen native DDL facts, including range definitions; no business uniqueness claim. */
export function inspectNativeDdl(ddl, source) {
  const { start, end, visible } = bodyBounds(ddl);
  const columnsOnly = ddl.slice(0, end + 1);
  const core = parseCreateTableStructure(columnsOnly, source);
  const keyMatch = /\b(PRIMARY|DUPLICATE|UNIQUE|AGGREGATE)\s+KEY\s*\(([^)]*)\)/i.exec(visible);
  const keyEnd = keyMatch ? keyMatch.index + keyMatch[0].length : null;
  const keyColumns = keyMatch ? nameList(ddl.slice(keyMatch.index, keyEnd).match(/\(([^)]*)\)/)[1]) : [];
  const engine = /\bENGINE\s*=\s*([A-Za-z0-9_]+)/i.exec(visible.slice(end + 1))?.[1] ?? null;
  const partition = /\bPARTITION\s+BY\s+(RANGE|LIST)\s*\(([^)]*)\)/i.exec(visible.slice(end + 1));
  let partitionKeys = [], nativePartitioning = null;
  if (partition) {
    check(partition[1].toUpperCase() === 'RANGE', 'only_reviewed_native_range_supported');
    const absolute = end + 1 + partition.index, keyClose = absolute + partition[0].length;
    partitionKeys = nameList(ddl.slice(absolute, keyClose).match(/\(([^)]*)\)/)[1]);
    let blockStart = keyClose; while (/\s/.test(ddl[blockStart] ?? '')) blockStart++;
    check(ddl[blockStart] === '(', 'native_range_definitions_missing');
    const boundary = /\bDISTRIBUTED\s+BY\b|\bPROPERTIES\s*\(/i.exec(visible.slice(blockStart + 1));
    check(boundary, 'native_range_definition_boundary_missing');
    let definitions = ddl.slice(blockStart + 1, blockStart + 1 + boundary.index).trimEnd();
    check(definitions.endsWith(')'), 'native_range_terminator_missing'); definitions = definitions.slice(0, -1);
    const names = [...visibleSql(definitions).matchAll(/\bPARTITION\s+([A-Za-z_][A-Za-z0-9_]*)\s+VALUES\b/gi)].map(match => match[1]);
    check(names.length > 0 && new Set(names).size === names.length, 'native_range_partition_inventory_invalid');
    nativePartitioning = { kind: 'RANGE', keys: partitionKeys, declaredPartitionCount: names.length,
      definitionsSha256: sha(definitions) };
  } else check(!/\bPARTITION(?:ED)?\s+BY\b/i.test(visible.slice(end + 1)), 'unrecognized_partition_scheme');
  const distribution = /\bDISTRIBUTED\s+BY\s+HASH\s*\(([^)]*)\)\s+BUCKETS\s+(\d+)/i.exec(visible.slice(end + 1));
  const distAbsolute = distribution ? end + 1 + distribution.index : null;
  const distributionColumns = distribution ? nameList(ddl.slice(distAbsolute, distAbsolute + distribution[0].length).match(/\(([^)]*)\)/)[1]) : [];
  return { ...core, partitionKeys, nativePartitioning, engine, keyModel: keyMatch?.[1].toUpperCase() ?? null,
    keyColumns, keyEnd, bodyEnd: end, headerLength: start,
    distribution: distribution ? { columns: distributionColumns, buckets: Number(distribution[2]) } : null };
}

function appendOwner(ddl, adapter, ownerMarker) {
  const bounds = bodyBounds(ddl), suffix = ddl.slice(bounds.end + 1), visible = visibleSql(suffix);
  const comments = [...visible.matchAll(/\bCOMMENT\b/gi)]; check(comments.length <= 1, 'multiple_table_comments');
  if (comments.length) {
    let start = bounds.end + 1 + comments[0].index + comments[0][0].length;
    while (/\s/.test(ddl[start] ?? '')) start++;
    if (ddl[start] === '=') { start++; while (/\s/.test(ddl[start] ?? '')) start++; }
    const previous = scanString(ddl, start);
    return ddl.slice(0, start) + literal(previous.value + '\n' + ownerMarker) + ddl.slice(previous.end);
  }
  if (adapter === 'mysql') return ddl.trimEnd().replace(/;?$/, ` COMMENT=${literal(ownerMarker)};`);
  const keyMatch = /\bDUPLICATE\s+KEY\s*\([^)]*\)/i.exec(visibleSql(ddl)); check(keyMatch, 'doris_duplicate_key_required');
  const end = keyMatch.index + keyMatch[0].length;
  return ddl.slice(0, end) + `\nCOMMENT ${literal(ownerMarker)}\n` + ddl.slice(end);
}
function topologyDdl(ddl, adapter) {
  if (adapter !== 'doris') return { ddl, changes: [] };
  const changes = [];
  for (const prefix of ['', 'dynamic_partition.']) {
    const escaped = prefix.replace('.', '\\.');
    const allocation = new RegExp(`"${escaped}replication_allocation"\\s*=\\s*"([^"]*)"`, 'g');
    const number = new RegExp(`"${escaped}replication_num"\\s*=\\s*"([^"]*)"`, 'g');
    const allocations = [...ddl.matchAll(allocation)], numbers = [...ddl.matchAll(number)];
    check(allocations.length + numbers.length <= 1, 'replication_properties_ambiguous');
    if (allocations.length) {
      changes.push({ property: prefix + 'replication_allocation', source: allocations[0][1], localProperty: prefix + 'replication_num', local: '1', scope: 'Explicit one-BE local topology only' });
      ddl = ddl.replace(allocation, `"${prefix}replication_num" = "1"`);
    } else if (numbers.length && numbers[0][1] !== '1') {
      changes.push({ property: prefix + 'replication_num', source: numbers[0][1], local: '1', scope: 'Explicit one-BE local topology only' });
      ddl = ddl.replace(number, `"${prefix}replication_num" = "1"`);
    }
  }
  return { ddl, changes };
}

/** Parses generated INSERT literals only; this SQL is never executed verbatim. */
export function parseGeneratedInsert(sql, source) {
  const header = /^\s*INSERT\s+INTO\s+((?:`[^`]+`\.)?`[^`]+`)\s*\(([^)]*)\)\s+VALUES\s*/i.exec(sql);
  check(header, 'generated_insert_header_invalid');
  check(header[1].replace(/`/g, '') === source.physicalTable, 'generated_insert_target_mismatch');
  const columns = nameList(header[2]); check(canonical(columns) === canonical(source.columns.map(column => column.name)), 'generated_insert_columns_mismatch');
  const rows = []; let index = header[0].length;
  const space = () => { while (/\s/.test(sql[index] ?? '') && index < sql.length) index++; };
  while (index < sql.length) {
    space(); check(sql[index++] === '(', 'generated_row_start_invalid'); const row = [];
    while (true) {
      space();
      if (sql[index] === "'") { const item = scanString(sql, index); row.push(item.value); index = item.end; }
      else {
        const token = /^(NULL|TRUE|FALSE|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?=\s*[,\)])/i.exec(sql.slice(index));
        check(token, 'generated_literal_not_supported'); index += token[0].length;
        row.push(/^NULL$/i.test(token[0]) ? null : /^TRUE$/i.test(token[0]) ? true : /^FALSE$/i.test(token[0]) ? false : token[0]);
      }
      space(); const separator = sql[index++];
      if (separator === ')') break; check(separator === ',', 'generated_literal_separator_invalid');
    }
    check(row.length === columns.length, 'generated_row_width_invalid'); rows.push(row);
    check(rows.length <= 1000, 'native_row_budget_exceeded'); space();
    if (sql[index] === ',') { index++; continue; }
    if (sql[index] === ';') index++;
    check(!sql.slice(index).trim(), 'generated_insert_extra_statement'); break;
  }
  check(rows.length > 0, 'generated_insert_empty'); return { columns, rows };
}

export function makeNativeReviewPlan({ assetsDir, fixturePlan, manifestFile, supplementFile, dorisDdlFile,
  bindingsFile, project, composeFile, repositoryRoot = REPO }) {
  check(/^lucy-h42-[a-z0-9-]+$/.test(project), 'owned_project_required');
  composeFile = validateComposeFile(composeFile, repositoryRoot);
  const assetRoot = fs.realpathSync(assetsDir); check(!fs.lstatSync(assetsDir).isSymbolicLink(), 'asset_root_symlink');
  const manifestBytes = fs.readFileSync(manifestFile), { manifest, manifestSha256 } = validateManifest(manifestBytes);
  const dataPlanBytes = fs.readFileSync(fixturePlan), dataPlan = JSON.parse(dataPlanBytes);
  const assetsFile = safeFile(assetRoot, 'assets.json'), assetsBytes = fs.readFileSync(assetsFile), assets = JSON.parse(assetsBytes);
  const marker = load(safeFile(assetRoot, '.hezhou-042-fixture-owner.json'));
  check(marker.owner === 'hezhou-042-synthetic-v2' && assets.owner === marker.owner
    && marker.planSha256 === sha(dataPlanBytes) && assets.planSha256 === marker.planSha256
    && assets.generatorSha256 === marker.generatorSha256 && assets.customerRowsUsed === 0, 'asset_owner_or_plan_mismatch');
  const supplementBytes = fs.readFileSync(supplementFile), supplement = JSON.parse(supplementBytes);
  const bindingsBytes = fs.readFileSync(bindingsFile), bindings = JSON.parse(bindingsBytes);
  check(bindings.schemaVersion === 1 && bindings.project === project && Array.isArray(bindings.connections), 'binding_project_mismatch');
  const inputs = [fixturePlan, manifestFile, supplementFile, bindingsFile, assetsFile,
    safeFile(assetRoot, '.hezhou-042-fixture-owner.json'), path.join(repositoryRoot, composeFile)]
    .map(filename => ({ path: fs.realpathSync(filename), sha256: sha(fs.readFileSync(filename)) }));
  const sources = [];
  for (const key of NATIVES) {
    const expected = manifest.sources.find(source => identity(source) === key);
    const asset = assets.sources.find(source => identity(source) === key);
    const dataSource = dataPlan.sources?.find(source => identity(source) === key);
    const evidence = supplement.sources?.filter(source => identity(source) === key);
    check(expected?.status === 'verified' && asset && dataSource && evidence?.length === 1
      && canonical(asset.structure) === canonical(dataSource), 'native_contract_or_asset_missing');
    const record = evidence[0];
    check(record.status === 'verified' && record.ddlSha256 === expected.ddlSha256
      && record.evidenceScope === expected.evidenceScope && canonical(record.columns) === canonical(expected.columns)
      && canonical(record.partitionKeys) === canonical(expected.partitionKeys), 'native_evidence_mismatch');
    const stripCorrection = source => Object.fromEntries(Object.entries(source).filter(([name]) => !['partitionKeys', 'partitionScheme', 'partitionMetadata',
      'dynamicPartitionProperties', 'supplementalReceiptSha256'].includes(name)));
    let metadataCorrection = null;
    if (canonical(asset.structure) !== canonical(expected)) {
      check(key === 'doris-main/dm_uid_info_i_d' && canonical(stripCorrection(asset.structure)) === canonical(stripCorrection(expected))
        && canonical(asset.structure.partitionKeys) === '[]' && canonical(expected.partitionKeys) === '["dt"]'
        && record.nativePartitioning?.kind === 'RANGE' && expected.partitionScheme === 'RANGE'
        && canonical(expected.partitionMetadata) === canonical(record.nativePartitioning)
        && canonical(expected.dynamicPartitionProperties) === canonical(record.dynamicPartitionProperties)
        && expected.supplementalReceiptSha256 === sha(supplementBytes), 'unreviewed_native_structure_change');
      metadataCorrection = { kind: 'NATIVE_RANGE_METADATA_CORRECTION_ONLY', priorPartitionKeys: [], currentPartitionKeys: ['dt'],
        sourceDdlSha256Unchanged: expected.ddlSha256, supplementalReceiptSha256: sha(supplementBytes), dataPlanAndAssetBytesUnchanged: true };
    }
    const adapter = expected.connectionId === 'doris-main' ? 'doris' : 'mysql';
    const ddlFile = adapter === 'doris' ? dorisDdlFile : record.sourceFile;
    check(typeof ddlFile === 'string' && fs.lstatSync(ddlFile).isFile() && !fs.lstatSync(ddlFile).isSymbolicLink(), 'native_ddl_file_missing');
    const fileBytes = fs.readFileSync(ddlFile);
    check(sha(fileBytes) === (adapter === 'doris' ? record.privateRawDdlSha256 : record.sourceFileSha256), 'native_ddl_origin_file_changed');
    const raw = adapter === 'doris' ? JSON.parse(fileBytes).ddl : fileBytes.toString('utf8');
    const originalDdl = singleCreate(raw);
    check(sha(originalDdl) === expected.ddlSha256, 'native_ddl_hash_mismatch');
    const facts = inspectNativeDdl(originalDdl, expected);
    const staticComparison = compareSourceStructure(expected, facts);
    check(staticComparison.reasons.every(reason => reason === 'observed_nullability_unknown')
      && (facts.keyModel ?? null) === (expected.sourceKeyModel ?? null)
      && canonical(facts.keyColumns) === canonical(expected.sourceKeyColumns ?? [])
      && facts.engine?.toLowerCase() === expected.sourceEngine?.toLowerCase(), 'native_ddl_physical_or_key_mismatch');
    if (adapter === 'doris') {
      check(facts.keyModel === 'DUPLICATE' && facts.distribution?.buckets === Number(record.distribution?.buckets)
        && canonical(facts.distribution?.columns) === canonical(['uid'])
        && facts.nativePartitioning?.definitionsSha256 === record.nativePartitioning?.definitionsSha256
        && facts.nativePartitioning?.declaredPartitionCount === record.nativePartitioning?.declaredPartitionCount,
      'doris_partition_or_distribution_mismatch');
    }
    check(asset.files.length === 1 && asset.files[0].path === `${key}/synthetic-insert.sql`
      && asset.syntheticRows > 0 && asset.syntheticRows <= 1000, 'native_asset_inventory_invalid');
    const file = asset.files[0], insertPath = safeFile(assetRoot, file.path), insertBytes = fs.readFileSync(insertPath);
    check(sha(insertBytes) === file.sha256 && insertBytes.length === file.bytes && file.rows === asset.syntheticRows,
      'native_insert_bytes_changed');
    const oracle = parseGeneratedInsert(insertBytes.toString('utf8'), expected);
    check(oracle.rows.length === asset.syntheticRows, 'native_insert_count_mismatch');
    if (facts.keyModel === 'PRIMARY') {
      const seen = new Set();
      for (const row of oracle.rows) {
        const tuple = facts.keyColumns.map(name => { const index = oracle.columns.indexOf(name);
          check(row[index] !== null, 'primary_key_null_in_asset'); return canonicalCell(row[index], expected.columns[index].type); });
        const encoded = canonical(tuple); check(!seen.has(encoded), 'primary_key_duplicate_in_asset'); seen.add(encoded);
      }
    }
    inputs.push({ path: fs.realpathSync(ddlFile), sha256: sha(fileBytes) }, { path: insertPath, sha256: sha(insertBytes) });
    const qualified = originalDdl.replace(/^\s*CREATE\s+TABLE\s+(?:`[^`]+`|[A-Za-z_$][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z_$][A-Za-z0-9_$]*))*(?=\s*\()/i,
      `CREATE TABLE ${tableName(expected)}`);
    const topology = topologyDdl(qualified, adapter);
    sources.push({ connectionId: expected.connectionId, sourceName: expected.sourceName, physicalTable: expected.physicalTable,
      originalDefaultDatabase: expected.originalDefaultDatabase, adapter, structure: expected, evidenceScope: expected.evidenceScope,
      currentCustomerVerified: record.currentSourceVerified === true, sourceDdlSha256: expected.ddlSha256,
      sourceDdlFileSha256: sha(fileBytes), originalTableCommentPreserved: true,
      sourceNullabilityNeedsRuntimeDescribe: facts.columns.filter(column => column.nullable === null).map(column => column.name),
      nativePartitioning: facts.nativePartitioning, distribution: facts.distribution,
      metadataCorrection, topologyAdaptations: topology.changes, createWithoutOwner: topology.ddl,
      insertFile: insertPath, insertSha256: file.sha256, rowsExpected: asset.syntheticRows,
      keyModel: facts.keyModel, keyColumns: facts.keyColumns });
  }
  const composeSha256 = sha(fs.readFileSync(path.join(repositoryRoot, composeFile)));
  const materializationId = sha(canonical({ project, composeSha256, manifestSha256,
    sources: sources.map(source => ({ key: identity(source), ddl: sha(source.createWithoutOwner), insert: source.insertSha256,
      defaultDatabase: source.originalDefaultDatabase })) }));
  for (const source of sources) {
    source.ownerMarker = `lucy.fixture.owner=${OWNER};project=${project};native=${materializationId};source=${identity(source)}`;
    source.createSql = appendOwner(source.createWithoutOwner, source.adapter, source.ownerMarker);
    source.createSha256 = sha(source.createSql); delete source.createWithoutOwner;
    const actual = inspectNativeDdl(source.createSql, source.structure);
    check(canonical(actual.nativePartitioning) === canonical(source.nativePartitioning), 'owner_or_topology_changed_native_partitions');
  }
  const plan = { schemaVersion: 1, owner: OWNER, kind: 'REVIEWED_NATIVE_SYNTHETIC_MATERIALIZATION', project, composeFile,
    composeSha256, manifestFile: fs.realpathSync(manifestFile), manifestSha256, bindingsFile: fs.realpathSync(bindingsFile),
    materializationId, inputs, sources, codeFingerprints: ['materialize-native.mjs', 'local-structure.mjs', 'protocol.mjs']
      .map(name => ({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), name), sha256: sha(fs.readFileSync(new URL(name, import.meta.url))) })),
    customerRowsUsed: 0, runtimeUat: 'NOT RUN', fixedReadQualification: 'NOT_VERIFIED',
    reviewOptions: { assetsDir: assetRoot, fixturePlan: fs.realpathSync(fixturePlan), manifestFile: fs.realpathSync(manifestFile),
      supplementFile: fs.realpathSync(supplementFile), dorisDdlFile: fs.realpathSync(dorisDdlFile),
      bindingsFile: fs.realpathSync(bindingsFile), project, composeFile, repositoryRoot: fs.realpathSync(repositoryRoot) },
    policy: 'Initial existing/unowned or nonempty unfinished targets are refused. Completed owned targets are only re-read; never inserted again. Type matching is exact by default; a live bound MySQL8.4 version permits recorded integer display-width equivalence while retaining raw types.' };
  plan.planFingerprint = sha(canonical(plan)); return plan;
}

function command(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
  check(result.status === 0 && !result.error, 'local_docker_read_failed'); return result.stdout;
}
function defaultAdapters(plan) {
  const inspect = name => JSON.parse(command(['inspect', '--type', 'container', name]))[0];
  return { inspect, inspectVolume: name => JSON.parse(command(['volume', 'inspect', name]))[0],
    inspectService: service => { const id = command(['compose', '-p', plan.project, '-f', plan.composeFile, 'ps', '-q', service]).trim();
      check(/^[a-f0-9]{12,64}$/.test(id), 'owned_service_not_unique'); return inspect(id); },
    marker: (service, filename) => command(['compose', '-p', plan.project, '-f', plan.composeFile, 'exec', '-T', service, 'cat', filename]),
    connect: config => createRequire(path.join(REPO, 'webui/package.json'))('mysql2/promise').createConnection(config) };
}
export function assertNativeOwnedRuntime(plan, container, volume, marker, service) {
  const storage = { mysql: ['mysql-data', '/var/lib/mysql'], fe: ['fe-meta', '/opt/apache-doris/fe/doris-meta'],
    be: ['be-data', '/opt/apache-doris/be/storage'] }[service];
  check(storage && container.State?.Running && container.Config?.Labels?.['com.docker.compose.project'] === plan.project
    && container.Config.Labels['com.docker.compose.service'] === service
    && container.Config.Labels['io.lucy.fixture.owner'] === OWNER, 'native_runtime_not_owned');
  const expected = `${plan.project}_${storage[0]}`;
  const mounted = container.Mounts?.find(mount => mount.Destination === storage[1]);
  check(mounted?.Type === 'volume' && mounted.Name === expected && mounted.RW === true
    && volume?.Name === expected && volume.Labels?.['com.docker.compose.project'] === plan.project
    && volume.Labels['io.lucy.fixture.owner'] === OWNER && marker === `${OWNER}:${plan.project}`,
  'native_storage_or_marker_not_owned');
  check(!(container.Mounts ?? []).some(mount => mount.RW && (mount.Type !== 'volume' || mount.Name !== expected)),
    'native_unexpected_writable_mount');
}
function writeLedger(filename, ledger) {
  const entry = fs.lstatSync(filename, { throwIfNoEntry: false });
  check(!entry || (entry.isFile() && !entry.isSymbolicLink()), 'ledger_symlink_or_nonfile');
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = filename + '.' + randomBytes(6).toString('hex') + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(ledger, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); fs.renameSync(temporary, filename);
}
function validatePlan(plan) {
  const { planFingerprint, ...unsigned } = plan;
  check(plan.owner === OWNER && plan.kind === 'REVIEWED_NATIVE_SYNTHETIC_MATERIALIZATION'
    && planFingerprint === sha(canonical(unsigned)) && NATIVES.size === plan.sources.length
    && plan.sources.every(source => NATIVES.has(identity(source))) && new Set(plan.sources.map(identity)).size === NATIVES.size,
  'native_review_fingerprint_invalid');
  for (const input of [...plan.inputs, ...plan.codeFingerprints])
    check(!fs.lstatSync(input.path).isSymbolicLink() && sha(fs.readFileSync(input.path)) === input.sha256, 'native_review_input_changed');
  check(makeNativeReviewPlan(plan.reviewOptions).planFingerprint === plan.planFingerprint, 'native_review_not_derived_from_bound_inputs');
}
async function showCreate(client, source) {
  try {
    const [rows] = await client.query({ sql: `SHOW CREATE TABLE ${tableName(source)}`, timeout: 10000 });
    check(rows.length === 1, 'show_create_invalid');
    const value = Object.entries(rows[0]).find(([name]) => /create\s+table/i.test(name))?.[1];
    check(typeof value === 'string', 'show_create_invalid'); return value;
  } catch (error) {
    if ([1049, 1146].includes(error.errno) || ['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(error.code)) return null;
    throw error;
  }
}
async function readRows(client, source) {
  const columns = source.structure.columns.map(column => column.name);
  const [rows] = await client.query({ sql: `SELECT ${columns.map(q).join(',')} FROM ${tableName(source)} LIMIT ${source.rowsExpected + 1}`, timeout: 10000 });
  check(Array.isArray(rows) && rows.length <= source.rowsExpected + 1, 'bounded_native_read_invalid');
  return rows.map(row => columns.map(name => row[name]));
}
async function describeNullability(client, source, actual) {
  const [rows] = await client.query({ sql: `DESCRIBE ${tableName(source)}`, timeout: 10000 });
  check(Array.isArray(rows) && rows.length === actual.columns.length, 'native_describe_column_count_changed');
  actual.columns = actual.columns.map((column, index) => {
    const row = Object.fromEntries(Object.entries(rows[index]).map(([name, value]) => [name.toLowerCase(), value]));
    check(row.field === column.name && typeof row.null === 'string' && ['YES','NO'].includes(row.null.toUpperCase()), 'native_describe_identity_or_nullable_unknown');
    const nullable = row.null.toUpperCase() === 'YES';
    check(column.nullable === null || column.nullable === nullable, 'native_ddl_describe_nullable_conflict');
    return { ...column, nullable, nullableEvidence: 'SHOW_CREATE+DESCRIBE' };
  });
  return { metadataSha256: sha(canonical(rows)), columns: rows.length };
}
function verifyRows(source, rows) {
  const oracle = parseGeneratedInsert(fs.readFileSync(source.insertFile, 'utf8'), source.structure);
  const types = Object.fromEntries(source.structure.columns.map(column => [column.name, column.type]));
  const comparison = compareRows(rows, oracle.columns, oracle.rows, oracle.columns, types, true);
  return { ...comparison, rowsSha256: sha(canonical(rows)), oracleRowsSha256: sha(canonical(oracle.rows)) };
}

export async function applyNativePlan({ plan, ledgerFile, expectedFingerprint, adapters = defaultAdapters(plan) }) {
  const entry = fs.lstatSync(ledgerFile, { throwIfNoEntry: false });
  check(!entry || (entry.isFile() && !entry.isSymbolicLink()), 'native_ledger_path_invalid');
  validatePlan(plan); check(expectedFingerprint === plan.planFingerprint, 'explicit_review_fingerprint_required');
  const manifestBytes = fs.readFileSync(plan.manifestFile), bindings = load(plan.bindingsFile);
  const runtime = await validateLocalBindings({ manifestBytes, bindings, project: plan.project, inspect: adapters.inspect });
  const ledger = entry ? load(ledgerFile) : { schemaVersion: 1, owner: OWNER, project: plan.project,
    materializationId: plan.materializationId, planFingerprint: plan.planFingerprint, sources: {}, runtimeUat: 'NOT RUN', fixedReadQualification: 'NOT_VERIFIED' };
  check(ledger.owner === OWNER && ledger.project === plan.project && ledger.materializationId === plan.materializationId, 'native_ledger_not_owned');
  ledger.runtimeBindingsBefore = runtime.runtimeBindings;
  if (ledger.planFingerprint !== plan.planFingerprint) {
    ledger.priorPlanFingerprints = [...(ledger.priorPlanFingerprints ?? []), ledger.planFingerprint]; ledger.planFingerprint = plan.planFingerprint;
  }
  for (const source of plan.sources) {
    const key = identity(source), previous = ledger.sources[key]; let client;
    try {
      const route = bindings.connections.find(binding => binding.connectionId === source.connectionId);
      const binding = runtime.runtimeBindings.find(binding => binding.connectionId === source.connectionId);
      check(route && binding, 'native_connection_not_bound');
      const current = await validateLocalBindings({ manifestBytes, bindings, project: plan.project, inspect: adapters.inspect });
      check(current.runtimeBindings.find(item => item.connectionId === source.connectionId)?.fingerprint === binding.fingerprint, 'native_runtime_changed_before_write');
      const service = source.adapter === 'doris' ? 'fe' : 'mysql';
      for (const checkService of source.adapter === 'doris' ? ['fe', 'be'] : ['mysql']) {
        const container = checkService === service ? await adapters.inspect(route.container) : await adapters.inspectService(checkService);
        const storage = { mysql: ['mysql-data', '/var/lib/mysql'], fe: ['fe-meta', '/opt/apache-doris/fe/doris-meta'], be: ['be-data', '/opt/apache-doris/be/storage'] }[checkService];
        assertNativeOwnedRuntime(plan, container, await adapters.inspectVolume(`${plan.project}_${storage[0]}`),
          await adapters.marker(checkService, storage[1] + '/.lucy-h42-owner'), checkService);
      }
      let password = '';
      if (source.adapter === 'mysql') {
        check(route.passwordFile && !fs.lstatSync(route.passwordFile).isSymbolicLink()
          && (fs.statSync(route.passwordFile).mode & 0o777) === 0o600, 'private_native_password_file_required');
        password = fs.readFileSync(route.passwordFile, 'utf8'); check(/^[a-f0-9]{48}$/.test(password), 'generated_native_password_bytes_required');
      }
      client = await adapters.connect({ host: binding.host, port: binding.port, user: route.user, password,
        connectTimeout: 10000, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: false, dateStrings: true, multipleStatements: false });
      if (source.adapter === 'doris') await client.query({ sql: 'SWITCH `internal`', timeout: 10000 });
      const engineEvidence = await readNativeEngine(client, binding);
      let ddl = await showCreate(client, source);
      if (ddl) {
        check(ddl.includes(source.ownerMarker) && previous?.createSha256 === source.createSha256
          && (previous.creationConfirmed === true || previous.createState === 'IN_FLIGHT'), 'existing_native_table_not_owned_by_review');
        if (!previous.creationConfirmed) {
          previous.creationConfirmed = true; previous.createState = 'RECOVERED_BY_OWNER_READBACK';
          previous.creationRecoveredReadOnly = true; writeLedger(ledgerFile, ledger);
        }
      }
      if (!ddl) {
        check(!previous || previous.insertState == null, 'prior_native_write_requires_recovery');
        const databases = [...new Set([source.originalDefaultDatabase, source.physicalTable.split('.')[0]])];
        for (const database of databases) await client.query({ sql: `CREATE DATABASE IF NOT EXISTS ${q(database)}`, timeout: 10000 });
        ledger.sources[key] = { createState: 'IN_FLIGHT', createSha256: source.createSha256, rowsExpected: source.rowsExpected,
          evidenceScope: source.evidenceScope, currentCustomerVerified: source.currentCustomerVerified, runtimeBindingFingerprint: binding.fingerprint };
        writeLedger(ledgerFile, ledger);
        await client.query({ sql: source.createSql, timeout: 30000 });
        ledger.sources[key].creationConfirmed = true; ledger.sources[key].createState = 'DONE'; writeLedger(ledgerFile, ledger);
        ddl = await showCreate(client, source); check(ddl && ddl.includes(source.ownerMarker), 'native_owner_comment_readback_failed');
      }
      const record = ledger.sources[key];
      record.engineEvidence = engineEvidence;
      const actual = inspectNativeDdl(ddl, source.structure);
      record.describe = await describeNullability(client, source, actual);
      const structural = compareNativeRuntimeStructure(source.structure, actual, engineEvidence);
      record.rawColumnTypes = actual.columns.map(column => ({ name: column.name, type: column.type }));
      check((actual.keyModel ?? null) === (source.keyModel ?? null) && canonical(actual.keyColumns) === canonical(source.keyColumns), 'native_key_model_changed');
      check(actual.engine?.toLowerCase() === source.structure.sourceEngine?.toLowerCase(), 'native_engine_changed');
      record.showCreateSha256 = sha(ddl); record.structureComparison = structural;
      record.actualNativePartitioning = actual.nativePartitioning;
      record.sourceNativePartitioning = source.nativePartitioning;
      record.actualDistribution = actual.distribution;
      record.lastObservedAt = new Date().toISOString();
      if (canonical(actual.nativePartitioning) !== canonical(source.nativePartitioning)
        || canonical(actual.distribution) !== canonical(source.distribution)) {
        record.status = 'BLOCKED_NATIVE_PARTITION_OR_DISTRIBUTION_DIFFERENCE'; writeLedger(ledgerFile, ledger); continue;
      }
      if (structural.verdict !== 'PASS') { record.status = 'BLOCKED_STRUCTURE_DIFFERENCE'; writeLedger(ledgerFile, ledger); continue; }
      let rows = await readRows(client, source);
      if (rows.length) {
        check(record.insertState && record.creationConfirmed, 'nonempty_unfinished_native_target');
        const compared = verifyRows(source, rows); check(compared.verdict === 'PASS', 'existing_native_rows_differ');
        record.status = 'VERIFIED_EXISTING_READ_ONLY'; record.multiset = compared; record.insertState = 'DONE'; writeLedger(ledgerFile, ledger); continue;
      }
      check(!record.insertState, 'indeterminate_native_insert_not_retried');
      record.insertState = 'IN_FLIGHT'; record.insertSha256 = source.insertSha256; writeLedger(ledgerFile, ledger);
      const oracle = parseGeneratedInsert(fs.readFileSync(source.insertFile, 'utf8'), source.structure);
      const sql = `INSERT INTO ${tableName(source)} (${oracle.columns.map(q).join(',')}) VALUES `
        + oracle.rows.map(() => '(' + oracle.columns.map(() => '?').join(',') + ')').join(',');
      try { await client.query({ sql, timeout: 10000 }, oracle.rows.flat()); }
      catch (error) { record.insertState = 'UNKNOWN'; throw error; }
      record.insertState = 'DONE'; rows = await readRows(client, source);
      record.multiset = verifyRows(source, rows); check(record.multiset.verdict === 'PASS', 'native_multiset_readback_failed');
      record.status = 'VERIFIED'; record.verifiedAt = new Date().toISOString(); writeLedger(ledgerFile, ledger);
    } catch (error) {
      ledger.sources[key] ??= { rowsExpected: source.rowsExpected };
      ledger.sources[key].status = 'BLOCKED'; ledger.sources[key].reason = /^[a-z_]+$/.test(error.code ?? '') ? error.code : 'native_local_operation_failed';
      writeLedger(ledgerFile, ledger);
    } finally { if (client) try { await client.end(); } catch { /* no unbounded second write or secret error echo */ } }
  }
  const after = await validateLocalBindings({ manifestBytes, bindings, project: plan.project, inspect: adapters.inspect });
  ledger.runtimeBindingsAfter = after.runtimeBindings;
  for (const source of plan.sources) {
    const before = runtime.runtimeBindings.find(binding => binding.connectionId === source.connectionId);
    const current = after.runtimeBindings.find(binding => binding.connectionId === source.connectionId);
    if (before?.fingerprint !== current?.fingerprint) Object.assign(ledger.sources[identity(source)], { status: 'BLOCKED', reason: 'native_runtime_changed' });
  }
  ledger.status = plan.sources.every(source => ledger.sources[identity(source)]?.status.startsWith('VERIFIED')) ? 'MATERIALIZED' : 'PARTIAL';
  ledger.routeBindings = { schemaVersion: 1, project: plan.project, qualification: 'Routing only; consult per-source materialization status',
    qualifiedSources: plan.sources.filter(source => ledger.sources[identity(source)].status.startsWith('VERIFIED')).map(identity),
    connections: bindings.connections.filter(route => NATIVES.has(`${route.connectionId}/${plan.sources.find(source => source.connectionId === route.connectionId)?.sourceName}`))
      .map(route => Object.fromEntries(Object.entries(route).filter(([name]) => ['connectionId','container','host','port','internalPort','adapter','database','user','passwordFile','service'].includes(name)))) };
  writeLedger(ledgerFile, ledger); return ledger;
}

async function main() {
  const args = process.argv.slice(2), opts = {};
  for (let index = 0; index < args.length; index += 2) { check(args[index + 1] && !Object.hasOwn(opts, args[index]), 'invalid_arguments'); opts[args[index]] = args[index + 1]; }
  if (opts['--mode'] === 'review') {
    for (const name of ['--assets', '--fixture-plan', '--manifest', '--supplement', '--doris-ddl', '--bindings', '--project', '--compose-file', '--out']) check(opts[name], 'missing_review_argument');
    check(!fs.lstatSync(opts['--out'], { throwIfNoEntry: false }), 'refuse_existing_review');
    const plan = makeNativeReviewPlan({ assetsDir: opts['--assets'], fixturePlan: opts['--fixture-plan'], manifestFile: opts['--manifest'],
      supplementFile: opts['--supplement'], dorisDdlFile: opts['--doris-ddl'], bindingsFile: opts['--bindings'], project: opts['--project'], composeFile: opts['--compose-file'] });
    fs.writeFileSync(opts['--out'], JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ mode: 'REVIEW_ONLY', sources: plan.sources.length, planFingerprint: plan.planFingerprint, runtimeModified: false }));
  } else {
    check(opts['--mode'] === 'apply' && opts['--review'] && opts['--ledger'] && opts['--fingerprint'], 'explicit_apply_arguments_required');
    const ledger = await applyNativePlan({ plan: load(opts['--review']), ledgerFile: opts['--ledger'], expectedFingerprint: opts['--fingerprint'] });
    console.log(JSON.stringify({ mode: 'APPLY', status: ledger.status, sources: Object.fromEntries(Object.entries(ledger.sources).map(([key, source]) => [key, source.status])), runtimeUat: 'NOT RUN' }));
    process.exitCode = ledger.status === 'MATERIALIZED' ? 0 : 2;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.code ?? 'native_materialization_failed'); process.exitCode = 1; });
