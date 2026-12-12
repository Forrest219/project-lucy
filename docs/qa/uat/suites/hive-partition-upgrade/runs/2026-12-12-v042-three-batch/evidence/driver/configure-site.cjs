#!/usr/bin/env node
// Offline configuration preparation only; never calls Lucy or a database.
// Default is a dry run. Run with --apply only in the marked UAT clone.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
process.on('uncaughtException', error => {
  // YAML parser snippets and filesystem messages may contain private inputs.
  const code = /^[a-z][a-z0-9_]+$/.test(String(error?.message)) ? error.message
    : /^[A-Z][A-Z0-9_]+$/.test(String(error?.code)) ? error.code : 'configuration_preparation_failed';
  console.error(JSON.stringify({ ok: false, errorCode: code }));
  process.exitCode = 1;
});
const YAML = require(process.env.LUCY_YAML_MODULE || '/app/webui/node_modules/yaml');

function fail(code) { throw new Error(code); }
function assert(ok, code) { if (!ok) fail(code); }
function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function json(value) { return JSON.stringify(value); }
function clone(value) { return JSON.parse(json(value)); }
function load(file) { return YAML.parse(fs.readFileSync(file, 'utf8')); }
function safeName(name) { assert(typeof name === 'string' && name && !/[\\/\0]/.test(name) && name !== '.' && name !== '..', 'unsafe_input_name'); return name; }
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    assert(!entry.isSymbolicLink(), 'refuse_input_symlink');
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : entry.isFile() ? [file] : [];
  });
}
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  if (key === '--apply') args.apply = true;
  else if (key === '--migrate-legacy-orc') args.migrateOrc = true;
  else { assert(['--runtime', '--cases', '--incident-inputs', '--semantic-export', '--receipt', '--mode'].includes(key), 'unknown_argument'); assert(process.argv[i + 1] && !process.argv[i + 1].startsWith('--'), 'missing_argument'); args[key.slice(2)] = process.argv[++i]; }
}
const mode = args.mode || 'raw';
assert(['raw', 'migrate'].includes(mode), 'invalid_adapter_mode');
assert(!args.migrateOrc || mode === 'migrate', 'orc_adapter_requires_migrate_mode');
if (args.receipt) assert(!fs.existsSync(args.receipt), 'receipt_already_exists');
const root = '/data/lucy';
const runtime = args.runtime || '/fixture-runtime';
assert(fs.existsSync(path.join(root, '.v042-offline-test-clone')), 'unmarked_destination');
assert(fs.realpathSync(root) === root, 'destination_is_symlink');
for (const key of ['cases', 'incident-inputs', 'semantic-export']) assert(args[key], 'required_input_missing');
const cases = JSON.parse(fs.readFileSync(args.cases, 'utf8'));
const incidents = JSON.parse(fs.readFileSync(args['incident-inputs'], 'utf8'));
const semanticExport = args['semantic-export']; // B's evidence/semantic-export root.
const exportIndexFile = path.join(semanticExport, 'EXPORT-INDEX.json');
const exportIndex = JSON.parse(fs.readFileSync(exportIndexFile, 'utf8'));
assert(Array.isArray(exportIndex.tables), 'bad_semantic_export_index');
const siteKtxFile = path.join(runtime, 'site-ktx.container.yaml');
const siteSemanticRoot = path.join(runtime, 'site-semantic-layer');
const siteKtx = load(siteKtxFile);
const ktxFile = path.join(root, 'ktx.yaml');
const accessFile = path.join(root, 'webui/config/access.yaml');
const ktx = load(ktxFile);
const access = load(accessFile);
assert(siteKtx && siteKtx.connections && Object.keys(siteKtx.connections).length === 13, 'unexpected_site_connection_count');
assert(ktx && ktx.connections && access?.roles?.orc_uat_full?.allow, 'missing_orc_baseline');
assert(Array.isArray(access.users), 'bad_baseline_users');
const protectedUsers = json(access.users);
const protectedRoles = json(Object.fromEntries(Object.entries(access.roles).filter(([id]) => id !== 'orc_uat_full')));
const protectedTools = json(access.roles.orc_uat_full.allow.tools);
const protectedOrcConnections = json(Object.fromEntries(Object.entries(ktx.connections).filter(([id]) => id.startsWith('orc'))));
const protectedOps = json(ktx.connections['lucy-ops']);
assert(ktx.connections['lucy-ops'], 'missing_system_ops_connection');
const targetSemanticRoot = path.join(root, 'config/semantic-layer');
const pending = new Map();
const report = {
  applied: Boolean(args.apply),
  adapterMode: mode,
  migrateLegacyOrc: Boolean(args.migrateOrc),
  systemOpsPreserved: true,
  sourceDirectoryItems: 0,
  sourceStructuredItems: 0,
  sourceSchemaFiles: 0,
  activeSiteConnections: 0,
  activeSiteSources: 0,
  retainedOpsSources: 0,
  migratedExistingGrains: 0,
  originalManifestFiles: [],
  fieldMigrations: [],
  selectedSources: [],
  semanticExportSources: [],
  unresolvedRequests: [],
  missingSourceSemantics: [],
  sourceHashes: {
    cases: digest(fs.readFileSync(args.cases)),
    incidentInputs: digest(fs.readFileSync(args['incident-inputs'])),
    siteConnections: digest(fs.readFileSync(siteKtxFile)),
    semanticExportIndex: digest(fs.readFileSync(exportIndexFile))
  },
  // Export facts; no absent physical table is fabricated by this importer.
  evidenceLimitations: ['253 source-invisible directory items remain represented by the supplied export; no source availability is inferred from a YAML entry.', 'Site-export grain values are inherited verbatim, not verified business keys. Only indexed original B semantics supersede them.', 'System lucy-ops site fragment is retained privately and is not activated.', 'This preparation does not publish, reindex, reload, mint tokens, or prove request-level execution.']
};
function queue(file, value, raw = false) {
  assert(file.startsWith(root + '/'), 'write_outside_clone');
  const bytes = raw ? Buffer.from(value) : Buffer.from(YAML.stringify(value));
  if (pending.has(file)) assert(pending.get(file).equals(bytes), 'conflicting_write');
  pending.set(file, bytes);
}
const sourceRecords = [];
const schemaHashEntries = [];
const overlayOnly = ['grain', 'measures', 'segments'];
for (const conn of Object.keys(siteKtx.connections).sort()) {
  safeName(conn);
  const connection = siteKtx.connections[conn];
  assert(connection.readonly === true, 'source_connection_not_readonly');
  if (connection.host) assert(['fe', 'combination-mysql'].includes(connection.host), 'nonlocal_source_host');
  report.sourceDirectoryItems += (connection.enabled_tables || []).length;
  if (conn !== 'lucy-ops') { ktx.connections[conn] = clone(connection); report.activeSiteConnections++; }
  const schemaDir = path.join(siteSemanticRoot, conn, '_schema');
  for (const file of walk(schemaDir).filter(file => /\.ya?ml$/.test(file))) {
    const relative = path.relative(siteSemanticRoot, file);
    const bytes = fs.readFileSync(file);
    schemaHashEntries.push([relative, digest(bytes)]);
    const document = YAML.parse(bytes.toString('utf8'));
    assert(document?.tables && typeof document.tables === 'object' && !Array.isArray(document.tables), 'invalid_schema_document');
    const schema = path.basename(file).replace(/\.ya?ml$/, '');
    safeName(schema);
    report.sourceSchemaFiles++;
    const clean = clone(document);
    for (const [name, table] of Object.entries(document.tables)) {
      safeName(name);
      assert(table && typeof table === 'object' && typeof table.table === 'string', 'bad_source_record');
      const physicalParts = table.table.split('.');
      assert(physicalParts.length >= 1, 'bad_physical_source');
      const record = { connection: conn, schema, name, physicalTable: table.table, original: clone(table), manifest: clean.tables[name], overlay: { name } };
      report.sourceStructuredItems++;
      if (conn === 'lucy-ops') { report.retainedOpsSources++; continue; }
      for (const key of overlayOnly) if (mode === 'migrate' && Object.hasOwn(table, key)) {
        record.overlay[key] = clone(table[key]);
        delete record.manifest[key];
        if (key === 'grain') report.migratedExistingGrains++;
        report.fieldMigrations.push({ connection: conn, schema, source: name, field: key, sourceFile: relative,
          targetFile: path.join(conn, name + '.yaml'), sourceValueSha256: digest(json(table[key])), action: 'relocate_existing_value' });
      }
      sourceRecords.push(record);
      report.activeSiteSources++;
    }
    if (conn === 'lucy-ops') queue(path.join(root, '.ktx-ui/v042-site-retained/lucy-ops/_schema', path.basename(file)), bytes, true);
    else {
      report.originalManifestFiles.push({ file: relative, sourceSha256: digest(bytes), destinationBeforeSha256: fs.existsSync(path.join(targetSemanticRoot, relative)) ? digest(fs.readFileSync(path.join(targetSemanticRoot, relative))) : null });
      if (mode === 'raw') queue(path.join(targetSemanticRoot, relative), bytes, true);
      else queue(path.join(targetSemanticRoot, relative), clean);
    }
  }
}
assert(report.sourceDirectoryItems === 3287 && report.sourceStructuredItems === 3285 && report.sourceSchemaFiles === 35, 'unexpected_site_inventory');
queue(path.join(root, '.ktx-ui/v042-site-retained/lucy-ops/connection.yaml'), { connections: { 'lucy-ops': siteKtx.connections['lucy-ops'] } });
report.sourceHashes.siteSchemaIndex = digest(json(schemaHashEntries));
const sourceByKey = new Map();
for (const record of sourceRecords) {
  const key = record.connection + '/' + record.name;
  assert(!sourceByKey.has(key), 'ambiguous_site_logical_source');
  sourceByKey.set(key, record);
}

