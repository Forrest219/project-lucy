#!/usr/bin/env node
// REQ-0201 T4 — 自主 Agent 受控窄接口取件脚本（Claude Code / OpenClaw / Hermes 等价）。
//
// 安全合同（Spec §3.2）：
//   1. provider_base_url / provider_bearer 仅从受限环境变量或本地配置文件（0600/0400）
//      按 provider 标识加载；绝不回显到 stdout / stderr / 结果 JSON / 日志。
//   2. fetch_url 仅接受相对路径：^/[a-zA-Z0-9._:/-]+$ 且不含 ".." "?" "#" "//" 与协议头。
//   3. HTTP 客户端关闭自动重定向（redirect: "manual"）；任何 3xx → REDIRECT_BLOCKED，fail-closed。
//   4. 提供 content_digest 时按 digest_algo 计算小写 hex 比对；不一致 → 丢弃临时文件，
//      fail-closed 返回 DIGEST_MISMATCH。
//   5. 429 按 Retry-After 有界退避重试（默认最多 3 次重试）；401/404/413/502 返回结构化错误。
//   6. 成功：落盘临时目录（0600），仅返回 { ok, local_path, mime_type, size_bytes, digest }。
//
// 配置来源（二者至少其一；同名 provider 的环境变量优先）：
//   - 环境变量：ATT_PROVIDER_<NAME>_BASE_URL 与 ATT_PROVIDER_<NAME>_BEARER
//     （NAME = provider 名大写、`-` 转 `_`）
//   - 配置文件 JSON（权限必须 0600 或 0400，路径由 ATT_FETCH_PROVIDERS_FILE 指定）：
//     {"providers": {"<name>": {"base_url": "http://host:port", "bearer": "..."}}}

import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const FETCH_URL_RE = /^\/[a-zA-Z0-9._:/-]+$/;
const MAX_FETCH_URL_LENGTH = 512;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const RETRY_AFTER_CAP_MS = Number(process.env.ATT_FETCH_RETRY_CAP_MS ?? 30_000);
const DEFAULT_MAX_BYTES = Number(process.env.ATT_FETCH_MAX_BYTES ?? 50 * 1024 * 1024);

function fail(code, message) {
  return { ok: false, error: { code, message } };
}

function printAndExit(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
  process.exit(payload.ok ? 0 : 1);
}

export function validateFetchUrl(fetchUrl) {
  if (typeof fetchUrl !== "string" || fetchUrl.length === 0 || fetchUrl.length > MAX_FETCH_URL_LENGTH) {
    return false;
  }
  if (!FETCH_URL_RE.test(fetchUrl)) return false;
  if (fetchUrl.includes("..") || fetchUrl.includes("//")) return false;
  return true;
}

