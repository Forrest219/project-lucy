/**
 * REQ-0291 + REQ-0279 — deterministic lucy_query filter-field validation and
 * error-envelope / audit attribution alignment.
 */

import { describe, expect, it } from "vitest";
import {
  applyLucyCallGuard,
  buildVisibleSourceGrant,
  collectAmbiguityFacts,
  visibleSourceGrantFromNames
} from "../proxy/query-guardrails.js";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import { mapReasonCode } from "../proxy/audit-trace-span.js";
import { buildInquiryFeedback } from "../proxy/inquiry-feedback.js";
import { recoveryForPlanningDenial } from "../proxy/detail-recovery.js";

const catalog = collectAmbiguityFacts([
  {
    relative: "demo-mysql/retention_summary_full.yaml",
    parsed: {
      name: "retention_summary_full",
      columns: [{ name: "install_day" }, { name: "customer_id" }],
      measures: [{ name: "revenue", expr: "sum(amount)" }],
      segments: [{ name: "valid_rows", expr: "install_day is not null" }]
    }
  },
  {
    relative: "demo-mysql/_schema/sales.yaml",
    parsed: {
      tables: {
        other_source: {
          table: "sales.other_source",
          columns: [{ name: "id" }],
          measures: [{ name: "order_count" }],
          segments: [{ name: "active_rows", expr: "id > 0" }]
        },
        measure_only: {
          table: "sales.measure_only",
          measures: [{ name: "total", expr: "sum(total)" }],
          segments: [{ name: "seg_a", expr: "total > 0" }]
        }
      }
    }
  }
]);

const FULL_GRANT = visibleSourceGrantFromNames(new Set(["*"]));
const RESTRICTED_GRANT = visibleSourceGrantFromNames(new Set(["retention_summary_full"]));

function guardQuery(
  args: Record<string, unknown>,
  grant = FULL_GRANT
) {
  return applyLucyCallGuard({
    toolName: "lucy_query",
    args,
    visibleGrant: grant,
    catalog
  });
}

