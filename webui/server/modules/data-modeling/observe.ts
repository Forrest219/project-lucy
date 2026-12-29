// REQ-0342. Only the trusted management session can select a local grant.
// Neither browser credentials nor legacy service tokens leave this process.
import { createHash, randomUUID } from "node:crypto";
import { constants, open, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getRequestDuty } from "../../auth/duty-endpoints.js";
import { authenticateSession } from "../../auth/account-state.js";
import { localActions } from "./observation-links.js";
import { isDataModelingEnabled } from "./config.js";
import { observeGet, type ObservationGrant } from "./observe-client.js";
import {
  check,
  errorView,
  id,
  ObservationError,
  parseInput,
  parseResponse,
  projection,
  verifyLogs,
  type Operation,
  type ObservationLinks,
  type Route
} from "./observe-contract.js";

export type { ObservationLinks };
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("base64url");
type Grant = ObservationGrant & { auditFile: string };
const disabled = { enabled: false, actions: [], leaseId: "", leaseMs: 0 };
const actions = ["product.read", "run.read", "log.read", "events.read", "lineage.read", "health.read"];
const validId = (s: unknown) => typeof s === "string" && id.test(s);

async function grantFor(request: FastifyRequest): Promise<Grant> {
  const ctx = request.lucyAdmin;
  const file = process.env.LUCY_OBSERVE_CONFIG;
  check(isDataModelingEnabled() && file && ctx?.authMode === "required" && ctx.admin && ctx.session, 403);
  const config = JSON.parse(await readFile(file, "utf8"));
  check(config?.users && Object.hasOwn(config.users, ctx.admin.id), 403);
  const user = config.users[ctx.admin.id];
  const subject = user.subject ?? ctx.admin.id;
  const { endpoint, issuer, audience, deploymentId, keyFile, certFile, caFile, signingKeyFile } = config;
  const auditFile = config.auditFile ?? join(dirname(file), "observe-audit.jsonl");
  const url = new URL(endpoint);
  check(
    url.protocol === "https:" &&
      url.origin === endpoint &&
      issuer &&
      audience &&
      validId(deploymentId) &&
      [keyFile, certFile, caFile, signingKeyFile, auditFile].every(
        (path) => typeof path === "string" && isAbsolute(path)
      ),
    403
  );
  check(
    validId(subject) &&
      (!user.accountUid || user.accountUid === ctx.admin.account_uid) &&
      Number.isSafeInteger(user.epoch) &&
      user.epoch > 0 &&
      Array.isArray(user.products) &&
      user.products.every(validId) &&
      Array.isArray(user.actions) &&
      user.actions.every((a: string) => actions.includes(a)),
    403
  );
  const duty = getRequestDuty(request);
  const sessionRef = "s_" + hash(ctx.admin.id, ctx.admin.account_uid, ctx.session.jti);
  const grant = {
    endpoint,
    issuer,
    audience,
    deploymentId,
    keyFile,
    certFile,
    caFile,
    signingKeyFile,
    auditFile,
    subject,
    sessionRef,
    epoch: user.epoch,
    actions: user.actions,
    products: user.products
  };
  return {
    ...grant,
    fingerprint: hash(
      grant,
      duty?.policy.duty_grants.filter((g) => g.subject_account_uid === duty.uid)
    )
  };
}

async function verifyHost(request: FastifyRequest, ctx: Grant) {
  const current = await authenticateSession(request);
  check(
    current.kind === "ok" &&
      current.claims.jti === request.lucyAdmin?.session?.jti &&
      current.admin.id === request.lucyAdmin.admin?.id &&
      current.admin.role === request.lucyAdmin.admin.role &&
      current.admin.account_uid === request.lucyAdmin.admin.account_uid,
    401
  );
  check((await grantFor(request)).fingerprint === ctx.fingerprint, 403);
}

function intersect(ctx: Grant, remote: string[], spi: unknown) {
  const caps = spi as { schema_version: string; operations: { id: string; status: string; versions: string[] }[] };
  check(caps?.schema_version === "moz.capabilities.v1" && Array.isArray(caps.operations));
  const supported = (name: string) => {
    const candidates = caps.operations.filter((op) => op?.id === "observe_" + name);
    return candidates.length === 1 &&
      candidates[0].status === "supported" &&
      Array.isArray(candidates[0].versions) &&
      candidates[0].versions.includes("monitor.v1");
  };
  const has = (a: string) => ctx.actions.includes(a) && remote.includes(a);
  const visible: string[] = [];
  if (ctx.products.length && has("product.read") && supported("products")) {
    visible.push("product.read");
    if (has("run.read") && supported("runs")) {
      visible.push("run.read");
      if (has("log.read") && supported("logs")) visible.push("log.read");
    }
    if (has("events.read")) visible.push("events.read");
    if (has("lineage.read")) visible.push("lineage.read");
  }
  if (has("health.read") && supported("health")) visible.push("health.read");
  return visible;
}

