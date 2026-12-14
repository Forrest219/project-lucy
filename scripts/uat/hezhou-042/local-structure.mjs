#!/usr/bin/env node
// Read-only local metadata collection. No lifecycle, data-row, DDL or DML operations.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO } from './prepare.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const connectionName = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
// A JSON observation is not a fresh Docker inspection. Only the validated
// production adapter path can mint this in-process context; tests use the same
// validation with injected read adapters, never a skip-validation callback.
const bindingContexts = new WeakMap();
const liveEngineEvidence = new WeakMap();
const catalogs = { 'hive-1': 'hive', 'hive-jd': 'hive_jd', 'doris-main': 'internal' };
const frozen = JSON.parse(fs.readFileSync(path.join(REPO,
  'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json'), 'utf8'))
  .importReceipt.selectedSources;
const frozenSources = new Map(frozen.map(s => [`${s.connection}/${s.name}`, `${s.schema}.${s.name}`]));
const frozenDefaults = new Map(JSON.parse(fs.readFileSync(path.join(REPO,
  'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/site-diagnostics/safe-paths-and-runtime-hashes-initial.json'), 'utf8'))
  .connections.map(connection => [connection.id, connection.database]));
for (const source of frozen) if (!frozenDefaults.has(source.connection)) frozenDefaults.set(source.connection, source.schema);
const failure = code => Object.assign(new Error(code), { code });
const check = (condition, code) => { if (!condition) throw failure(code); };
const key = source => `${source.connectionId}/${source.sourceName}`;
const timestamp = value => Number.isFinite(Date.parse(value));
function freezeData(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freezeData(nested);
    Object.freeze(value);
  }
  return value;
}
const quote = name => { check(identifier.test(name), 'invalid_identifier'); return `\`${name}\``; };
const tableSql = source => source.qualifiedPhysicalTable.split('.').map(quote).join('.');

/** Deliberately does not equate string/varchar, float/double, date/timestamp or decimal shapes. */
export function normalizePhysicalType(value) {
  check(typeof value === 'string' && value.length > 0 && value.length <= 2048, 'unknown_physical_type');
  check(/^[A-Za-z][A-Za-z0-9_(),<> :]*$/.test(value.trim()), 'unsupported_physical_type');
  return value.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),<>:])\s*/g, '$1');
}

/** The bytes, rather than a caller-supplied verified flag, define the expected contract. */
export function validateManifest(manifestBytes) {
  const bytes = Buffer.isBuffer(manifestBytes) ? manifestBytes : Buffer.from(manifestBytes);
  const manifest = JSON.parse(bytes.toString('utf8'));
  check(manifest.schemaVersion === 1 && Array.isArray(manifest.sources) && manifest.sources.length === 17,
    'manifest_requires_17_frozen_sources');
  const seen = new Set();
  for (const source of manifest.sources) {
    const identity = key(source), physical = frozenSources.get(identity);
    check(physical && physical === source.physicalTable && !seen.has(identity), 'manifest_source_identity_mismatch');
    seen.add(identity);
    check((source.catalog ?? null) === (catalogs[source.connectionId] ?? null), 'manifest_catalog_mismatch');
    check(source.qualifiedPhysicalTable === [source.catalog, physical].filter(Boolean).join('.'), 'manifest_qualified_source_mismatch');
    check(typeof source.originalDefaultDatabase === 'string'
      && source.originalDefaultDatabase.split('.').every(part => identifier.test(part))
      && [1, 2].includes(source.originalDefaultDatabase.split('.').length)
      && source.originalDefaultDatabase === frozenDefaults.get(source.connectionId), 'manifest_default_database_invalid');
    check(['verified', 'unknown'].includes(source.status) && Array.isArray(source.columns), 'manifest_contract_status_invalid');
    check(source.status === 'verified' ? source.columns.length > 0 && source.columns.length <= 512 : source.columns.length === 0,
      'manifest_columns_invalid');
    const names = new Set();
    source.columns.forEach((column, index) => {
      check(identifier.test(column.name) && !names.has(column.name) && column.ordinal === index + 1, 'manifest_column_identity_or_order_invalid');
      names.add(column.name); normalizePhysicalType(column.type);
      check(column.nullable == null || typeof column.nullable === 'boolean', 'manifest_nullable_invalid');
    });
    check(Array.isArray(source.partitionKeys) && new Set(source.partitionKeys).size === source.partitionKeys.length
      && source.partitionKeys.every(name => identifier.test(name) && (source.status === 'unknown' || names.has(name))),
    'manifest_partition_keys_invalid');
  }
  return { manifest, manifestSha256: sha(bytes) };
}

