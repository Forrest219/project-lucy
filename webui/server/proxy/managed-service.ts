import type { Server } from "node:http";
import { getOpsDatabase } from "../ops/ops-idempotency.js";
import { createDefaultStagingStore } from "../modules/data-modeling/staging.js";
import { managedLiveRuntime } from "../modules/data-modeling/managed/live.js";
import { ManagedSwitch } from "../modules/data-modeling/managed/switch.js";
import {
  managedQueryPort, type ManagedMetric, type ManagedQueryPort
} from "../modules/data-modeling/managed/logical-query.js";
import { currentManagedReceipt, managedEvidence } from "./managed-gateway.js";
import { loadManagedHost } from "./managed-host.js";

/** Installation-owned adapters. Never deserialize executable policy from HTTP or MCP. */
export interface ManagedInstallation {
  readerPort: number;
  metrics: ManagedMetric[];
  resolveProduct: Parameters<typeof managedLiveRuntime>[1];
  access: Parameters<typeof managedLiveRuntime>[0]["access"];
  preview: NonNullable<Parameters<typeof managedLiveRuntime>[0]["preview"]>;
  timeoutMs?: number;
}

export async function prepareManagedService(options: ManagedInstallation) {
  const host = await loadManagedHost();
  if (!host || !Number.isInteger(options.readerPort) || options.readerPort < 0 ||
      options.readerPort > 65535 || !options.metrics.length ||
      ![options.access, options.preview, options.resolveProduct].every(fn => typeof fn === "function")) {
    throw Error("managed_installation_unavailable");
  }
  for (const metric of options.metrics) {
    if (!host.registry.registrations.some(r => r.org_id === metric.org &&
        r.product_id === metric.product && r.contract.views.some(v => v.logical_id === metric.logicalId)) ||
        typeof metric.execute !== "function" || typeof metric.latest !== "function") {
      throw Error("managed_metric_unregistered");
    }
  }
  const runtime = managedLiveRuntime({
    evidence: batch => managedEvidence(batch),
    access: options.access,
    preview: options.preview
  }, options.resolveProduct, options.timeoutMs);
  const controller = new ManagedSwitch(
    await getOpsDatabase(), await createDefaultStagingStore(), runtime, currentManagedReceipt
  );
  const reader = managedQueryPort(controller, options.metrics);
  // Pending products retain their durable barrier if either supervisor cannot confirm.
  const blocked = await controller.recover();
  return { controller, reader, blockedCount: blocked.length, port: options.readerPort };
}

/** This listener is local to the installation. Keep the ordinary proxy's routes unchanged. */
export async function listenManagedReader(
  service: { reader: ManagedQueryPort; port: number },
  build: (opts: {managedReader: ManagedQueryPort}) => {server: Server}
) {
  const { server } = build({managedReader:service.reader});
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => reject(error);
      server.once("error", failed);
      server.listen(service.port, "127.0.0.1", () => {
        server.off("error", failed);
        resolve();
      });
    });
    return server;
  } catch (error) {
    server.close();
    throw error;
  }
}