describe("REQ-0291 filter field validation (catalog + segments)", () => {
  const duplicate = collectAmbiguityFacts([
    {
      relative: "primary/orders.yaml",
      parsed: {
        name: "orders",
        columns: [{ name: "day" }],
        segments: [{ name: "valid_rows" }],
        measures: [{ name: "sales", expr: "sum(amount)" }]
      }
    },
    {
      relative: "secondary/orders.yaml",
      parsed: { name: "orders", columns: [{ name: "valid_rows" }, { name: "secondary_only" }] }
    }
  ]);
  function checkDuplicate(field: string, connectionId?: string, visibleGrant = FULL_GRANT) {
    return applyLucyCallGuard({
      toolName: "lucy_query",
      args: { connectionId, sourceName: "orders", filters: [{ field, op: "=", value: 1 }] },
      catalog: duplicate,
      visibleGrant
    });
  }

  it.each(["", "orders."])("uses the requested connection for %s filter refs", (prefix) => {
    expect(checkDuplicate(prefix + "valid_rows", "primary")).toMatchObject({
      action: "stop", reason: "filter_field_is_segment"
    });
    expect(checkDuplicate(prefix + "valid_rows", "secondary").action).toBe("allow");
    expect(checkDuplicate(prefix + "secondary_only", "primary")).toMatchObject({
      action: "stop", reason: "invalid_filter_field"
    });
    expect(checkDuplicate(prefix + "sales", "primary").action).toBe("allow");
  });

  it("leaves ambiguous fields to existing resolution, but honors an explicit source prefix", () => {
    expect(checkDuplicate("orders.unknown").action).toBe("allow");
    expect(checkDuplicate("primary.orders.valid_rows")).toMatchObject({
      action: "stop", reason: "filter_field_is_segment"
    });
  });

  it("does not use a visible namesake to diagnose an inaccessible connection", () => {
    const grant = visibleSourceGrantFromNames(new Set(["primary.orders"]));
    expect(checkDuplicate("orders.valid_rows", "secondary", grant).action).toBe("allow");
    expect(checkDuplicate("orders.valid_rows", undefined, grant)).toMatchObject({
      action: "stop", reason: "filter_field_is_segment"
    });
  });

  it("collects segment names from overlay and manifest into the catalog", () => {
    const names = (items: ReadonlyArray<{ name?: string } | string> | undefined) =>
      (items ?? []).map((item) => (typeof item === "string" ? item : item.name ?? ""));
    const retention = catalog.sources.find((source) => source.sourceName === "retention_summary_full");
    expect(names(retention?.segments)).toEqual(["valid_rows"]);
    const other = catalog.sources.find((source) => source.sourceName === "other_source");
    expect(names(other?.segments)).toEqual(["active_rows"]);
  });

  it("rejects a segment name in filters[].field and points to the segments parameter", () => {
    const guard = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "retention_summary_full",
      measures: ["revenue"],
      filters: [{ field: "retention_summary_full.valid_rows", op: "=", value: true }]
    });
    expect(guard).toMatchObject({
      action: "stop",
      reason: "filter_field_is_segment",
      failureDimension: "用法与语义",
      data: {
        reason: "filter_field_is_segment",
        retryable: false,
        field: "retention_summary_full.valid_rows",
        sourceName: "retention_summary_full",
        suggestedParameter: "segments"
      }
    });
    if (guard.action === "stop") {
      expect(guard.repair).toContain("segments");
      expect(guard.repair).toContain('segments: ["retention_summary_full.valid_rows"]');
    }
  });

  it("rejects a non-existent column (bare or qualified) and points to visible source definitions", () => {
    const bare = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "retention_summary_full",
      measures: ["revenue"],
      filters: [{ field: "install_date", op: "=", value: "2026-12-18" }]
    });
    expect(bare).toMatchObject({
      action: "stop",
      reason: "invalid_filter_field",
      data: { reason: "invalid_filter_field", retryable: false, sourceName: "retention_summary_full" }
    });
    if (bare.action === "stop") {
      expect(bare.repair).toContain("停止猜测");
      expect(bare.repair).toContain("本会话 tools/list");
    }

    const qualified = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "retention_summary_full",
      measures: ["revenue"],
      filters: [{ field: "retention_summary_full.install_date", op: "=", value: "2026-12-18" }]
    });
    expect(qualified).toMatchObject({ action: "stop", reason: "invalid_filter_field" });
  });

  it("allows the legal column (install_day), measures, and segments parameter as controls", () => {
    for (const field of ["install_day", "retention_summary_full.install_day", "revenue"]) {
      const guard = guardQuery({
        connectionId: "demo-mysql",
        sourceName: "retention_summary_full",
        measures: ["revenue"],
        filters: [{ field, op: "=", value: "x" }]
      });
      expect(guard.action, `field=${field}`).toBe("allow");
    }
    expect(
      guardQuery({
        connectionId: "demo-mysql",
        sourceName: "retention_summary_full",
        measures: ["revenue"],
        segments: ["valid_rows"]
      }).action
    ).toBe("allow");
  });

  it("walks nested and/or filter groups and rejects nested invalid fields", () => {
    const nested = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "retention_summary_full",
      measures: ["revenue"],
      filters: [
        {
          and: [
            { field: "retention_summary_full.install_day", op: ">=", value: "2026-01-01" },
            { or: [{ field: "retention_summary_full.install_date", op: "=", value: "2026-12-18" }] }
          ]
        }
      ]
    });
    expect(nested).toMatchObject({ action: "stop", reason: "invalid_filter_field" });

    const legalNested = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "retention_summary_full",
      measures: ["revenue"],
      filters: [
        {
          and: [
            { field: "retention_summary_full.install_day", op: ">=", value: "2026-01-01" },
            { field: "customer_id", op: "is_not_null" }
          ]
        }
      ]
    });
    expect(legalNested.action).toBe("allow");
  });

  it("leaves free-form string filters and sources without column knowledge to the existing path", () => {
    const freeForm = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "retention_summary_full",
      measures: ["revenue"],
      filters: ["install_date = '2026-12-18'"]
    });
    expect(freeForm.action).toBe("allow");

    // measure_only declares no columns: never reject an unknown field by guessing.
    const noColumns = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "measure_only",
      measures: ["total"],
      filters: [{ field: "measure_only.whatever_column", op: "=", value: 1 }]
    });
    expect(noColumns.action).toBe("allow");
    // …but a declared segment is still recognised as a segment misuse.
    const segmentOnly = guardQuery({
      connectionId: "demo-mysql",
      sourceName: "measure_only",
      measures: ["total"],
      filters: [{ field: "measure_only.seg_a", op: "=", value: 1 }]
    });
    expect(segmentOnly).toMatchObject({ action: "stop", reason: "filter_field_is_segment" });
  });

  it("does not leak or reject fields of sources outside the caller's visible grant", () => {
    const hidden = guardQuery(
      {
        connectionId: "demo-mysql",
        sourceName: "other_source",
        measures: ["order_count"],
        filters: [{ field: "other_source.unknown_column", op: "=", value: 1 }]
      },
      RESTRICTED_GRANT
    );
    expect(hidden.action).toBe("allow");

    // A source visible in the grant is still validated (valid and invalid pairs).
    const visibleValid = guardQuery(
      {
        connectionId: "demo-mysql",
        sourceName: "retention_summary_full",
        measures: ["revenue"],
        filters: [{ field: "retention_summary_full.install_day", op: "=", value: "2026-12-18" }]
      },
      RESTRICTED_GRANT
    );
    expect(visibleValid.action).toBe("allow");
    const visibleInvalid = guardQuery(
      {
        connectionId: "demo-mysql",
        sourceName: "retention_summary_full",
        measures: ["revenue"],
        filters: [{ field: "retention_summary_full.install_date", op: "=", value: "2026-12-18" }]
      },
      RESTRICTED_GRANT
    );
    expect(visibleInvalid).toMatchObject({ action: "stop", reason: "invalid_filter_field" });
  });

  it("accepts a real manifest grant built from visible source names", () => {
    const grant = buildVisibleSourceGrant({
      tables: [],
      sources: [
        {
          connectionId: "demo-mysql",
          schema: "sales",
          sourceName: "retention_summary_full",
          table: "sales.retention_summary_full"
        }
      ]
    } as never);
    const guard = guardQuery(
      {
        connectionId: "demo-mysql",
        sourceName: "retention_summary_full",
        measures: ["revenue"],
        filters: [{ field: "retention_summary_full.install_date", op: "=", value: "x" }]
      },
      grant
    );
    expect(guard).toMatchObject({ action: "stop", reason: "invalid_filter_field" });
  });
});

