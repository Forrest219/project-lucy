/**
 * REQ-0378 F05 / REQ-0397 — shared observer-binding helpers.
 *
 * Single source for the trusted-actor binding key and subject hash used by
 * trace read tokens, export cursors and call-monitor snapshot references.
 */
import { createHash } from "node:crypto";
import type { TrustedActor } from "../security/request-actor.js";

export type TraceObserverBinding = Pick<TrustedActor, "accountUid" | "role" | "authMode" | "actorId">;

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`;
}

export function observerBindingKeyOf(observer: TraceObserverBinding): string {
  return stableStringify({
    accountUid: observer.accountUid ?? null,
    role: observer.role ?? null,
    authMode: observer.authMode,
    actorId: observer.actorId
  });
}

export function subjectHashOf(subjectId: string): string {
  return createHash("sha256").update(`trace-read-subject:${subjectId}`).digest("hex").slice(0, 32);
}

/**
 * Subject hash for export cursor binding.
 *
 * Legacy exports (the original non-trace path) keep the old actor-id-only
 * subject hash: pass the admin/actor id string. Trace reads and the trace
 * export path bind the full observer identity (`accountUid`, `role`,
 * `authMode`, `actorId`) via the prepared subject key or an actor object.
 */
export function traceSubjectHashOf(subject: string | TraceObserverBinding): string {
  if (typeof subject === "string") return subjectHashOf(subject);
  return subjectHashOf(observerBindingKeyOf(subject));
}