// Extract only source-qualified references; never authorize from natural-language guesses.
const requested = new Map();
function addRequest(connection, reference, requestId) {
  if (!connection || !reference) return;
  const parts = reference.split('.');
  const name = parts[parts.length - 1];
  const schema = parts.length >= 2 ? parts[parts.length - 2] : null;
  const record = sourceByKey.get(connection + '/' + name);
  if (!record || (schema && record.schema !== schema)) { report.unresolvedRequests.push({ requestId, connection, reference }); return; }
  const key = connection + '/' + name;
  const entry = requested.get(key) || { record, requestIds: new Set() };
  entry.requestIds.add(requestId); requested.set(key, entry);
}
function sourceRefFromField(field) {
  const match = String(field).match(/([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+)/u);
  return match ? match[1].split('.').slice(0, -1).join('.') : null;
}
function visitQuery(query, id, explicitSource) {
  if (!query || !query.connectionId) return;
  if (explicitSource) addRequest(query.connectionId, explicitSource, id);
  if (query.sourceName) addRequest(query.connectionId, query.sourceName, id);
  for (const group of ['dimensions', 'measures', 'order_by', 'orderBy']) for (const item of query[group] || []) {
    const ref = sourceRefFromField(typeof item === 'string' ? item : item.field || item.expr || '');
    if (ref) addRequest(query.connectionId, ref, id);
  }
  for (const item of (Array.isArray(query.filters) ? query.filters : query.filters ? [query.filters] : [])) {
    const ref = sourceRefFromField(typeof item === 'string' ? item : item.field || '');
    if (ref) addRequest(query.connectionId, ref, id);
  }
}
assert(cases.groups?.reduce((sum, group) => sum + group.cases.length, 0) === 47, 'unexpected_frozen_case_count');
for (const group of cases.groups) for (const item of group.cases) visitQuery(item.args || item.lucyArgs, item.id, item.source);
for (const item of incidents.crossConnectionSentinels?.arms || []) visitQuery(item.args, 'sentinel:' + item.args.connectionId);
for (const item of incidents.limitMatrix?.arms || []) visitQuery(item.argsSummary, 'limit:' + item.auditId);

// Apply indexed original B semantics, not later proposals/optimization drafts.
for (const item of exportIndex.tables) {
  const key = item.connectionId + '/' + item.table;
  const entry = requested.get(key);
  if (!entry) continue;
  assert(item.ok === true && item.http === 200 && item.schema === entry.record.schema, 'unverified_semantic_export_entry');
  assert(item.bySource && !item.bySource.includes('..') && !path.isAbsolute(item.bySource), 'unsafe_semantic_export_path');
  const file = path.join(semanticExport, item.bySource);
  const bytes = fs.readFileSync(file);
  assert(digest(bytes) === item.sha256, 'semantic_export_hash_mismatch');
  const original = YAML.parse(bytes.toString('utf8'));
  assert(original.name === entry.record.name && original.table === entry.record.physicalTable, 'semantic_source_binding_mismatch');
  const physicalColumns = new Set((entry.record.original.columns || []).map(column => column.name));
  for (const key of ['grain', 'measures', 'segments', 'joins', 'descriptions']) if (Object.hasOwn(original, key)) {
    if (Object.hasOwn(entry.record.overlay, key) && json(entry.record.overlay[key]) !== json(original[key])) {
      report.fieldMigrations.push({ connection: item.connectionId, schema: item.schema, source: item.table, field: key,
        sourceFile: item.bySource, targetFile: path.join(item.connectionId, item.table + '.yaml'),
        priorValueSha256: digest(json(entry.record.overlay[key])), sourceValueSha256: digest(json(original[key])), action: 'prefer_indexed_original_B_semantics' });
    }
    entry.record.overlay[key] = clone(original[key]);
  }
  if (Object.hasOwn(original, 'grain')) assert(Array.isArray(original.grain) && original.grain.every(column => physicalColumns.has(column)), 'semantic_grain_column_missing');
  // Original physical PK/type/nullability never overwrite the site DDL.
  const descriptions = (original.columns || []).filter(column => column.descriptions && physicalColumns.has(column.name)).map(column => ({ name: column.name, descriptions: clone(column.descriptions) }));
  if (descriptions.length) entry.record.overlay.column_overrides = descriptions;
  report.semanticExportSources.push({ connection: item.connectionId, schema: item.schema, name: item.table, originalSha256: digest(bytes), explicitGrain: Object.hasOwn(original, 'grain'), measureCount: (original.measures || []).length });
}
for (const [key, entry] of requested) {
  const record = entry.record;
  report.selectedSources.push({ connection: record.connection, schema: record.schema, name: record.name, requestIds: [...entry.requestIds].sort() });
  if (!report.semanticExportSources.some(source => source.connection + '/' + source.name === key)) report.missingSourceSemantics.push({ connection: record.connection, schema: record.schema, name: record.name, retainedSiteExportGrain: Object.hasOwn(record.overlay, 'grain') });
}
for (const record of sourceRecords) if (Object.keys(record.overlay).length > 1) queue(path.join(targetSemanticRoot, record.connection, record.name + '.yaml'), record.overlay);

// Explicit, separately attributable legacy ORC adapter. Never enabled implicitly.
// Existing standalone overlay fields already take precedence; retain them and
// record both values' fingerprints instead of replacing the authoritative field.
if (args.migrateOrc) for (const conn of Object.keys(ktx.connections).filter(id => id.startsWith('orc')).sort()) {
  for (const file of walk(path.join(targetSemanticRoot, conn, '_schema')).filter(file => /\.ya?ml$/.test(file))) {
    const bytes = fs.readFileSync(file);
    const document = YAML.parse(bytes.toString('utf8'));
    assert(document?.tables && typeof document.tables === 'object', 'invalid_orc_manifest');
    let changed = false;
    report.originalManifestFiles.push({ file: path.relative(targetSemanticRoot, file), sourceSha256: digest(bytes), destinationBeforeSha256: digest(bytes), legacyOrc: true });
    for (const [name, table] of Object.entries(document.tables)) {
      safeName(name);
      const overlayFile = path.join(targetSemanticRoot, conn, name + '.yaml');
      const existing = fs.existsSync(overlayFile) ? load(overlayFile) : { name };
      assert(existing && existing.name === name && typeof existing === 'object', 'legacy_orc_overlay_binding_mismatch');
      let overlayChanged = false;
      for (const field of overlayOnly) if (Object.hasOwn(table, field)) {
        const oldValue = table[field];
        const alreadyOverridden = Object.hasOwn(existing, field);
        if (!alreadyOverridden) { existing[field] = clone(oldValue); overlayChanged = true; }
        report.fieldMigrations.push({ connection: conn, source: name, field, sourceFile: path.relative(targetSemanticRoot, file),
          targetFile: path.relative(targetSemanticRoot, overlayFile), sourceValueSha256: digest(json(oldValue)),
          targetValueSha256: digest(json(existing[field])), action: alreadyOverridden ? 'remove_shadowed_manifest_value_keep_existing_overlay' : 'relocate_existing_value', legacyOrc: true });
        delete table[field]; changed = true;
      }
      if (overlayChanged) queue(overlayFile, existing);
    }
    if (changed) queue(file, document);
  }
}

const fullAllow = access.roles.orc_uat_full.allow;
assert(Array.isArray(fullAllow.connections) && Array.isArray(fullAllow.tableSelectors), 'bad_full_role_shape');
fullAllow.connections = [...new Set([...fullAllow.connections, ...[...requested.values()].map(entry => entry.record.connection)])];
const selectors = new Map();
for (const entry of requested.values()) {
  const record = entry.record;
  const key = record.connection + '/' + record.schema;
  if (!selectors.has(key)) selectors.set(key, { connection: record.connection, schema: record.schema, names: [], row_access: 'all' });
  selectors.get(key).names.push(record.name);
}
// Preserve all original selectors (including ORC); append exact target selectors.
for (const selector of selectors.values()) {
  selector.names = [...new Set(selector.names)].sort();
  const identical = fullAllow.tableSelectors.some(existing => existing.connection === selector.connection && existing.schema === selector.schema && existing.row_access === 'all' && selector.names.every(name => (existing.names || []).includes(name)));
  if (!identical) fullAllow.tableSelectors.push(selector);
}
ktx.setup = { ...(ktx.setup || {}), database_connection_ids: [...new Set([...(ktx.setup?.database_connection_ids || []), ...Object.keys(siteKtx.connections)])] };
assert(json(access.users) === protectedUsers, 'identity_changed');
assert(json(Object.fromEntries(Object.entries(access.roles).filter(([id]) => id !== 'orc_uat_full'))) === protectedRoles, 'nonfull_role_changed');
assert(json(fullAllow.tools) === protectedTools, 'tool_grants_changed');
assert(json(Object.fromEntries(Object.entries(ktx.connections).filter(([id]) => id.startsWith('orc')))) === protectedOrcConnections, 'orc_connection_changed');
assert(json(ktx.connections['lucy-ops']) === protectedOps, 'system_ops_changed');
queue(ktxFile, ktx); queue(accessFile, access);
// No writes occur until all inputs, semantic hashes, and identity invariants pass.
const changed = [...pending].filter(([file, bytes]) => !fs.existsSync(file) || !fs.readFileSync(file).equals(bytes));
report.changedFiles = changed.length;
report.preparedFiles = pending.size;
report.outputIndexSha256 = digest(json([...pending].map(([file, bytes]) => [path.relative(root, file), digest(bytes)])));
report.unresolvedRequests = [...new Map(report.unresolvedRequests.map(item => [json(item), item])).values()];
function atomicWrite(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let parent = path.dirname(file); parent.startsWith(root + '/'); parent = path.dirname(parent)) {
    assert(!fs.lstatSync(parent).isSymbolicLink(), 'destination_parent_symlink'); fs.chownSync(parent, 10001, 10001);
  }
  assert(!fs.existsSync(file) || !fs.lstatSync(file).isSymbolicLink(), 'destination_file_symlink');
  const temp = file + '.v042-' + process.pid + '.tmp';
  fs.writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' });
  fs.chownSync(temp, 10001, 10001); fs.renameSync(temp, file);
}
if (args.apply) {
  const importId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
  const backup = path.join(root, '.ktx-ui/v042-site-import-backup', importId);
  for (const [file, bytes] of changed) {
    if (fs.existsSync(file)) atomicWrite(path.join(backup, path.relative(root, file)), fs.readFileSync(file));
    atomicWrite(file, bytes);
    if (file.startsWith(path.join(root, '.ktx-ui/v042-site-retained') + '/')) fs.chmodSync(file, 0o400);
  }
  atomicWrite(path.join(root, '.ktx-ui/v042-site-import-receipts', importId + '.json'), Buffer.from(json(report) + '\n'));
}
if (args.receipt) {
  fs.writeFileSync(args.receipt, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}
// Only counts, booleans, and whole-input/output fingerprints reach stdout.
console.log(JSON.stringify({ applied: report.applied, siteConnections: 13, activeSiteConnections: report.activeSiteConnections,
  adapterApplied: mode === 'migrate', legacyOrcAdapterApplied: Boolean(args.migrateOrc), fieldMigrationCount: report.fieldMigrations.length,
  sourceSchemaFiles: report.sourceSchemaFiles, sourceDirectoryItems: report.sourceDirectoryItems, sourceStructuredItems: report.sourceStructuredItems,
  retainedOpsSources: report.retainedOpsSources, activeSiteSources: report.activeSiteSources, selectedSources: report.selectedSources.length,
  originalSemanticSources: report.semanticExportSources.length, inheritedOnlySources: report.missingSourceSemantics.length,
  unresolvedRequestReferences: report.unresolvedRequests.length, migratedExistingGrains: report.migratedExistingGrains,
  changedFiles: report.changedFiles, preparedFiles: report.preparedFiles, identityAndToolsUnchanged: true, systemOpsPreserved: true,
  sourceHashes: report.sourceHashes, outputIndexSha256: report.outputIndexSha256 }));
