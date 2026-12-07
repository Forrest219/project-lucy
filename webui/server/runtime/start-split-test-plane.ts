import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { deserialize, serialize } from "node:v8";
import { Worker } from "node:worker_threads";
import { readAclPreparationFile, writeAclPreparationFile } from "../access-store/acl-preparation-file.js";
import { createLegacyAccessStore } from "../access-store/legacy.js";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { openWalReceiptStatusSource, type WalReceiptStatusSource } from "../access-store/wal-receipt-status.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import type { AccessColdSnapshot, AccessDataPlaneReader } from "../access-store/types.js";
import { createPolicyRevisionSync, type ConfirmedPolicyRevision } from "../access-store/policy-revisions.js";
import { createUdsIpcClient, createUdsIpcServer, IpcError } from "../ipc/uds-provider.js";
import { WAVE_A_OPS_WRITE_TOOL_NAMES } from "../ops/ops-grants.js";
import { invokeOpsTool } from "../ops/ops-tools.js";
import { warmAuditDatabases } from "../admin/audit-warmup.js";
import { resolveProjectRoot } from "../project.js";
import { terminateIdleYamlParseWorker } from "../yaml-parse-async.js";
import {
  captureCommittedAclPreparation, commitSplitReadOnlyPolicy, getPolicyRuntimeStatus, installConfirmedAclPreparation,
  type CapturedPreparation
} from "../proxy/acl.js";
import { accessConfigOfDocument } from "../proxy/access-config-canonical.js";
import { createConfirmedBearerResolver, createConfirmedTokenHashResolver, parseAccessConfigText, type IdentifyBearer } from "../proxy/identity.js";
import { resolveAuditDbFilePath } from "../proxy/audit.js";
import { configureAccessWriteGuardSync } from "../admin/access-config.js";
import { createAccessGuardHandlers } from "./access-guard-channel.js";
import {
  ACCESS_POLICY_ACTIVATE, ACCESS_POLICY_CONFIRM_CURRENT, ACCESS_POLICY_LEGACY_SWITCH,
  confirmCurrentWalPolicy, createAccessWriteGuardSync
} from "./access-guard-client.js";
import {
  configureBackgroundSlotRssCeiling,
  withBackgroundSlot
} from "./background-slot.js";
import { createControlToolHandlers, forwardControlTool } from "./control-tool-channel.js";
import { bindControlOpsAuthority, createChannelAuthorityResolver } from "./ops-authority-seam.js";
import { putNarrowingGuard } from "./authorization-write-liveness.js";
import { startMcpProxyDataPlane } from "./mcp-proxy-start.js";
import { beginInstanceShutdown, configureProcessDrainIpc, drainIpcPathsForProject, markProcessServing } from "./process-drain.js";
import { recoverProxyResponseLedger } from "./response-ledger-startup.js";
import {
  createProductionSplitWalRoleWritePort, SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV, type SplitWalRoleWritePort
} from "./split-wal-role-write.js";
import {
  createSplitWalWriteRuntime, SPLIT_WAL_WRITE_TEST_ENV, type SplitWalWriteRuntime
} from "./split-wal-write-runtime.js";
import { assertLucySplitRuntimeEnabled } from "./split-runtime-gate.js";

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function usesWalAuthority(): boolean {
  return process.env.LUCY_SPLIT_WAL_READONLY_TEST === "1";
}

/** The description-only Role PATCH slice is a separate explicit opt-in on top of the read-only WAL profile. */
function usesWalRoleDescriptionWrite(): boolean {
  return process.env[SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV] === "1";
}

/**
 * The FULL write profile (canonical Role / Agent / Token / row-policy-template
 * routes over the sole WAL writer) is a separate explicit opt-in on top of the
 * read-only WAL profile. It is mutually exclusive with the narrow
 * description-only profile: both own the ONE control-writer connection.
 */
function usesWalWriteProfile(): boolean {
  return process.env[SPLIT_WAL_WRITE_TEST_ENV] === "1";
}

