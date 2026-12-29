import type { Identity } from "./identity.js";
import type { TrustedServiceRegistry } from "../modules/data-modeling/managed/contracts.js";
import { authorizePrincipal, STATUS_GRANTS } from "../modules/data-modeling/managed/authority.js";

const STATUS = "gov_staging_status";
const descriptor = {
  name: STATUS,
  description: "按原提交键和回执查询受管批次的消费状态，仅限获准的发布服务。",
  inputSchema: {
    type: "object", additionalProperties: false,
    required: ["idempotency_key", "receipt_id"],
    properties: { idempotency_key: { type: "string" }, receipt_id: { type: "string" } }
  },
  annotations: { readOnlyHint: true }
};

function key(identity: Identity, sid: string) {
  return JSON.stringify([identity.userId, identity.actorId, identity.tokenHashPrefix, sid]);
}

export function entitled(identity: Identity, registry: TrustedServiceRegistry) {
  if (identity.actorKind !== "automation" || identity.workloadClass !== "integration" ||
      !identity.tokenHashPrefix) return false;
  const auth = authorizePrincipal(registry, identity.userId, STATUS_GRANTS);
  return auth.ok && registry.registrations.some(r => r.org_id === auth.principal.org_id &&
    r.publisher_id === auth.principal.publisher_id && r.environment === "prod");
}

type Entry = { expires: number; intake: boolean; listed: boolean };

export class ManagedSessions {
  private readonly sessions = new Map<string, Entry>();

  offer(identity: Identity, sid: string, caps: unknown, registry: TrustedServiceRegistry, intake: boolean) {
    const id = key(identity, sid);
    this.sessions.delete(id);
    const client = caps as { experimental?: { managed_batch_v1?: unknown } } | undefined;
    if (!sid || client?.experimental?.managed_batch_v1 !== true || !entitled(identity, registry)) return false;
    if (this.sessions.size >= 4096) this.sessions.delete(this.sessions.keys().next().value!);
    this.sessions.set(id, { expires: performance.now() + 3600_000, intake, listed: false });
    return intake;
  }

  private lookup(identity: Identity, sid?: string | null) {
    if (!sid) return;
    const entry = this.sessions.get(key(identity, sid));
    if (entry && entry.expires > performance.now()) return entry;
  }

  list<T extends { name: string }>(identity: Identity, sid: string | null | undefined,
      tools: readonly T[], registry?: TrustedServiceRegistry) {
    const visible = tools.filter(t => t.name !== STATUS);
    const session = this.lookup(identity, sid);
    if (!sid || !session) return visible;
    if (!registry || !entitled(identity, registry)) {
      this.sessions.delete(key(identity, sid));
      return visible;
    }
    session.listed = visible.some(t => t.name === "gov_staging_submit");
    return session.listed ? [...visible, descriptor] : visible;
  }

  canStatus(identity: Identity, sid?: string) {
    return this.lookup(identity, sid)?.listed === true;
  }

  canSubmit(identity: Identity, sid?: string) {
    const entry = this.lookup(identity, sid);
    return entry?.listed === true && entry.intake;
  }
}

export const managedSessions = new ManagedSessions();
