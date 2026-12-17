import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
  defaultMipAdminPaths,
  prepareMipAdminPaths,
  ensureMipAdmin,
  generateMipAdminPassword,
  persistMipAdminCredentials,
} from "../lib/mip-admin-bootstrap.mjs";

const tmpRoots = [];
function makeTmp() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mip-admin-bootstrap-"));
  tmpRoots.push(dir);
  return dir;
}
after(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

function jsonResponse(status, body = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe("defaultMipAdminPaths", () => {
  it("resolves relative overrides from the Compose file directory", () => {
    assert.equal(defaultMipAdminPaths("/repo", { LUCY_DEMO_SECRET_DIR: "./private" }).bootstrapTokenFile, "/repo/deploy/compose/private/webui-bootstrap-token");
  });
  it("resolves repo-external secret paths with LUCY_DEMO_SECRET_DIR override", () => {
    const paths = defaultMipAdminPaths("/repo", { LUCY_DEMO_SECRET_DIR: "/custom-secrets" });
    assert.equal(paths.bootstrapTokenFile, "/custom-secrets/webui-bootstrap-token");
    assert.equal(paths.adminFile, "/.lucy-secrets/mip-uat-admin.json");
    assert.equal(paths.sentinelPasswordFile, "/.lucy-secrets/mip-sentinel-password.txt");
  });

  it("falls back to deploy/compose/secrets when LUCY_DEMO_SECRET_DIR unset", () => {
    const paths = defaultMipAdminPaths("/repo", {});
    assert.equal(paths.bootstrapTokenFile, path.join("/repo", "deploy/compose/secrets/webui-bootstrap-token"));
  });
});

describe("ensureMipAdmin", () => {
  const password = generateMipAdminPassword();
  assert.match(password, /^Mip-[0-9a-f]{24}-9a$/);

  it("claims the admin when bootstrap succeeds", async () => {
    const calls = [];
    const result = await ensureMipAdmin({
      baseUrl: "http://mip.test",
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return jsonResponse(200, { ok: true });
      },
      bootstrapToken: "tok",
      adminId: "mip_uat_admin",
      password,
    });
    assert.equal(result.outcome, "claimed");
    assert.equal(result.adminId, "mip_uat_admin");
    assert.equal(calls[0].init.headers["x-lucy-bootstrap-token"], "tok");
    assert.ok(calls[0].url.endsWith("/api/auth/bootstrap"));
  });

  it("verifies existing credentials via login when bootstrap reports 409", async () => {
    const urls = [];
    const result = await ensureMipAdmin({
      baseUrl: "http://mip.test",
      fetchImpl: async (url) => {
        urls.push(url);
        if (url.endsWith("/api/auth/bootstrap")) return jsonResponse(409, { ok: false, error: { code: "ADMINS_ALREADY_CONFIGURED" } });
        return jsonResponse(200, { ok: true });
      },
      bootstrapToken: "tok",
      adminId: "mip_uat_admin",
      password,
    });
    assert.equal(result.outcome, "verified");
    assert.deepEqual(urls.map((u) => u.split("/api/")[1]), ["auth/bootstrap", "auth/login"]);
  });

  it("throws a clear mismatch error when already configured but login fails", async () => {
    await assert.rejects(
      ensureMipAdmin({
        baseUrl: "http://mip.test",
        fetchImpl: async (url) =>
          url.endsWith("/api/auth/bootstrap") ? jsonResponse(409) : jsonResponse(401),
        bootstrapToken: "tok",
        adminId: "mip_uat_admin",
        password,
      }),
      /MIP_ADMIN_CREDENTIAL_MISMATCH/
    );
  });

  it("throws on unexpected bootstrap failures", async () => {
    await assert.rejects(
      ensureMipAdmin({
        baseUrl: "http://mip.test",
        fetchImpl: async () => jsonResponse(503),
        bootstrapToken: "tok",
        adminId: "mip_uat_admin",
        password,
      }),
      /MIP_ADMIN_BOOTSTRAP_FAILED: status=503/
    );
  });

  it("rejects missing inputs", async () => {
    await assert.rejects(ensureMipAdmin({ baseUrl: "", bootstrapToken: "tok", password }), /requires baseUrl/);
    await assert.rejects(ensureMipAdmin({ baseUrl: "http://mip.test", bootstrapToken: "", password }), /requires bootstrapToken/);
    await assert.rejects(ensureMipAdmin({ baseUrl: "http://mip.test", bootstrapToken: "tok", password: "" }), /requires password/);
  });
});

describe("persistMipAdminCredentials", () => {
  it("writes admin json and sentinel password file with 0600 modes", () => {
    const dir = makeTmp();
    const adminFile = path.join(dir, "nested", "mip-uat-admin.json");
    const sentinelPasswordFile = path.join(dir, "nested", "mip-sentinel-password.txt");
    persistMipAdminCredentials({
      adminFile,
      sentinelPasswordFile,
      adminId: "mip_uat_admin",
      password: "secret-password",
    });
    assert.equal(statSync(adminFile).mode & 0o777, 0o600);
    assert.equal(statSync(sentinelPasswordFile).mode & 0o777, 0o600);
    const parsed = JSON.parse(readFileSync(adminFile, "utf8"));
    assert.deepEqual(parsed, { adminId: "mip_uat_admin", password: "secret-password" });
    assert.equal(readFileSync(sentinelPasswordFile, "utf8"), "secret-password\n");
  });

  it("requires both file paths", () => {
    assert.throws(() => persistMipAdminCredentials({ adminFile: "", sentinelPasswordFile: "", adminId: "a", password: "b" }), /requires file paths/);
  });
});

describe("file permissions regression", () => {
  it("chmodSync available for callers tightening existing files", () => {
    const dir = makeTmp();
    const file = path.join(dir, "f.txt");
    persistMipAdminCredentials({
      adminFile: file,
      sentinelPasswordFile: path.join(dir, "p.txt"),
      adminId: "a",
      password: "b",
    });
    chmodSync(file, 0o600);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });
});


describe("isolated stack startup prerequisites", () => {
  it("provisions the mounted bootstrap token on a clean checkout and preserves it on retry", async () => {
    const root = makeTmp();
    const paths = await prepareMipAdminPaths(root, {});
    assert.equal(paths.bootstrapTokenFile, path.join(root, "deploy/compose/secrets/webui-bootstrap-token"));
    const token = readFileSync(paths.bootstrapTokenFile, "utf8");
    assert.match(token.trim(), /^[a-f0-9]{64}$/);
    assert.equal(statSync(path.dirname(paths.bootstrapTokenFile)).mode & 0o777, 0o700);
    await prepareMipAdminPaths(root, {});
    assert.equal(readFileSync(paths.bootstrapTokenFile, "utf8"), token);
  });

  for (const stage of ["fetch", "json"]) {
    it(`keeps a standalone CLI alive and aborts a stalled ${stage} at the overall deadline`, () => {
      const moduleUrl = new URL("../lib/mcp-inquiry-performance-docker.mjs", import.meta.url);
      // The test runner itself would mask a missing event-loop handle.
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import assert from "node:assert/strict";
        import { waitHealthy, DEFAULT_STACK } from ${JSON.stringify(moduleUrl.href)};
        let signal;
        globalThis.fetch = async (_, init) => {
          signal = init.signal;
          const stall = () => new Promise(() => {});
          return "${stage}" === "fetch" ? stall() : { ok: true, json: stall };
        };
        await assert.rejects(waitHealthy(DEFAULT_STACK, { timeoutMs: 100 }), /健康检查超时.*probe timeout/);
        assert.equal(signal.aborted, true);
      `], { encoding: "utf8", timeout: 4000 });
      assert.ifError(child.error);
      assert.equal(child.status, 0, child.stderr);
    });
  }

  it("retries startup errors and requires HTTP success and explicit runtime readiness", async () => {
    const { waitHealthy, DEFAULT_STACK } = await import("../lib/mcp-inquiry-performance-docker.mjs");
    const original = globalThis.fetch;
    const ready = { ok: true, data: { ktxRuntime: { ready: true } } };
    const responses = [
      () => { throw new Error("connection refused"); },
      () => jsonResponse(503, ready),
      () => ({ ok: true, json: async () => { throw new SyntaxError(); } }),
      () => jsonResponse(200, { ok: true, data: { gitSha: "candidate" } }),
      () => jsonResponse(200, { ok: true, data: { ktxRuntime: { ready: false } } }),
      () => jsonResponse(200, ready),
    ];
    globalThis.fetch = async () => responses.shift()();
    try {
      await waitHealthy(DEFAULT_STACK, { timeoutMs: 1000, pollIntervalMs: 1 });
      assert.equal(responses.length, 0);
    } finally {
      globalThis.fetch = original;
    }
  });
});
