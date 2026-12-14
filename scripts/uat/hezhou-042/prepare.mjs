#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const suite = 'docs/qa/uat/suites/hive-partition-upgrade';
const baseline = `${suite}/runs/2026-12-12-v042-three-batch`;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));

const EVIDENCE_RANK = new Map([
  ['historical-source-ddl-not-current-runtime', 1],
  ['historical-customer-provided-ddl', 2],
  ['current-remote-readonly-structure', 3],
]);

/** Input structural evidence only. This never proves a local runtime structure. */
export function selectSourceEvidence(receipt, { connectionId, schema, sourceName }) {
  const candidates = (receipt.sources ?? []).filter(r => r.connectionId === connectionId && r.schema === schema
    && r.sourceName === sourceName && r.status === 'verified').map(record => {
    // The frozen first-round collector predates per-row scopes; retain its
    // explicit successful remote operation receipt without relabelling history.
    const legacyRemote = record.operationReceipt?.status === 'PASS' && record.operationReceipt?.engineCode === 0
      && /^[a-f0-9]{64}$/.test(record.operationReceipt?.sqlSha256 ?? '');
    const scope = record.evidenceScope ?? (legacyRemote ? 'current-remote-readonly-structure' : null);
    if (!EVIDENCE_RANK.has(scope)) throw new Error('Verified structural evidence needs an explicit supported provenance scope');
    if (!/^[a-f0-9]{64}$/.test(record.ddlSha256 ?? '') || !Array.isArray(record.columns) || !record.columns.length) {
      throw new Error('Verified structural evidence needs exact columns and a DDL digest');
    }
    const names = record.columns.map(c => c.name);
    if (new Set(names).size !== names.length || record.columns.some((c, i) => typeof c.name !== 'string'
      || typeof c.type !== 'string' || !c.type || c.ordinal !== i + 1
      || ![true, false, null].includes(c.nullable))) throw new Error('Invalid structural columns or ordinal/nullability evidence');
    return { record, scope, rank: EVIDENCE_RANK.get(scope) };
  }).sort((a, b) => b.rank - a.rank);
  if (!candidates.length) return null;
  const best = candidates[0];
  if (candidates.some(c => c.rank === best.rank && (c.record.ddlSha256 !== best.record.ddlSha256
    || JSON.stringify(c.record.columns) !== JSON.stringify(best.record.columns)
    || JSON.stringify(c.record.partitionKeys ?? []) !== JSON.stringify(best.record.partitionKeys ?? [])))) {
    throw new Error('Conflicting structural evidence of equal precedence; review explicitly');
  }
  return { record: best.record, scope: best.scope };
}

