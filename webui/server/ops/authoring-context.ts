import { createHash } from "node:crypto";
import type { OpsToolInvocation } from "./ops-tools.js";

/** Use the control channel's authenticated snapshot when running out of process. */
export async function authoringContext(invocation: OpsToolInvocation) {
  const digest = createHash("sha256").update(invocation.projectRoot).digest("hex");
  const policyGeneration = invocation.authority?.authoringGeneration?.() ?? await readPolicyGeneration();
  return { instance: `inst_${digest.slice(0, 24)}`, policyGeneration };
}

async function readPolicyGeneration(): Promise<string | undefined> {
  try {
    const acl = (await import("../proxy/acl.js")) as {
      getPolicyRuntimeStatus?: () => { policyVersion?: unknown; accessConfigDigest?: unknown };
    };
    if (typeof acl.getPolicyRuntimeStatus !== "function") return undefined;
    const status = acl.getPolicyRuntimeStatus();
    const version = typeof status?.policyVersion === "string" ? status.policyVersion : "";
    const digest = typeof status?.accessConfigDigest === "string" ? status.accessConfigDigest : "";
    if (!version && !digest) return undefined;
    return `${version}+${digest}`;
  } catch {
    return undefined;
  }
}
