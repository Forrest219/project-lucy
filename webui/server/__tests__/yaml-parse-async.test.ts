import { describe, expect, it } from "vitest";
import {
  OFF_THREAD_YAML_THRESHOLD_BYTES,
  parseManifestOffMainThread,
  parseYamlOffMainThread
} from "../yaml-parse-async.js";
import { seedManifestParseCache } from "../source-name-registry.js";

describe("yaml-parse-async worker", () => {
  it("parses large YAML off the main event loop without starving timers", async () => {
    const lines = ["tables:"];
    for (let i = 0; i < 2500; i += 1) {
      lines.push(`  t_${i}:`);
      lines.push(`    table: uat_scale.t_${i}`);
      lines.push("    columns:");
      lines.push("      id:");
      lines.push("        type: number");
    }
    const yaml = lines.join("\n");
    expect(yaml.length).toBeGreaterThan(OFF_THREAD_YAML_THRESHOLD_BYTES);

    let timerTicks = 0;
    const timer = setInterval(() => {
      timerTicks += 1;
    }, 5);
    try {
      const outcome = await parseManifestOffMainThread(yaml);
      expect(outcome.status).toBe("ok");
      if (outcome.status === "ok") {
        expect(outcome.overlayKey).toBeNull();
        expect(outcome.tableNames).toHaveLength(2500);
        expect(outcome.tableEntries.t_0).toEqual({ table: "uat_scale.t_0" });
        expect(outcome.tableEntries.t_2499).toEqual({ table: "uat_scale.t_2499" });
      }
      const parsedJson = (await parseYamlOffMainThread(yaml, { json: true })) as {
        tables?: Record<string, { table: string }>;
      };
      expect(Object.keys(parsedJson.tables ?? {})).toHaveLength(2500);
      expect(timerTicks).toBeGreaterThan(0);
    } finally {
      clearInterval(timer);
    }
  });

  it("reports yaml_error, overlayKey, missing_tables, and invalid_tables accurately", async () => {
    const bad = await parseManifestOffMainThread("tables:\n  a: [unclosed");
    expect(bad.status).toBe("yaml_error");

    const overlay = await parseManifestOffMainThread("grain: order\ntables:\n  a:\n    table: s.a\n");
    expect(overlay.status).toBe("ok");
    if (overlay.status === "ok") {
      expect(overlay.overlayKey).toBe("grain");
      expect(overlay.tableEntries.a).toEqual({ table: "s.a" });
    }

    const missing = await parseManifestOffMainThread("other: 1\n");
    expect(missing).toEqual({ status: "missing_tables", overlayKey: null });

    const invalidTables = await parseManifestOffMainThread("tables: []\n");
    expect(invalidTables).toEqual({ status: "invalid_tables", overlayKey: null });

    await expect(
      parseYamlOffMainThread("tables:\n  a: [unclosed", { json: true })
    ).rejects.toThrow();
  });

  it("seeds manifest parse cache safely via SHA-256 content memo", () => {
    expect(() =>
      seedManifestParseCache("tables:\n  t_1:\n    table: s.t_1\n", {
        t_1: { table: "s.t_1" }
      })
    ).not.toThrow();
  });
});
