import Database from "better-sqlite3";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { configuredProjectRoot, resolveProjectRoot } from "../project-read.js";
import { participateInFreeze, type Ingress } from "./write-freeze.js";

export const ADMISSION_DIR = ".ktx-ui/recovery-admission";
export const ADMISSION_FILE = `${ADMISSION_DIR}/state.json`;

export type RecoveryAdmission = {
  point: string;
  manifestDigest: string;
  receipt?: import("./consistent-recovery.js").RestoreToIndependentVolumeResult;
  task: string;
  instance: string;
  phase: "restoring" | "isolated" | "pending_execution" | "verified";
  owner?: { id: string; uid: string };
  /** Proofs are private; never pass this record to a client or public report. */
  authorityRoot?: string;
  sourceDigest?: string;
  replacementAgent?: string;
  runtimeBoot?: string;
  executionDigest?: string;
  auditBoundary?: number;
  walBoundary?: import("./wal-reissue.js").WalBoundary;
  restoreEpoch?: number;
  contentRoot?: string;
  targetDigest?: string;
  targetAuthority?: string;
  imported?: string[];
  partialReaders?: string[];
  replacement?: string;
  generation?: string;
};

// This independent tombstone survives loss of the admission directory.
// Never create the audit store when probing an ordinary/new installation.
async function latestRestore(root: string) {
  const audit = path.join(root, ".ktx-ui/audit.sqlite");
  const info = await lstat(audit).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info) return null;
  if (!info.isFile()) throw new Error("recovery_audit_unsafe");
  const db = new Database(audit, { readonly: true, fileMustExist: true, timeout: 50 });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recovery_epochs'").get()) return null;
    const row = db.prepare("SELECT restore_epoch, instance_binding, point FROM recovery_epochs ORDER BY restore_epoch DESC LIMIT 1")
      .get() as {restore_epoch: number; instance_binding: string; point: string} | undefined;
    if (!row) throw new Error("recovery_epoch_unavailable");
    return row;
  } finally { db.close(); }
}

export async function recoveryRuntimeBoot(root: string) {
  const info = await lstat(path.join(root, ".ktx-ui/ktx-ready"), { bigint: true });
  if (!info.isFile()) throw new Error("recovery_execution_unconfirmed");
  return [info.dev, info.ino, info.ctimeNs].join(":");
}

export async function readRecoveryAdmission(root: string): Promise<RecoveryAdmission> {
  const file = path.join(root, ADMISSION_FILE);
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077)) throw new Error("recovery_state_unsafe");
  const state: RecoveryAdmission = JSON.parse(await readFile(file, "utf8"));
  // The private claim is written before the first restored file. An
  // interrupted install must remain discoverable even without the instance
  // file. Return only identifying fields, never an owner or a reader permit.
  if (state.phase === "restoring" && [state.point, state.manifestDigest, state.task, state.instance]
      .every(value => typeof value === "string" && value.length > 0)) {
    const { point, manifestDigest, task, instance } = state;
    return { point, manifestDigest, task, instance, phase: "restoring" };
  }
  if (!state.point || !state.manifestDigest || !state.task || !state.instance ||
      state.instance !== (await readFile(path.join(root, ".ktx-ui/semantic-instance-id"), "utf8")).trim() ||
      !["restoring", "isolated", "pending_execution", "verified"].includes(state.phase) ||
      (state.phase === "verified" && (!state.generation || !state.targetDigest ||
        (!state.sourceDigest && !state.replacement)))) throw new Error("recovery_state_invalid");
  if ((state.receipt?.status === "partial") !== !!state.partialReaders ||
      (state.partialReaders && (state.replacement || !Array.isArray(state.partialReaders) || !state.partialReaders.length ||
        state.partialReaders.some(h => !state.imported?.includes(h))))) throw new Error("recovery_partial_invalid");
  if (state.phase !== "restoring") {
    const epoch = await latestRestore(root);
    if (!epoch || epoch.restore_epoch !== state.restoreEpoch || epoch.point !== state.point ||
        epoch.instance_binding !== [state.instance, state.restoreEpoch, state.point].join(":")) {
      throw new Error("recovery_epoch_mismatch");
    }
  }
  return state;
}