describe("REQ-0279/0291 deterministic errors stay input errors (no upstream_error pollution)", () => {
  for (const reason of ["invalid_filter_field", "filter_field_is_segment"]) {
    it(`classifies ${reason} as validation_failed / 用法与语义 and not upstream_error`, () => {
      const classified = classifyErrorCategory({
        outcome: "error",
        decisionReason: reason,
        errorDetail: reason
      });
      expect(classified).toMatchObject({
        category: "validation_failed",
        failureDimension: "用法与语义"
      });

      const mapped = mapReasonCode({ decisionReason: reason, outcome: "error" });
      expect(mapped).toMatchObject({
        code: "validation_failed",
        errorCategory: "validation_failed"
      });
    });

    it(`builds actionable input feedback for ${reason} with retryable=false and no retry-same-request hint`, () => {
      const recovery = recoveryForPlanningDenial({ denyReason: reason, traceId: "trace-1" });
      expect(recovery).toMatchObject({
        owner: "asker",
        action: "fix_input",
        phase: "not_started",
        executionStatus: "not_executed",
        traceId: "trace-1"
      });
      const feedback = buildInquiryFeedback({
        origin: "local",
        reason,
        retryable: false,
        recovery,
        traceId: "trace-1"
      });
      expect(feedback.category).toBe("input");
      expect(feedback.userAction).not.toContain("重试同一请求");
      expect(feedback.userAction).not.toContain("retry_same_request");
      if (reason === "invalid_filter_field") {
        expect(feedback.userMessage).toContain("字段");
        expect(feedback.userAction).toContain("停止猜测");
        expect(feedback.userAction).not.toMatch(/lucy_read_source|lucy_catalog/);
      } else {
        expect(feedback.userMessage).toContain("segment");
        expect(feedback.userAction).toContain("segments");
      }
    });
  }
});
