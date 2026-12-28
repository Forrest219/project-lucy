/**
 * REQ-0171 T05c / Spec §1 — cold-start helper for the `lucy-mcp-proxy`
 * DATA-PLANE process (7879).
 *
 * Strong order, no readiness before proof:
 *
 *   1. `reader.loadColdProof()`        — resolve the authority FIRST.
 *        · not `ok` ("unavailable" / unknown / any pending-class status):
 *          fail closed, surface stage/reason as `ACCESS_RECOVERY_REQUIRED`-class
 *          (contract: webui/server/access-store/types.ts header).
 *        · `snapshot.recovery.required === true` (durable recovery marker or
 *          pending write intent): reject as `ACCESS_RECOVERY_REQUIRED`. The
 *          degraded-deny serving posture is a caller decision; this helper only
 *          boots a fully confirmed policy.
 *   2. `activateConfirmedPolicy(snapshot)` — REQUIRED caller port (the future
 *        pinned policy port). It installs `snapshot.guards` via
 *        `putNarrowingGuard` in list order, seeds the revocation predicate from
 *        `snapshot.revokedTokens`, and compiles ACL from the exact `raw` bytes
 *        (`version` is the real content version, never a synthesized rev).
 *   3. `buildProxy()` then `server.listen(port, host)` — the 7879 server is
 *        built and bound ONLY after activation succeeded.
 *
 * Ownership: the helper owns the injected reader from the moment it is called.
 * On any startup failure nothing is left bound and the reader is closed
 * (quietly); on success `handle.close()` closes the HTTP server and then the
 * reader, idempotently.
 *
 * Entrypoint wiring lives in `start-split-test-plane.ts` + supervisor and
 * requires `LUCY_SPLIT_READONLY_TEST=1` plus either `LUCY_SPLIT_RUNTIME=1` or
 * `LUCY_WEBUI_TEST_PROFILE=1`. Default monolithic demo stays unchanged.
 * This helper owns cold-proof → activate → listen; the standalone Proxy's
 * `/livez` and `/readyz` handlers live in `mcp-proxy.ts`.
 */
import type { Server } from "node:http";

import type {
  AccessColdSnapshot,
  AccessDataPlaneReader
} from "../access-store/types.js";
import { withDailyMigration } from "./daily-writer.js";

/** The `buildProxy()` return shape (webui/server/proxy/mcp-proxy.ts). */
export interface BuiltProxy {
  readonly server: Server;
  readonly host: string;
  readonly port: number;
  readonly startup?: Promise<unknown>;
}

/** REQUIRED caller port: install the confirmed cold snapshot in-memory. */
export type ActivateConfirmedPolicy = (
  snapshot: AccessColdSnapshot
) => void | Promise<void>;

export type BuildProxyCallback = () => BuiltProxy | Promise<BuiltProxy>;

export interface McpProxyStartDeps {
  /** Read-only authority face; owned by this helper once started. */
  readonly reader: AccessDataPlaneReader;
  readonly activateConfirmedPolicy: ActivateConfirmedPolicy;
  readonly buildProxy: BuildProxyCallback;
}

export type McpProxyStartStage =
  | "cold_proof"
  | "recovery"
  | "activation"
  | "build"
  | "listen";

export const MCP_PROXY_START_CODES = {
  authorityUnavailable: "ACCESS_RECOVERY_REQUIRED",
  recoveryRequired: "ACCESS_RECOVERY_REQUIRED",
  activationFailed: "POLICY_ACTIVATION_FAILED",
  buildFailed: "PROXY_BUILD_FAILED",
  listenFailed: "PROXY_LISTEN_FAILED",
  invalidDeps: "PROXY_START_INVALID_DEPS"
} as const;

/** Fail-closed startup rejection. */
export class McpProxyStartError extends Error {
  readonly stage: McpProxyStartStage;
  readonly code: string;

  constructor(input: {
    stage: McpProxyStartStage;
    code: string;
    message: string;
    cause?: unknown;
  }) {
    super(input.message, { cause: input.cause });
    this.name = "McpProxyStartError";
    this.stage = input.stage;
    this.code = input.code;
  }
}

export interface StartedMcpProxy {
  readonly server: Server;
  readonly host: string;
  readonly port: number;
  /** Close the HTTP server, then the reader. Idempotent. */
  close(): Promise<void>;
}

