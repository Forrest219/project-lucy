import { sha256Hex, stableJson } from "../config-digest.js";

/**
 * WAL write service requires requestDigest to be a 64-char hex digest.
 * Portal token mutations must use the same identity shape as admin token writes.
 */
export function portalWalTokenMutationIdentity(
  actor: string,
  kind: string,
  tuple: Record<string, unknown>
): { operationId: string; requestDigest: string } {
  const requestDigest = sha256Hex(stableJson({ scope: "lucy-portal-tokens", kind, ...tuple }));
  return { operationId: derivePortalWalOperationId(`${actor}\n${requestDigest}`), requestDigest };
}

function derivePortalWalOperationId(seed: string): string {
  const bytes = Buffer.from(sha256Hex(seed).slice(0, 32), "hex");
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
