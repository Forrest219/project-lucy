/**
 * REQ-0159 — optional cold-miss probe against a copied scale audit DB.
 * Skip unless LUCY_UEP_PROBE_ROOT is set (inbox/tmp 路径；非正式 UAT).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import { buildServer } from "../index";
import { resetAuditDbForTests } from "../admin/audit";
import { resetGovernanceUsageCachesForTests } from "../admin/governance-observability";

const probeRoot = process.env.LUCY_UEP_PROBE_ROOT?.trim();

describe.runIf(Boolean(probeRoot))("REQ-0159 scale-DB cold probe (NOT UAT)", () => {
  let previousRoot: string | undefined;
  let previousAuditDb: string | undefined;
  let previousEvalDb: string | undefined;

  beforeEach(() => {
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousAuditDb = process.env.LUCY_AUDIT_DB;
    previousEvalDb = process.env.LUCY_EVAL_DB;
    process.env.KTX_PROJECT_ROOT = probeRoot!;
    process.env.LUCY_AUDIT_DB = path.join(probeRoot!, ".ktx-ui", "audit.sqlite");
    process.env.LUCY_EVAL_DB = path.join(probeRoot!, ".ktx-ui", "eval", "eval.sqlite");
    resetAuditDbForTests();
    resetGovernanceUsageCachesForTests();
  });

  afterEach(() => {
    resetAuditDbForTests();
    resetGovernanceUsageCachesForTests();
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = previousAuditDb;
    if (previousEvalDb === undefined) delete process.env.LUCY_EVAL_DB;
    else process.env.LUCY_EVAL_DB = previousEvalDb;
  });

  it("measures serial + parallel cold miss against probe DB", async () => {
    const urls: Array<[string, string]> = [
      ["overview", "/api/admin/governance/overview?hours=168"],
      ["agents(rank)", "/api/admin/governance/agents?hours=168&limit=10&projection=rank"],
      ["tokens", "/api/admin/governance/tokens?hours=168"]
    ];
    const app = buildServer();
    await app.ready();

    const serial: Record<string, number> = {};
    for (const [name, url] of urls) {
      resetGovernanceUsageCachesForTests();
      const started = performance.now();
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(200);
      serial[name] = performance.now() - started;
    }

    const walls: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      resetGovernanceUsageCachesForTests();
      const started = performance.now();
      const results = await Promise.all(
        urls.map(async ([, url]) => app.inject({ method: "GET", url }))
      );
      for (const res of results) expect(res.statusCode).toBe(200);
      walls.push(performance.now() - started);
    }
    walls.sort((a, b) => a - b);
    const p50 = walls[Math.floor(walls.length / 2)]!;
    // eslint-disable-next-line no-console
    console.log(
      `[REQ-0159 scale probe] serial=${JSON.stringify(serial)} parallelWalls=${walls.map((n) => n.toFixed(0)).join(",")} p50=${p50.toFixed(0)} budget=2500`
    );
    expect(p50).toBeLessThanOrEqual(2500);
    await app.close();
  }, 120_000);
});
