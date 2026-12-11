import { createHash } from "node:crypto";
import { stableJson } from "../config-digest.js";

export type FrozenPartition = {
  value: string;
  location: string;
  snapshotLocation: string;
  files: Readonly<Record<string, string>>;
};

type FrozenFile = { name: string; length: number; fileId: number; modificationTime: number };

type FrozenProbe = {
  location(partition: string): Promise<string | null>;
  list(directory: string): Promise<FrozenFile[]>;
  sha256(file: string): Promise<string>;
  checkAccess(file: string, action: "read" | "write"): Promise<boolean>;
};

const fileNames = {
  parquet: /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.parquet$/i,
  orc: /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.orc$/i
};
const fingerprint = /^[a-f0-9]{64}$/;

function parentDirectories(path: string): string[] {
  const uri = new URL(path);
  const segments = uri.pathname.split("/").filter(Boolean);
  return segments.map((_, index) => `${uri.protocol}//${uri.host}/${segments.slice(0, index + 1).join("/")}`);
}

/** Prove the Metastore paths, file inventory, access and content on the connection's actual view. */
export async function verifyFrozenPartitionView(input: {
  reader: string;
  source: readonly [string, string, string];
  partitions: readonly FrozenPartition[];
  probe: FrozenProbe;
  format?: "parquet" | "orc";
}): Promise<string | null> {
  const { reader, source, probe } = input;
  if (!input.partitions.length || !reader) return null;
  const found = new Set<string>();
  const proof = [];
  for (const partition of input.partitions) {
    const { value, location, snapshotLocation, files } = partition;
    if (found.has(value) || location === snapshotLocation
      || !snapshotLocation.includes("/.snapshot/") || location.includes("/.snapshot/")
      || new URL(location).protocol !== "hdfs:" || new URL(snapshotLocation).protocol !== "hdfs:"
      || new URL(location).host !== new URL(snapshotLocation).host) return null;
    found.add(value);
    if (await probe.location(value) !== location) return null;
    const names = Object.keys(files).sort();
    if (!names.length || names.some((name) => !fileNames[input.format ?? "parquet"].test(name) || !fingerprint.test(files[name]))) return null;
    const exported = (await probe.list(location)).sort((a, b) => a.name.localeCompare(b.name));
    const snapshot = (await probe.list(snapshotLocation)).sort((a, b) => a.name.localeCompare(b.name));
    const hasSameNames = (entries: FrozenFile[]) =>
      stableJson(entries.map(({ name }) => name).sort()) === stableJson(names);
    if (!hasSameNames(exported) || !hasSameNames(snapshot)) return null;

    for (const directory of parentDirectories(location)) {
      if (await probe.checkAccess(directory, "write")) return null;
    }
    for (const name of names) {
      const frozenFile = `${location}/${name}`;
      if (!await probe.checkAccess(frozenFile, "read") || await probe.checkAccess(frozenFile, "write")) return null;
      const hashes = await Promise.all([probe.sha256(frozenFile), probe.sha256(`${snapshotLocation}/${name}`)]);
      if (hashes.some((sha) => sha !== files[name])) return null;
    }
    proof.push({ value, location, snapshotLocation, exported, snapshot, files });
  }
  return createHash("sha256").update(stableJson({ reader, source, proof })).digest("hex");
}