function installExitHandlers(projectRoot: string, stop: () => Promise<unknown>): void {
  configureProcessDrainIpc(drainIpcPathsForProject(projectRoot));
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void (async () => {
      await beginInstanceShutdown();
      await stop();
      process.exit(0);
    })().catch(() => process.exit(1));
  };
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
}

const CONTROL_PLANE_HELPER_RSS_CEILING_BYTES = 450 * 1024 * 1024;

function scheduleTraceMaintenance(projectRoot: string): () => Promise<void> {
  let running: Worker | undefined;
  let queued = false;
  const auditPath = resolveAuditDbFilePath(projectRoot);
  function schedule() {
    if (running || queued) return;
    queued = true;
    // The Worker shares the control plane's one periodic-helper slot: it no
    // longer lands on the same second as the ktx probe or diagnostic child.
    void withBackgroundSlot(() => new Promise<void>((resolve) => {
      running = new Worker(new URL("./trace-maintenance-worker.mjs", import.meta.url), {
        execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64 }, workerData: { auditPath }
      });
      running.unref();
      running.on("message", (result) => {
        if (result?.ok !== true) console.warn("[trace-maintenance] audit maintenance deferred");
      });
      running.on("error", () => console.warn("[trace-maintenance] audit maintenance worker unavailable"));
      running.on("exit", () => { running = undefined; resolve(); });
    })).catch(() => console.warn("[trace-maintenance] audit maintenance worker unavailable"))
      .finally(() => { queued = false; });
  }
  const timer = setInterval(schedule, 60_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    if (running) await running.terminate();
  };
}

function confirmColdWalActivation(projectRoot: string, ipcDirectory: string, expected: {
  operationId: string; rev: number; version: string;
}): () => Promise<void> {
  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(60_000)]);
  const client = createUdsIpcClient({ socketPath: path.join(ipcDirectory, "proxy.sock"), timeoutMs: 3_000 });
  const settled = (async () => {
    while (!signal.aborted) {
      if (await confirmCurrentWalPolicy(client, expected, signal).catch(() => false)) {
        const writer = await openPrivateAccessWriter(projectRoot);
        try {
          if (!signal.aborted && recordWalRuntimeAck(writer.db, {
            operationId: expected.operationId, activePolicyRev: expected.rev
          })) return;
        } finally {
          writer.close();
        }
      }
      await wait(1_000, undefined, { signal, ref: false });
    }
  })().catch(() => {
    if (!cancel.signal.aborted) console.warn("[lucy-split-test] the cold WAL runtime receipt is pending");
  });
  return async () => {
    cancel.abort();
    await settled;
  };
}

/**
 * REQ-0171 T09 R3 — in the write profile the startup reconciliation REUSES
 * the port's own writer, reader and UDS activation chain
 * (`reconcilePendingReceipt`) instead of opening a second private writer:
 * the pending persisted receipt is always the CURRENT revision, and the
 * durable ack may only follow an exact current or exact activation proof.
 */
function confirmWritePortWalActivation(port: SplitWalRoleWritePort): () => Promise<void> {
  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(60_000)]);
  const settled = (async () => {
    while (!signal.aborted) {
      if (await port.reconcilePendingReceipt().catch(() => false)) return;
      await wait(1_000, undefined, { signal, ref: false });
    }
  })().catch(() => {
    if (!cancel.signal.aborted) console.warn("[lucy-split-test] the cold WAL runtime receipt is pending");
  });
  return async () => {
    cancel.abort();
    await settled;
  };
}

/**
 * Reconcile the current revision at startup and after a lost activation or
 * cutoff reply, using the writer and UDS connection already owned by the runtime.
 */
function monitorSplitWalWriteActivation(runtime: SplitWalWriteRuntime): () => Promise<void> {
  const cancel = new AbortController();
  const { signal } = cancel;
  const settled = (async () => {
    let pendingSince: number | undefined;
    let warned = false;
    while (!signal.aborted) {
      if (await runtime.reconcilePendingAuthority().catch(() => false)) {
        pendingSince = undefined;
        warned = false;
      } else {
        pendingSince ??= performance.now();
        if (!warned && performance.now() - pendingSince > 60_000) {
          console.warn("[lucy-split-test] the current WAL runtime receipt or cutoff is pending");
          warned = true;
        }
      }
      await wait(1_000, undefined, { signal, ref: false });
    }
  })().catch(() => {
    if (!cancel.signal.aborted) console.warn("[lucy-split-test] WAL runtime receipt monitoring stopped");
  });
  return async () => {
    cancel.abort();
    await settled;
  };
}

