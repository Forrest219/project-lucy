import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let auditDbPath: string;

function hashToken(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-identity-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("identifyRequestDetailed", () => {
  it("rejects expired tokens with token_expired", async () => {
    const plain = "a".repeat(64);
    const hash = hashToken(plain);
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `users:
  - id: alice
    name: Alice
    enabled: true
    tokens:
      - hash: "${hash}"
        label: expired-laptop
        created: "2026-01-01"
        expires_at: "2020-01-01T00:00:00.000Z"
`,
      "utf8"
    );

    const { identifyRequestDetailed } = await import("../proxy/identity");
    const result = await identifyRequestDetailed(`Bearer ${plain}`);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("token_expired");
      expect(result.userId).toBe("alice");
      expect(result.tokenLabel).toBe("expired-laptop");
    }
  });

  it("accepts historical plaintext value tokens after upgrade", async () => {
    const plain = "legacy-user-token";
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `users:
  - id: legacy
    name: Legacy
    enabled: true
    tokens:
      - value: "${plain}"
        label: old-laptop
        created: "2026-01-01"
`,
      "utf8"
    );

    const { identifyRequestDetailed } = await import("../proxy/identity");
    const result = await identifyRequestDetailed(`Bearer ${plain}`);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.identity.userId).toBe("legacy");
      expect(result.identity.tokenLabel).toBe("old-laptop");
    }
  });

  it("resolves pinned Bearer identities and durable revocations without an access file", async () => {
    const { createConfirmedBearerResolver, setSessionClient } = await import("../proxy/identity");
    const expires = new Date("2000-01-01");
    const roster = {
      users: [
        {
          id: "first",
          workloadClass: "integration" as const,
          tokens: [
            { hash: { sha256: hashToken("expired").slice(7).toUpperCase() }, label: "expired", expires_at: expires },
            { value: "legacy value", label: "fixture", device_name: "fixture device", eval_mark: true },
            { hash: hashToken("revoked").toUpperCase(), label: "revoked" }
          ]
        },
        {
          id: "second",
          tokens: [{ hash: hashToken("expired"), label: "duplicate" }]
        }
      ]
    };
    const revoked = new Set([hashToken("revoked")]);
    const identify = createConfirmedBearerResolver(roster, revoked);
    setSessionClient("fixture-session", "first", "fixture", "fixture-client", "1");
    expires.setUTCFullYear(9999);
    roster.users[0].id = "changed";
    revoked.clear();

    await expect(identify("Bearer legacy value", "fixture-session")).resolves.toMatchObject({
      ok: true,
      identity: {
        userId: "first",
        tokenLabel: "fixture",
        deviceName: "fixture device",
        client: "fixture-client",
        evalMark: true,
        workloadClass: "integration"
      }
    });
    // REQ-0376: the same hash is configured on two distinct records ("first" and
    // "second") — reject the whole card as ambiguous instead of first-match-wins.
    await expect(identify("Bearer expired")).resolves.toMatchObject({
      ok: false, reason: "token_ambiguous"
    });
    await expect(identify("Bearer revoked")).resolves.toMatchObject({ ok: false, reason: "token_revoked" });
    await expect(identify("Bearer unknown")).resolves.toMatchObject({ ok: false, reason: "token_unrecognized" });
  });

  it("invalidateAccessConfigCache drops stale yaml hits after revoke-style rewrite", async () => {
    const plain = "b".repeat(64);
    const hash = hashToken(plain);
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    await writeFile(
      accessPath,
      `users:
  - id: bob
    name: Bob
    enabled: true
    tokens:
      - hash: "${hash}"
        label: live
        created: "2026-01-01"
        device_name: bob-mbp
`,
      "utf8"
    );

    const { identifyRequestDetailed, invalidateAccessConfigCache } = await import("../proxy/identity");
    const first = await identifyRequestDetailed(`Bearer ${plain}`);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.identity.deviceName).toBe("bob-mbp");

    await writeFile(
      accessPath,
      `users:
  - id: bob
    name: Bob
    enabled: true
    tokens: []
`,
      "utf8"
    );

    // Without invalidate, cached config would still accept the token within TTL.
    invalidateAccessConfigCache();
    const second = await identifyRequestDetailed(`Bearer ${plain}`);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe("token_unrecognized");
  });
});