async function loadProviderConfig(provider) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(provider)) {
    return { ok: false, error: { code: "PROVIDER_UNKNOWN", message: "invalid provider identifier" } };
  }
  const envName = provider.toUpperCase().replace(/-/g, "_");
  const baseUrl = process.env[`ATT_PROVIDER_${envName}_BASE_URL`];
  const bearer = process.env[`ATT_PROVIDER_${envName}_BEARER`];
  if (baseUrl && bearer) {
    return { ok: true, baseUrl, bearer };
  }
  const file = process.env.ATT_FETCH_PROVIDERS_FILE;
  if (!file) {
    return { ok: false, error: { code: "CONFIG_MISSING", message: `no provider config for ${provider}` } };
  }
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) {
    return { ok: false, error: { code: "CONFIG_MISSING", message: "providers file not found" } };
  }
  const mode = stat.mode & 0o777;
  if (mode !== 0o600 && mode !== 0o400) {
    return { ok: false, error: { code: "CONFIG_INSECURE", message: "providers file must be chmod 0600/0400" } };
  }
  let parsed;
  try {
    parsed = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return { ok: false, error: { code: "CONFIG_MISSING", message: "providers file is not valid JSON" } };
  }
  const entry = parsed?.providers?.[provider];
  if (!entry?.base_url || !entry?.bearer) {
    return { ok: false, error: { code: "PROVIDER_NOT_CONFIGURED", message: `provider not in providers file: ${provider}` } };
  }
  return { ok: true, baseUrl: entry.base_url, bearer: entry.bearer };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const args = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < args.length; i += 2) {
    opt[args[i].replace(/^--/, "")] = args[i + 1];
  }
  const provider = opt.provider;
  const fetchUrl = opt["fetch-url"];
  const expectedDigest = opt.digest ? String(opt.digest).toLowerCase() : null;
  const digestAlgo = opt["digest-algo"] ? String(opt["digest-algo"]).toLowerCase() : null;
  const maxRetries = Number(opt["max-retries"] ?? DEFAULT_MAX_RETRIES);

  if (!provider || !fetchUrl) {
    printAndExit(fail("USAGE", "required: --provider <name> --fetch-url <relative-path> [--digest-algo --digest]"));
  }
  if (!validateFetchUrl(fetchUrl)) {
    printAndExit(fail("INVALID_FETCH_URL", "fetch_url rejected by contract validation"));
  }
  if (expectedDigest && !/^[0-9a-f]+$/.test(expectedDigest)) {
    printAndExit(fail("INVALID_DIGEST", "expected digest must be lowercase hex"));
  }
  if (expectedDigest && !["md5", "sha256"].includes(digestAlgo)) {
    printAndExit(fail("INVALID_DIGEST_ALGO", "digest_algo must be md5 or sha256"));
  }
  if (!expectedDigest && digestAlgo) {
    printAndExit(fail("INVALID_DIGEST", "--digest-algo requires --digest"));
  }

  const config = await loadProviderConfig(provider);
  if (!config.ok) printAndExit(config);
  const base = config.baseUrl.replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) {
    printAndExit(fail("CONFIG_MISSING", "provider base_url must be http(s)"));
  }
  const targetUrl = base + fetchUrl;

  let upstreamRetries = 0;
  let rateLimitRetries = 0;
  for (;;) {
    let res;
    try {
      res = await fetch(targetUrl, {
        method: "GET",
        redirect: "manual",
        headers: { authorization: `Bearer ${config.bearer}` },
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
      });
    } catch (err) {
      const code = err?.code ?? err?.cause?.code ?? "NETWORK_ERROR";
      printAndExit(fail("UPSTREAM_ERROR", `network error (${String(code)})`));
    }

    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
      // fail-closed：绝不向跳转目标发送 Authorization（Spec §3.2-3）
      printAndExit(fail("REDIRECT_BLOCKED", "gateway returned redirect; refusing to follow"));
    }
    if (res.status === 429) {
      if (rateLimitRetries >= maxRetries) {
        printAndExit(fail("RATE_LIMITED", "provider rate limit persisted after bounded retries"));
      }
      rateLimitRetries += 1;
      const rawRetryAfter = res.headers.get("retry-after");
      const parsedRetryAfter = rawRetryAfter !== null && rawRetryAfter.trim() !== "" ? Number(rawRetryAfter) : NaN;
      const retryAfterSec = Number.isFinite(parsedRetryAfter) && parsedRetryAfter > 0 ? parsedRetryAfter : 1;
      const waitMs = Math.min(retryAfterSec * 1000, RETRY_AFTER_CAP_MS);
      await sleep(waitMs);
      continue;
    }
    if (res.status === 401) {
      printAndExit(fail("AUTH_FAILED", "provider credential rejected"));
    }
    if (res.status === 404) {
      printAndExit(fail("NOT_FOUND", "attachment not found or not accessible"));
    }
    if (res.status === 413) {
      printAndExit(fail("TOO_LARGE", "attachment exceeds provider size limit"));
    }
    if (res.status === 502) {
      if (upstreamRetries < 1) {
        upstreamRetries += 1;
        await sleep(250);
        continue;
      }
      printAndExit(fail("UPSTREAM_ERROR", "upstream fetch failed after retry"));
    }
    if (res.status !== 200) {
      printAndExit(fail("UNEXPECTED_STATUS", `unexpected gateway status ${res.status}`));
    }

    const mimeType = res.headers.get("content-type") ?? "application/octet-stream";
    const declaredLen = Number(res.headers.get("content-length"));
    if (Number.isFinite(declaredLen) && declaredLen > DEFAULT_MAX_BYTES) {
      printAndExit(fail("TOO_LARGE", "attachment exceeds client safety size limit"));
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > DEFAULT_MAX_BYTES) {
      printAndExit(fail("TOO_LARGE", "attachment exceeds client safety size limit"));
    }
    if (expectedDigest) {
      const actual = createHash(digestAlgo).update(bytes).digest("hex");
      if (actual !== expectedDigest) {
        // fail-closed：丢弃字节，不写盘（Spec §3.2-4）
        printAndExit(fail("DIGEST_MISMATCH", "附件可能已更新或传输异常，请回源系统查看"));
      }
    }
    const computedDigest = expectedDigest ?? createHash("sha256").update(bytes).digest("hex");
    const computedAlgo = digestAlgo ?? "sha256";

    const outDir = opt.out
      ? path.resolve(opt.out)
      : mkdtempSync(path.join(tmpdir(), "att-fetch-"));
    mkdirSync(outDir, { recursive: true });
    const baseName = fetchUrl.split("/").pop().replace(/[^a-zA-Z0-9._-]/g, "_");
    const localPath = path.join(outDir, `${baseName}.${randomUUID().slice(0, 8)}`);
    writeFileSync(localPath, bytes, { mode: 0o600 });
    chmodSync(localPath, 0o600);

    printAndExit({
      ok: true,
      provider,
      fetch_url: fetchUrl,
      local_path: localPath,
      mime_type: mimeType,
      size_bytes: bytes.length,
      digest: { algo: computedAlgo, hex: computedDigest }
    });
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href;
if (isMain) {
  main().catch((err) => {
    const safeCode = err?.code ?? err?.name ?? "INTERNAL_ERROR";
    printAndExit(fail("INTERNAL", `unexpected error (${String(safeCode)})`));
  });
}
