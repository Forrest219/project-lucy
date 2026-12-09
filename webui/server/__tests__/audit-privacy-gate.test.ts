import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatExternalAuditText, sanitizeAuditDiagnosticText } from "../proxy/audit-privacy";

const SENTINEL = "SENTINEL_GATE_UNIT_xyz987_DO_NOT_APPEAR";

describe("REQ-0219 A3d 审计诊断闸门", () => {
  it("已是受控占位的文本原样通过，不二次包裹，字节数与哈希保持原值", () => {
    const original = `driver said ${SENTINEL}`;
    const placeholder = formatExternalAuditText(original);
    const result = sanitizeAuditDiagnosticText(placeholder);
    expect(result.replaced).toBe(false);
    expect(result.text).toBe(placeholder);
    const sha = createHash("sha256").update(original).digest("hex");
    expect(placeholder).toBe(`[external_text bytes=${Buffer.byteLength(original)} sha256=${sha}]`);
  });

  it.each([
    "missing_bearer", "token_unrecognized", "token_revoked", "token_expired",
    "EXECUTION_RUNTIME_RELOADING", "thrift_status_error", "before_target_statement",
    "query_concurrency_exceeded:active=1;max=1;scope=agent",
    "question_budget_concurrency_exceeded:active=2;max=2;scope=connection"
  ])("合法 Lucy 固定码不被误杀：%s", (text) => {
    expect(sanitizeAuditDiagnosticText(text)).toEqual({ text, replaced: false });
  });

  it("占位后拼接外部尾巴仍被整体替换", () => {
    const placeholder = formatExternalAuditText("x");
    const result = sanitizeAuditDiagnosticText(`${placeholder}:${SENTINEL}`);
    expect(result.replaced).toBe(true);
    expect(result.text).not.toContain(SENTINEL);
  });
});
