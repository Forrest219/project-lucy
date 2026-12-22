import { describe, expect, it, afterEach } from "vitest";
import type { FastifyReply } from "fastify";
import {
  ACCESS_WRITE_BUSY_CODE,
  accessWriteBusyRefusal,
  claimInFlight,
  inFlightStatusView,
  publicBusyHolder,
  resetAuthorizationWriteLivenessForTests
} from "../runtime/authorization-write-liveness.js";
import { sendAccessWriteRefusal } from "../admin/access-roles-agent-concurrent-edit.js";
import { canViewInFlightClaim, queryAccessWriteStatus } from "../admin/access-write-status.js";
import { trustedActorFromRequest } from "../security/request-actor.js";

const OPERATION_ID = "22222222-2222-4222-8222-222222222222";
const ACCOUNT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function mockReply() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let payload: unknown;
  const reply = {
    status(code: number) {
      statusCode = code;
      return reply;
    },
    header(name: string, value: string) {
      headers.set(name, value);
      return reply;
    },
    send(body: unknown) {
      payload = body;
      return reply;
    },
    get sent() {
      return payload !== undefined;
    },
    snapshot() {
      return { statusCode, headers: Object.fromEntries(headers), payload };
    }
  };
  return reply as unknown as FastifyReply & { snapshot(): { statusCode: number; headers: Record<string, string>; payload: unknown } };
}

afterEach(() => {
  resetAuthorizationWriteLivenessForTests();
});

describe("REQ-0143 edit write admission helpers", () => {
  it("strips internal holder fields from ACCESS_WRITE_BUSY refusal", () => {
    const refusal = accessWriteBusyRefusal({
      kind: "role_policy_save",
      operationId: "op-secret",
      acquiredAt: "2026-12-02T00:00:00.000Z",
      pid: 99,
      validationId: "v",
      releaseId: "r",
      phase: "verify_digest"
    });
    expect(refusal.statusCode).toBe(409);
    expect(refusal.body.error.code).toBe(ACCESS_WRITE_BUSY_CODE);
    expect(refusal.body.error.detail?.holder).toEqual({
      ...publicBusyHolder({
        kind: "role_policy_save",
        acquiredAt: "2026-12-02T00:00:00.000Z",
        phase: "verify_digest"
      }),
      lockAgeMs: expect.any(Number)
    });
    const reply = mockReply();
    sendAccessWriteRefusal(reply, refusal);
    expect((reply as ReturnType<typeof mockReply>).snapshot().headers["Retry-After"]).toBe("5");
  });

  it("returns in-flight status when no durable row exists", async () => {
    claimInFlight({
      operationId: OPERATION_ID,
      accountUid: ACCOUNT_A,
      actorId: "operator-a",
      objectKind: "role",
      objectId: "analyst",
      action: "edit",
      requestDigest: "a".repeat(64)
    });
    const status = await queryAccessWriteStatus(OPERATION_ID);
    expect(status).toMatchObject(inFlightStatusView({
      operationId: OPERATION_ID,
      accountUid: ACCOUNT_A,
      actorId: "operator-a",
      objectKind: "role",
      objectId: "analyst",
      action: "edit",
      requestDigest: "a".repeat(64)
    }));
  });

  it("forbids cross-account in-flight status visibility", () => {
    const claim = {
      operationId: OPERATION_ID,
      accountUid: ACCOUNT_A,
      actorId: "operator-a",
      objectKind: "agent" as const,
      objectId: "agent_a",
      action: "edit",
      requestDigest: "b".repeat(64)
    };
    const viewer = trustedActorFromRequest({
      lucyAdmin: {
        admin: {
          id: "operator-b",
          account_uid: ACCOUNT_B,
          role: "operator",
          display_name: "B",
          password_hash: "scrypt:x",
          created_at: new Date().toISOString()
        },
        session: null,
        stateUnavailable: false,
        authMode: "required"
      }
    } as never);
    expect(canViewInFlightClaim(viewer, claim)).toBe(false);
  });
});
