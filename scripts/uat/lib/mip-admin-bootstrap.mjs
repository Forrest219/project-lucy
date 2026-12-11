/**
 * mip-admin-bootstrap.mjs — P1-78 隔离栈管理员幂等引导。
 *
 * 背景（2026-11-30 正式臂跑次缺陷）：`lucy-mip-uat` 栈在哨兵探活前从未认领
 * 管理员，`/api/auth/login` 一律 400 `AUTH_BOOTSTRAP_REQUIRED`，伴随稳定性
 * 哨兵 gate 因此 FAIL。本模块把「认领或验证管理员」固化为 seed 流程的一步：
 *   1. 栈 healthy 后先 `POST /api/auth/bootstrap`（x-lucy-bootstrap-token）；
 *   2. 已配置（409 `ADMINS_ALREADY_CONFIGURED`）则用既有凭据登录验证；
 *   3. 凭据写入仓外 0600 文件（mip-uat-admin.json／mip-sentinel-password.txt），
 *      哨兵默认接线，不再跳过探活。
 * 口令只在内存与 0600 文件流转，禁止打印或写入日志。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ensureWebuiBootstrapToken } from "../../smoke/ensure-webui-bootstrap-token.mjs";

export const MIP_ADMIN_ID = "mip_uat_admin";

export function defaultMipAdminPaths(repoRoot, env = process.env) {
  const demoSecretDir = (env.LUCY_DEMO_SECRET_DIR || "").trim();
  const composeSecretDir = demoSecretDir
    ? path.resolve(repoRoot, "deploy", "compose", demoSecretDir)
    : path.join(repoRoot, "deploy", "compose", "secrets");
  return {
    bootstrapTokenFile: path.join(composeSecretDir, "webui-bootstrap-token"),
    adminFile: path.resolve(repoRoot, "..", ".lucy-secrets", "mip-uat-admin.json"),
    sentinelPasswordFile: path.resolve(repoRoot, "..", ".lucy-secrets", "mip-sentinel-password.txt"),
  };
}

/** Provision the same file Compose will mount before creating the container. */
export async function prepareMipAdminPaths(repoRoot, env = process.env) {
  const paths = defaultMipAdminPaths(repoRoot, env);
  await ensureWebuiBootstrapToken(path.dirname(paths.bootstrapTokenFile));
  return paths;
}

export function generateMipAdminPassword() {
  return `Mip-${randomBytes(12).toString("hex")}-9a`;
}

/**
 * 幂等引导：优先 bootstrap；已配置则回退登录验证既有凭据。
 * 返回 { outcome: "claimed"|"verified", adminId, password }；不可恢复的凭据
 * 失配抛 MIP_ADMIN_CREDENTIAL_MISMATCH，其余失败抛带状态码的错误。
 */
export async function ensureMipAdmin({
  baseUrl,
  fetchImpl = fetch,
  bootstrapToken,
  adminId = MIP_ADMIN_ID,
  password,
} = {}) {
  if (!baseUrl) throw new Error("ensureMipAdmin requires baseUrl");
  if (!bootstrapToken) throw new Error("ensureMipAdmin requires bootstrapToken");
  if (!password) throw new Error("ensureMipAdmin requires password");

  const bootstrapRes = await fetchImpl(`${baseUrl}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lucy-bootstrap-token": bootstrapToken },
    body: JSON.stringify({ adminId, displayName: "MIP UAT Admin", password }),
  });
  if (bootstrapRes.status === 200) {
    return { outcome: "claimed", adminId, password };
  }
  if (bootstrapRes.status === 409) {
    const loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId, password }),
    });
    if (loginRes.ok) return { outcome: "verified", adminId, password };
    throw new Error(
      `MIP_ADMIN_CREDENTIAL_MISMATCH: 管理员已配置但 ${adminId} 登录失败（status=${loginRes.status}）。` +
        ` remediation: docker compose -p <mip project> down -v 后重跑 seed（卷内管理员将重新认领）`
    );
  }
  throw new Error(`MIP_ADMIN_BOOTSTRAP_FAILED: status=${bootstrapRes.status}`);
}

export function persistMipAdminCredentials({ adminFile, sentinelPasswordFile, adminId, password }) {
  if (!adminFile || !sentinelPasswordFile) throw new Error("persistMipAdminCredentials requires file paths");
  mkdirSync(path.dirname(adminFile), { recursive: true, mode: 0o700 });
  mkdirSync(path.dirname(sentinelPasswordFile), { recursive: true, mode: 0o700 });
  writeFileSync(adminFile, `${JSON.stringify({ adminId, password }, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(sentinelPasswordFile, `${password}\n`, { mode: 0o600 });
  return { adminFile, sentinelPasswordFile };
}
