/**
 * REQ-0271 — single-table maintenance path hints on ordinary validate.
 * Spec GR-03: keep OVERLAY_MISSING_TABLE; merge-style previews get path hint;
 * valid=true + QUERY_BIND_REF_UNKNOWN must not be labeled 无风险.
 */
import { describe, expect, it } from "vitest";
import {
  isMergeStyleOverlayPreview,
  overlayMissingTableMessage,
  queryBindRiskHonestyLabel,
  __test
} from "../semantic-assets";

describe("REQ-0271 overlay missing-table maintenance hints", () => {
  it("detects merge-style preview (name + grain, no table)", () => {
    expect(
      isMergeStyleOverlayPreview({
        name: "app_user_tail_behavior_i_d",
        grain: ["dt", "platform", "app_version", "uid2_type"]
      })
    ).toBe(true);

    expect(
      isMergeStyleOverlayPreview({
        name: "app_user_tail_behavior_i_d",
        table: "app.app_user_tail_behavior_i_d",
        grain: ["dt"]
      })
    ).toBe(false);

    expect(isMergeStyleOverlayPreview({ name: "only_name" })).toBe(false);
  });

  it("keeps OVERLAY_MISSING_TABLE and appends maintenance-package path for merge preview", () => {
    const classified = __test.classifyYaml(
      "name: app_user_tail_behavior_i_d\ngrain:\n  - dt\n  - platform\n"
    );
    expect(classified.ok).toBe(false);
    if (classified.ok) return;
    expect(classified.code).toBe("OVERLAY_MISSING_TABLE");
    expect(classified.message).toContain("semantic-maintenance-package/v1");
    expect(classified.message).toContain("不要在此普通上传中补写 table");
  });

  it("gives conditional guidance when intent is unclear (name only, no grain)", () => {
    const message = overlayMissingTableMessage({ name: "some_source" });
    expect(message).toContain("overlay 缺少必需的 `table` 字段");
    expect(message).toContain("完整定义上传须含 table");
    expect(message).toContain("语义维护包");
    // Conditional — not the merge-style exclusive wording.
    expect(message).not.toContain("仅改 grain");
  });

  it("never labels valid=true + QUERY_BIND_REF_UNKNOWN as clean / 无风险", () => {
    expect(
      queryBindRiskHonestyLabel({
        valid: true,
        warningCodes: ["QUERY_BIND_REF_UNKNOWN"]
      })
    ).toBe("has_bind_risk");

    expect(
      queryBindRiskHonestyLabel({
        valid: true,
        queryBindRiskCodes: ["QUERY_BIND_REF_UNKNOWN"]
      })
    ).toBe("has_bind_risk");

    expect(
      queryBindRiskHonestyLabel({
        valid: true,
        warningCodes: []
      })
    ).toBe("clean");

    expect(
      queryBindRiskHonestyLabel({
        valid: false,
        warningCodes: ["QUERY_BIND_REF_UNKNOWN"]
      })
    ).toBe("invalid");
  });
});
