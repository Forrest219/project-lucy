import { afterEach, describe, expect, it, vi } from "vitest";
import {
  latestConfigReloadReceipt,
  resetConfigReloadCoalescerForTests,
  scheduleConfigReload
} from "../runtime/config-reload-coalescer.js";

afterEach(() => {
  resetConfigReloadCoalescerForTests();
  vi.unstubAllEnvs();
});

describe("REQ-0319 config-write reload coalescer", () => {
  it("merges concurrent config-write reload calls into one execution", async () => {
    vi.stubEnv("LUCY_RELOAD_DEBOUNCE_MS", "10");
    let executions = 0;
    const execute = async () => {
      executions += 1;
      return { status: "reloaded" as const, detail: "ok" };
    };
    const results = await Promise.all([
      scheduleConfigReload("/tmp/project", { changeType: "enabled_tables_update" }, execute),
      scheduleConfigReload("/tmp/project", { changeType: "schema_add" }, execute),
      scheduleConfigReload("/tmp/project", { changeType: "manual_reindex" }, execute)
    ]);
    expect(executions).toBe(1);
    expect(results.every((result) => result.status === "reloaded")).toBe(true);
    expect(results.map((result) => result.targetGeneration)).toEqual([1, 2, 3]);
    expect(results.every((result) => result.reloadScheduled === true)).toBe(true);
    expect(latestConfigReloadReceipt("/tmp/project")).toEqual({
      reloadScheduled: true,
      targetGeneration: 3
    });
  });

  it("runs exclusive jobs without absorbing them into a config-write batch", async () => {
    vi.stubEnv("LUCY_RELOAD_DEBOUNCE_MS", "0");
    const executed: string[] = [];
    const results = await Promise.all([
      scheduleConfigReload("/tmp/project", { changeType: "schema_add" }, async () => {
        executed.push("config");
        return { status: "reloaded" as const, detail: "config" };
      }),
      scheduleConfigReload(
        "/tmp/project",
        { changeType: "semantic_publish", actor: "owner" },
        async () => {
          executed.push("exclusive");
          return { status: "reloaded" as const, detail: "exclusive" };
        },
        { exclusive: true }
      )
    ]);
    expect(executed).toEqual(["config", "exclusive"]);
    expect(results.map((result) => result.detail)).toEqual(["config", "exclusive"]);
    expect(results.map((result) => result.targetGeneration)).toEqual([1, 2]);
  });
});
