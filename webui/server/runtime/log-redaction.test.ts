/** REQ-0289 R4 / SC-05a — log URL sanitizer tests. */
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { sanitizeUrlForLog, serializeRequestForLog } from "./log-redaction.js";

describe("sanitizeUrlForLog", () => {
  it("redacts every reconciliation query value except safe enums", () => {
    const url =
      "/api/admin/audit/reconciliation/export?pack=closure_v1&mode=diagnostic&limit=50&cursor=v1.secretcursor&user=alice&turnId=t-9";
    const out = sanitizeUrlForLog(url);
    expect(out).not.toContain("secretcursor");
    expect(out).not.toContain("alice");
    expect(out).not.toContain("t-9");
    expect(out).toContain("pack=closure_v1");
    expect(out).toContain("mode=diagnostic");
    expect(out).toContain("limit=[redacted]");
    expect(out).toContain("cursor=[redacted]");
    expect(out).toContain("user=[redacted]");
  });

  it("redacts credentials in any path and keeps unrelated query values", () => {
    const out = sanitizeUrlForLog("/api/auth/login?token=abc&redirect=%2Fadmin&api_key=zzz");
    expect(out).not.toContain("abc");
    expect(out).not.toContain("zzz");
    expect(out).toContain("redirect=%2Fadmin");
    expect(out).toContain("token=[redacted]");
  });

  it("keeps path-only URLs unchanged", () => {
    expect(sanitizeUrlForLog("/api/admin/audit/reconciliation/usage")).toBe(
      "/api/admin/audit/reconciliation/usage"
    );
  });

  it("Fastify logger serializer never writes the raw cursor to the log stream", async () => {
    const lines: string[] = [];
    const app = Fastify({
      logger: {
        stream: { write(line: string) { lines.push(line); } },
        serializers: { req: serializeRequestForLog }
      }
    });
    app.get("/api/admin/audit/reconciliation/usage", async () => ({ ok: true }));
    await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?cursor=v1.super-secret-token&limit=1",
      headers: { cookie: "lucy_admin_session=raw-cookie-value" }
    });
    await app.close();
    const joined = lines.join("\n");
    expect(joined).toContain("/api/admin/audit/reconciliation/usage");
    expect(joined).not.toContain("super-secret-token");
    expect(joined).not.toContain("raw-cookie-value");
    expect(joined).toContain("cursor=[redacted]");
  });
});