async function read<T extends Operation>(
  ctx: Grant,
  operation: T,
  path: string,
  signal: AbortSignal,
  search?: string
) {
  const response = await observeGet(ctx, "/monitor/v1" + path, signal, search);
  const value = parseResponse(operation, response);
  const scope = value.scope;
  check(
    scope.deployment_id === ctx.deploymentId &&
      scope.subject_ref === ctx.subject &&
      scope.host_epoch === ctx.epoch &&
      Number.isSafeInteger(scope.source_epoch)
  );
  return value;
}

// Local storage, session checks and shared probes cannot all accept AbortSignal.
// Stop waiting at this request's deadline without cancelling another reader's probe.
function within<T>(signal: AbortSignal, task: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new ObservationError(503));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function probe(ctx: Grant, parent?: AbortSignal) {
  const started = performance.now();
  const timeout = AbortSignal.timeout(1000);
  const signal = parent ? AbortSignal.any([timeout, parent]) : timeout;
  const spi = await observeGet(ctx, "/spi/capabilities", signal);
  check(spi.status === 200, 503);
  // Legacy SPI must never receive a bearer delegation, even on discovery.
  if (!intersect(ctx, ctx.actions, spi.body).length) throw new ObservationError(403, "OBSERVATION_DISABLED");
  const scope = await read(ctx, "scope", "/scope", signal);
  const allowed = intersect(ctx, scope.data.actions, spi.body);
  const epoch = scope.scope.source_epoch;
  const leaseId = hash(ctx.fingerprint, epoch, allowed);
  check(performance.now() - started < 1000, 503);
  return { started, allowed, epoch, leaseId, scope };
}
type Lease = Awaited<ReturnType<typeof probe>>;

