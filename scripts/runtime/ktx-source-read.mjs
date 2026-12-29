// Installed beside the 0.16.0 local MCP ports. Only sl_read_source uses this
// adapter. KTX still resolves the records, including overlays and broken files.
import { createHash } from 'node:crypto';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 4096;
const MIN_BYTES = 128 * 1024;

export function createLucySourceReader({ original, load, assertSafeConnectionId, isSlYamlPath, federated }) {
  // Keep at most one connection's serialized output per daemon, never source
  // objects or negative parse results. Expiry bounds retention, not validity.
  let cached;
  let expiry;
  return async (project, input) => {
    if (input.connectionId === federated || process.env.LUCY_DISABLE_SOURCE_READ_REUSE === '1') {
      return original(project, input);
    }
    const connectionId = assertSafeConnectionId(input.connectionId);
    const dir = 'semantic-layer/' + connectionId;
    const listed = await project.fileStore.listFiles(dir);
    const paths = listed.files.filter(isSlYamlPath).sort();
    if (paths.length > MAX_FILES) return original(project, input);

    // Re-read every file on every call. A digest from an earlier listing must
    // never authorize the use of bytes read later (including same-size edits).
    const snapshot = new Map();
    const hash = createHash('sha256');
    let size = 0;
    for (const path of paths) {
      const { content } = await project.fileStore.readFile(path);
      if (typeof content !== 'string' || snapshot.has(path)) return original(project, input);
      size += Buffer.byteLength(content);
      if (size > MAX_BYTES) return original(project, input);
      hash.update(JSON.stringify([path, content.length])).update(content, 'utf16le');
      snapshot.set(path, { content });
    }
    const digest = hash.digest('hex');
    if (cached && cached.project.deref() === project && cached.connectionId === connectionId && cached.digest === digest) {
      const yaml = cached.byName.get(input.sourceName);
      return yaml === undefined ? null : { name: input.sourceName, yaml };
    }

    const fileStore = {
      listFiles: async requested => {
        if (requested !== dir) throw new Error('Unexpected KTX source directory');
        return { files: paths };
      },
      readFile: async path => {
        if (!snapshot.has(path)) throw new Error('Unexpected KTX source file');
        return snapshot.get(path);
      }
    };
    const records = await load({ fileStore }, { connectionId });
    if (size >= MIN_BYTES) {
      const byName = new Map();
      let retained = 0;
      for (const record of records) {
        retained += Buffer.byteLength(record.yaml) + Buffer.byteLength(record.name);
        if (retained > MAX_BYTES || byName.has(record.name)) break;
        byName.set(record.name, record.yaml);
      }
      if (byName.size === records.length) {
        cached = { project: new WeakRef(project), connectionId, digest, byName };
        clearTimeout(expiry);
        expiry = setTimeout(() => { cached = undefined; }, 60_000);
        expiry.unref();
      }
    }
    const row = records.find(record => record.name === input.sourceName);
    return row ? { name: row.name, yaml: row.yaml } : null;
  };
}
