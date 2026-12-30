// REQ-0310 / REQ-0148. Retire once upstream supports content-coherent bulk reads.
const fs = require('node:fs');
const path = require('node:path');
const dist = process.env.KTX_DIST_ROOT || '/usr/local/lib/node_modules/@kaelio/ktx/dist';
const pkg = JSON.parse(fs.readFileSync(path.join(dist, '../package.json'), 'utf8'));
if (pkg.name !== '@kaelio/ktx' || pkg.version !== '0.16.0') {
  throw new Error('Source read patch supports only @kaelio/ktx 0.16.0');
}
const dir = path.join(dist, 'context/mcp');
const file = path.join(dir, 'local-project-ports.js');
const src = fs.readFileSync(file, 'utf8');
const marker = 'lucy-source-read-v1';
const anchor = "import { readLocalSlSource } from '../../context/sl/local-sl.js';";
const replacement = `// ${marker}
import { readLocalSlSource as original, loadLocalSlSourceRecords as load } from '../../context/sl/local-sl.js';
import { FEDERATED_CONNECTION_ID as federated } from '../connections/federation.js';
import { isSlYamlPath } from '../sl/source-files.js';
import { createLucySourceReader } from './ktx-source-read.mjs';
const readLocalSlSource = createLucySourceReader({ original, load, assertSafeConnectionId, isSlYamlPath, federated });`;
const count = text => src.split(text).length - 1;
if (count('const source = await readLocalSlSource(project, {') !== 1 ||
    count('return source ? { sourceName: source.name, yaml: source.yaml } : null;') !== 1) {
  throw new Error('Expected the pinned MCP source reader and name/YAML projection');
}
const fresh = count(marker) === 0 && count(anchor) === 1;
if (!fresh && !(count(anchor) === 0 && count(marker) === 1 && count(replacement) === 1)) {
  throw new Error('Expected one KTX source read import or one complete patch');
}
// The Lucy proxy cannot remove KTX's repeated YAML projection. Adapt only
// the pinned MCP invocation, leaving the CLI and other compiler callers alone.
function patchOnce(source, tag, before, after) {
  const occurrences = text => source.split(text).length - 1;
  if (occurrences(tag) === 0 && occurrences(before) === 1) {
    return source.replace(before, () => after);
  }
  if (occurrences(tag) === 1 && occurrences(after) === 1 && occurrences(before) === 0) return source;
  throw new Error('Expected exactly one pinned KTX query anchor or complete patch: ' + tag);
}
const queryFile = path.join(dist, 'context/sl/local-query.js');
const query = fs.readFileSync(queryFile, 'utf8');
const loader = `async function loadComputableSources(project, connectionId) {
    const records = (await loadLocalSlSourceRecords(project, { connectionId })).filter((record) => record.source.table || record.source.sql);
    const knownSourceNames = new Set(records.map((record) => record.source.name));
    return records.map((record) => toResolvedWire(withResolvableJoinsOnly(record.source, knownSourceNames)));
}`;
if (query.split(loader).length !== 2 ||
    query.split('const sources = await loadComputableSources(project, connectionId);').length !== 2 ||
    count('return await compileLocalSlQuery(project, {') !== 1) {
  throw new Error('Expected pinned KTX source projection and query invocation');
}
const patchedQuery = patchOnce(query, 'lucy-query-input-v1',
  'export async function compileLocalSlQuery(project, options) {',
  `// lucy-query-input-v1
import { isSlYamlPath } from './source-files.js';
import { createLucyComputableSources } from '../mcp/ktx-source-read.mjs';
const loadMcpSources = createLucyComputableSources({
    original: loadComputableSources, assertSafeConnectionId, isSlYamlPath, federated: FEDERATED_CONNECTION_ID
});
export function compileLocalSlQuery(project, options) {
    return compileWithSourceLoader(project, options, loadComputableSources);
}
export function compileLucyMcpSlQuery(project, options) {
    return compileWithSourceLoader(project, options, loadMcpSources);
}
async function compileWithSourceLoader(project, options, loadComputableSources) {`);
const patchedPorts = patchOnce(fresh ? src.replace(anchor, () => replacement) : src, 'lucy-query-port-v1',
  "import { compileLocalSlQuery } from '../../context/sl/local-query.js';",
  `// lucy-query-port-v1
import { compileLucyMcpSlQuery as compileLocalSlQuery } from '../../context/sl/local-query.js';`);
const adapter = path.join(dir, 'ktx-source-read.mjs');
const contents = fs.readFileSync(path.join(__dirname, 'ktx-source-read.mjs'));
if (!contents.toString().includes('export function createLucySourceReader(') ||
    !contents.toString().includes('export function createLucyComputableSources(')) {
  throw new Error('Missing source reader implementation');
}
fs.writeFileSync(adapter, contents);
fs.chmodSync(adapter, 0o644);
if (patchedQuery !== query) fs.writeFileSync(queryFile, patchedQuery);
if (patchedPorts !== src) fs.writeFileSync(file, patchedPorts);