function canonicalHost(host) {
  check(['127.0.0.1', '::1', '[::1]'].includes(host), 'numeric_loopback_required');
  return host === '[::1]' ? '::1' : host;
}
function safeMounts(mounts) {
  check(Array.isArray(mounts) && mounts.length > 0, 'container_mount_proof_missing');
  return mounts.map(mount => {
    check(typeof mount.Destination === 'string' && typeof mount.Type === 'string', 'container_mount_proof_invalid');
    return { type: mount.Type, destination: mount.Destination, readOnly: mount.RW === false,
      ...(mount.Type === 'volume' ? { name: mount.Name ?? null } : { sourcePathSha256: sha(String(mount.Source ?? '')) }) };
  }).sort((a, b) => a.destination.localeCompare(b.destination));
}

/** Reads Docker state, never trusts a route's self-declared running/verified value. */
export async function validateLocalBindings({ manifestBytes, bindings, project, inspect = inspectDocker }) {
  const { manifest, manifestSha256 } = validateManifest(manifestBytes);
  check(typeof project === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(project), 'explicit_compose_project_required');
  check(bindings?.schemaVersion === 1 && bindings.project === project && Array.isArray(bindings.connections), 'bindings_project_mismatch');
  const connections = new Map();
  for (const source of manifest.sources) {
    const existing = connections.get(source.connectionId);
    check(!existing || existing.originalDefaultDatabase === source.originalDefaultDatabase, 'manifest_connection_default_conflict');
    connections.set(source.connectionId, source);
  }
  const routes = new Map();
  for (const route of bindings.connections) {
    check(connections.has(route.connectionId) && !routes.has(route.connectionId), 'binding_connection_identity_mismatch');
    routes.set(route.connectionId, route);
  }
  const runtimeBindings = [], blockedBindings = [];
  const inspected = new Map();
  for (const [connectionId, source] of connections) {
    const route = routes.get(connectionId);
    try {
      check(route, 'binding_missing');
      check(connectionName.test(route.container), 'container_identity_invalid');
      const host = canonicalHost(route.host);
      check(Number.isInteger(route.port) && route.port >= 1 && route.port <= 65535, 'binding_port_invalid');
      const adapter = source.catalog ? 'doris' : 'mysql';
      check(route.adapter === adapter && route.internalPort === (adapter === 'doris' ? 9030 : 3306), 'binding_adapter_or_internal_port_mismatch');
      check(route.database === source.originalDefaultDatabase, 'binding_original_default_database_mismatch');
      check(typeof route.user === 'string' && route.user.length > 0 && route.user.length <= 128, 'binding_user_invalid');
      check(route.passwordFile == null || typeof route.passwordFile === 'string', 'binding_password_reference_invalid');
      check(!Object.hasOwn(route, 'password'), 'inline_password_not_allowed');
      if (!inspected.has(route.container)) inspected.set(route.container, await inspect(route.container));
      const container = inspected.get(route.container);
      check(/^[a-f0-9]{64}$/.test(container?.Id) && /^sha256:[a-f0-9]{64}$/.test(container?.Image), 'docker_identity_unproven');
      check(container.Config?.Labels?.['com.docker.compose.project'] === project, 'docker_project_mismatch');
      const service = container.Config?.Labels?.['com.docker.compose.service'];
      check(typeof service === 'string' && connectionName.test(service)
        && (route.service == null || route.service === service), 'docker_service_mismatch');
      check(container.State?.Running === true && container.State.Paused !== true && container.State.Restarting !== true
        && timestamp(container.State.StartedAt), 'docker_not_stably_running');
      const addresses = host === '::1' ? ['::', '::1'] : ['', '0.0.0.0', '127.0.0.1'];
      const published = container.NetworkSettings?.Ports?.[`${route.internalPort}/tcp`] ?? [];
      check(published.some(port => addresses.includes(port.HostIp ?? '') && Number(port.HostPort) === route.port),
        'docker_published_endpoint_mismatch');
      const mounts = safeMounts(container.Mounts);
      const record = { connectionId, project, service, containerId: container.Id, imageId: container.Image,
        startedAt: container.State.StartedAt, adapter, host, port: route.port, internalPort: route.internalPort,
        originalDefaultDatabase: route.database, mounts, mountsSha256: sha(JSON.stringify(mounts)), manifestSha256 };
      runtimeBindings.push({ ...record, fingerprint: sha(JSON.stringify(record)) });
    } catch (error) { blockedBindings.push({ connectionId, reason: error.code ?? 'docker_inspection_failed' }); }
  }
  const context = freezeData({ project, manifestSha256, bindingsSha256: sha(JSON.stringify(bindings)), runtimeBindings, blockedBindings });
  bindingContexts.set(context, performance.now());
  return context;
}

