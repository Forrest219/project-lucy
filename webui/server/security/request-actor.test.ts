/**
 * REQ-0171 T09 R3 — the durable idempotency actor key: stable per accountUid,
 * an explicit open-mode identity otherwise, and never client-supplied.
 */
import { describe, expect, it } from "vitest";
import { OPEN_MODE_ACTOR_ID, stableWalOperationActorKey, systemActor, type TrustedActor } from "./request-actor.js";

const base: TrustedActor = {
  actorId: "admin-a",
  actorType: "ui_admin",
  accountUid: "uid-a",
  role: "owner",
  authMode: "required",
  sessionId: "session-hash",
  requestId: "req-1",
  actorIp: "127.0.0.1"
};

describe("stableWalOperationActorKey", () => {
  it("keys an authenticated admin by the stable accountUid", () => {
    expect(stableWalOperationActorKey(base)).toBe("account:uid-a");
    // 会话与请求上下文不参与幂等键（跨会话稳定）。
    expect(stableWalOperationActorKey({ ...base, sessionId: "other-session", requestId: "req-2" })).toBe("account:uid-a");
  });

  it("uses the explicit deployment-local identity in open mode", () => {
    expect(stableWalOperationActorKey({
      ...base, actorId: OPEN_MODE_ACTOR_ID, accountUid: null, authMode: "open"
    })).toBe(`open:${OPEN_MODE_ACTOR_ID}`);
  });

  it("keeps legacy admins without account uid on the server-side admin id", () => {
    expect(stableWalOperationActorKey({ ...base, accountUid: null })).toBe("admin:admin-a");
    expect(stableWalOperationActorKey(systemActor())).toBe("admin:system");
  });
});