async function closeReaderQuiet(reader: AccessDataPlaneReader): Promise<void> {
  try {
    await reader.close();
  } catch {
    // fail-closed cleanup must not mask the startup rejection
  }
}

function closeServerQuiet(server: Server): Promise<void> {
  return new Promise((resolve) => {
    try {
      server.close(() => resolve());
      server.closeAllConnections();
    } catch {
      resolve();
    }
  });
}

function listen(server: Server, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      server.off("error", onError);
      server.off("listening", onListening);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onListening = () => {
      cleanup();
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    try {
      server.listen(port, host);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/**
 * Boot the data plane: proof → activate → build → bind. The returned promise
 * is the ONLY readiness signal; it never resolves before the cold proof and
 * the caller-side activation have both completed and the socket is bound.
 */
export async function startMcpProxyDataPlane(
  deps: McpProxyStartDeps
): Promise<StartedMcpProxy> {
  if (typeof deps?.activateConfirmedPolicy !== "function" || typeof deps?.buildProxy !== "function") {
    throw new McpProxyStartError({
      stage: "build",
      code: MCP_PROXY_START_CODES.invalidDeps,
      message: "mcp-proxy start requires activateConfirmedPolicy and buildProxy callbacks"
    });
  }
  const { reader } = deps;
  let readerClosed: Promise<void> | undefined;
  const releaseReader = (): Promise<void> => {
    readerClosed ??= closeReaderQuiet(reader);
    return readerClosed;
  };

  let proof: Awaited<ReturnType<AccessDataPlaneReader["loadColdProof"]>>;
  try {
    proof = await reader.loadColdProof();
  } catch (err) {
    await releaseReader();
    throw new McpProxyStartError({
      stage: "cold_proof",
      code: MCP_PROXY_START_CODES.authorityUnavailable,
      message: "access authority cold proof threw; refusing to open 7879",
      cause: err
    });
  }
  if (!proof || proof.status !== "ok") {
    // "unavailable" (authority unresolved) — plus any unknown / pending-class
    // status that is not exactly "ok": fail closed, never activate, never bind.
    await releaseReader();
    const detail = proof?.status === "unavailable" ? `stage=${proof.stage}` : "invalid proof";
    throw new McpProxyStartError({
      stage: "cold_proof",
      code: MCP_PROXY_START_CODES.authorityUnavailable,
      message: `access authority is not resolved (${detail}); refusing to open 7879`
    });
  }

  const { snapshot } = proof;
  if (snapshot?.recovery?.required !== false) {
    // Durable recovery marker or pending write intent: a known fail-closed
    // state. Never bind a data plane whose snapshot requires recovery.
    await releaseReader();
    throw new McpProxyStartError({
      stage: "recovery",
      code: MCP_PROXY_START_CODES.recoveryRequired,
      message: "access authority does not confirm a recovered state; refusing to open 7879"
    });
  }

  try {
    await deps.activateConfirmedPolicy(snapshot);
  } catch (err) {
    await releaseReader();
    throw new McpProxyStartError({
      stage: "activation",
      code: MCP_PROXY_START_CODES.activationFailed,
      message: "confirmed policy activation failed; refusing to open 7879",
      cause: err
    });
  }

  let built: BuiltProxy;
  try {
    built = await withDailyMigration(async () => {
      const value = await deps.buildProxy();
      if (value.startup) await value.startup;
      return value;
    });
  } catch (err) {
    await releaseReader();
    throw new McpProxyStartError({
      stage: "build",
      code: MCP_PROXY_START_CODES.buildFailed,
      message: "proxy build failed after successful activation; nothing bound",
      cause: err
    });
  }

  try {
    await listen(built.server, built.host, built.port);
  } catch (err) {
    await closeServerQuiet(built.server);
    await releaseReader();
    throw new McpProxyStartError({
      stage: "listen",
      code: MCP_PROXY_START_CODES.listenFailed,
      message: `failed to bind ${built.host}:${built.port} after successful activation`,
      cause: err
    });
  }

  let closePromise: Promise<void> | null = null;
  built.server.once("close", () => { void releaseReader(); });
  return {
    server: built.server,
    host: built.host,
    port: built.port,
    close() {
      if (!closePromise) {
        closePromise = (async () => {
          await closeServerQuiet(built.server);
          await releaseReader();
        })();
      }
      return closePromise;
    }
  };
}
