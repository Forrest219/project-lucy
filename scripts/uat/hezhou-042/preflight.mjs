#!/usr/bin/env node
// Read-only collector for an explicitly selected LOCAL candidate. No lifecycle actions.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { toolPayload, isToolError, sanitize } from './protocol.mjs';
import { REPO } from './prepare.mjs';
import { validateManifest, collectLocalStructures, validateLocalBindings, assessStructureReceipt } from './local-structure.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const requiredServices = ['fe', 'hms', 'hdfs'];
export function localUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1','[::1]'].includes(url.hostname)
      || url.username || url.password) throw new Error('Only unauthenticated numeric loopback URLs are allowed; localhost/DNS aliases are unproven');
  return url;
}
export function validateCandidateEndpoints(candidate, { api, mcp }) {
  const apiUrl = localUrl(api), mcpUrl = localUrl(mcp);
  if (apiUrl.protocol !== 'http:' || mcpUrl.protocol !== 'http:') throw new Error('BLOCKED: TLS/reverse-proxy topology is not proven by a direct Docker port binding');
  if (mcpUrl.pathname !== '/mcp' || mcpUrl.search || mcpUrl.hash || apiUrl.search || apiUrl.hash) throw new Error('BLOCKED: unsupported candidate endpoint path/query');
  const env = Object.fromEntries((candidate.Config?.Env ?? []).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)]; }));
  const exposed = candidate.NetworkSettings?.Ports ?? {};
  const result = {};
  for (const [kind, url, internal] of [['api', apiUrl, env.LUCY_WEBUI_PORT ?? '5174'], ['mcp', mcpUrl, env.LUCY_PROXY_PORT ?? '7879']]) {
    const port = Number(url.port || 80); const bindings = exposed[`${internal}/tcp`] ?? [];
    const hostname = url.hostname;
    const addresses = hostname === '[::1]' ? ['::', '::1'] : hostname === '127.0.0.1' ? ['', '0.0.0.0', '127.0.0.1'] : ['', '0.0.0.0', '127.0.0.1', '::', '::1'];
    const matches = bindings.filter(binding => Number(binding.HostPort) === port && addresses.includes(binding.HostIp ?? ''));
    if (!matches.length) throw new Error(`BLOCKED: ${kind} URL is not published by the selected candidate container`);
    result[kind] = { internalPort: Number(internal), publishedPort: port, loopbackHost: hostname };
  }
  return { status: 'PASS', ...result };
}
export function assessPreflight(observation, { imageDigest, project, expectedSources, structureContext,
  analysisOnly = false, maxAgeMs = 300000, now = Date.now() }) {
  const checks = [];
  const add = (id, pass, detail) => checks.push({ id, verdict: pass ? 'PASS' : 'BLOCKED', detail });
  add('fresh-observation', Number.isFinite(Date.parse(observation.capturedAt)) && now - Date.parse(observation.capturedAt) <= maxAgeMs
    && now >= Date.parse(observation.capturedAt), 'Historical runtime receipts cannot substitute a current preflight.');
  add('candidate-image', observation.candidate?.imageId === imageDigest, 'Bind actual image ID, not tag.');
  add('candidate-project', observation.candidate?.project === project, 'Only this explicit Compose project is inspected.');
  add('candidate-endpoints', observation.endpointBinding?.status === 'PASS', 'API/MCP URLs must map to this exact container published application ports.');
  add('data-services', requiredServices.every(service => observation.dataServices?.some(s => s.service === service && s.running && s.mounts?.length)), 'FE/HMS/HDFS actual running state and named volume bindings.');
  add('doris-catalog-read', observation.doris?.status === 'PASS' && observation.doris.catalogs?.length > 0, 'SELECT 1 and SHOW CATALOGS are independent of Lucy health.');
  add('hdfs-metadata-read', observation.hdfs?.status === 'PASS', 'Read metadata using the selected Compose HDFS service.');
  add('publication-authority', observation.authority?.state === 'proven', 'Metadata readability and reindex submission do not prove published query readiness.');
  add('execution-config', observation.runtime?.requestedDigest && observation.runtime.requestedDigest === observation.runtime.verifiedDigest,
    'A stale verification digest is not a current execution acknowledgement.');
  add('instructions-observed', observation.initialize?.instructionsLength > 0, 'Record real handshake separately from health instruction-source status.');
  const sourceKeys = observation.sources?.map(s => `${s.connectionId}/${s.sourceName}`) ?? [];
  const expectedKeys = expectedSources?.map(s => `${s.connectionId}/${s.sourceName}`);
  const sourceSetValid = sourceKeys.length === 17 && new Set(sourceKeys).size === 17
    && (!expectedKeys || (expectedKeys.length === 17 && expectedKeys.every(k => sourceKeys.includes(k))));
  add('source-canaries', sourceSetValid && observation.sources.every(source => source.canary === 'PASS'),
    'One-row queries prove source executability only, not full task correctness.');
  let structures = { verdict: 'BLOCKED', reason: analysisOnly || observation.analysisOnly
    ? 'offline_observation_cannot_create_runtime_proof' : 'fresh_bound_structure_context_missing', sources: [] };
  if (!analysisOnly && !observation.analysisOnly && structureContext && observation.structureReceipt) {
    try {
      structures = assessStructureReceipt({ manifestBytes: structureContext.manifestBytes, receipt: observation.structureReceipt,
        project: observation.dataProject, currentBindings: structureContext.currentBindings, maxAgeMs, now });
    } catch { structures = { verdict: 'BLOCKED', reason: 'structure_contract_or_receipt_invalid', sources: [] }; }
  }
  const structureKeys = structures.sources.map(source => `${source.connectionId}/${source.sourceName}`);
  const structuresMatchSources = structureKeys.length === 17 && new Set(structureKeys).size === 17
    && sourceKeys.every(identity => structureKeys.includes(identity));
  add('exact-target-structures', sourceSetValid && structuresMatchSources && structures.verdict === 'PASS',
    'Recomputed manifest/physical identity/type/order/nullable/partition/time proofs must match fresh bound Docker inspections. Input verified booleans and offline observations never substitute this proof.');
  add('resource-window', observation.resources?.availableBytes > observation.resources?.lowWaterBytes && observation.resources.lowWaterBytes > 0,
    'The full performance run must retain continuous resource sampling.');
  return { schemaVersion: 1, scope: analysisOnly || observation.analysisOnly
    ? 'Offline observation analysis only; no new runtime proof' : 'Local preflight only; not release/UAT PASS',
    verdict: checks.every(c => c.verdict === 'PASS') ? 'PASS' : 'BLOCKED', checks, structures };
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('Docker read command failed'); // Do not echo command stderr/config.
  return result.stdout;
}
async function http(url, body, headers = {}) {
  const started = performance.now();
  try {
    const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const raw = await response.text(); let data;
    try { data = JSON.parse(raw); } catch {
      const messages = raw.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5).trim())); data = messages.at(-1) ?? {};
    }
    return { http: response.status, body: data, ms: Math.round(performance.now() - started), sessionId: response.headers.get('mcp-session-id'), cookie: response.headers.get('set-cookie') };
  } catch (error) { return { http: null, body: {}, transportError: error.name, ms: Math.round(performance.now() - started) }; }
}

