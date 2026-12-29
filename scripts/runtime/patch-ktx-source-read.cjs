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
const adapter = path.join(dir, 'ktx-source-read.mjs');
const contents = fs.readFileSync(path.join(__dirname, 'ktx-source-read.mjs'));
if (!contents.toString().includes('export function createLucySourceReader(')) {
  throw new Error('Missing source reader implementation');
}
fs.writeFileSync(adapter, contents);
fs.chmodSync(adapter, 0o644);
if (fresh) fs.writeFileSync(file, src.replace(anchor, () => replacement));