async function runControl(projectRoot: string, ipcDirectory: string): Promise<void> {
  const { buildServer, startControlPlane } = await import("../index.js");
  const legacy = createLegacyAccessStore({ projectRoot });
  if (usesWalRoleDescriptionWrite() && !usesWalAuthority()) {
    throw new Error("split_wal_role_description_write_requires_wal_authority");
  }
  if (usesWalWriteProfile() && !usesWalAuthority()) {
    throw new Error("split_wal_write_requires_wal_authority");
  }
  if (usesWalWriteProfile() && usesWalRoleDescriptionWrite()) {
    throw new Error("split_wal_write_profiles_are_mutually_exclusive");
  }
  const dataPlane = usesWalAuthority() ? await openWalDataPlaneReader(projectRoot) : legacy.dataPlane;
  let walReceiptSource: WalReceiptStatusSource | undefined;
  let splitWalRoleWrite: SplitWalRoleWritePort | undefined;
  let splitWalWrite: SplitWalWriteRuntime | undefined;
  try {
    if (usesWalAuthority()) walReceiptSource = await openWalReceiptStatusSource(projectRoot);
    if (usesWalRoleDescriptionWrite()) {
      splitWalRoleWrite = await createProductionSplitWalRoleWritePort({ projectRoot, ipcDirectory, reader: dataPlane });
    }
    if (usesWalWriteProfile()) {
      splitWalWrite = await createSplitWalWriteRuntime({ projectRoot, ipcDirectory, reader: dataPlane });
    }
  } catch (error) {
    splitWalWrite?.close();
    walReceiptSource?.close();
    await dataPlane.close();
    throw error;
  }
  const readVersion = async (): Promise<{
    raw: string;
    version: string;
    config?: AccessColdSnapshot["config"];
    accessConfigDigest?: string;
    policyRevision?: AccessColdSnapshot["policyRevision"];
  }> => {
    if (!usesWalAuthority()) return legacy.control.readConfigVersion();
    const proof = await dataPlane.loadColdProof();
    if (proof.status !== "ok" || proof.snapshot.recovery.required) throw new Error("wal_control_authority_unverified");
    return proof.snapshot;
  };
  let closeControlPeer: (() => Promise<void>) | undefined;
  let coldRevision: { operationId: string; rev: number; version: string } | undefined;
  // R2-W2／T06: control → proxy.sock remote fence for legacy access.yaml writes.
  // WAL write profile uses its own activation client; still safe to configure.
  const proxyGuardClient = createUdsIpcClient({
    socketPath: path.join(ipcDirectory, "proxy.sock"),
    timeoutMs: 3_000
  });
  configureAccessWriteGuardSync(createAccessWriteGuardSync(proxyGuardClient));
  // REQ-0213 SC-12 (H-B): production split control plane only — periodic
  // helper children wait while the main process RSS is at/above this soft line.
  configureBackgroundSlotRssCeiling(CONTROL_PLANE_HELPER_RSS_CEILING_BYTES);
  const pauseMarker = path.join(projectRoot, ".ktx-ui", "lucy-control-plane.admission-pause");
  const controlAdmissionPaused = async () => {
    try {
      await lstat(pauseMarker);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ENOENT";
    }
  };
  const walRoles = splitWalWrite?.ports.roles;
  const started = await startControlPlane({
    createApp: () => buildServer({
      splitReadOnlyTest: true, controlAdmissionPaused, splitWalRoleWrite,
      splitWalWrite: splitWalWrite?.ports, hivePublicationRuntime: splitWalWrite?.ops, accessWriteStatusWalLookup: walReceiptSource,
      rowPolicyPreviewAuthority: walRoles && Object.assign(async () => {
        const read = await walRoles.readSnapshot();
        return read.status === "ok" ? read.snapshot : null;
      }, {
        // REQ-0213: cheap version probe so the preview route can key / admit a
        // request before the full cold-proof rebuild above runs.
        ...(dataPlane.peekAuthorityVersion ? { peekVersion: () => dataPlane.peekAuthorityVersion!() } : {})
      })
    }),
    controlAdmissionPaused,
    displayPrewarm: false,
    // WAL 写剖面：WAL 库才是访问权威，不得再以 legacy 中断写恢复的名义改写 access.yaml；
    // 其他模式（legacy / 只读 / 窄剖面）照旧执行既有恢复链。
    skipLegacyAccessRecovery: usesWalWriteProfile(),
    preparePolicyAfterRecovery: async () => {
      const before = await readVersion();
      // REQ-0171 D171-06 (SC-08): keep the heavy cold-start steps in separate macrotasks
      // and never overlap the idle YAML Worker isolate with the policy compile.
      await terminateIdleYamlParseWorker().catch(() => undefined);
      await yieldMacrotask();
      const preverified = usesWalAuthority() && "config" in before && before.accessConfigDigest
        ? { config: accessConfigOfDocument(before.config), accessConfigDigest: before.accessConfigDigest }
        : undefined;
      await commitSplitReadOnlyPolicy(
        usesWalAuthority() && !preverified ? before.raw : undefined,
        preverified
      );
      await yieldMacrotask();
      const prepared = captureCommittedAclPreparation();
      // WAL authority: the validated header proof checks revision, digest, recovery,
      // pending guards and revoked-token integrity without rebuilding/parsing the whole
      // document. Any mismatch or unverified header falls back to the full cold proof.
      const headProof = usesWalAuthority() && dataPlane.loadColdProofHead
        ? await dataPlane.loadColdProofHead()
        : null;
      const verified = headProof?.status === "ok" &&
        !headProof.head.recovery.required &&
        headProof.head.version === before.version &&
        headProof.head.policyRevision?.operationId === before.policyRevision?.operationId
        ? before
        : await readVersion();
      if (!prepared || verified.version !== before.version || (verified !== before && verified.raw !== before.raw)) {
        throw new Error("control_policy_preparation_unverified");
      }
      await yieldMacrotask();
      await writeAclPreparationFile(projectRoot, verified.version, serialize(prepared));
      if (verified.policyRevision) {
        const { operationId, rev } = verified.policyRevision;
        coldRevision = { operationId, rev, version: verified.version };
      }
    },
    beforeListen: async () => {
      const ops = splitWalWrite?.ops;
      const writeTools = new Set(WAVE_A_OPS_WRITE_TOOL_NAMES);
      const opsAuthorityBinding = await bindControlOpsAuthority({
        reader: dataPlane,
        ...(splitWalWrite ? { confirmActive: splitWalWrite.confirmActive } : {})
      });
      const peer = await createUdsIpcServer({
        socketPath: path.join(ipcDirectory, "control.sock"),
        handlers: createControlToolHandlers({
          projectRoot,
          excludeWrites: !ops,
          writeTools,
          authority: createChannelAuthorityResolver(opsAuthorityBinding),
          async authenticate(tokenHash) {
            const proof = await dataPlane.loadColdProof();
            if (proof.status !== "ok" || proof.snapshot.recovery.required) return null;
            const config = proof.snapshot.accessConfigDigest
              ? accessConfigOfDocument(proof.snapshot.config)
              : parseAccessConfigText(proof.snapshot.raw);
            const active = createConfirmedTokenHashResolver(config,
              proof.snapshot.revokedTokens.map((record) => record.tokenHash))(tokenHash);
            return active.ok ? active.identity.userId : null;
          },
          dispatch(invocation) {
            if (!ops || !writeTools.has(invocation.toolName)) return invokeOpsTool(invocation);
            const { currentAccessConfig, runGuardedDependencyChange } = ops.hookForInvocation(invocation);
            const dataPlane = { currentAccessConfig, runGuardedDependencyChange };
            return invokeOpsTool({ ...invocation, dataPlane });
          }
        })
      });
      closeControlPeer = () => peer.close();
    }
  }).catch(async (error: unknown) => {
    splitWalWrite?.close();
    splitWalRoleWrite?.close();
    walReceiptSource?.close();
    await Promise.allSettled([closeControlPeer?.(), dataPlane.close()]);
    throw error;
  });
  const stopTraceMaintenance = scheduleTraceMaintenance(projectRoot);
  const stopWalConfirmation = coldRevision
    ? splitWalWrite ? monitorSplitWalWriteActivation(splitWalWrite)
      : splitWalRoleWrite ? confirmWritePortWalActivation(splitWalRoleWrite)
        : confirmColdWalActivation(projectRoot, ipcDirectory, coldRevision)
    : undefined;
  installExitHandlers(projectRoot, async () => {
    started.app.server.closeAllConnections();
    await Promise.all([closeControlPeer?.(), started.app.close(), stopTraceMaintenance(), stopWalConfirmation?.()]);
    // 先停收请求，再依次释放写者连接与共享读面：在途 PATCH 不会写到已关闭的连接。
    configureAccessWriteGuardSync(undefined);
    splitWalWrite?.close();
    splitWalRoleWrite?.close();
    walReceiptSource?.close();
    await dataPlane.close();
  });
}