async function collect(opts, manifestBytes) {
  const { manifest } = validateManifest(manifestBytes);
  const api = localUrl(opts['--api']); const mcp = localUrl(opts['--mcp']);
  const candidate = JSON.parse(docker(['inspect', opts['--container']]))[0];
  if (candidate.Config?.Labels?.['com.docker.compose.project'] !== opts['--project']) throw new Error('Candidate belongs to a different Compose project');
  if (!candidate.State?.Running) throw new Error('Candidate is not running');
  const observation = { schemaVersion: 1, capturedAt: new Date().toISOString(), localOnly: true, mutationPerformed: false,
    candidate: { name: opts['--container'], project: opts['--project'], imageId: candidate.Image, mounts: candidate.Mounts.map(m => ({ name: m.Name, destination: m.Destination, readOnly: !m.RW })) },
    dataProject: opts['--data-project'], dataServices: [], sources: [], fullTasksVerified: false };
  // Fail before any HTTP request or private credential read: inspecting A must not query B.
  try { observation.endpointBinding = validateCandidateEndpoints(candidate, { api: api.href, mcp: mcp.href }); }
  catch (error) { observation.endpointBinding = { status: 'BLOCKED', reason: error.message }; return { observation }; }
  let structureBindings;
  try {
    structureBindings = JSON.parse(fs.readFileSync(opts['--structure-bindings'], 'utf8'));
    observation.structureReceipt = await collectLocalStructures({ manifestBytes, bindings: structureBindings,
      project: opts['--data-project'] });
  } catch (error) { observation.structureCollection = { status: 'BLOCKED', errorType: error.name }; }
  const structures = new Map((observation.structureReceipt?.assessment?.sources ?? [])
    .map(source => [`${source.connectionId}/${source.sourceName}`, source]));
  observation.sources = manifest.sources.map(source => ({ connectionId: source.connectionId, sourceName: source.sourceName,
    ...(structures.get(`${source.connectionId}/${source.sourceName}`) ?? { contractKnown: source.status === 'verified',
      localRuntimeVerified: false, localStructureStatus: 'BLOCKED', reasons: ['structure_collection_unavailable'] }),
    canary: 'BLOCKED', reason: 'mcp_credentials_not_supplied' }));
  const sourceObservations = new Map(observation.sources.map(source => [`${source.connectionId}/${source.sourceName}`, source]));
  const ids = docker(['ps', '--filter', `label=com.docker.compose.project=${opts['--data-project']}`, '--format', '{{.ID}}']).trim().split(/\s+/).filter(Boolean);
  let selectedFePorts = [];
  for (const id of ids) {
    const item = JSON.parse(docker(['inspect', id]))[0];
    if (item.Config?.Labels?.['com.docker.compose.service'] === 'fe') selectedFePorts = (item.NetworkSettings?.Ports?.['9030/tcp'] ?? [])
      .filter(p => ['', '0.0.0.0', '127.0.0.1'].includes(p.HostIp ?? '')).map(p => Number(p.HostPort));
    observation.dataServices.push({ service: item.Config?.Labels?.['com.docker.compose.service'], running: item.State?.Running,
      mounts: item.Mounts.filter(m => m.Type === 'volume').map(m => ({ name: m.Name, destination: m.Destination })) });
  }
  observation.health = sanitize((await http(new URL('/api/health', api))).body);
  observation.version = (await http(new URL('/api/version', api))).body;
  try {
    const conf = opts['--compose-file'];
    const argv = ['compose', '-p', opts['--data-project'], '-f', conf, 'exec', '-T', '-e', 'HADOOP_CONF_DIR=/fixture-conf', 'hdfs', '/opt/hadoop/bin/hdfs', 'dfs', '-ls', '/fixtures'];
    const listing = docker(argv); observation.hdfs = { status: 'PASS', metadataSha256: sha(listing), chars: listing.length };
    const require = createRequire(path.join(REPO, 'webui/package.json')); const mysql = require('mysql2/promise');
    const dorisPort = Number(opts['--doris-port'] ?? 19130);
    if (!selectedFePorts.includes(dorisPort)) throw new Error('Local Doris port does not bind the selected data project FE');
    const password = opts['--doris-password-file'] ? fs.readFileSync(opts['--doris-password-file'], 'utf8') : '';
    // Preserve arbitrary password bytes; the fixture generator must supply canonical bytes.
    const connection = await mysql.createConnection({ host: '127.0.0.1', port: dorisPort, user: opts['--doris-user'] ?? 'root', password,
      connectTimeout: 8000, supportBigNumbers: true, bigNumberStrings: true });
    try {
      await connection.query('SET query_timeout=10'); await connection.query('SELECT 1');
      const [catalogs] = await connection.query('SHOW CATALOGS');
      observation.doris = { status: 'PASS', catalogs: catalogs.map(c => ({ name: c.CatalogName ?? c.Name, type: c.Type })), queryRowsPersisted: false };
    } finally { await connection.end(); }
  } catch (error) { observation.doris ??= { status: 'BLOCKED', errorType: error.name }; observation.hdfs ??= { status: 'BLOCKED', errorType: error.name }; }
  const credentials = opts['--credentials-file'] ? JSON.parse(fs.readFileSync(opts['--credentials-file'], 'utf8')) : null;
  if (credentials) {
    const login = await http(new URL('/api/auth/login', api), { adminId: credentials.adminId, password: credentials.password }, { Origin: api.origin });
    if (login.http === 200 && login.cookie) {
      const headers = { Cookie: login.cookie.split(/,(?=\s*[^;,=]+=)/).map(v => v.split(';')[0]).join('; '), Origin: api.origin };
      const authority = (await http(new URL('/api/semantic-assets/publish-authority', api), undefined, headers)).body?.data;
      const runtime = (await http(new URL('/api/admin/mcp-runtime/status', api), undefined, headers)).body?.data;
      observation.authority = authority ? { state: authority.state, generation: authority.generation } : null;
      observation.runtime = { requestedDigest: runtime?.config?.ktxYamlDigest, verifiedDigest: runtime?.execution?.verification?.digest,
        status: runtime?.execution?.status, activation: runtime?.execution?.activation };
    }
    const token = credentials.tokens?.interactive;
    if (token) {
      let serial = 0, session;
      const rpc = async (method, params) => {
        const result = await http(mcp, { jsonrpc: '2.0', ...(!method.startsWith('notifications/') ? { id: ++serial } : {}), method, params }, { Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream', ...(session ? { 'Mcp-Session-Id': session } : {}) });
        session = result.sessionId ?? session; return result;
      };
      const initialized = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'hezhou-042-preflight', version: '1' } });
      observation.initialize = { http: initialized.http, instructionsLength: initialized.body?.result?.instructions?.length ?? 0,
        instructionsSha256: sha(initialized.body?.result?.instructions ?? '') };
      await rpc('notifications/initialized', {});
      const listed = await rpc('tools/list', {});
      observation.visibleTools = (listed.body?.result?.tools ?? []).map(t => t.name).filter(n => typeof n === 'string');
      for (const source of manifest.sources) {
        const field = source.columns[0]?.name; const entries = Object.entries(source.originalFilterValues ?? {});
        const partition = source.partitionKeys[0]; const values = entries.find(([key]) => key === partition)?.[1];
        const args = { connectionId: source.connectionId, dimensions: field ? [{ field: `${source.sourceName}.${field}` }] : [],
          filters: partition && values?.length ? [{ field: `${source.sourceName}.${partition}`, op: 'eq', value: values[0] }] : [], limit: 1 };
        if (!observation.visibleTools.includes('lucy_query') || !field || (partition && !values?.length)) {
          Object.assign(sourceObservations.get(`${source.connectionId}/${source.sourceName}`), {
            canary: 'BLOCKED', reason: 'query_tool_not_visible_or_no_verified_field_or_original_partition_value' }); continue;
        }
        const response = await rpc('tools/call', { name: 'lucy_query', arguments: args }); const p = toolPayload(response);
        Object.assign(sourceObservations.get(`${source.connectionId}/${source.sourceName}`), {
          canary: !isToolError(response) && Array.isArray(p.rows) ? 'PASS' : 'BLOCKED', request: args,
          reason: !isToolError(response) && Array.isArray(p.rows) ? null : 'source_canary_unavailable',
          returnedRowCount: Array.isArray(p.rows) ? p.rows.length : null, response: sanitize({ http: response.http, body: response.body }), ms: response.ms });
      }
    }
  }
  // Explicit host resource proof is supplied by the selected data project's HDFS container.
  try {
    const mem = docker(['compose','-p',opts['--data-project'],'-f',opts['--compose-file'],'exec','-T','hdfs','cat','/proc/meminfo']);
    const available = /^MemAvailable:\s+(\d+)\s+kB/m.exec(mem);
    observation.resources = { availableBytes: available ? Number(available[1]) * 1024 : null, lowWaterBytes: Number(opts['--low-water-bytes'] ?? 1073741824), sampledAt: new Date().toISOString() };
  } catch { observation.resources = { availableBytes: null, lowWaterBytes: null }; }
  let structureContext;
  if (structureBindings) {
    try { structureContext = { manifestBytes,
      currentBindings: await validateLocalBindings({ manifestBytes, bindings: structureBindings, project: opts['--data-project'] }) }; }
    catch (error) { observation.structureReinspection = { status: 'BLOCKED', errorType: error.name }; }
  }
  return { observation, structureContext };
}

