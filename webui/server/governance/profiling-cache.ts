import { digest, type JoinProfileReader } from "../join-inference.js";
import path from "node:path";
import { readCatalogYamlEntry } from "../catalog-yaml-cache.js";
import type { TableScope } from "./pruning-contract.js";
import type { Profile } from "./profiling-statistics.js";

const TTL = 300_000;
const BYTE_BUDGET = 16 * 1024 * 1024;
type Entry = {
  root: string; scope: TableScope; source: string; version: string; limit: number; profile: Profile;
  exposed: ReadonlySet<string>; expires: number; bytes: number;
};
const entries = new Map<string, Entry>();
let bytes = 0;

function remove(key: string, entry: Entry) {
  bytes -= entry.bytes;
  entries.delete(key);
}

function prune() {
  const now = Date.now();
  for (const [key, entry] of entries) if (entry.expires <= now) remove(key, entry);
}

// Use the same catalog revision captured when validating the actual target.
// Keep it process-local. ConnectionInfo omits identities, policy and local paths.
export async function readProfileConfigRevision(root: string) {
  return (await readCatalogYamlEntry(path.join(root, "ktx.yaml"))).digest;
}

export function profileVersion(
  configRevision: string, generationId: string, exposureDigest: string | null, manifest: string | undefined, source: string
) {
  return digest([generationId, exposureDigest, manifest, source, configRevision]);
}

export function rememberProfile(data: Omit<Entry, "bytes" | "expires">) {
  const { root, scope, limit, profile } = data;
  prune();
  const key = JSON.stringify([root, scope.connectionId, scope.schema, scope.sourceName, limit]);
  const size = Buffer.byteLength(JSON.stringify(profile));
  const old = entries.get(key);
  if (old) remove(key, old);
  if (size > BYTE_BUDGET) return;
  for (const [id, item] of entries) {
    if (entries.size < 64 && bytes + size <= BYTE_BUDGET) break;
    remove(id, item);
  }
  entries.set(key, { ...data, scope: { ...scope }, bytes: size, expires: Date.now() + TTL });
  bytes += size;
}

export function findProfile(root: string, scope: TableScope, version: string, limit?: number) {
  prune();
  return [...entries.values()].reverse().find(e => e.root === root && e.version === version &&
    e.scope.connectionId === scope.connectionId && e.scope.schema === scope.schema &&
    e.scope.sourceName === scope.sourceName && (limit === undefined || e.limit === limit))?.profile;
}

// D6. An ordinary Join read/decision never requests a sample, and must not
// gain access to example values. A cache miss retains structural inference.
export function joinProfileReader(root: string): JoinProfileReader {
  prune();
  const sources = new Map<string, Entry>();
  for (const e of entries.values()) {
    if (e.root === root) sources.set(JSON.stringify([e.scope.connectionId, e.scope.schema, e.source]), e);
  }
  return ({ conn, schema, table }, version) => {
    const e = sources.get(JSON.stringify([conn, schema, table]));
    if (!e || e.version !== version || e.expires <= Date.now()) return;
    const exposedColumns = e.profile.columns.filter(c => e.exposed.has(c.name)).map(c => ({
      name: c.name, nullRate: c.nullRate, approxDistinct: c.approxDistinct, isUniqueCandidate: c.isUniqueCandidate
    }));
    return { version, exposedColumns };
  };
}
