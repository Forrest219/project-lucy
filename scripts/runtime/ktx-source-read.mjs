// Installed beside the 0.16.0 local MCP ports. sl_read_source and sl_query use this
// adapter. KTX still resolves the records, including overlays and broken files.
import { createHash } from 'node:crypto';
import { serialize, deserialize } from 'node:v8';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 4096;
const MIN_BYTES = 128 * 1024;
const LARGE_DIRECTORY = 256;
const BATCH_MS = 25;
const MAX_SCANS = 2;
const READ_WIDTH = 8;
const MAX_ORIGINAL_READS = 2;
// The KTX port passes no caller signal or deadline. Match the maximum
// callUpstreamTool window for admission only, never time out active work.
const FALLBACK_WAIT_MS = 10_000;
const fallbackTimeout = () => new DOMException('KTX source fallback queue timed out', 'TimeoutError');

export function createLucySourceReader({ load, ...ports }) {
  return createSnapshotReader(ports, async (project, connectionId, retain) => {
    const records = await load(project, { connectionId });
    const byName = new Map();
    let retained = 0;
    for (const record of records) {
      retained += Buffer.byteLength(record.yaml) + Buffer.byteLength(record.name);
      if (retained > MAX_BYTES || byName.has(record.name)) {
        return name => {
          const row = records.find(record => record.name === name);
          return row ? { name: row.name, yaml: row.yaml } : null;
        };
      }
      byName.set(record.name, record.yaml);
    }
    const lookup = yamlLookup(byName);
    retain(lookup);
    return lookup;
  });
}

// Build the cached closure outside the loader so it never retains the snapshot.
function yamlLookup(byName) {
  return name => {
    const yaml = byName.get(name);
    return yaml === undefined ? null : { name, yaml };
  };
}

const copyWire = bytes => () => deserialize(bytes);

// Only the connection-wide compiler input is reusable. The upstream loader
// validates the complete graph and resolves all joins. Query policy, compilation
// and execution still run separately for every request. V8 preserves undefined,
// NaN and signed zero and gives each consumer an independent object graph.
export function createLucyComputableSources({ original, ...ports }) {
  const read = createSnapshotReader({
    ...ports,
    original: (project, input) => original(project, input.connectionId)
  }, async (project, connectionId, retain) => {
    const sources = await original(project, connectionId);
    const bytes = serialize(sources);
    const copy = copyWire(bytes);
    if (bytes.length <= MAX_BYTES) retain(copy);
    return copy;
  });
  return (project, connectionId) => read(project, { connectionId });
}

function createSnapshotReader({ original, assertSafeConnectionId, isSlYamlPath, federated }, projectSnapshot) {
  // One bounded projection per port, no query or authorization state.
  // Expiry limits retention, never authorizes a hit.
  let cached;
  let expiry;
  const expire = () => { cached = undefined; };
  const projects = new WeakMap();

  async function scan(project, connectionId, schedule) {
    const dir = 'semantic-layer/' + connectionId;
    const listed = await project.fileStore.listFiles(dir);
    const paths = listed.files.filter(isSlYamlPath).sort();
    if (paths.length > MAX_FILES) return null;
    // A size hint only affects scheduling. Never use it to authorize a hit.
    const large = paths.length >= LARGE_DIRECTORY;
    if (large) schedule.largeConnection = connectionId;
    else if (schedule.largeConnection === connectionId) schedule.largeConnection = undefined;

    const snapshot = new Map();
    const hash = createHash('sha256');
    let size = 0;
    const width = large ? READ_WIDTH : 1;
    for (let i = 0; i < paths.length; i += width) {
      const group = paths.slice(i, i + width);
      const results = await Promise.allSettled(group.map(async path => project.fileStore.readFile(path)));
      // Observe errors, fallback conditions and digest input in sorted order,
      // even when reads complete out of order. Drain all reads before release.
      for (const [j, result] of results.entries()) {
        if (result.status === 'rejected') throw result.reason;
        const path = group[j];
        const { content } = result.value;
        if (typeof content !== 'string' || snapshot.has(path)) return null;
        size += Buffer.byteLength(content);
        if (size > MAX_BYTES) return null;
        hash.update(JSON.stringify([path, content.length])).update(content, 'utf16le');
        snapshot.set(path, { content });
      }
    }
    const digest = hash.digest('hex');
    if (cached && cached.project.deref() === project && cached.connectionId === connectionId && cached.digest === digest) {
      return cached.lookup;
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
    const lookup = await projectSnapshot({ fileStore }, connectionId, candidate => {
      if (size < MIN_BYTES) return;
      cached = { project: new WeakRef(project), connectionId, digest, lookup: candidate };
      clearTimeout(expiry);
      expiry = setTimeout(expire, 60_000);
      expiry.unref();
    });
    return lookup;
  }

  async function collect(project, connectionId, schedule, queue) {
    // Coalesce same-turn calls on a cold connection. Only known large
    // directories wait across turns for staggered MCP requests.
    if (schedule.largeConnection === connectionId) await new Promise(resolve => setTimeout(resolve, BATCH_MS));
    else await Promise.resolve();
    if (queue.active >= MAX_SCANS) await new Promise(resolve => { queue.resume = resolve; });

    // Seal membership BEFORE even calling listFiles. A later request must
    // start from a fresh listing, including when another scan is still busy.
    queue.pending = undefined;
    queue.active++;
    try {
      return await scan(project, connectionId, schedule);
    } finally {
      queue.active--;
      queue.resume?.();
      queue.resume = undefined;
      if (!queue.active && !queue.pending) schedule.queues.delete(connectionId);
    }
  }

  // Even a single oversize batch can fan out into many full KTX reloads.
  // Share slots across all connections of this project, outside the fast path.
  async function fallback(project, input, schedule, deadline) {
    if (schedule.running < MAX_ORIGINAL_READS) {
      schedule.running++;
    } else {
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw fallbackTimeout();
      await new Promise((resolve, reject) => {
        const admit = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          schedule.waiting.delete(admit);
          reject(fallbackTimeout());
        }, Math.ceil(remaining));
        schedule.waiting.add(admit);
      });
    }
    try {
      // A delayed timer may lose the race with a slot handoff. Never return
      // null for expiry: it would be mistaken for evidence of a missing source.
      if (performance.now() >= deadline) throw fallbackTimeout();
      return await original(project, input);
    } finally {
      // Transfer this slot directly to the oldest live waiter, even on failure.
      const next = schedule.waiting.values().next().value;
      if (next) {
        schedule.waiting.delete(next);
        next();
      } else {
        schedule.running--;
      }
    }
  }

  return async (project, input) => {
    const deadline = performance.now() + FALLBACK_WAIT_MS;
    let schedule = projects.get(project);
    if (!schedule) {
      schedule = { queues: new Map(), running: 0, waiting: new Set() };
      projects.set(project, schedule);
    }
    if (input.connectionId === federated || process.env.LUCY_DISABLE_SOURCE_READ_REUSE === '1') {
      return fallback(project, input, schedule, deadline);
    }
    const connectionId = assertSafeConnectionId(input.connectionId);
    let queue = schedule.queues.get(connectionId);
    if (!queue) {
      queue = { active: 0 };
      schedule.queues.set(connectionId, queue);
    }
    queue.pending ??= collect(project, connectionId, schedule, queue);
    const lookup = await queue.pending;
    return lookup ? lookup(input.sourceName) : fallback(project, input, schedule, deadline);
  };
}
