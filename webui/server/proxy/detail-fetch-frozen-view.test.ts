import { describe, expect, it } from "vitest";
import { verifyFrozenPartitionView } from "./detail-fetch-frozen-view.js";

function fixture(extension = "orc") {
  const file = `part.${extension}`;
  const partition = { value: "2026-11-03", location: "hdfs://hdfs:8020/export/dt=2026-11-03",
    snapshotLocation: "hdfs://hdfs:8020/live/.snapshot/v1/dt=2026-11-03", files: { [file]: "a".repeat(64) } };
  return { reader: "reader", source: ["hive", "app", "detail"] as const, partitions: [partition],
    probe: { location: async () => partition.location,
      list: async () => [{ name: file, length: 10, fileId: 2, modificationTime: 3 }],
      sha256: async () => "a".repeat(64), checkAccess: async (_path: string, action: string) => action === "read" } };
}
describe("ORC frozen file proof", () => {
  it("supports ORC only when selected and retains Parquet default", async () => {
    expect(await verifyFrozenPartitionView(fixture())).toBeNull();
    expect(await verifyFrozenPartitionView({ ...fixture(), format: "orc" })).toMatch(/^[a-f0-9]{64}$/);
    expect(await verifyFrozenPartitionView(fixture("parquet"))).toMatch(/^[a-f0-9]{64}$/);
  });
  it("rejects changed hashes, writable paths and missing files", async () => {
    for (const change of [
      { sha256: async () => "b".repeat(64) },
      { checkAccess: async () => true },
      { list: async () => [] }
    ]) {
      const input = fixture();
      expect(await verifyFrozenPartitionView({ ...input, format: "orc", probe: { ...input.probe, ...change } })).toBeNull();
    }
  });
});