async function main() {
  const args = process.argv.slice(2); const opts = {};
  for (let i = 0; i < args.length; i += 2) { if (!args[i + 1]) throw new Error(`Missing value: ${args[i]}`); opts[args[i]] = args[i + 1]; }
  for (const key of ['--manifest','--out','--project','--image-digest']) if (!opts[key]) throw new Error(`Required: ${key}`);
  const out = path.resolve(opts['--out']); if (fs.existsSync(out)) throw new Error('Refuse existing receipt');
  const manifestBytes = fs.readFileSync(opts['--manifest']);
  const { manifest } = validateManifest(manifestBytes);
  let observation, structureContext;
  if (opts['--observations']) {
    observation = JSON.parse(fs.readFileSync(opts['--observations'], 'utf8'));
    observation.analysisOnly = true;
  }
  else {
    for (const key of ['--api','--mcp','--container','--data-project','--compose-file','--structure-bindings']) if (!opts[key]) throw new Error(`Collector required: ${key}`);
    ({ observation, structureContext } = await collect(opts, manifestBytes));
  }
  const assessment = assessPreflight(observation, { project: opts['--project'], imageDigest: opts['--image-digest'],
    expectedSources: manifest.sources, structureContext, analysisOnly: Boolean(opts['--observations']) });
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify({ observation, assessment }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ verdict: assessment.verdict, blockedChecks: assessment.checks.filter(c => c.verdict !== 'PASS').map(c => c.id), mutationPerformed: false }));
  process.exitCode = assessment.verdict === 'PASS' ? 0 : 2;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