async function persistAudit(file: string, decision: Record<string, unknown>) {
  const handle = await open(
    file,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW,
    0o600
  );
  try {
    await handle.appendFile(JSON.stringify({ ...decision, at: new Date().toISOString() }) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function requireGrant(route: Route, lease: Lease, ctx: Grant, { args, q }: ReturnType<typeof parseInput>) {
  const need =
    route === "system"
      ? "health.read"
      : route === "logs"
        ? "log.read"
        : route === "runs" || route === "run"
          ? "run.read"
          : "product.read";
  check(lease.allowed.includes(need), 403);
  if (q.handoff_id || q.job_id || q.trace_id) check(lease.allowed.includes("events.read"), 403);
  const product = args.product_id ?? q.product_id;
  if (product) check(ctx.products.includes(product), 404);
}

export function registerObservationRoutes(
  app: FastifyInstance,
  loadLinks?: (request: FastifyRequest) => Promise<ObservationLinks>
) {
  if (!isDataModelingEnabled()) return;
  // Share only in-flight probes with an identical authenticated session and
  // policy. A final check must start after this request's data and log audit.
  const probes = new Map<string, Promise<Lease>>();
  // Include run resolution in the per-subject log budget. Moz independently
  // enforces its shared limit across all hosts and local CLI processes.
  const logReads = new Map<string, number>();
  function start(ctx: Grant) {
    let pending = probes.get(ctx.fingerprint);
    if (!pending) {
      pending = probe(ctx).finally(() => probes.delete(ctx.fingerprint));
      probes.set(ctx.fingerprint, pending);
    }
    return pending;
  }
  function handle(route: Route) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header("Cache-Control", "no-store");
      const began = performance.now() - reply.elapsedTime;
      const elapsed = () => Math.ceil(performance.now() - began);
      const budget = route === "scope" || route === "capabilities" ? 1000 : 4000;
      const disconnect = new AbortController();
      const cancel = () => disconnect.abort();
      reply.raw.once("close", cancel);
      const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(Math.max(1, budget - elapsed()))]);
      const audit: Record<string, unknown> = { request_id: randomUUID(), operation: route };
      let logKey: string | undefined;
      let ctx: Grant | undefined;
      const record = async (reason: string) => {
        if (!ctx) return;
        try {
          await persistAudit(ctx.auditFile, { ...audit, decision: reason, duration_ms: elapsed() });
        } catch {
          request.log.warn({ operation: route }, "Observation audit unavailable");
          if (route === "logs" && reason === "authorized") throw new ObservationError(503, "AUDIT_UNAVAILABLE");
        }
      };
      try {
        const input = parseInput(route, request);
        const { args, path, search } = input;
        try {
          ctx = await within(signal, grantFor(request));
        } catch (error) {
          check(!signal.aborted, 503);
          // Missing grants are expected. A broken configured policy is an outage.
          if (!(error instanceof ObservationError)) throw new ObservationError(503);
          if (route === "capabilities" && error.status === 403) return disabled;
          throw error;
        }
        Object.assign(audit, { subject_ref: ctx.subject, scope_ref: ctx.fingerprint, ...args });
        const initial = await within(signal, start(ctx));
        check(!signal.aborted, 503);
        audit.scope_ref = initial.leaseId;
        const leaseFields = (lease: Lease) => {
          const leaseMs = Math.floor(5000 - (performance.now() - lease.started));
          check(!signal.aborted && elapsed() < budget && leaseMs > 0, 503);
          return { leaseMs, leaseId: lease.leaseId };
        };
        if (route === "scope" || route === "capabilities") {
          await within(signal, verifyHost(request, ctx));
          const grant = { ...leaseFields(initial), localActions: localActions(request) };
          const allowed = initial.allowed;
          if (route === "capabilities") return { ...grant, enabled: allowed.length > 0, actions: allowed };
          const { scope: _, ...view } = initial.scope;
          return { ...view, data: { actions: allowed }, ...grant };
        }
        requireGrant(route, initial, ctx, input);
        if (route === "logs") {
          const key = hash(ctx.deploymentId, ctx.subject);
          const active = logReads.get(key) ?? 0;
          if (active >= 2) throw new ObservationError(429, "RATE_LIMITED", 3);
          logReads.set(key, active + 1);
          logKey = key;
        }
        const links =
          loadLinks &&
          (route === "products" ||
            route === "product" ||
            (route === "run" && initial.allowed.includes("events.read")))
            ? await within(signal, loadLinks(request))
            : {};
        const project = projection(input, initial.allowed, ctx.products, links, request);
        const fetchData = async <T extends Operation>(op: T, endpoint: string, term?: string) => {
          const bounded = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
          const response = await read(ctx!, op, endpoint, bounded, term);
          check(initial.epoch === response.scope.source_epoch, 403);
          audit.source_request_id = response.request_id;
          return response;
        };
        let product = "";
        if (route === "logs") {
          const { data: run } = await fetchData("run", "/runs/" + args.run_id);
          project.detail(run);
          check(run.actions.includes("log.read"), 403);
          const target = run.tasks
            .find((t) => t.task_id === args.task_id)
            ?.attempts.find((a) => a.attempt === Number(args.attempt));
          check(target, 404);
          check(target.log_availability !== "restricted", 403);
          product = run.product_id;
          audit.product_id = product;
        }
        const { scope: _, ...view } = await fetchData(route, path, search);
        // The operation-specific schema is already proven in read().
        switch (route) {
          case "run":
            project.detail(view.data as Parameters<typeof project.detail>[0]);
            break;
          case "product":
            project.product(view.data as Parameters<typeof project.product>[0]);
            break;
          case "products":
          case "runs":
            project.list(view.data as Parameters<typeof project.list>[0], route);
            if (route === "products") {
              project.publications(view.data as Parameters<typeof project.publications>[0], view.page);
            }
            break;
          case "logs":
            verifyLogs(view.data as Parameters<typeof verifyLogs>[0], input, product);
            break;
        }
        check(!signal.aborted, 503);
        if (route === "logs") await within(signal, record("authorized"));
        const end = await within(signal, probe(ctx, signal));
        check(end.leaseId === initial.leaseId, 403);
        await within(signal, verifyHost(request, ctx));
        return { ...view, ...leaseFields(end) };
      } catch (error) {
        let failure = error instanceof ObservationError ? error : new ObservationError(503);
        if (route === "capabilities" && failure.code === "OBSERVATION_DISABLED") return disabled;
        if (failure.status === 401 && ctx && !signal.aborted) {
          try {
            await within(signal, verifyHost(request, ctx));
            failure = new ObservationError(403, "DELEGATION_EXPIRED");
          } catch {
            /* the original 401 is appropriate when logged out */
          }
        }
        if (failure.code !== "AUDIT_UNAVAILABLE") {
          await within(signal, record(failure.code)).catch(() => {
            failure = new ObservationError(503);
          });
        }
        if (failure.status === 429 || failure.status === 503) reply.header("Retry-After", failure.retry ?? 5);
        return reply.code(failure.status).send(errorView(failure));
      } finally {
        if (logKey) {
          const active = logReads.get(logKey)!;
          if (active > 1) logReads.set(logKey, active - 1);
          else logReads.delete(logKey);
        }
        reply.raw.off("close", cancel);
      }
    };
  }
  const options = { exposeHeadRoute: false };
  app.get("/api/admin/data-modeling/observe/capabilities", options, handle("capabilities"));
  app.get("/api/admin/data-modeling/observe/scope", options, handle("scope"));
  app.get("/api/admin/data-modeling/observe/system", options, handle("system"));
  app.get("/api/admin/data-modeling/observe/products", options, handle("products"));
  app.get("/api/admin/data-modeling/observe/products/:product_id", options, handle("product"));
  app.get("/api/admin/data-modeling/observe/runs", options, handle("runs"));
  app.get("/api/admin/data-modeling/observe/runs/:run_id", options, handle("run"));
  app.get(
    "/api/admin/data-modeling/observe/runs/:run_id/tasks/:task_id/attempts/:attempt/logs",
    options,
    handle("logs")
  );
}