function closingParen(text, start) {
  check(text[start] === '(', 'ddl_column_block_missing');
  let depth = 0, quoted = null;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') { index++; continue; }
      if (char === quoted) { if (text[index + 1] === quoted) index++; else quoted = null; }
      continue;
    }
    if (['\"', "'", '`'].includes(char)) { quoted = char; continue; }
    if (char === '(') depth++;
    if (char === ')' && --depth === 0) return index;
  }
  throw failure('unbalanced_ddl');
}
function withoutQuotedText(text) {
  let out = '', quoted = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      out += ' ';
      if (char === '\\') { out += ' '; index++; continue; }
      if (char === quoted) { if (text[index + 1] === quoted) { out += ' '; index++; } else quoted = null; }
    } else if (['\"', "'", '`'].includes(char)) { quoted = char; out += ' '; }
    else out += char;
  }
  return out;
}
// Keep character positions stable. Ordinary comments are not SQL syntax; executable
// version comments retain their payload so a hidden PARTITION BY cannot look absent.
function maskSqlComments(text) {
  const chars = text.split(''); let quoted = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') { index++; continue; }
      if (char === quoted) { if (text[index + 1] === quoted) index++; else quoted = null; }
      continue;
    }
    if (['\"', "'", '`'].includes(char)) { quoted = char; continue; }
    if (text.slice(index, index + 2) === '/*') {
      const end = text.indexOf('*/', index + 2); check(end !== -1, 'unterminated_ddl_comment');
      const executable = /^\/\*(?:[Mm])?!\d*\s*/.exec(text.slice(index));
      if (executable) {
        for (let cursor = index; cursor < index + executable[0].length; cursor++) chars[cursor] = ' ';
        chars[end] = chars[end + 1] = ' ';
        index += executable[0].length - 1;
      } else {
        for (let cursor = index; cursor < end + 2; cursor++) if (!/[\r\n]/.test(chars[cursor])) chars[cursor] = ' ';
        index = end + 1;
      }
    } else if (char === '#' || (text.slice(index, index + 2) === '--' && /\s/.test(text[index + 2] ?? ''))) {
      const end = text.indexOf('\n', index);
      for (let cursor = index; cursor < (end === -1 ? text.length : end); cursor++) chars[cursor] = ' ';
      index = end === -1 ? text.length : end;
    }
  }
  return chars.join('');
}
function splitDeclarations(text) {
  const entries = []; let start = 0, parens = 0, angles = 0, quoted = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') { index++; continue; }
      if (char === quoted) { if (text[index + 1] === quoted) index++; else quoted = null; }
      continue;
    }
    if (['\"', "'", '`'].includes(char)) { quoted = char; continue; }
    if (char === '(') parens++;
    if (char === ')') parens--;
    if (char === '<' && (angles > 0 || (parens === 0 && /\b(?:array|map|struct)\s*$/i.test(text.slice(start, index))))) angles++;
    if (char === '>' && angles > 0) angles--;
    check(parens >= 0, 'unbalanced_column_type');
    if (char === ',' && parens === 0 && angles === 0) { entries.push(text.slice(start, index)); start = index + 1; }
  }
  check(!quoted && parens === 0 && angles === 0, 'unbalanced_column_declaration');
  entries.push(text.slice(start)); return entries;
}
function parseColumns(block) {
  const columns = [];
  for (const declaration of splitDeclarations(block)) {
    const entry = declaration.trim();
    if (/^(?:PRIMARY\s+KEY|UNIQUE\s+(?:KEY|INDEX)|KEY|INDEX|CONSTRAINT|CHECK|FOREIGN\s+KEY)\b/i.test(entry)) continue;
    const named = /^`([^`]+)`\s+([\s\S]+)$/.exec(entry);
    check(named && identifier.test(named[1]), 'unsupported_column_declaration');
    const remainder = named[2]; let depth = 0, end = remainder.length;
    for (let index = 0; index < remainder.length; index++) {
      const char = remainder[index];
      if ('(<'.includes(char)) depth++;
      if (')>'.includes(char)) depth--;
      if (/\s/.test(char) && depth === 0 && /^(?:NOT\s+NULL|NULL|DEFAULT|AUTO_INCREMENT|COMMENT|CHARACTER\s+SET|COLLATE|UNIQUE|PRIMARY|REFERENCES|GENERATED|INVISIBLE|VISIBLE|CHECK|ON\s+UPDATE)\b/i.test(remainder.slice(index).trimStart())) { end = index; break; }
    }
    const type = remainder.slice(0, end).trim(); normalizePhysicalType(type);
    const attributes = withoutQuotedText(remainder.slice(end));
    const nullable = /\bNOT\s+NULL\b/i.test(attributes) ? false : /\bNULL\b/i.test(attributes) ? true : null;
    columns.push({ name: named[1], type, nullable, ordinal: columns.length + 1,
      nullableEvidence: nullable === null ? null : 'SHOW_CREATE' });
  }
  check(columns.length > 0 && new Set(columns.map(column => column.name)).size === columns.length,
    'ddl_columns_missing_or_duplicate');
  return columns;
}

/** Strict supported SHOW CREATE forms; an unrecognized partition grammar is never treated as no partitions. */
export function parseCreateTableStructure(ddl, expectedSource) {
  check(typeof ddl === 'string' && Buffer.byteLength(ddl) > 0 && Buffer.byteLength(ddl) <= 8 * 1024 * 1024, 'ddl_size_invalid');
  const syntax = maskSqlComments(ddl);
  const header = /^\s*CREATE\s+(?:EXTERNAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:`[^`]+`|[A-Za-z_$][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z_$][A-Za-z0-9_$]*))*)\s*\(/i.exec(syntax);
  check(header, 'unsupported_create_table_grammar');
  const parts = header[1].split('.').map(part => part.trim().replace(/^`|`$/g, ''));
  check(parts.every(part => identifier.test(part)), 'ddl_table_identifier_invalid');
  const requested = expectedSource.qualifiedPhysicalTable.split('.');
  check(parts.length <= requested.length && parts.every((part, index) => part === requested[requested.length - parts.length + index]),
    'ddl_table_identity_mismatch');
  const start = header[0].length - 1, end = closingParen(syntax, start);
  const columns = parseColumns(syntax.slice(start + 1, end));
  const suffix = syntax.slice(end + 1), visible = withoutQuotedText(suffix);
  const hivePartition = /\bPARTITIONED\s+BY\s*\(/i.exec(visible);
  let partitionKeys = [];
  if (hivePartition) {
    check(!/\bPARTITION\s+BY\b/i.test(visible), 'multiple_partition_schemes');
    const partStart = hivePartition.index + hivePartition[0].length - 1;
    const partitionColumns = parseColumns(suffix.slice(partStart + 1, closingParen(suffix, partStart)));
    partitionKeys = partitionColumns.map(column => column.name);
    for (const column of partitionColumns) {
      const existing = columns.find(item => item.name === column.name);
      if (existing) check(normalizePhysicalType(existing.type) === normalizePhysicalType(column.type), 'partition_column_type_conflict');
      else columns.push({ ...column, ordinal: columns.length + 1 });
    }
  } else {
    const range = /\bPARTITION\s+BY\s+RANGE\s*\(/i.exec(visible);
    if (range) {
      check(expectedSource.connectionId === 'doris-main' && expectedSource.catalog === 'internal', 'native_range_adapter_not_supported');
      const keyStart = range.index + range[0].length - 1;
      const keys = suffix.slice(keyStart + 1, closingParen(suffix, keyStart)).split(',')
        .map(name => name.trim().replace(/^`|`$/g, ''));
      check(keys.length > 0 && new Set(keys).size === keys.length
        && keys.every(name => identifier.test(name) && columns.some(column => column.name === name)), 'unsupported_native_range_key_expression');
      partitionKeys = keys;
    } else check(!/\b(?:PARTITION\s+BY|PARTITIONED\b)/i.test(visible), 'unsupported_partition_grammar');
  }
  return { columns, partitionKeys, ddlSha256: sha(ddl) };
}

function readDescribeColumns(rows, columns) {
  check(Array.isArray(rows) && rows.length === columns.length, 'describe_column_count_mismatch');
  return columns.map((column, index) => {
    const row = rows[index]; check(row && typeof row === 'object' && !Array.isArray(row), 'describe_row_invalid');
    const values = Object.fromEntries(Object.entries(row).map(([name, value]) => [name.toLowerCase(), value]));
    const name = values.field ?? values.column_name;
    check(name === column.name, 'describe_column_order_or_identity_mismatch');
    const nullValue = values.null ?? values.is_nullable;
    const nullable = typeof nullValue === 'boolean' ? nullValue
      : typeof nullValue === 'string' && ['YES', 'NO'].includes(nullValue.toUpperCase()) ? nullValue.toUpperCase() === 'YES' : null;
    check(nullable !== null, 'describe_nullability_unknown');
    check(column.nullable === null || column.nullable === nullable, 'describe_nullability_conflicts_with_ddl');
    return { ...column, nullable, nullableEvidence: column.nullable === null ? 'DESCRIBE.Null' : 'SHOW_CREATE+DESCRIBE.Null' };
  });
}

export function compareSourceStructure(expected, observed) {
  const reasons = [];
  if (expected.status !== 'verified' || !expected.columns.length) reasons.push('input_contract_unknown');
  if (!Array.isArray(observed?.columns) || !Array.isArray(observed?.partitionKeys)) reasons.push('observed_structure_missing');
  if (reasons.length) return { verdict: 'BLOCKED', reasons };
  if (expected.columns.some(column => typeof column.nullable !== 'boolean')) reasons.push('input_nullability_unknown');
  if (observed.columns.some(column => typeof column.nullable !== 'boolean')) reasons.push('observed_nullability_unknown');
  if (expected.columns.length !== observed.columns.length) reasons.push('column_count_mismatch');
  for (let index = 0; index < Math.max(expected.columns.length, observed.columns.length); index++) {
    const wanted = expected.columns[index], actual = observed.columns[index];
    if (!wanted || !actual) continue;
    if (wanted.name !== actual.name || actual.ordinal !== index + 1) reasons.push(`column_identity_or_order_mismatch:${index + 1}`);
    try {
      if (normalizePhysicalType(wanted.type) !== normalizePhysicalType(actual.type)) reasons.push(`physical_type_mismatch:${wanted.name}`);
    } catch { reasons.push(`physical_type_unknown:${wanted.name}`); }
    if (typeof wanted.nullable === 'boolean' && typeof actual.nullable === 'boolean' && wanted.nullable !== actual.nullable)
      reasons.push(`nullable_mismatch:${wanted.name}`);
  }
  if (JSON.stringify(expected.partitionKeys) !== JSON.stringify(observed.partitionKeys)) reasons.push('partition_keys_mismatch');
  return { verdict: reasons.length ? 'BLOCKED' : 'PASS', reasons: [...new Set(reasons)] };
}

async function readMysqlEngineEvidence(client, binding, timeout, clock) {
  const sql = 'SELECT VERSION() AS version';
  const result = await client.query({ sql, timeout });
  check(Array.isArray(result?.[0]) && result[0].length === 1 && typeof result[0][0].version === 'string', 'mysql_version_metadata_unproven');
  const evidence = Object.freeze({ adapter: 'mysql', version: result[0][0].version, connectionId: binding.connectionId,
    runtimeBindingFingerprint: binding.fingerprint, sqlSha256: sha(sql), capturedAt: new Date(clock()).toISOString(),
    reference: 'https://dev.mysql.com/doc/refman/8.4/en/numeric-type-attributes.html' });
  liveEngineEvidence.set(evidence, performance.now()); return evidence;
}

/** Never rewrites raw metadata. Default remains exact without live bound version evidence. */
export function compareRuntimeSourceStructure(expected, observed, { bindingFingerprint, maxAgeMs = 300000 } = {}) {
  const rawComparison = compareSourceStructure(expected, observed), equivalents = [];
  const evidence = observed?.engineEvidence;
  const allowed = evidence && liveEngineEvidence.has(evidence) && evidence.adapter === 'mysql'
    && /^8\.4\.\d+(?:[-+].*)?$/.test(evidence.version) && evidence.connectionId === expected.connectionId
    && evidence.runtimeBindingFingerprint === bindingFingerprint
    && performance.now() - liveEngineEvidence.get(evidence) <= maxAgeMs;
  const adjusted = { ...observed, columns: observed?.columns?.map((column, index) => {
    const wanted = expected.columns[index]; if (!allowed || !wanted || wanted.name !== column.name) return column;
    let requested, actual;
    try { requested = normalizePhysicalType(wanted.type); actual = normalizePhysicalType(column.type); }
    catch { return column; }
    const match = /^(tinyint|smallint|mediumint|int|integer|bigint)\((\d+)\)( unsigned)?$/.exec(requested);
    if (!match || (match[1] === 'tinyint' && match[2] === '1') || actual !== match[1] + (match[3] ?? '')) return column;
    equivalents.push({ column: column.name, expectedRawType: wanted.type, observedRawType: column.type,
      rule: 'MYSQL_84_INTEGER_DISPLAY_WIDTH_ONLY', engineEvidence: evidence });
    return { ...column, type: wanted.type };
  }) };
  const compared = equivalents.length ? compareSourceStructure(expected, adjusted) : rawComparison;
  return { ...compared, rawComparison, exactNativeType: rawComparison.verdict === 'PASS', typeEquivalences: equivalents,
    typeMatchKind: compared.verdict !== 'PASS' ? 'DIFFERENT' : rawComparison.verdict === 'PASS' ? 'EXACT_NATIVE_TYPE' : 'CANONICAL_EQUIVALENT' };
}

/** Recomputes evidence checks; caller-provided localRuntimeVerified/status flags are ignored. */
export function assessStructureReceipt({ manifestBytes, receipt, project, currentBindings, now = Date.now(), maxAgeMs = 300000 }) {
  const { manifest, manifestSha256 } = validateManifest(manifestBytes);
  const globalReasons = [];
  if (receipt?.schemaVersion !== 1 || receipt.kind !== 'bound-local-structure-read' || receipt.project !== project
    || receipt.manifestSha256 !== manifestSha256) globalReasons.push('receipt_manifest_or_project_mismatch');
  if (!timestamp(receipt?.finishedAt) || now < Date.parse(receipt.finishedAt) || now - Date.parse(receipt.finishedAt) > maxAgeMs)
    globalReasons.push('receipt_expired_or_future');
  if (currentBindings?.project !== project || currentBindings.manifestSha256 !== manifestSha256
    || !Array.isArray(currentBindings.runtimeBindings) || !bindingContexts.has(currentBindings)
    || performance.now() - bindingContexts.get(currentBindings) > maxAgeMs) globalReasons.push('current_runtime_binding_missing_or_not_fresh');
  if (receipt?.bindingsSha256 !== currentBindings?.bindingsSha256) globalReasons.push('bindings_configuration_changed');
  const entries = Array.isArray(receipt?.sources) ? receipt.sources : [];
  if (entries.length !== 17 || new Set(entries.map(key)).size !== 17
    || entries.some(source => !frozenSources.has(key(source)))) globalReasons.push('receipt_source_set_mismatch');
  const actualByKey = new Map(entries.map(source => [key(source), source]));
  const result = manifest.sources.map(expected => {
    const observed = actualByKey.get(key(expected));
    const reasons = [...globalReasons];
    const runtime = currentBindings?.runtimeBindings?.find(binding => binding.connectionId === expected.connectionId);
    if (!runtime || observed?.runtimeBindingFingerprint !== runtime.fingerprint) reasons.push('runtime_binding_changed_or_missing');
    if (!observed || observed.physicalTable !== expected.physicalTable
      || observed.qualifiedPhysicalTable !== expected.qualifiedPhysicalTable) reasons.push('observed_source_identity_mismatch');
    if (!timestamp(observed?.capturedAt) || now < Date.parse(observed.capturedAt) || now - Date.parse(observed.capturedAt) > maxAgeMs)
      reasons.push('source_observation_expired_or_future');
    const sql = tableSql(expected);
    if (!Array.isArray(observed?.operations) || observed.operations.length !== 3
      || observed.operations[0]?.kind !== 'SHOW_CREATE_BEFORE' || observed.operations[0]?.sqlSha256 !== sha(`SHOW CREATE TABLE ${sql}`)
      || observed.operations[1]?.kind !== 'DESCRIBE' || observed.operations[1]?.sqlSha256 !== sha(`DESCRIBE ${sql}`)
      || observed.operations[2]?.kind !== 'SHOW_CREATE_AFTER' || observed.operations[2]?.sqlSha256 !== sha(`SHOW CREATE TABLE ${sql}`))
      reasons.push('metadata_operation_proof_missing');
    if (!/^[a-f0-9]{64}$/.test(observed?.ddlBeforeSha256 ?? '')
      || observed.ddlBeforeSha256 !== observed.ddlAfterSha256) reasons.push('ddl_changed_or_missing');
    if (!/^[a-f0-9]{64}$/.test(observed?.describeSha256 ?? '')
      || observed.columns?.some(column => !['DESCRIBE.Null', 'SHOW_CREATE+DESCRIBE.Null'].includes(column.nullableEvidence)))
      reasons.push('nullable_metadata_proof_missing');
    if (observed?.errorCode) reasons.push(observed.errorCode);
    const compared = compareRuntimeSourceStructure(expected, observed, { bindingFingerprint: runtime?.fingerprint, maxAgeMs });
    reasons.push(...compared.reasons);
    return { connectionId: expected.connectionId, sourceName: expected.sourceName, physicalTable: expected.physicalTable,
      contractKnown: expected.status === 'verified', localRuntimeVerified: reasons.length === 0,
      localStructureStatus: reasons.length ? 'BLOCKED' : 'VERIFIED', reasons: [...new Set(reasons)],
      typeMatchKind: compared.typeMatchKind, exactNativeType: compared.exactNativeType,
      typeEquivalences: compared.typeEquivalences,
      rawTypeEvidence: expected.columns.map((column, index) => ({ name: column.name, expectedRawType: column.type,
        observedRawType: observed?.columns?.[index]?.type ?? null })),
      capturedAt: observed?.capturedAt ?? null };
  });
  return { verdict: result.every(source => source.localRuntimeVerified) ? 'PASS' : 'BLOCKED', project,
    manifestSha256, sources: result, verifiedFields: ['physical_identity', 'ordered_native_column_types', 'nullable', 'partition_keys'],
    keyConstraintsVerified: false, partitionDefinitionsVerified: false, dataSnapshotClaim: false, queryRowsRequested: false };
}

function inspectDocker(container) {
  const read = spawnSync('docker', ['inspect', '--type', 'container', container], { encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
  check(read.status === 0, 'docker_inspection_failed');
  const result = JSON.parse(read.stdout); check(result.length === 1, 'docker_container_not_unique'); return result[0];
}
async function connectMysql(config) {
  const require = createRequire(path.join(REPO, 'webui/package.json'));
  return require('mysql2/promise').createConnection(config);
}
function showCreateText(rows) {
  check(Array.isArray(rows) && rows.length === 1 && rows[0] && typeof rows[0] === 'object', 'show_create_result_invalid');
  const matches = Object.entries(rows[0]).filter(([name, value]) => /create\s+table/i.test(name) && typeof value === 'string');
  check(matches.length === 1, 'show_create_payload_missing'); return matches[0][1];
}

/**
 * bindings = {schemaVersion:1,project,connections:[{connectionId,container,host,port,
 * internalPort,adapter:'mysql'|'doris',database:<original default>,user,passwordFile?}]}.
 * Password bytes are read only after actual endpoint validation and never persisted.
 * connect/inspect injections are for deterministic contract tests; the CLI uses the real adapters.
 */
export async function collectLocalStructures({ manifestBytes, bindings, project, inspect = inspectDocker,
  connect = connectMysql, clock = () => Date.now(), queryTimeoutMs = 8000 }) {
  check(Number.isInteger(queryTimeoutMs) && queryTimeoutMs >= 1 && queryTimeoutMs <= 15000, 'query_timeout_invalid');
  const { manifest, manifestSha256 } = validateManifest(manifestBytes);
  const startedAt = new Date(clock()).toISOString();
  const before = await validateLocalBindings({ manifestBytes, bindings, project, inspect });
  const routeById = new Map(bindings.connections.map(route => [route.connectionId, route]));
  const sources = [];
  for (const expected of manifest.sources) {
    const runtime = before.runtimeBindings.find(binding => binding.connectionId === expected.connectionId);
    const source = { connectionId: expected.connectionId, sourceName: expected.sourceName,
      physicalTable: expected.physicalTable, qualifiedPhysicalTable: expected.qualifiedPhysicalTable,
      capturedAt: new Date(clock()).toISOString(), runtimeBindingFingerprint: runtime?.fingerprint ?? null, operations: [] };
    sources.push(source);
    if (expected.status !== 'verified') { source.errorCode = 'input_contract_unknown'; continue; }
    if (!runtime) { source.errorCode = before.blockedBindings.find(binding => binding.connectionId === expected.connectionId)?.reason ?? 'binding_missing'; continue; }
    let client;
    try {
      const route = routeById.get(expected.connectionId);
      const password = route.passwordFile ? fs.readFileSync(route.passwordFile, 'utf8') : '';
      client = await connect({ host: runtime.host, port: runtime.port, user: route.user, password,
        connectTimeout: queryTimeoutMs, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false });
      if (runtime.adapter === 'mysql') source.engineEvidence = await readMysqlEngineEvidence(client, runtime, queryTimeoutMs, clock);
      const sql = tableSql(expected);
      const query = async (kind, statement) => {
        source.operations.push({ kind, sqlSha256: sha(statement) });
        const result = await client.query({ sql: statement, timeout: queryTimeoutMs });
        check(Array.isArray(result) && Array.isArray(result[0]) && result[0].length <= 512, 'metadata_result_invalid_or_too_large');
        return result[0];
      };
      const ddl = showCreateText(await query('SHOW_CREATE_BEFORE', `SHOW CREATE TABLE ${sql}`));
      source.ddlBeforeSha256 = sha(ddl);
      const structure = parseCreateTableStructure(ddl, expected);
      const description = await query('DESCRIBE', `DESCRIBE ${sql}`);
      source.describeSha256 = sha(JSON.stringify(description));
      source.columns = readDescribeColumns(description, structure.columns);
      source.partitionKeys = structure.partitionKeys;
      const after = showCreateText(await query('SHOW_CREATE_AFTER', `SHOW CREATE TABLE ${sql}`));
      source.ddlAfterSha256 = sha(after);
      check(source.ddlBeforeSha256 === source.ddlAfterSha256, 'ddl_changed_during_observation');
    } catch (error) { source.errorCode = error.code && /^[a-z_]+$/.test(error.code) ? error.code : 'metadata_read_failed'; }
    finally {
      source.capturedAt = new Date(clock()).toISOString();
      if (client) { try { await client.end(); } catch { source.errorCode ??= 'metadata_connection_close_failed'; } }
    }
  }
  const after = await validateLocalBindings({ manifestBytes, bindings, project, inspect });
  const receipt = { schemaVersion: 1, kind: 'bound-local-structure-read', project, manifestSha256,
    bindingsSha256: before.bindingsSha256, startedAt, finishedAt: new Date(clock()).toISOString(),
    runtimeBindingsBefore: before.runtimeBindings, runtimeBindingsAfter: after.runtimeBindings,
    blockedBindings: after.blockedBindings, sources, mutationPerformed: false, queryRowsRequested: false,
    keyConstraintsVerified: false, partitionDefinitionsVerified: false, dataSnapshotClaim: false,
    scope: 'Per-source local column/partition metadata intervals; key constraints, common data snapshot and UAT acceptance are not verified' };
  receipt.assessment = assessStructureReceipt({ manifestBytes, receipt, project, currentBindings: after, now: clock() });
  return receipt;
}

async function main() {
  const args = process.argv.slice(2), opts = {};
  for (let index = 0; index < args.length; index += 2) {
    check(['--manifest', '--bindings', '--project', '--out'].includes(args[index]) && args[index + 1], 'invalid_cli_arguments');
    check(!Object.hasOwn(opts, args[index]), 'duplicate_cli_argument'); opts[args[index]] = args[index + 1];
  }
  for (const name of ['--manifest', '--bindings', '--project', '--out']) check(opts[name], 'missing_cli_argument');
  const output = path.resolve(opts['--out']); check(!fs.existsSync(output), 'refuse_existing_receipt');
  const receipt = await collectLocalStructures({ manifestBytes: fs.readFileSync(opts['--manifest']),
    bindings: JSON.parse(fs.readFileSync(opts['--bindings'], 'utf8')), project: opts['--project'] });
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ verdict: receipt.assessment.verdict, sources: receipt.sources.length,
    verified: receipt.assessment.sources.filter(source => source.localRuntimeVerified).length,
    mutationPerformed: false, queryRowsRequested: false, dataSnapshotClaim: false }));
  process.exitCode = receipt.assessment.verdict === 'PASS' ? 0 : 2;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.code ?? 'local_structure_collection_failed'); process.exitCode = 1; });
}
