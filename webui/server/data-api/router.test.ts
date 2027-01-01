import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createDataApiRouter, type DataApiLedgerStage } from "./router.js";
import type { Identity } from "../proxy/identity.js";
import { PreAuthCoarseLimiter, PerTokenRateLimiter, RestFixedWindowBudget } from "./rate-limit.js";

function startTestServer(handler: (req: any, res: any) => Promise<boolean>): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      void handler(req, res).then((handled) => {
        if (!handled && !res.headersSent) {
          res.writeHead(404);
          res.end();
        }
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("REQ-0198 Data API HTTP router end-to-end contract", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  function makeIdentities() {
    const map: Record<string, Identity> = {
      "tok-rest": {
        userId: "etl-bot",
        tokenLabel: "rest-only",
        tokenHashPrefix: "sha256:11111111",
        workloadClass: "interactive",
        protocols: ["data_api"]
      },
      "tok-mcp": {
        userId: "mcp-bot",
        tokenLabel: "mcp-only",
        tokenHashPrefix: "sha256:22222222",
        workloadClass: "interactive",
        protocols: ["mcp"]
      }
    };
    return map;
  }

  it("returns 404 when deployment gate is disabled (ordinary mode / operator disabled)", async () => {
    const router = createDataApiRouter({
      isEnabled: () => false,
      identifyBearer: async () => ({ ok: false, reason: "missing_bearer" }),
      hashBearer: () => undefined,
      checkAuthority: async () => ({ ok: false, reason: "unavailable" }),
      executeCatalog: async () => ({ ok: true, result: { connections: [], sources: [] } }),
      executeQuery: async () => ({ ok: false, httpStatus: 503, code: "DATA_API_UNAVAILABLE", message: "off" }),
      coarseLimiter: new PreAuthCoarseLimiter({ enablePeriodicLog: false })
    });
    const { server, url } = await startTestServer((req, res) => router.handleRequest(req, res));
    servers.push(server);

    const res = await fetch(`${url}/api/v1/data/openapi.json`);
    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    router.close();
  });

  it("enforces 401, 403 PROTOCOL_FORBIDDEN, OpenAPI 3.1 (no envelope), catalog cursor B2, query B4 422, and ledger fault fail-closed", async () => {
    const ids = makeIdentities();
    const ledgerStages: DataApiLedgerStage[] = [];
    let failLedgerStage: DataApiLedgerStage | null = null;
    let revokeOnSecondCheck = false;
    let authCheckCount = 0;
    let semanticVer = "rel_1:dig_1";
    const auditLogs: Array<{ tool: string; outcome: string; decisionReason?: string }> = [];

    const router = createDataApiRouter({
      isEnabled: () => true,
      identifyBearer: async (auth) => {
        const raw = auth?.startsWith("Bearer ") ? auth.slice(7) : "";
        const id = ids[raw];
        return id ? { ok: true, identity: id } : { ok: false, reason: "token_unrecognized" };
      },
      hashBearer: (auth) => (auth?.startsWith("Bearer ") ? `sha256:${auth.slice(7)}` : undefined),
      checkAuthority: async () => {
        authCheckCount += 1;
        if (revokeOnSecondCheck && authCheckCount >= 2) {
          return { ok: false, reason: "revoked" };
        }
        return {
          ok: true,
          authority: {
            policyVersion: "wal-2-abc",
            permissionSnapshotHash: "perm_hash_1",
            sourceMapVersion: "sm_1",
            semanticVersion: semanticVer,
            servingGenerationId: "gen-rel_1"
          }
        };
      },
      recordLedgerStage: async (ev) => {
        if (failLedgerStage === ev.stage) return { ok: false, reason: "injected_fault" };
        ledgerStages.push(ev.stage);
        return { ok: true };
      },
      writeAccessAudit: (entry) => {
        auditLogs.push({ tool: entry.tool, outcome: entry.outcome, decisionReason: entry.decisionReason });
      },
      executeCatalog: async ({ parsed, innerCursorId }) => {
        if (parsed.mode === "list" && !innerCursorId) {
          return {
            ok: true,
            result: {
              connections: [{ connectionId: "mysql_east" }],
              sources: [{ connectionId: "mysql_east", source: "s1" }],
              nextInnerCursorId: "inner_page_2",
              innerExpiresAtMs: Date.now() + 300_000
            }
          };
        }
        return {
          ok: true,
          result: {
            connections: [{ connectionId: "mysql_east" }],
            sources: [{ connectionId: "mysql_east", source: "east_daily_net" }],
            nextInnerCursorId: null
          }
        };
      },
      executeQuery: async ({ query }) => {
        if (query.measures[0] === "s.bad_float") {
          return {
            ok: true,
            result: {
              columns: [{ field: "s.bad_float", type: "decimal", unit: "CNY", precision: 18, scale: 2, exactMonetary: true }],
              rows: [[12.34]],
              rawUpstreamJsonText: '{"rows":[[12.34]]}',
              truncated: false,
              rowPolicyApplied: true,
              rowPolicyRefs: ["rp_east"],
              freshness: null,
              caveats: []
            }
          };
        }
        return {
          ok: true,
          result: {
            columns: [
              { field: "s.channel", type: "string" },
              { field: "s.net_amount", type: "decimal", unit: "CNY", precision: 18, scale: 2, exactMonetary: true }
            ],
            rows: [
              ["online", "250.00"],
              ["store", "620.00"]
            ],
            rawUpstreamJsonText: '{"rows":[["online","250.00"],["store","620.00"]]}',
            truncated: false,
            rowPolicyApplied: true,
            rowPolicyRefs: ["rp_east"],
            freshness: { asOf: "2026-12-15" },
            caveats: []
          }
        };
      },
      coarseLimiter: new PreAuthCoarseLimiter({ enablePeriodicLog: false }),
      perTokenLimiter: new PerTokenRateLimiter({ burst: 50, refillPerSec: 10 }),
      budget: new RestFixedWindowBudget({ queryLimit: 60, metadataLimit: 200 })
    });

    const { server, url } = await startTestServer((req, res) => router.handleRequest(req, res));
    servers.push(server);

    // 1. Missing token -> 401
    const r401 = await fetch(`${url}/api/v1/data/openapi.json`);
    expect(r401.status).toBe(401);

    // 2. MCP-only token -> 403 PROTOCOL_FORBIDDEN
    const r403 = await fetch(`${url}/api/v1/data/openapi.json`, {
      headers: { authorization: "Bearer tok-mcp" }
    });
    expect(r403.status).toBe(403);
    expect((await r403.json()).error.code).toBe("PROTOCOL_FORBIDDEN");

    // 3. OpenAPI 3.1 exempt from { data, meta } envelope, no CORS
    const rOpenApi = await fetch(`${url}/api/v1/data/openapi.json`, {
      headers: { authorization: "Bearer tok-rest" }
    });
    expect(rOpenApi.status).toBe(200);
    expect(rOpenApi.headers.get("access-control-allow-origin")).toBeNull();
    const oaJson = await rOpenApi.json();
    expect(oaJson.openapi).toBe("3.1.0");
    expect(oaJson.data).toBeUndefined();

    // 4. Catalog list page 1 -> cursor + positive catalogCursorTtlMs -> page 2
    const rCat1 = await fetch(`${url}/api/v1/data/catalog?scope=sources&connectionId=mysql_east&limit=1`, {
      headers: { authorization: "Bearer tok-rest" }
    });
    expect(rCat1.status).toBe(200);
    const cat1 = await rCat1.json();
    expect(typeof cat1.data.nextCatalogCursor).toBe("string");
    expect(cat1.data.catalogCursorTtlMs).toBeGreaterThan(0);

    const rCat2 = await fetch(`${url}/api/v1/data/catalog?scope=sources&connectionId=mysql_east&limit=1`, {
      headers: { authorization: "Bearer tok-rest", "Lucy-Catalog-Cursor": cat1.data.nextCatalogCursor }
    });
    expect(rCat2.status).toBe(200);
    const cat2 = await rCat2.json();
    expect(cat2.data.nextCatalogCursor).toBeNull();
    expect(cat2.data.catalogCursorTtlMs).toBeUndefined();

    // 5. Query exact decimal success
    const rQ1 = await fetch(`${url}/api/v1/data/query`, {
      method: "POST",
      headers: { authorization: "Bearer tok-rest", "content-type": "application/json" },
      body: JSON.stringify({ connectionId: "mysql_east", measures: ["s.net_amount"], dimensions: [{ field: "s.channel" }] })
    });
    expect(rQ1.status).toBe(200);
    const q1 = await rQ1.json();
    expect(q1.data.rows).toEqual([["online", "250.00"], ["store", "620.00"]]);
    expect(q1.meta.rowPolicyApplied).toBe(true);
    expect(q1.meta.rowPolicyRefs).toEqual(["rp_east"]);

    // 6. Query B4 float violation -> 422 AMOUNT_PRECISION_UNAVAILABLE, zero rows released
    const rQ422 = await fetch(`${url}/api/v1/data/query`, {
      method: "POST",
      headers: { authorization: "Bearer tok-rest", "content-type": "application/json" },
      body: JSON.stringify({ connectionId: "mysql_east", measures: ["s.bad_float"] })
    });
    expect(rQ422.status).toBe(422);
    expect((await rQ422.json()).error.code).toBe("AMOUNT_PRECISION_UNAVAILABLE");

    // 7. Reject detail mode / duplicate JSON keys -> 400 INVALID_QUERY_CONTRACT
    const rDup = await fetch(`${url}/api/v1/data/query`, {
      method: "POST",
      headers: { authorization: "Bearer tok-rest", "content-type": "application/json" },
      body: '{"connectionId":"mysql_east","connectionId":"mysql_east","measures":["s.net_amount"]}'
    });
    expect(rDup.status).toBe(400);

    // 8. A05.5 ledger write fault at response_prepared -> 503 zero content released
    failLedgerStage = "response_prepared";
    const rFault = await fetch(`${url}/api/v1/data/query`, {
      method: "POST",
      headers: { authorization: "Bearer tok-rest", "content-type": "application/json" },
      body: JSON.stringify({ connectionId: "mysql_east", measures: ["s.net_amount"] })
    });
    expect(rFault.status).toBe(503);
    expect((await rFault.json()).error.code).toBe("DATA_API_UNAVAILABLE");
    failLedgerStage = null;

    // 9. Final send barrier revocation -> 403 AUTHORIZATION_REVOKED
    authCheckCount = 0;
    revokeOnSecondCheck = true;
    const rRevoked = await fetch(`${url}/api/v1/data/query`, {
      method: "POST",
      headers: { authorization: "Bearer tok-rest", "content-type": "application/json" },
      body: JSON.stringify({ connectionId: "mysql_east", measures: ["s.net_amount"] })
    });
    expect(rRevoked.status).toBe(403);
    expect((await rRevoked.json()).error.code).toBe("AUTHORIZATION_REVOKED");
    revokeOnSecondCheck = false;

    expect(auditLogs.length).toBeGreaterThan(0);
    router.close();
  });
});