export function makePreparation({ siteManifest, remoteReceipt } = {}) {
  const sitePath = path.resolve(siteManifest ?? path.join(os.homedir(), 'Nutstore Files/WIP@坚果云/lucy-uat-mj/20-datasets/multi-connection-combination/manifest/site-current.json'));
  const original = load(path.join(REPO, `${suite}/v0.42-frozen-cases.json`));
  const incidents = load(path.join(REPO, `${suite}/v0.42-original-incident-inputs.json`));
  const selected = load(path.join(REPO, `${baseline}/evidence/final-config-binding.json`)).importReceipt.selectedSources;
  const site = load(sitePath);
  const remote = remoteReceipt ? load(remoteReceipt) : { sources: [] };
  const defaults = Object.fromEntries(load(path.join(REPO, `${baseline}/evidence/site-diagnostics/safe-paths-and-runtime-hashes-initial.json`)).connections.map(c => [c.id, c.database]));
  const requests = original.groups.flatMap(g => g.cases.map(c => ({ id: `${g.key}/${c.id}`, args: c.args ?? c.lucyArgs })));
  const sentinels = Array.isArray(incidents.crossConnectionSentinels) ? incidents.crossConnectionSentinels : incidents.crossConnectionSentinels.cases ?? incidents.crossConnectionSentinels.arms ?? [];
  for (const c of sentinels) requests.push({ id: `sentinel/${c.connectionId ?? c.args?.connectionId}`, args: c.args });
  const sources = selected.map(s => {
    const hits = site.tables.filter(t => t.connectionId === s.connection && t.schema === s.schema && t.sourceName === s.name);
    if (hits.length !== 1) throw new Error(`Missing/ambiguous original mapping: ${s.connection}/${s.schema}/${s.name}`);
    const t = hits[0];
    const evidence = selectSourceEvidence(remote, { connectionId: s.connection, schema: s.schema, sourceName: s.name });
    const current = evidence?.record;
    const columns = t.columns.concat((t.partitions ?? []).filter(c => !t.columns.some(x => x.name === c.name)));
    const known = current ? Array.isArray(current.columns) && current.columns.length > 0 : t.status === 'live_ddl' && t.rawDdlCollected === true && typeof t.ddlSha256 === 'string';
    const physicalTable = `${s.schema}.${t.table}`;
    const catalog = { 'hive-1': 'hive', 'hive-jd': 'hive_jd', 'doris-main': 'internal' }[s.connection] ?? null;
    const localRequests = requests.filter(r => r.args?.connectionId === s.connection && JSON.stringify(r.args).includes(s.name));
    const values = {};
    for (const r of localRequests) for (const filter of r.args.filters ?? []) {
      if (typeof filter !== 'object' || typeof filter.field !== 'string') continue;
      const col = filter.field.split('.').at(-1);
      if (!columns.some(c => c.name === col)) continue;
      const candidates = Array.isArray(filter.value) ? filter.value : [filter.value];
      for (const value of candidates) if (value !== undefined && value !== null && ['string', 'number', 'boolean'].includes(typeof value)) {
        values[col] ??= []; if (!values[col].includes(value)) values[col].push(value);
      }
    }
    return { connectionId: s.connection, sourceName: s.name, physicalTable, catalog,
      qualifiedPhysicalTable: [catalog, physicalTable].filter(Boolean).join('.'),
      status: known ? 'verified' : 'unknown',
      evidenceScope: evidence?.scope ?? 'historical-source-ddl-not-current-runtime',
      columns: known ? (current?.columns ?? columns.map((c, i) => ({ name: c.name, type: c.physicalType, nullable: c.nullable, ordinal: i + 1, primaryKey: c.primaryKey ?? false }))).map(c => ({ ...c, primaryKey: c.primaryKey ?? false })) : [],
      inferredColumnsNotEligibleForValidation: known ? [] : columns.map(c => ({ name: c.name, type: c.physicalType })),
      partitionKeys: current?.partitionKeys ?? (t.partitions ?? []).map(c => c.name),
      format: current?.format ?? t.format ?? null,
      ddlSha256: current?.ddlSha256 ?? (known ? t.ddlSha256 : null), structureSha256: t.structureSha256,
      sourceManifestSha256: sha(fs.readFileSync(sitePath)),
      originalDefaultDatabase: defaults[s.connection] ?? s.schema,
      originalCaseIds: s.requestIds, originalFilterValues: values,
      sourceKeyModel: current ? (current.keyModel ?? null) : (t.keyModel ?? null),
      sourceKeyColumns: current ? (current.keyColumns ?? []) : (t.keyColumns ?? []),
      sourceEngine: current?.engine ?? null, sourceDistribution: current?.distribution ?? null,
      sourceStorageProperties: current?.storageProperties ?? null,
      serde: current?.serde ?? null, serialization: current?.serialization ?? null,
      supplementalReceiptSha256: remoteReceipt ? sha(fs.readFileSync(remoteReceipt)) : null,
      evidenceCapturedAt: current?.capturedAt ?? remote.capturedAt ?? null,
      provenanceDisclosure: current?.provenanceDisclosure ?? null,
      requiredScenarios: ['nonempty_original_period', 'whole_row_duplicate_if_storage_allows', 'nullable_values_if_legal', 'empty_partition_or_predicate', 'original_default_schema_preserved'],
      materializationStatus: known ? 'READY_FOR_ASSET_GENERATION' : 'BLOCKED_EXACT_DDL_REQUIRED' };
  });
  const fullTasks = ['API-04','API-05','API-07','API-13','API-19','API-20'];
  const fixed = [
    ['hive-jd','app_user_tail_dau_new_i_d',['API-04','API-05','API-07'], { '2026-11-02': 6001, '2026-11-03': 6003 }],
    ['hive-jd','app_ad_feed_ad_word_cloud_i_d',['API-13'], { '2026-12-08': 7, '2026-12-09': 7 }],
    ['hive-jd','app_ad_inner_page_stock_i_d',['API-19'], { '2026-12-08': 4229, '2026-12-09': 4229 }],
    ['hive-1','rpt_feed_ad_video_stock',['API-20'], { '2026-12-08': 7627, '2026-12-09': 7627 }],
  ].map(([connectionId, sourceName, tasks, partitionRows]) => ({ connectionId, sourceName, tasks, partitionRows,
    requiredProofs: ['format_from_ddl', 'named_snapshot', 'snapshot_export_hash_equality', 'hms_location_binding', 'reader_no_write_on_all_parents', 'published_source_binding', 'all_sort_columns_authorized', 'runtime_first_continue_complete_multiset'],
    runtimeQualification: 'NOT_VERIFIED', readerOrCredentialValues: 'NOT_INCLUDED' }));
  return { manifest: { schemaVersion: 1, purpose: '17 source structural contract; not runtime readiness or semantic approval', evidenceScope: 'per-source',
    sourceManifestSha256: sha(fs.readFileSync(sitePath)), frozenCasesSha256: sha(fs.readFileSync(path.join(REPO, `${suite}/v0.42-frozen-cases.json`))),
    sources }, plan: { schemaVersion: 1, profile: 'site-v2-nonempty', baselineRun: baseline, customerRowsUsed: 0, liveStateModified: false,
    policy: 'Generate a new owned profile; do not overwrite the baseline. Preserve connection IDs/default schemas and disclose every physical route remapping.',
    originalSlots: 47, crossChecks: 20, fullTaskIds: fullTasks, fixedViews: fixed,
    limitCoverage: { default: 100, interactive: 1000, explicit: 2000, integration: 10000, requiresActualGlobalCutoff: true },
    dqcQualification: { status: 'BLOCKED_REPRESENTATIVE_COST_REQUIRED', dimensions: ['partition_count','file_count','scanned_bytes','row_width','cold_warm_cache','hms_latency','concurrent_load','resource_window'], fullTableCountRequired: false },
    negativeFixtures: ['column_restricted_identity','hidden_sort_column','float_double_binary_complex','two_level_partition','lost_response','view_file_change','publication_change','authorization_narrowing'],
    sources } };
}

function main() {
  const args = process.argv.slice(2); const opts = {};
  for (let i = 0; i < args.length; i += 2) { if (!args[i + 1]) throw new Error(`Missing value: ${args[i]}`); opts[args[i]] = args[i + 1]; }
  if (!opts['--out']) throw new Error('Usage: prepare.mjs --out <new-dir> [--site-manifest <path>] [--remote-receipt <path>]');
  const out = path.resolve(opts['--out']); if (fs.existsSync(out)) throw new Error('Refuse existing preparation directory');
  const { manifest, plan } = makePreparation({ siteManifest: opts['--site-manifest'], remoteReceipt: opts['--remote-receipt'] });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'physical-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'fixture-plan.json'), JSON.stringify(plan, null, 2) + '\n');
  console.log(JSON.stringify({ sources: manifest.sources.length, exactDdlKnown: manifest.sources.filter(s => s.status === 'verified').length,
    blocked: manifest.sources.filter(s => s.status === 'unknown').map(s => `${s.connectionId}/${s.sourceName}`), fixedViews: plan.fixedViews.length, runtimeUatExecuted: false }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