async function runProxy(projectRoot: string, ipcDirectory: string): Promise<void> {
  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  const dataPlane: AccessDataPlaneReader = usesWalAuthority() ? await openWalDataPlaneReader(projectRoot)
    : createLegacyAccessStore({ projectRoot }).dataPlane;
  const invokeControlPlaneTool = forwardControlTool(createUdsIpcClient({
    socketPath: path.join(ipcDirectory, "control.sock"), timeoutMs: 3_000
  }));
  let activeRevision: number | undefined;
  /** Monotonic switch generation for legacy YAML authority (no policyRevision). */
  let legacySwitchSeq = 0;
  const epoch = randomUUID();
  type ActivatablePolicy = { snapshot: AccessColdSnapshot; prepared: CapturedPreparation };
  let revisionSync: ReturnType<typeof createPolicyRevisionSync<ActivatablePolicy>> | undefined;
  let activePolicyVersion = "";
  let listening = false;
  let identify: IdentifyBearer | undefined;
  const supportsPolicy = (rev: number) => activeRevision !== undefined && activeRevision >= rev;
  function activate({ snapshot, prepared }: ActivatablePolicy): boolean {
    if (snapshot.policyRevision && (snapshot.policyRevision.deps.sourceMapVersion !== prepared.sourceMapVersion ||
        snapshot.policyRevision.deps.enabledTablesDigest !== prepared.enabledTablesDigest)) return false;
    const config = snapshot.accessConfigDigest
      ? accessConfigOfDocument(snapshot.config)
      : parseAccessConfigText(snapshot.raw);
    const nextIdentityResolver = createConfirmedBearerResolver(config, snapshot.revokedTokens.map((record) => record.tokenHash));
    const installed = installConfirmedAclPreparation(config, prepared, snapshot.accessConfigDigest);
    if (!installed.ok) return false;
    for (const guard of snapshot.guards) putNarrowingGuard(guard);
    identify = nextIdentityResolver;
    activeRevision = snapshot.policyRev;
    activePolicyVersion = installed.policyVersion;
    return true;
  }
  async function readRevision(rev: number): Promise<ConfirmedPolicyRevision<ActivatablePolicy> | null> {
    const proof = await dataPlane.loadColdProof();
    if (proof.status !== "ok" || proof.snapshot.recovery.required || proof.snapshot.policyRevision?.rev !== rev) return null;
    const bytes = await readAclPreparationFile(projectRoot, proof.snapshot.version);
    if (!bytes) return null;
    return { ...proof.snapshot.policyRevision, state: { snapshot: proof.snapshot, prepared: deserialize(bytes) as CapturedPreparation } };
  }
  const peer = await createUdsIpcServer({
    socketPath: path.join(ipcDirectory, "proxy.sock"),
    handlers: {
      ...createAccessGuardHandlers({
        dataPlaneEpoch: epoch,
        readDurableState: (identity) => dataPlane.readGuardState(identity),
        hasActivatedPolicy: supportsPolicy,
        canReleaseCommitted: (_identity, rev) => supportsPolicy(rev)
      }),
      [ACCESS_POLICY_ACTIVATE]: async (payload, { signal }) => {
        const request = payload as { dataPlaneEpoch?: unknown; notice?: unknown } | undefined;
        if (!revisionSync || request?.dataPlaneEpoch !== epoch) throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        return { ...await revisionSync.advance(request.notice, signal), dataPlaneEpoch: epoch };
      },
      [ACCESS_POLICY_CONFIRM_CURRENT]: (payload) => {
        const request = payload as { dataPlaneEpoch?: unknown; operationId?: unknown; rev?: unknown; version?: unknown } | undefined;
        const current = revisionSync?.snapshot();
        const status = getPolicyRuntimeStatus();
        if (!listening || !current || request?.dataPlaneEpoch !== epoch || request.operationId !== current.operationId ||
            request.rev !== current.rev || request.version !== current.state.snapshot.version ||
            status.degradedGlobal || status.policyVersion !== activePolicyVersion) {
          throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        }
        return { status: "active", operationId: current.operationId, rev: current.rev,
          version: current.state.snapshot.version, dataPlaneEpoch: epoch };
      },
      // REQ-0171 N-01 — legacy YAML cold snapshots lack policyRevision; switch by digest/version.
      [ACCESS_POLICY_LEGACY_SWITCH]: async (payload) => {
        const request = payload as {
          dataPlaneEpoch?: unknown; expectedVersion?: unknown; expectedDigest?: unknown;
          operationId?: unknown; legacyAuditId?: unknown;
        } | undefined;
        if (!listening || request?.dataPlaneEpoch !== epoch ||
            typeof request.expectedVersion !== "string" || request.expectedVersion.length === 0 ||
            typeof request.expectedDigest !== "string" || request.expectedDigest.length === 0) {
          throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        }
        const proof = await dataPlane.loadColdProof();
        if (proof.status !== "ok" || proof.snapshot.recovery.required ||
            proof.snapshot.version !== request.expectedVersion) {
          throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        }
        const bytes = await readAclPreparationFile(projectRoot, proof.snapshot.version);
        if (!bytes) throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        const prepared = deserialize(bytes) as CapturedPreparation;
        if (prepared.accessConfigDigest !== request.expectedDigest) {
          throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        }
        if (!activate({ snapshot: proof.snapshot, prepared })) {
          throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        }
        const status = getPolicyRuntimeStatus();
        if (status.degradedGlobal || status.policyVersion !== activePolicyVersion ||
            status.accessConfigDigest !== request.expectedDigest) {
          throw new IpcError("POLICY_ACTIVATION_UNAVAILABLE", "策略同步暂不可用");
        }
        legacySwitchSeq += 1;
        activeRevision = legacySwitchSeq;
        return {
          status: "activated",
          version: proof.snapshot.version,
          digest: prepared.accessConfigDigest,
          policyRev: legacySwitchSeq,
          operationId: typeof request.operationId === "string" ? request.operationId : undefined,
          legacyAuditId: request.legacyAuditId,
          dataPlaneEpoch: epoch
        };
      }
    }
  });
  try {
    const started = await startMcpProxyDataPlane({
      reader: dataPlane,
      async activateConfirmedPolicy(initialSnapshot) {
        const deadline = performance.now() + 22_000;
        let snapshot = initialSnapshot;
        let bytes = await readAclPreparationFile(projectRoot, snapshot.version);
        // A preparation left by the previous boot can fail verification for the current
        // authority (e.g. a different source map); wait for the control plane to publish
        // a fresh one within the same budget instead of failing the activation at once.
        let rejected: Buffer | null = null;
        let prepared: CapturedPreparation | null = null;
        for (;;) {
          if (bytes) {
            prepared = deserialize(bytes) as CapturedPreparation;
            if (activate({ snapshot, prepared })) break;
            rejected = bytes;
          }
          do {
            const remaining = deadline - performance.now();
            if (remaining <= 0) {
              throw new Error(rejected ? "cold_policy_preparation_unverified" : "missing_confirmed_policy_preparation");
            }
            await wait(Math.min(remaining, 250));
            bytes = await readAclPreparationFile(projectRoot, snapshot.version);
          } while (!bytes || (rejected !== null && bytes.equals(rejected)));
          const proof = await dataPlane.loadColdProof();
          if (proof.status !== "ok" || proof.snapshot.recovery.required || proof.snapshot.version !== snapshot.version ||
              (proof.snapshot.accessConfigDigest && snapshot.accessConfigDigest
                ? proof.snapshot.accessConfigDigest !== snapshot.accessConfigDigest
                : proof.snapshot.raw !== snapshot.raw)) {
            throw new Error("policy_authority_changed_during_preparation");
          }
          snapshot = proof.snapshot;
        }
        if (snapshot.policyRevision) {
          revisionSync = createPolicyRevisionSync({ ...snapshot.policyRevision, state: { snapshot, prepared } }, {
            readDelta: async (_current, notice) => readRevision(notice.newRev), readFull: readRevision
          }, (next) => activate(next.state));
        }
        await warmAuditDatabases();
        await recoverProxyResponseLedger();
      },
      buildProxy() {
        if (!identify) throw new Error("confirmed_bearer_index_required");
        return buildProxy({
          dataPlane: {
            identifyBearer: (header, sessionId) => identify!(header, sessionId),
            invokeControlPlaneTool,
            isReady: () => {
              const status = getPolicyRuntimeStatus();
              return !status.degradedGlobal && status.policyVersion === activePolicyVersion;
            }
          }
        });
      }
    });
    listening = true;
    markProcessServing();
    installExitHandlers(projectRoot, async () => {
      listening = false;
      revisionSync?.close();
      await Promise.all([peer.close(), started.close()]);
    });
    console.log(`MCP proxy listening on http://${started.host}:${started.port}/mcp authority=${usesWalAuthority() ? "wal" : "legacy"}`);
  } catch (error) {
    await peer.close();
    throw error;
  }
}