export async function currentRecoveryAdmission(root: string, verifiedBoot?: { binding?: string }): Promise<RecoveryAdmission> {
  const state = await readRecoveryAdmission(root);
  const source = state.authorityRoot;
  if (!source || await realpath(source) === await realpath(root) ||
      (await readFile(path.join(source, ".ktx-ui/semantic-instance-id"), "utf8")).trim() !== state.instance) {
    return { ...state, owner: undefined, phase: state.phase === "restoring" ? "restoring" : "isolated" };
  }
  if (state.owner) {
    const { verifyCurrentOwner } = await import("./authority.js");
    state.owner = await verifyCurrentOwner(root, source, state.owner.uid).catch(() => undefined);
  }
  if (state.phase === "pending_execution") {
    const { recoverySecurityDigest } = await import("./consistent-recovery.js");
    if (!state.sourceDigest || !state.targetDigest || state.sourceDigest !== await recoverySecurityDigest(source) ||
        state.targetDigest !== await recoverySecurityDigest(root)) return { ...state, phase: "isolated" };
    return state;
  }
  if (state.phase !== "verified") return state;
  // Revalidate durable proofs. No target is admitted by a status string alone.
  // A missed/replaced checkpoint, unavailable supervisor or transient read
  // failure denies this request; it does not overwrite proof or strand retries.
  const { recoverySecurityDigest } = await import("./consistent-recovery.js");
  if (state.sourceDigest !== await recoverySecurityDigest(source) || (state.replacement && !state.owner)) {
    return { ...state, phase: "isolated" };
  }
  // At process start (and again after any new activation), reject an older
  // target ACL even when the external source did not change. Once admitted,
  // let the normal live authorization mechanisms handle subsequent local edits.
  const binding = JSON.stringify([state.point, state.restoreEpoch, state.runtimeBoot, state.targetAuthority, state.sourceDigest]);
  if (state.partialReaders) {
    const { unchangedReaders } = await import("./partial-admission.js");
    if (state.targetDigest !== await recoverySecurityDigest(root) ||
        JSON.stringify(await unchangedReaders(root, source)) !== JSON.stringify(state.partialReaders)) {
      return { ...state, phase: "isolated" };
    }
  }
  if (verifiedBoot?.binding !== binding) {
    const { accessAuthority } = await import("./authority.js");
    if (state.targetAuthority !== (await accessAuthority(root)).summary.digest) {
      return { ...state, phase: "isolated" };
    }
  }
  const { readPublishAuthority } = await import("../publish-authority.js");
  const proof = await readPublishAuthority(root);
  if (proof.state !== "proven" || proof.servingGenerationId !== state.generation ||
      proof.manifestDigest !== state.executionDigest ||
      state.runtimeBoot !== await recoveryRuntimeBoot(root).catch(() => null)) {
    return { ...state, phase: "pending_execution" };
  }
  if (verifiedBoot) verifiedBoot.binding = binding;
  return state;
}

export const recoveryDenied = {
  ok: false,
  error: { code: "RECOVERY_ISOLATED", message: "恢复隔离中，请联系系统运维核对安全基线和执行状态后重试。" }
};
export const freezeDenied = {
  ok: false,
  error: { code: "RECOVERY_FREEZE", retryable: true, message: "维护期间未受理，请在解冻后从原入口重试。" }
};

type IngressGuard = {
  root: string;
  freeze?: Awaited<ReturnType<typeof participateInFreeze>>;
  state?: () => Promise<RecoveryAdmission | false | null>;
};

/** Only an offline empty target can be restored. Ordinary installations pay
 * one startup probe. Retry failed probes instead of caching a denial forever. */
