/**
 * REQ-0228 A1.2 — 披露合同（ODC）封装：唯一 Item 构造点、逐项超时与故障隔离、
 * `requested` 独立构造、整体截止 `not_returned`（Spec §2.1／§3，SC-01／SC-02）。
 */
import { describe, expect, it } from "vitest";
import {
  parseProbeArguments,
  runProbe,
  type ProbeItemDef
} from "../probes/odc";

const NOW = () => new Date("2026-12-09T08:00:00.000Z");

function def(partial: Partial<ProbeItemDef> & Pick<ProbeItemDef, "id" | "read">): ProbeItemDef {
  return { sourceKind: "live", ...partial };
}

describe("ODC envelope", () => {
  it("builds the single envelope with requested independent of results and a derived summary", async () => {
    const out = await runProbe({
      tool: "lucy_ops_probe_demo",
      now: NOW,
      defs: [
        def({ id: "a", read: async () => ({ outcome: "value", as_of: "2026-12-09T07:59:00.000Z", finding: "normal", data: { n: 1 } }) }),
        def({ id: "b", read: async () => ({ outcome: "unreadable", reasons: ["state_io_error"] }) }),
        def({
          id: "c",
          coverageSensitive: true,
          read: async () => ({ outcome: "value", as_of: "2026-12-09T07:59:00.000Z", finding: "attention", coverage: "partial", reasons: ["scan_truncated"], data: { pending_total: null } })
        })
      ]
    });
    expect(Object.keys(out).sort()).toEqual(["checked_at", "items", "limits", "requested", "returned", "summary", "tool"]);
    expect("ok" in out).toBe(false);
    expect("worst_state" in out).toBe(false);
    expect(out.requested).toEqual(["a", "b", "c"]);
    expect(out.returned).toEqual(["a", "c"]);
    expect(Object.keys(out.items).sort()).toEqual(["a", "b", "c"]);
    expect(out.summary).toEqual({ unready: 1, attention: 1, forbidden: 0, coverage_unknown: 0 });
    expect(out.items.a).toMatchObject({ read_state: "ok", finding: "normal", stale: false, source_kind: "live", checked_at: "2026-12-09T08:00:00.000Z" });
  });

  it("unready items have as_of null, no finding, no data; coverage-sensitive unready carries coverage unknown", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      defs: [
        def({ id: "plain", read: async () => ({ outcome: "unreadable", reasons: ["x"] }) }),
        def({ id: "cov", coverageSensitive: true, read: async () => ({ outcome: "unreadable", reasons: ["y"] }) })
      ]
    });
    expect(out.items.plain).toEqual({ read_state: "unready", reason: ["x"], as_of: null, source_kind: "live", checked_at: "2026-12-09T08:00:00.000Z" });
    expect(out.items.cov).toMatchObject({ read_state: "unready", as_of: null, coverage_status: "unknown", reason: ["y"] });
    expect("finding" in out.items.cov!).toBe(false);
    expect("data" in out.items.cov!).toBe(false);
    expect(out.summary.coverage_unknown).toBe(1);
  });

  it("a thrown read failure becomes unready for that item only (fault isolation, no fallback value)", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      defs: [
        def({ id: "boom", read: async () => { throw new Error("secret /var/lib/lucy/path"); } }),
        def({ id: "fine", read: async () => ({ outcome: "value", as_of: "2026-12-09T07:00:00.000Z", finding: "normal", data: {} }) })
      ]
    });
    expect(out.items.boom).toMatchObject({ read_state: "unready", as_of: null, reason: ["read_failed"] });
    expect(JSON.stringify(out)).not.toContain("secret");
    expect(out.items.fine!.read_state).toBe("ok");
  });

  it("per-item timeout → unready item_timeout; other items still delivered", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      itemTimeoutMs: 20,
      defs: [
        def({ id: "slow", read: () => new Promise(() => undefined) }),
        def({ id: "fast", read: async () => ({ outcome: "value", as_of: "2026-12-09T07:00:00.000Z", finding: "normal", data: {} }) })
      ]
    });
    expect(out.items.slow).toMatchObject({ read_state: "unready", reason: ["item_timeout"], as_of: null });
    expect(out.returned).toEqual(["fast"]);
  });

  it("overall deadline: items not finished become unready not_returned and stay in items", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      itemTimeoutMs: 10_000,
      deadlineMs: 30,
      defs: [
        def({ id: "late", read: () => new Promise(() => undefined) }),
        def({ id: "fast", read: async () => ({ outcome: "value", as_of: "2026-12-09T07:00:00.000Z", finding: "normal", data: {} }) })
      ]
    });
    expect(out.requested).toEqual(["late", "fast"]);
    expect(out.items.late).toMatchObject({ read_state: "unready", reason: ["not_returned"], as_of: null });
    expect(out.returned).toEqual(["fast"]);
  });

  it("only cacheDeliverable items may be ok+stale_cache; a live item cannot smuggle a stale value", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      defs: [
        def({
          id: "cache",
          cacheDeliverable: true,
          read: async () => ({ outcome: "value", as_of: "2026-12-09T06:00:00.000Z", finding: "normal", data: {}, stale: { kind: "stale_cache", cache_age_seconds: 7200 } })
        }),
        def({
          id: "live",
          read: async () => ({ outcome: "value", as_of: "2026-12-09T06:00:00.000Z", finding: "normal", data: {}, stale: { kind: "stale_cache", cache_age_seconds: 7200 } })
        })
      ]
    });
    expect(out.items.cache).toMatchObject({ read_state: "ok", stale: true, cache_age_seconds: 7200, reason: ["stale_cache"] });
    expect(out.items.live).toMatchObject({ read_state: "unready", as_of: null, reason: ["stale_value_not_deliverable"] });
  });

  it("stale_verification carries verified_at and no cache_age_seconds", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      defs: [
        def({
          id: "n06",
          coverageSensitive: true,
          verificationBound: true,
          read: async () => ({
            outcome: "value",
            as_of: "2026-12-09T07:00:00.000Z",
            finding: "attention",
            coverage: "partial",
            data: {},
            stale: { kind: "stale_verification", verified_at: "2026-12-08T00:00:00.000Z" }
          })
        })
      ]
    });
    const item = out.items.n06!;
    expect(item).toMatchObject({ read_state: "ok", stale: true, verified_at: "2026-12-08T00:00:00.000Z", coverage_status: "partial" });
    expect(item.reason).toEqual(expect.arrayContaining(["stale_verification"]));
    expect("cache_age_seconds" in item).toBe(false);
  });

  it("forbidden items are in items but not returned, with fixed reason and null as_of", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      itemForbidden: (id) => id === "secret",
      defs: [
        def({ id: "secret", read: async () => { throw new Error("must not be called"); } }),
        def({ id: "open", read: async () => ({ outcome: "value", as_of: "2026-12-09T07:00:00.000Z", finding: "normal", data: {} }) })
      ]
    });
    expect(out.items.secret).toEqual({ read_state: "forbidden", reason: ["not_granted"], as_of: null, source_kind: "live", checked_at: "2026-12-09T08:00:00.000Z" });
    expect(out.summary.forbidden).toBe(1);
    expect(out.returned).toEqual(["open"]);
  });

  it("ok items that are not normal-covered must carry a reason; partial coverage without reason is rejected into unready", async () => {
    const out = await runProbe({
      tool: "t",
      now: NOW,
      defs: [
        def({
          id: "cov",
          coverageSensitive: true,
          read: async () => ({ outcome: "value", as_of: "2026-12-09T07:00:00.000Z", finding: "normal", coverage: "partial", data: {} })
        })
      ]
    });
    expect(out.items.cov).toMatchObject({ read_state: "unready", reason: ["contract_violation"] });
  });
});

describe("probe arguments (L2 invalid_arguments)", () => {
  const ids = ["a", "b"];
  it("accepts empty and a known items subset", () => {
    expect(parseProbeArguments({}, ids)).toEqual({ ok: true, requested: ["a", "b"] });
    expect(parseProbeArguments({ items: ["b"] }, ids)).toEqual({ ok: true, requested: ["b"] });
  });
  it("rejects unknown keys including on_demand, unknown item ids, non-array items", () => {
    expect(parseProbeArguments({ on_demand: true }, ids)).toEqual({ ok: false });
    expect(parseProbeArguments({ items: ["zzz"] }, ids)).toEqual({ ok: false });
    expect(parseProbeArguments({ items: "a" }, ids)).toEqual({ ok: false });
    expect(parseProbeArguments({ items: [] }, ids)).toEqual({ ok: false });
  });
});