async function main(): Promise<void> {
  // R2-W1／T05: allow explicit LUCY_SPLIT_RUNTIME=1 (demo.split) without
  // requiring LUCY_WEBUI_TEST_PROFILE; legacy test-profile pair still works.
  assertLucySplitRuntimeEnabled();
  const projectRoot = await resolveProjectRoot();
  if (process.argv[2] === "stage-access-wal" && usesWalAuthority()) {
    const { stageWalAuthorityMigration } = await import("../access-store/wal-migrate.js");
    const result = await stageWalAuthorityMigration(projectRoot);
    console.log(JSON.stringify(result));
    if (result.status !== "imported" && result.status !== "noop") process.exitCode = 1;
    return;
  }
  const socketDirectory = process.env.LUCY_IPC_RUNTIME_DIR;
  if (!socketDirectory || !path.isAbsolute(socketDirectory)) throw new Error("supervisor_ipc_directory_required");
  switch (process.argv[2]) {
    case "lucy-control-plane":
      return runControl(projectRoot, socketDirectory);
    case "lucy-mcp-proxy":
      return runProxy(projectRoot, socketDirectory);
    default:
      throw new Error("split_test_process_unknown");
  }
}

void main().catch((error: unknown) => {
  const stage = error && typeof error === "object" && "stage" in error ? error.stage : "startup";
  const reason = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const knownReasons = ["missing_confirmed_policy_preparation", "cold_policy_preparation_unverified",
    "policy_authority_changed_during_preparation"];
  console.error(`[lucy-split-test] child failed during ${String(stage)}${knownReasons.includes(reason) ? ` (${reason})` : ""}`);
  process.exitCode = 1;
});