export async function recoveryIngress(ingress: Ingress, projectRoot?: string): Promise<IngressGuard | null> {
  const guard: IngressGuard = { root: "" };
  async function initialize() {
    const root = projectRoot ?? await resolveProjectRoot().catch(error => {
      const configured = configuredProjectRoot();
      if (configured) return configured;
      if (process.env.NODE_ENV === "test") return undefined;
      throw error;
    });
    if (!root) return null;
    guard.root = root;
    const restored = await lstat(path.join(root, ADMISSION_DIR)).then(info => {
      if (!info.isDirectory()) throw new Error("recovery_dir_invalid");
      return true;
    }, error => {
      if (error.code !== "ENOENT") throw error;
      return false;
    });
    if (!restored && await latestRestore(root)) throw new Error("recovery_marker_missing");
    if (restored) {
      for (const [key, rel] of Object.entries({
        LUCY_ADMINS_CONFIG_PATH: "webui/config/admins.yaml",
        LUCY_ACCESS_CONFIG_PATH: "webui/config/access.yaml",
        LUCY_AUDIT_DB: ".ktx-ui/audit.sqlite"
      })) {
        if (process.env[key] && path.resolve(process.env[key]!) !== path.resolve(root, rel)) {
          throw new Error("recovery_authority_override");
        }
      }
      if (process.env.LUCY_WEBUI_SESSION_SECRET) throw new Error("recovery_session_override");
    }
    if (process.env.LUCY_RECOVERY_ONLINE === "1") guard.freeze = await participateInFreeze(root, ingress);
    const boot = {};
    guard.state = restored ? () => currentRecoveryAdmission(root, boot).catch(() => false as const) : undefined;
    return restored || guard.freeze ? guard : null;
  }
  try { return await initialize(); }
  catch {
    let retry: Promise<IngressGuard | null> | undefined;
    guard.state = async () => {
      try {
        retry ??= initialize();
        const current = await retry;
        if (current?.freeze) return false; // next request must acquire a fresh ticket
        return current?.state ? await current.state() : null;
      } catch { retry = undefined; return false; }
    };
    return guard;
  }
}

export function permitsMcp(state: RecoveryAdmission | false | null, hash: string | undefined): boolean {
  if (state === null) return true;
  if (state && state.partialReaders) return state.phase === "verified" && !!hash && state.partialReaders.includes(hash);
  return !!state && state.phase === "verified" && (state.replacement
    ? hash === state.replacement && !state.imported?.includes(hash)
    : !!state.sourceDigest);
}

// Control reads whose handlers are side-effect-free. The authentication
// hook can still require a separate session write. A GET may consume a login,
// trigger an export/audit or repair persisted state. New API routes must
// participate until classified. Match router templates, never query values.
const readableDuringFreeze = new Set([
  "/api/livez", "/api/readyz", "/api/health", "/api/version", "/api/internal/liveness-progress",
  "/api/auth/me", "/api/auth/status", "/api/branding", "/api/branding/logo", "/api/openapi.json",
  "/api/help/diagrams/:id", "/api/help/guide/*", "/api/help/handbook", "/api/help/llms-full.txt",
  "/api/help/llms.txt", "/api/help/nav", "/api/help/pages/:pageId", "/api/help/search",
  "/api/admin/admins", "/api/admin/admins/duty-policy", "/api/admin/admins/mcp-delegations",
  "/api/admin/roles", "/api/admin/roles/:roleId", "/api/admin/policy-runtime", "/api/wiki",
  "/api/wiki/:key", "/api/wiki/:key/raw", "/api/wiki/:key/versions", "/api/wiki/:key/versions/:versionId"
]);

