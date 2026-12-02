import { EventEmitter } from "node:events";
import type { ClientRequest, ServerResponse } from "node:http";
import { setImmediate as immediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  awaitAffectedOldStreamsDrained, beginAuthorizationAdmission, beginGuardedRequest,
  currentAuthorizationSequence, fenceCommittedGuard
} from "../proxy/authorization-barrier.js";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";

const guard: NarrowingGuard = {
  schemaVersion: GUARD_SCHEMA_VERSION, operationId: "detach-fixture", writerGeneration: 1,
  versionRef: "prior", policyRef: "after", effect: "revoke", affected: [], revokedSubjects: ["cutoff-agent"]
};

function downstream(canClose = true) {
  const response = Object.assign(new EventEmitter(), {
    destroyed: false,
    headersSent: true,
    writableEnded: false,
    writeHead: vi.fn(),
    write: vi.fn((_chunk: string) => true),
    end: vi.fn(),
    destroy() {
      if (canClose) response.destroyed = true;
    }
  });
  return response;
}

function requestFor(userId: string, response: ReturnType<typeof downstream>) {
  return beginGuardedRequest({ userId, tokenHashPrefix: "fixture" },
    response as unknown as ServerResponse, currentAuthorizationSequence());
}

describe("REQ-0171 downstream authorization cutoff", () => {
  it("fences an identity resolving across committed guard release without denying other subjects", () => {
    const affectedStamp = beginAuthorizationAdmission();
    const unrelatedStamp = beginAuthorizationAdmission();
    fenceCommittedGuard(guard);
    const affected = downstream();
    const unrelated = downstream();
    const fresh = downstream();
    const admission = (userId: string, response: ReturnType<typeof downstream>, stamp: ReturnType<typeof beginAuthorizationAdmission>) =>
      beginGuardedRequest({ userId, tokenHashPrefix: "fixture" }, response as unknown as ServerResponse, stamp);
    try {
      expect(admission("cutoff-agent", affected, affectedStamp).sendAdmission()).toBe("revoke");
      expect(admission("unrelated-agent", unrelated, unrelatedStamp).sendAdmission()).toBe("allow");
      expect(admission("cutoff-agent", fresh, beginAuthorizationAdmission()).sendAdmission()).toBe("allow");
    } finally {
      affected.emit("close");
      unrelated.emit("close");
      fresh.emit("close");
      affectedStamp.release();
      unrelatedStamp.release();
    }
  });

  it("confirms downstream closure before the upstream cancellation settles", async () => {
    const affected = downstream();
    const unrelated = downstream();
    const handle = requestFor("cutoff-agent", affected);
    requestFor("unrelated-agent", unrelated);
    const transport = Object.assign(new EventEmitter(), { destroyed: false, destroy: vi.fn() });
    handle.trackUpstream(transport as unknown as ClientRequest);
    try {
      await expect(awaitAffectedOldStreamsDrained(guard)).resolves.toBe(true);
      expect(affected.destroyed).toBe(true);
      expect(affected.write("late data")).toBe(false);
      expect(unrelated.destroyed).toBe(false);
      expect(transport.destroy).not.toHaveBeenCalled();
      await immediate();
      expect(transport.destroy).toHaveBeenCalledTimes(1);
    } finally {
      transport.emit("close");
      affected.emit("close");
      unrelated.emit("close");
    }
  });

  it("withholds a cutoff receipt while a matching downstream could not be closed", async () => {
    const affected = downstream(false);
    requestFor("cutoff-agent", affected);
    try {
      await expect(awaitAffectedOldStreamsDrained(guard, 0)).resolves.toBe(false);
      expect(affected.write("late data")).toBe(false);
    } finally {
      affected.emit("close");
    }
  });
});
