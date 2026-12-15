// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import {
  GrainUploadGuidance,
  MAINTENANCE_PACKAGE_CATALOG_HINT,
  queryBindHonestyLabel,
  resolveQueryBindHonesty
} from "../components/semantic-assets/GrainUploadGuidance";
import type { SemanticAssetValidateResponse } from "../lib/types";

afterEach(() => cleanup());

function makeValidation(
  overrides: Partial<SemanticAssetValidateResponse> = {}
): SemanticAssetValidateResponse {
  return {
    valid: true,
    validationId: "val_test",
    files: [],
    changedSources: [],
    diff: "",
    warnings: [],
    errors: [],
    ...overrides
  };
}

describe("REQ-0271 GrainUploadGuidance", () => {
  it("shows first-visit scope note and catalog link", () => {
    render(
      <MemoryRouter>
        <GrainUploadGuidance showScopeNote />
      </MemoryRouter>
    );
    expect(screen.getByTestId("grain-upload-scope-note")).toHaveTextContent("语义维护包");
    expect(screen.getByTestId("grain-upload-catalog-link")).toHaveAttribute("href", "/catalog");
  });

  it("surfaces OVERLAY_MISSING_TABLE maintenance path without clearing the file context", () => {
    render(
      <MemoryRouter>
        <GrainUploadGuidance
          showScopeNote={false}
          validation={makeValidation({
            valid: false,
            files: [
              {
                originalFilename: "missing_table.yaml",
                kind: "semanticSource",
                targetPath: "semantic-layer/demo/missing_table.yaml",
                exists: false,
                sizeBytes: 12,
                sha256: "a".repeat(64),
                connectionId: "demo",
                warnings: []
              }
            ],
            errors: [
              {
                code: "OVERLAY_MISSING_TABLE",
                message:
                  "overlay 缺少必需的 `table` 字段。若这是单表合并预览，请改用语义维护包（semantic-maintenance-package/v1）。",
                filePath: "missing_table.yaml"
              }
            ]
          })}
        />
      </MemoryRouter>
    );
    expect(screen.getByTestId("grain-upload-missing-table-hint")).toBeInTheDocument();
    expect(screen.getByTestId("grain-upload-missing-table-item")).toHaveTextContent(
      "missing_table.yaml"
    );
    expect(screen.getByTestId("grain-upload-retained-files")).toHaveTextContent(
      "missing_table.yaml"
    );
    expect(screen.getByTestId("grain-upload-retain-note")).toHaveTextContent(
      "原文件仍保留"
    );
  });

  it("refuses to claim 无风险 when QUERY_BIND_REF_UNKNOWN accompanies valid=true", () => {
    const validation = makeValidation({
      valid: true,
      warnings: [
        {
          code: "QUERY_BIND_REF_UNKNOWN",
          message: "引用未知列 ghost_col"
        }
      ],
      queryBindRisks: [
        {
          code: "QUERY_BIND_REF_UNKNOWN",
          connectionId: "hive-jd",
          sourceName: "app_demo",
          message: "引用未知列 ghost_col"
        }
      ]
    });
    expect(resolveQueryBindHonesty(validation)).toBe("has_bind_risk");
    expect(queryBindHonestyLabel("has_bind_risk")).toContain("不得视为无风险");
    expect(queryBindHonestyLabel("has_bind_risk")).not.toContain("无风险发布");

    render(
      <MemoryRouter>
        <GrainUploadGuidance showScopeNote={false} validation={validation} />
      </MemoryRouter>
    );
    expect(screen.getByTestId("grain-upload-bind-risk-honesty")).toHaveTextContent(
      "不得视为无风险"
    );
    expect(screen.getByTestId("grain-upload-bind-risk-list")).toHaveTextContent(
      "QUERY_BIND_REF_UNKNOWN"
    );
  });

  it("surfaces bind risks from queryBindRisks alone and protects technical codes from translation", () => {
    const validation = makeValidation({
      valid: true,
      warnings: [],
      queryBindRisks: [
        {
          code: "QUERY_BIND_REF_UNKNOWN",
          connectionId: "hive-jd",
          sourceName: "app_demo",
          message: "引用未知列 ghost_col"
        }
      ]
    });
    render(
      <MemoryRouter>
        <GrainUploadGuidance showScopeNote={false} validation={validation} />
      </MemoryRouter>
    );
    const list = screen.getByTestId("grain-upload-bind-risk-list");
    expect(list).toHaveTextContent("QUERY_BIND_REF_UNKNOWN");
    expect(list.querySelector(".notranslate")).toHaveAttribute("translate", "no");
  });

  it("documents the real catalog maintenance-package path (勾选 → 批量下载)", () => {
    expect(MAINTENANCE_PACKAGE_CATALOG_HINT).toContain("表目录");
    expect(MAINTENANCE_PACKAGE_CATALOG_HINT).toContain("批量下载");
    expect(MAINTENANCE_PACKAGE_CATALOG_HINT).toContain("grain");
    expect(MAINTENANCE_PACKAGE_CATALOG_HINT).not.toContain("页头");
    render(
      <MemoryRouter>
        <GrainUploadGuidance showScopeNote />
      </MemoryRouter>
    );
    const link = screen.getByTestId("grain-upload-catalog-link");
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "/catalog");
    // Keyboard: native link remains in tab order.
    expect(link).not.toHaveAttribute("tabindex", "-1");
  });

  it("keeps OVERLAY_MISSING_TABLE guidance when host retains validation after drawer close", () => {
    const retained = makeValidation({
      valid: false,
      errors: [
        {
          code: "OVERLAY_MISSING_TABLE",
          message: "请改用语义维护包（semantic-maintenance-package/v1）",
          filePath: "kept.yaml"
        }
      ]
    });
    const { rerender } = render(
      <MemoryRouter>
        <GrainUploadGuidance showScopeNote compact validation={retained} />
      </MemoryRouter>
    );
    expect(screen.getByTestId("grain-upload-missing-table-item")).toHaveTextContent("kept.yaml");
    // Host refresh / PG progress update re-renders with the same retained validation.
    rerender(
      <MemoryRouter>
        <GrainUploadGuidance showScopeNote compact validation={retained} />
      </MemoryRouter>
    );
    expect(screen.getByTestId("grain-upload-missing-table-hint")).toBeInTheDocument();
    expect(screen.getByTestId("grain-upload-missing-table-item")).toHaveTextContent("kept.yaml");
  });

  it("retains files and accurate reason for non-missing-table validation errors (no false 缺表 claim)", () => {
    render(
      <MemoryRouter>
        <GrainUploadGuidance
          showScopeNote={false}
          validation={makeValidation({
            valid: false,
            files: [
              {
                originalFilename: "invalid-grain-unknown-column.yaml",
                kind: "semanticSource",
                targetPath: "semantic-layer/demo/invalid-grain-unknown-column.yaml",
                exists: false,
                sizeBytes: 40,
                sha256: "d".repeat(64),
                connectionId: "hive-jd",
                warnings: []
              }
            ],
            errors: [
              {
                code: "INVALID_MANIFEST",
                message: "grain 引用了未知列 ghost_col",
                filePath: "invalid-grain-unknown-column.yaml"
              }
            ]
          })}
        />
      </MemoryRouter>
    );
    expect(screen.queryByTestId("grain-upload-missing-table-hint")).not.toBeInTheDocument();
    expect(screen.getByTestId("grain-upload-validation-retain")).toHaveTextContent(
      "INVALID_MANIFEST"
    );
    expect(screen.getByTestId("grain-upload-validation-retain")).toHaveTextContent(
      "ghost_col"
    );
    expect(screen.getByTestId("grain-upload-validation-retain")).not.toHaveTextContent(
      "合并型文件缺表"
    );
    expect(screen.getByTestId("grain-upload-retained-files")).toHaveTextContent(
      "invalid-grain-unknown-column.yaml"
    );
  });
});