export function registerRecoveryIngress(app: FastifyInstance, projectRoot?: string) {
  let gate: Awaited<ReturnType<typeof recoveryIngress>>;
  app.addHook("onReady", async () => { gate = await recoveryIngress("control", projectRoot); });
  app.addHook("onClose", async () => { gate?.freeze?.close(); });
  // A disconnected peer does not imply the write handler has stopped.
  // Conversely, a handler may explicitly send a reply before its last await.
  const tickets = new WeakMap<object, { running: number; finished: boolean; retire(): void }>();
  if (process.env.LUCY_RECOVERY_ONLINE === "1") {
    app.addHook("onRoute", route => {
      const handler = route.handler;
      route.handler = function(request, reply) {
        const ticket = tickets.get(request);
        if (!ticket) return handler.call(this, request, reply);
        ticket.running++;
        const settled = () => {
          ticket.running--;
          ticket.finished = true;
          ticket.retire();
        };
        // Preserve Fastify's distinction between a callback handler (returns
        // undefined) and an async handler (a promise may trigger auto-send).
        try {
          const result = handler.call(this, request, reply);
          if (result && typeof (result as PromiseLike<unknown>).then === "function") {
            return Promise.resolve(result).finally(settled);
          }
          settled();
          return result;
        } catch (error) { settled(); throw error; }
      };
    });
  }
  app.addHook("onRequest", async (req, reply) => {
    if (!gate?.freeze) return;
    const route = req.routeOptions.url ?? req.url.split("?")[0];
    if ((req.method === "GET" || req.method === "HEAD") &&
        (!route.startsWith("/api/") || readableDuringFreeze.has(route))) {
      // Acquire only at the synchronous mutation, after asynchronous checks.
      // All other requests already hold a ticket through their last write.
      const freeze = gate.freeze;
      req.lucySessionWrite = () => freeze.enterSessionWrite();
      return;
    }
    const leave = gate.freeze.enter();
    if (!leave) return reply.code(503).header("retry-after", "1").send(freezeDenied);
    const ticket = {
      running: 0, finished: false,
      retire() {
        if (!ticket.running && (reply.raw.writableFinished || (ticket.finished && reply.raw.destroyed))) leave();
      }
    };
    tickets.set(req, ticket);
    reply.raw.once("finish", ticket.retire);
    reply.raw.once("close", ticket.retire);
    // An incomplete request body never enters Fastify's route handler.
    req.raw.once("aborted", () => { if (!req.raw.complete && !ticket.running) leave(); });
  });
  app.addHook("preHandler", async (req, reply) => {
    if (!gate?.state) return;
    const route = req.routeOptions.url ?? req.url.split("?")[0];
    if (!route.startsWith("/api/") || ["/api/livez", "/api/readyz", "/api/health", "/api/version",
      "/api/branding", "/api/branding/logo", "/api/auth/status", "/api/auth/logout"].includes(route)) return;
    const state = await gate.state();
    if (state === null) return;
    if (state && state.phase === "verified" && !state.replacement && !state.partialReaders) return;
    if (state && state.owner && state.phase !== "restoring") {
      const actor = req.lucyAdmin?.admin;
      if (route === "/api/auth/login" && (req.body as {adminId?: string})?.adminId === state.owner.id) return;
      if (req.method === "POST" && route === "/api/admin/agents/:userId/tokens" &&
          (req.body as {dryRun?: boolean})?.dryRun !== true) {
        const { importedRevoked } = await import("./authority.js");
        if (!state.imported || !await importedRevoked(gate.root, state.imported)) {
          return reply.code(409).send({ ok: false, error: {
            code: "RECOVERY_REVOCATION_REQUIRED", message: "请先吊销全部导入凭据，再为已明确获授的使用者签发新凭据。"
          } });
        }
      }
      if (actor?.role === "owner" && actor.account_uid === state.owner.uid && actor.id === state.owner.id &&
          (route === "/api/auth/me" || /^\/api\/admin\/(admins|agents|tokens|roles)(\/|$)/.test(route))) return;
    }
    return reply.code(503).send(recoveryDenied);
  });
}
