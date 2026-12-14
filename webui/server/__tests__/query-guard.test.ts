import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluateQueryGuard,
  extractNormalizedFilterColumns,
  parseQueryGuardDocument,
  resolveQueryGuardForSource
} from "../proxy/query-guard.js";

describe("REQ-0208 query guard", () => {
  it("normalizes field/op/value(s) filters and rejects unparseable shapes", () => {
    expect(
      [...extractNormalizedFilterColumns([{ field: "bidw.orders.dt", op: "gte", value: "2026-01-01" }])!]
    ).toEqual(["dt"]);
    expect(extractNormalizedFilterColumns('[{"field":"dt","op":"in","values":["2026-01-01"]}]')).toEqual(
      new Set(["dt"])
    );
    expect(extractNormalizedFilterColumns("dt > '2026-01-01'")).toBeNull();
    expect(extractNormalizedFilterColumns([{ field: "dt", op: "in", values: [] }])).toBeNull();
  });

  it("parses off/warn/require and per-source overrides, rejecting invalid configs", () => {
    const parsed = parseQueryGuardDocument({
      mode: "warn",
      required_filter_columns: ["dt", "cost_month"],
      recommended_window_hint: "近 30 天",
      sources: { big_orders: { mode: "require", required_filter_columns: ["dt"] } }
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.config.mode).toBe("warn");
      expect(parsed.config.sources?.big_orders).toEqual({
        mode: "require",
        requiredFilterColumns: ["dt"]
      });
    }
    expect(parseQueryGuardDocument({ mode: "sometimes" }).ok).toBe(false);
    expect(parseQueryGuardDocument({ required_filter_columns: "dt" }).ok).toBe(false);
    expect(parseQueryGuardDocument({ sources: { s: { mode: "bad" } } }).ok).toBe(false);
  });

  it("denies in require mode when no required column is present, warns in warn mode", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-query-guard-"));
    await writeFile(
      path.join(root, "ktx.yaml"),
      [
        "connections:",
        "  sqlserver:",
        "    query_guard:",
        "      mode: require",
        "      required_filter_columns: [dt, cost_month]",
        "      recommended_window_hint: 近 30 天",
        ""
      ].join("\n"),
      "utf8"
    );
    const refs = [{ connectionId: "sqlserver", sourceName: "big_orders" }];
    const denied = await evaluateQueryGuard({ projectRoot: root, refs, filters: [] });
    expect(denied).toMatchObject({
      action: "deny",
      source: "big_orders",
      requiredFilterColumns: ["dt", "cost_month"]
    });
    const allowed = await evaluateQueryGuard({
      projectRoot: root,
      refs,
      filters: [{ field: "dt", op: "gte", value: "2026-01-01" }]
    });
    expect(allowed.action).toBe("allow");
  });

  it("resolves the guard config for lucy_read_source, source override > connection > off", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-query-guard-read-"));
    await writeFile(
      path.join(root, "ktx.yaml"),
      [
        "connections:",
        "  demo-mysql:",
        "    query_guard:",
        "      mode: warn",
        "      required_filter_columns: [order_date]",
        "      recommended_window_hint: 近 90 天",
        "      sources:",
        "        superstore_orders:",
        "          mode: require",
        "          required_filter_columns: [order_date]",
        "        superstore_returns:",
        "          mode: off",
        ""
      ].join("\n"),
      "utf8"
    );
    // Source-level override wins.
    await expect(
      resolveQueryGuardForSource(root, "demo-mysql", "superstore_orders")
    ).resolves.toEqual({
      mode: "require",
      requiredFilterColumns: ["order_date"],
      recommendedWindowHint: "近 90 天"
    });
    // Inherits the connection default.
    await expect(resolveQueryGuardForSource(root, "demo-mysql", "other_source")).resolves.toEqual({
      mode: "warn",
      requiredFilterColumns: ["order_date"],
      recommendedWindowHint: "近 90 天"
    });
    // Explicit off keeps the baseline response shape.
    await expect(resolveQueryGuardForSource(root, "demo-mysql", "superstore_returns")).resolves.toBeNull();
    // Unconfigured connection is off.
    await expect(resolveQueryGuardForSource(root, "unknown", "x")).resolves.toBeNull();
  });
});
