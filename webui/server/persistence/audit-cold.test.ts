import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";

// The writer's first budget read has a single deadline, including module load.
// Importing the administration graph to create its empty tables consumed it.
const unexpected = vi.hoisted(() => vi.fn(() => { throw new Error("unexpected maintenance import"); }));
vi.mock("../proxy/acl.js", unexpected);
vi.mock("../project.js", unexpected);
vi.mock("../catalog-yaml-cache.js", unexpected);
vi.mock("../proxy/audit-retention.js", unexpected);
vi.mock("../ops-evidence/governance-snapshot.js", unexpected);

it("opens the audit schema for a budget read without loading ACL, retention or snapshot builders", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "audit-cold-"));
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "audit.sqlite"));
  try {
    const commands = await import("./audit-commands.js");
    const audit = await import("../proxy/audit.js");
    try {
      const db = await audit.getAuditDatabase();
      expect(db.prepare("SELECT count(*) n FROM access_log").get()).toEqual({ n: 0 });
      expect(await audit.loadBudgetState("empty")).toBeNull();
      expect(unexpected).not.toHaveBeenCalled();
    } finally {
      await commands.close();
      await audit.closeAuditDb();
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
