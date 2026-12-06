#!/usr/bin/env node
// REQ-0201 T2/T4 — 参考模拟提供方网关桩（Lucy 之外独立进程/容器，提供方测试替身）。
//
// 合同面（Spec §3.1）：
//   - 相对路径路由：/v1/workflows/{doc_id}/attachments/{attachment_id}
//                    /v1/treasury/{doc_id}/attachments/{attachment_id}
//   - Authorization: Bearer 鉴权；缺失/无效 → 401
//   - 「撤权他人单据 / 不存在单据 / 跨单拼接 attachment_id / 被排除类型」
//     → 逐字节一致的静态 404 JSON 响应体
//   - 413（超限）/ 429（带 Retry-After）/ 502（上游故障）
//   - 200：流式字节 + 真实 Content-Type + X-Content-Type-Options: nosniff；永不 3xx
//   - 取件审计（时间、主体、doc_id、attachment_id、结果、字节数、来源 IP）：
//     内存 + JSONL 文件；绝不记录凭证与正文
//
// 测试控制开关（仅供 UAT 脚本，全部要求同一 provider bearer）：
//   POST /__control/revoke|grant            {doc_id}
//   POST /__control/arm-429                 {times, retryAfterSec}
//   POST /__control/arm-upstream-failure    {times}
//   POST /__control/arm-tamper              {times}
//   POST /__control/arm-redirect            {location}   // 下一次取件返回 302 至本地探针（负控）
//   POST /__control/expire-signature        {doc_id, attachment_id} // 内部上游签名过期，取件时桩内刷新
//   POST /__control/reset
//   GET  /__stats  /__audit  /__probe
//
// 探针监听（独立端口 = 不同 origin）：记录每个命中请求是否携带 Authorization，
// 供 ATT-05 断言「302 负控下凭证 0 泄漏」。

