import { readFile } from "node:fs/promises";
import { z } from "zod";

const atom = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/).max(128);
const configSchema = z.object({
  sources: z.array(z.object({
    connectionId: atom,
    sourceName: atom,
    hs2ConnectionId: atom,
    metastoreUri: z.string().regex(/^thrift:\/\/[A-Za-z0-9_.-]+:\d+$/),
    hdfsAuthority: z.string().regex(/^[A-Za-z0-9_.-]+:\d+$/),
    reader: atom,
    nameNode: z.string().url(),
    dataNodes: z.array(z.string().url()),
    partitionKey: atom,
    format: z.enum(["parquet", "orc"]).default("parquet"),
    pagingMode: z.enum(["keyset", "frozen_ordinal"]).default("keyset"),
    partitions: z.array(z.object({
      value: atom,
      location: z.string().startsWith("hdfs://"),
      snapshotLocation: z.string().startsWith("hdfs://"),
      files: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/))
    }).strict()).min(1)
  }).strict())
}).strict();

export type FrozenDetailSourceConfig = z.infer<typeof configSchema>["sources"][number];

export function frozenDetailConfigured(): boolean {
  return Boolean(process.env.LUCY_FROZEN_DETAIL_CONFIG?.trim());
}

/** Static validation is also used by the operator preflight. Runtime binding,
 * reader permissions and immutable-file proofs are still checked per page. */
export async function readFrozenDetailSources(location: string): Promise<FrozenDetailSourceConfig[]> {
  const parsed = configSchema.safeParse(JSON.parse(await readFile(location, "utf8")));
  if (!parsed.success) throw new Error("Invalid frozen detail configuration");
  const seen = new Set<string>();
  for (const source of parsed.data.sources) {
    const key = JSON.stringify([source.connectionId, source.sourceName]);
    if (seen.has(key) || new Set(source.partitions.map(({ value }) => value)).size !== source.partitions.length) {
      throw new Error("Duplicate frozen detail source or partition");
    }
    seen.add(key);
  }
  return parsed.data.sources;
}

export async function readFrozenDetailSource(connectionId: string, sourceName: string): Promise<FrozenDetailSourceConfig | null> {
  const location = process.env.LUCY_FROZEN_DETAIL_CONFIG?.trim();
  if (!location) return null;
  const matches = (await readFrozenDetailSources(location)).filter((source) => source.connectionId === connectionId && source.sourceName === sourceName);
  return matches.length === 1 ? matches[0] : null;
}
