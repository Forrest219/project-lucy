import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ACCESS_YAML = `roles:
  ok_role:
    description: Compiles cleanly
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
users:
  - id: ok_agent
    name: OK Agent
    enabled: true
    role: ok_role
    tokens: []
defaults:
  deny_tools: []
`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
      - fin.fin_budget
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
  fin_budget:
    table: fin.fin_budget
`;

let projectRoot: string;
let previousRoot: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-policy-snapshot-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  return root;
}

function snapshotPath(root: string): string {
  return path.join(root, ".ktx-ui", "policy-snapshot.json");
}

beforeEach(async () => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0133 policy snapshot fingerprint", () => {
  it("is deterministic for identical compile inputs", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const first = await snapshot.computePolicySnapshotFingerprint();
    const second = await snapshot.computePolicySnapshotFingerprint();
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toBe(first);
  });

  it("changes when access.yaml content changes", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const before = await snapshot.computePolicySnapshotFingerprint();
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      ACCESS_YAML.replace("OK Agent", "OK Agent Renamed"),
      "utf8"
    );
    const after = await snapshot.computePolicySnapshotFingerprint();
    expect(after).not.toBe(before);
  });

  it("changes when catalogEpoch or permissionGeneration bumps", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const counters = await import("./epoch-counters.js");
    const before = await snapshot.computePolicySnapshotFingerprint();

    counters.bumpCatalogEpoch();
    const afterCatalogBump = await snapshot.computePolicySnapshotFingerprint();
    expect(afterCatalogBump).not.toBe(before);

    counters.bumpPermissionGeneration();
    const afterPermissionBump = await snapshot.computePolicySnapshotFingerprint();
    expect(afterPermissionBump).not.toBe(afterCatalogBump);
  });
});

describe("REQ-0133 policy snapshot persist / verified reload", () => {
  it("round-trips content when the fingerprint matches", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const fingerprint = await snapshot.computePolicySnapshotFingerprint();
    const payload = JSON.stringify({ policyVersion: "p1", byUserId: { ok_agent: { ok: true } } });
    await snapshot.persistPolicySnapshot(fingerprint, payload);

    await expect(readFile(snapshotPath(projectRoot), "utf-8")).resolves.toContain(fingerprint);
    const loaded = await snapshot.tryLoadPolicySnapshot(fingerprint);
    expect(loaded?.toString("utf-8")).toBe(payload);
  });

  it("fails closed and deletes the snapshot when the fingerprint does not match", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const fingerprint = await snapshot.computePolicySnapshotFingerprint();
    await snapshot.persistPolicySnapshot(fingerprint, "payload");

    const loaded = await snapshot.tryLoadPolicySnapshot("f".repeat(64));
    expect(loaded).toBeNull();
    await expect(readFile(snapshotPath(projectRoot), "utf-8")).rejects.toThrow();
  });

  it("fails closed and deletes a tampered content payload", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const fingerprint = await snapshot.computePolicySnapshotFingerprint();
    await snapshot.persistPolicySnapshot(fingerprint, JSON.stringify({ keep: true }));

    const raw = await readFile(snapshotPath(projectRoot), "utf-8");
    const envelope = JSON.parse(raw) as { content: string };
    envelope.content = JSON.stringify({ keep: false });
    await writeFile(snapshotPath(projectRoot), JSON.stringify(envelope), "utf-8");

    const loaded = await snapshot.tryLoadPolicySnapshot(fingerprint);
    expect(loaded).toBeNull();
    await expect(readFile(snapshotPath(projectRoot), "utf-8")).rejects.toThrow();
  });

  it("fails closed and deletes a corrupt envelope", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const fingerprint = await snapshot.computePolicySnapshotFingerprint();
    await snapshot.persistPolicySnapshot(fingerprint, "payload");
    await writeFile(snapshotPath(projectRoot), "{ not json", "utf-8");

    const loaded = await snapshot.tryLoadPolicySnapshot(fingerprint);
    expect(loaded).toBeNull();
    await expect(readFile(snapshotPath(projectRoot), "utf-8")).rejects.toThrow();
  });

  it("returns null without deleting when no snapshot exists", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const fingerprint = await snapshot.computePolicySnapshotFingerprint();
    await expect(snapshot.tryLoadPolicySnapshot(fingerprint)).resolves.toBeNull();
  });

  it("leaves no temp files behind after an atomic persist", async () => {
    const snapshot = await import("./policy-snapshot.js");
    const fingerprint = await snapshot.computePolicySnapshotFingerprint();
    await snapshot.persistPolicySnapshot(fingerprint, "payload");

    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(path.join(projectRoot, ".ktx-ui"));
    expect(entries.filter((name) => name.includes(".tmp-"))).toEqual([]);
  });
});
