// Run in the candidate through tsx. Reads source and YAML references only.
// Never opens a password file or prints a credential/config object.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {assertSecretPasswordRelPath} from '/app/webui/server/fs-safe.ts';
import {readDirectConnectionConfig} from '/app/webui/server/catalog-show.ts';
import {splitCatalogDatabase} from '/app/webui/server/catalog-database.ts';
const require = createRequire(import.meta.url);
const {parse} = require('/app/webui/node_modules/yaml');
const root = '/data/lucy';
const yaml = parse(await fs.readFile(path.join(root, 'ktx.yaml'), 'utf8'));
const connections = [];
for (const id of ['orc-fixed', 'hive-jd', 'hive-1', 'doris-main']) {
  const conn = yaml.connections?.[id];
  const item = {id, exists: Boolean(conn), driver: conn?.driver, database: conn?.database,
    catalogScope: splitCatalogDatabase(conn?.database), secretBytesReadByDiagnostic: false};
  if (typeof conn?.password === 'string' && conn.password.startsWith('file:')) {
    const ref = conn.password.slice(5);
    const relative = path.isAbsolute(ref) ? path.relative(path.resolve(root), ref) : ref;
    item.passwordReferencePath = ref;
    item.relativePasswordReference = relative.replaceAll(path.sep, '/');
    try {
      item.whitelistedRelativePath = assertSecretPasswordRelPath(item.relativePasswordReference);
      item.whitelistAccepted = true;
      item.directConfigFunction = 'Not called for accepted paths, to avoid secret-byte reads';
    } catch (error) {
      item.whitelistAccepted = false;
      item.whitelistError = {name: error.name, code: error.code, message: error.message};
      // Pure whitelist rejection is proven above. The real function will throw
      // at that boundary, before secret target resolution/open/read.
      try {
        await readDirectConnectionConfig(root, id);
        item.directConfigFunction = 'Unexpected success';
      } catch (directError) {
        item.directConfigFunctionError = {name: directError.name, code: directError.code, message: directError.message};
      }
    }
  } else item.referenceKind = 'Not a file reference; value omitted';
  connections.push(item);
}
const names = ['detail-fetch-ordinal','detail-fetch-source','detail-fetch-source-config',
  'detail-fetch-frozen-view','detail-grain','doris-detail-compile','mcp-proxy'];
const files = names.map(n => 'webui/server/proxy/' + n + '.ts');
const supporting = ['webui/server/fs-safe.ts','webui/server/catalog-show.ts',
  'webui/server/catalog-database.ts','webui/server/proxy/detail-fetch-doris.ts'];
const hashes = {};
for (const filename of [...files, ...supporting]) {
  hashes[filename] = crypto.createHash('sha256').update(await fs.readFile('/app/' + filename)).digest('hex');
}
console.log(JSON.stringify({capturedAt:new Date().toISOString(),projectRoot:root,
  diagnosticKind:'Runtime pure whitelist and guaranteed-rejected direct-function probes; no password file opens',
  passwordContentsRead:false,connections,primaryRuntimeFiles:files,supportingRuntimeFiles:supporting,runtimeSha256:hashes}));