import http from "node:http";
import { createReadStream, existsSync, appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 四类拒绝的统一静态响应体（逐字节一致，防枚举/侧信道） */
export const UNIFORM_404_BODY = '{"error":{"code":"NOT_FOUND","message":"attachment not found or not accessible"}}';
const JSON_TYPE = "application/json; charset=utf-8";

/**
 * @param {{fixtureDir: string, providerBearer: string, auditFile?: string|null,
 *          maxBytes?: number, auditSink?: (entry: object) => void}} opts
 */
export function createMockGateway(opts) {
  const fixtureDir = opts.fixtureDir;
  const manifest = JSON.parse(readFileSync(path.join(fixtureDir, "truth-manifest.json"), "utf8"));
  const token = opts.providerBearer;
  const subject = manifest.gateway.providerSubject;
  const maxBytes = opts.maxBytes ?? manifest.gateway.maxBytes;
  const auditFile = opts.auditFile ?? null;

  // (docId, attachmentId) → manifest attachment
  const registry = new Map();
  for (const att of manifest.attachments) {
    if (att.isDeleted) continue; // 删除传播：源侧已删 → 网关视为不存在（统一 404）
    registry.set(`${att.docId}\0${att.attachmentId}`, att);
  }
  const baseGrants = new Set(manifest.grants[subject] ?? []);

  const state = {
    grants: new Set(baseGrants),
    arm429: { times: 0, retryAfterSec: 1 },
    armUpstreamFailure: { times: 0 },
    armTamper: { times: 0 },
    armRedirect: null, // { location }
    expiredSignatures: new Set(), // attachmentId
    refreshes: {}, // attachmentId → n
    stats: { dataRequests: 0, byRemote: {} },
    audit: [],
    probe: [] // {ts, method, path, hadAuthorization}
  };

  function writeAudit(entry) {
    state.audit.push(entry);
    if (auditFile) {
      mkdirSync(path.dirname(auditFile), { recursive: true });
      appendFileSync(auditFile, JSON.stringify(entry) + "\n");
    }
    if (typeof opts.auditSink === "function") opts.auditSink(entry);
  }

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { "content-type": JSON_TYPE, ...headers });
    res.end(body);
  }

  function authOk(req) {
    const header = req.headers.authorization ?? "";
    return header === `Bearer ${token}`;
  }

  async function readJsonBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      return {};
    }
  }

  function auditFetch(req, attOrNull, docId, attachmentId, result, bytes = 0) {
    writeAudit({
      ts: new Date().toISOString(),
      subject,
      doc_id: docId,
      attachment_id: attachmentId,
      action: "FETCH",
      result,
      bytes,
      remote: req.socket.remoteAddress ?? ""
    });
  }

  const FETCH_RE = /^\/(v1)\/(workflows|treasury)\/([^/]+)\/attachments\/([^/]+)$/;

  async function handleData(req, res) {
    const remote = req.socket.remoteAddress ?? "";
    state.stats.byRemote[remote] = (state.stats.byRemote[remote] ?? 0) + 1;
    const url = new URL(req.url, "http://gateway.fixture.invalid");
    const pathname = url.pathname;

    if (pathname.startsWith("/__control/") || pathname === "/__stats" || pathname === "/__audit" || pathname === "/__probe") {
      if (!authOk(req)) {
        send(res, 401, '{"error":{"code":"UNAUTHORIZED","message":"provider credential required"}}');
        return;
      }
      if (pathname === "/__stats") {
        send(res, 200, JSON.stringify({
          dataRequests: state.stats.dataRequests,
          byRemote: state.stats.byRemote,
          refreshes: state.refreshes,
          probeHits: state.probe.length,
          probeWithAuthorization: state.probe.filter((p) => p.hadAuthorization).length
        }));
        return;
      }
      if (pathname === "/__audit") {
        send(res, 200, JSON.stringify({ entries: state.audit }));
        return;
      }
      if (pathname === "/__probe") {
        send(res, 200, JSON.stringify({ hits: state.probe }));
        return;
      }
      const body = await readJsonBody(req);
      switch (pathname) {
        case "/__control/revoke":
          state.grants.delete(String(body.doc_id ?? ""));
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/grant":
          state.grants.add(String(body.doc_id ?? ""));
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/arm-429":
          state.arm429 = { times: Math.max(1, Number(body.times ?? 1)), retryAfterSec: Math.max(1, Number(body.retryAfterSec ?? 1)) };
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/arm-upstream-failure":
          state.armUpstreamFailure = { times: Math.max(1, Number(body.times ?? 1)) };
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/arm-tamper":
          state.armTamper = { times: Math.max(1, Number(body.times ?? 1)) };
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/arm-redirect":
          state.armRedirect = { location: String(body.location ?? "") };
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/expire-signature":
          state.expiredSignatures.add(String(body.attachment_id ?? ""));
          send(res, 200, '{"ok":true}');
          return;
        case "/__control/reset":
          state.grants = new Set(baseGrants);
          state.arm429 = { times: 0, retryAfterSec: 1 };
          state.armUpstreamFailure = { times: 0 };
          state.armTamper = { times: 0 };
          state.armRedirect = null;
          state.expiredSignatures.clear();
          send(res, 200, '{"ok":true}');
          return;
        default:
          send(res, 404, UNIFORM_404_BODY);
          return;
      }
    }

    // —— 数据面（取件）——
    state.stats.dataRequests += 1;
    const match = FETCH_RE.exec(pathname);
    if (!match) {
      send(res, 404, UNIFORM_404_BODY);
      return;
    }
    const [, , routeScope, rawDocId, rawAttachmentId] = match;
    let docId;
    let attachmentId;
    try {
      docId = decodeURIComponent(rawDocId);
      attachmentId = decodeURIComponent(rawAttachmentId);
    } catch {
      send(res, 404, UNIFORM_404_BODY);
      return;
    }

    if (!authOk(req)) {
      send(res, 401, '{"error":{"code":"UNAUTHORIZED","message":"provider credential required"}}');
      auditFetch(req, null, docId, attachmentId, "AUTH_FAILED");
      return;
    }
    if (state.arm429.times > 0) {
      state.arm429.times -= 1;
      send(res, 429, '{"error":{"code":"RATE_LIMITED","message":"provider rate limit"}}', {
        "retry-after": String(state.arm429.retryAfterSec)
      });
      auditFetch(req, null, docId, attachmentId, "RATE_LIMITED");
      return;
    }

    const routeMatchesDomain =
      (routeScope === "workflows" && docId.startsWith("maycur:")) ||
      (routeScope === "treasury" && docId.startsWith("nexbank:"));
    const att = registry.get(`${docId}\0${attachmentId}`);
    // 四类拒绝 → 逐字节一致的静态 404：
    //  1) 撤权/他人单据（grants 无此 doc_id） 2) 不存在 3) 跨单拼接（registry 键未命中）
    //  4) 被排除类型（unsupportedType / 路由域不匹配）
    if (!routeMatchesDomain || !att || !state.grants.has(docId) || att.readableState === "UNSUPPORTED_TYPE") {
      send(res, 404, UNIFORM_404_BODY);
      auditFetch(req, att ?? null, docId, attachmentId, "DENY_404");
      return;
    }
    if (att.readableState === "TOO_LARGE" || att.sizeBytes > maxBytes) {
      send(res, 413, '{"error":{"code":"TOO_LARGE","message":"attachment exceeds provider size limit"}}');
      auditFetch(req, att, docId, attachmentId, "TOO_LARGE");
      return;
    }
    if (state.armRedirect) {
      const { location } = state.armRedirect;
      state.armRedirect = null;
      send(res, 302, "", { location });
      auditFetch(req, att, docId, attachmentId, "REDIRECT_302");
      return;
    }
    if (state.armUpstreamFailure.times > 0) {
      state.armUpstreamFailure.times -= 1;
      send(res, 502, '{"error":{"code":"UPSTREAM_ERROR","message":"upstream fetch failed"}}');
      auditFetch(req, att, docId, attachmentId, "UPSTREAM_ERROR");
      return;
    }

    if (state.expiredSignatures.has(attachmentId)) {
      // D9：引用无时效——网关内部刷新上游签名，同一 fetch_url 继续有效
      state.expiredSignatures.delete(attachmentId);
      state.refreshes[attachmentId] = (state.refreshes[attachmentId] ?? 0) + 1;
      writeAudit({
        ts: new Date().toISOString(), subject, doc_id: docId, attachment_id: attachmentId,
        action: "UPSTREAM_SIGNATURE_REFRESH", result: "OK", bytes: 0,
        remote: req.socket.remoteAddress ?? ""
      });
    }

    const absFile = path.join(fixtureDir, "files", att.fileKey);
    if (!existsSync(absFile)) {
      send(res, 502, '{"error":{"code":"UPSTREAM_ERROR","message":"fixture file missing"}}');
      auditFetch(req, att, docId, attachmentId, "UPSTREAM_ERROR");
      return;
    }
    const headers = {
      "content-type": att.mimeType,
      "content-length": String(att.sizeBytes),
      "x-content-type-options": "nosniff",
      "cache-control": "no-store"
    };
    if (state.armTamper.times > 0) {
      // 负控：网关返回被篡改字节，触发 Agent 侧摘要失配
      state.armTamper.times -= 1;
      const raw = Buffer.from(readFileSync(absFile));
      raw[0] = raw[0] ^ 0xff;
      res.writeHead(200, { ...headers, "content-length": String(raw.length) });
      res.end(raw);
      auditFetch(req, att, docId, attachmentId, "OK_TAMPERED", raw.length);
      return;
    }
    res.writeHead(200, headers);
    createReadStream(absFile).pipe(res);
    auditFetch(req, att, docId, attachmentId, "OK", att.sizeBytes);
  }

  const dataServer = http.createServer((req, res) => {
    handleData(req, res).catch((err) => {
      send(res, 502, JSON.stringify({ error: { code: "UPSTREAM_ERROR", message: String(err?.message ?? err) } }));
    });
  });

  const probeServer = http.createServer((req, res) => {
    state.probe.push({
      ts: new Date().toISOString(),
      method: req.method ?? "",
      path: req.url ?? "",
      hadAuthorization: typeof req.headers.authorization === "string" && req.headers.authorization.length > 0
    });
    send(res, 200, '{"probe":"captured"}');
  });

  return { dataServer, probeServer, state, subject };
}

// ── CLI ────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < args.length; i += 2) {
    opt[args[i].replace(/^--/, "")] = args[i + 1];
  }
  const fixtureDir = opt.fixture;
  if (!fixtureDir) {
    console.error("usage: --fixture <dir> --port <n> --probe-port <n> [--audit-file <path>]");
    process.exit(2);
  }
  const providerBearer = process.env.ATT_PROVIDER_BEARER;
  if (!providerBearer) {
    console.error("ATT_PROVIDER_BEARER env required (never logged)");
    process.exit(2);
  }
  const port = Number(opt.port ?? 8791);
  const probePort = Number(opt["probe-port"] ?? 8792);
  const { dataServer, probeServer } = createMockGateway({
    fixtureDir,
    providerBearer,
    auditFile: opt["audit-file"] ?? null
  });
  await new Promise((resolve) => dataServer.listen(port, "0.0.0.0", resolve));
  await new Promise((resolve) => probeServer.listen(probePort, "0.0.0.0", resolve));
  console.log(JSON.stringify({ ok: true, port, probePort, fixtureDir }));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  main().catch((err) => {
    console.error(String(err?.stack ?? err));
    process.exit(1);
  });
}
