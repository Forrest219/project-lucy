import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readFrozenDetailSources } from "./detail-fetch-source-config.js";

const roots: string[] = [];
const source = {
  connectionId: "doris", sourceName: "detail", hs2ConnectionId: "hs2",
  metastoreUri: "thrift://hms:9083", hdfsAuthority: "hdfs:8020", reader: "reader",
  nameNode: "http://hdfs:9870", dataNodes: ["http://hdfs:9864"], partitionKey: "dt",
  partitions: [{ value: "2026-11-03", location: "hdfs://hdfs:8020/export/dt=2026-11-03",
    snapshotLocation: "hdfs://hdfs:8020/live/.snapshot/v1/dt=2026-11-03", files: { "part.orc": "a".repeat(64) } }]
};
async function config(value: unknown) {
  const root = await mkdtemp(path.join(tmpdir(), "lucy-frozen-config-"));
  roots.push(root);
  const file = path.join(root, "config.json");
  await writeFile(file, JSON.stringify(value));
  return file;
}
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
describe("frozen source operator preflight", () => {
  it("preserves the existing Parquet keyset defaults", async () => {
    const [value] = await readFrozenDetailSources(await config({ sources: [source] }));
    expect(value).toMatchObject({ format: "parquet", pagingMode: "keyset" });
  });
  it("requires an explicit ordinal mode for ORC duplicate preservation", async () => {
    const [value] = await readFrozenDetailSources(await config({ sources: [{ ...source, format: "orc", pagingMode: "frozen_ordinal" }] }));
    expect(value).toMatchObject({ format: "orc", pagingMode: "frozen_ordinal" });
  });
  it("rejects duplicate bindings, duplicate partitions and unsupported modes", async () => {
    for (const sources of [[source, source], [{ ...source, partitions: [...source.partitions, ...source.partitions] }], [{ ...source, pagingMode: "offset_live" }]]) {
      await expect(readFrozenDetailSources(await config({ sources }))).rejects.toThrow();
    }
  });
});
