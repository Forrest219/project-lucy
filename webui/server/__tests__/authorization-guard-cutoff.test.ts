import { EventEmitter } from "node:events";
import type { ClientRequest, ServerResponse } from "node:http";
import { setImmediate as immediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  AWL_GUARD_SUMMARY_KEY, awaitAffectedOldStreamsDrained, beginAuthorizationAdmission, beginGuardedRequest,
  currentAuthorizationSequence, fenceCommittedGuard, parseNarrowingGuardFromSummary
} from "../proxy/authorization-barrier.js";
import { type AuthorizationRef, GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";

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
  it("fences the exact catalog source for all subjects and leaves other confirmed sources open", async () => {
    const changedSource = "warehouse-a|fin|orders|fin.orders";
    const catalogGuard: NarrowingGuard = {
      ...guard, operationId: "catalog-fixture", effect: "unverified", revokedSubjects: [], catalogSourceKeys: [changedSource]
    };
    const marker = { [AWL_GUARD_SUMMARY_KEY]: catalogGuard };
    expect(parseNarrowingGuardFromSummary(marker)).toEqual(catalogGuard);
    expect(parseNarrowingGuardFromSummary({
      [AWL_GUARD_SUMMARY_KEY]: { ...catalogGuard, catalogSourceKeys: [null] }
    })).toBeNull();

    const affected = downstream();
    const unrelated = downstream();
    const unresolved = downstream();
    const protocol = downstream();
    const attach = (subjectId: string, response: ReturnType<typeof downstream>, sourceKey: string) =>
      requestFor(subjectId, response).setAuthorizationRef({ subjectId, tool: "lucy_query", sourceKey, rowGrantRef: "all" });
    attach("affected-agent", affected, changedSource);
    attach("unrelated-agent", unrelated, "warehouse-b|fin|orders|fin.orders");
    requestFor("unresolved-agent", unresolved);
    beginGuardedRequest({ userId: "cutoff-agent", tokenHashPrefix: "fixture" },
      protocol as unknown as ServerResponse, currentAuthorizationSequence(), { checksCatalogScope: false });

    try {
      await expect(awaitAffectedOldStreamsDrained(catalogGuard)).resolves.toBe(true);
      expect(affected.destroyed).toBe(true);
      expect(unresolved.destroyed).toBe(true);
      expect(unrelated.destroyed).toBe(false);
      expect(unrelated.write("legitimate data")).toBe(true);
      expect(protocol.destroyed).toBe(false);
      await expect(awaitAffectedOldStreamsDrained(guard)).resolves.toBe(true);
      expect(protocol.destroyed).toBe(true);
    } finally {
      for (const response of [affected, unrelated, unresolved, protocol]) response.emit("close");
    }
  });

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

  it("SC-04 / T07: proves affected downstream cutoff inside the 2s budget", async () => {
    const affected = downstream();
    const unrelated = downstream();
    requestFor("cutoff-agent", affected);
    requestFor("unrelated-agent", unrelated);
    const started = performance.now();
    try {
      await expect(awaitAffectedOldStreamsDrained(guard)).resolves.toBe(true);
      expect(performance.now() - started).toBeLessThan(2_000);
      expect(affected.destroyed).toBe(true);
      expect(unrelated.destroyed).toBe(false);
      expect(unrelated.write("still authorized")).toBe(true);
    } finally {
      affected.emit("close");
      unrelated.emit("close");
    }
  });

  it("SC-04 / T07: clamps cutoff budget to ≤2s and keeps the guard when close is unproven", async () => {
    const affected = downstream(false);
    requestFor("cutoff-agent", affected);
    const started = performance.now();
    try {
      // Callers may pass a larger budget; Spec §3 Step 4 hard-caps at 2s.
      await expect(awaitAffectedOldStreamsDrained(guard, 5_000)).resolves.toBe(false);
      const elapsed = performance.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(1_800);
      expect(elapsed).toBeLessThan(2_500);
      expect(affected.destroyed).toBe(false);
      expect(affected.write("late data")).toBe(false);
    } finally {
      affected.emit("close");
    }
  });

  it("G-171-FENCE consumer: generation switch before return, in-flight revoke, then legal retry", () => {
    // 返回前换代：admission stamp captured before fence sees the retired guard.
    const priorStamp = beginAuthorizationAdmission();
    const peerStamp = beginAuthorizationAdmission();
    fenceCommittedGuard(guard);
    const revoked = downstream();
    const peer = downstream();
    const retried = downstream();
    try {
      // 在途撤权：旧代次请求在返回前被判 revoke。
      expect(
        beginGuardedRequest(
          { userId: "cutoff-agent", tokenHashPrefix: "fixture" },
          revoked as unknown as ServerResponse,
          priorStamp
        ).sendAdmission()
      ).toBe("revoke");
      // 未收窄主体继续放行。
      expect(
        beginGuardedRequest(
          { userId: "unrelated-agent", tokenHashPrefix: "fixture" },
          peer as unknown as ServerResponse,
          peerStamp
        ).sendAdmission()
      ).toBe("allow");
      // 合法重试：新代次 admission 对同一主体放行（保护已证明释放后的路径）。
      expect(
        beginGuardedRequest(
          { userId: "cutoff-agent", tokenHashPrefix: "fixture" },
          retried as unknown as ServerResponse,
          beginAuthorizationAdmission()
        ).sendAdmission()
      ).toBe("allow");
    } finally {
      revoked.emit("close");
      peer.emit("close");
      retried.emit("close");
      priorStamp.release();
      peerStamp.release();
    }
  });

  it("releases a control-plane write receipt through its own catalog guard while every real revocation stays armed", async () => {
    // REQ-0171 §3 双阶段回执：写者已提交、守卫已在位时，typed 终态回执仍须送达。
    const changedSource = "demo-mysql|app|orders|app.orders";
    const ownCatalogGuard: NarrowingGuard = {
      ...guard, operationId: "ops-own-catalog", effect: "unverified", revokedSubjects: [],
      affected: [], catalogSourceKeys: [changedSource]
    };
    const receipt = downstream();
    const handle = requestFor("ops-writer", receipt);
    // 控制面工具在 ACL `allow()` 处绑定的是通配占位元组（无数据面字节）。
    handle.setAuthorizationRefs([{ subjectId: "ops-writer", tool: "lucy_ops_source_import", sourceKey: "*", rowGrantRef: "all" }]);
    handle.markControlPlaneReceipt();
    try {
      await expect(awaitAffectedOldStreamsDrained(ownCatalogGuard)).resolves.toBe(true);
      // 本写自身安装的目录守卫不得再切断本次回执；回执字节照常发送。
      expect(receipt.destroyed).toBe(false);
      expect(handle.sendAdmission()).toBe("allow");
      expect(receipt.write(JSON.stringify({ ok: true, data: { mode: "preview" } }))).toBe(true);
    } finally {
      receipt.emit("close");
    }
  });

  it("still cuts a marked receipt on subject, token, tool-tuple revocation and once concrete refs are bound", async () => {
    const changedSource = "demo-mysql|app|orders|app.orders";
    const subjectRevoke: NarrowingGuard = {
      ...guard, operationId: "ops-subject-revoke", revokedSubjects: ["ops-writer"]
    };
    const tokenRevoke: NarrowingGuard = {
      ...guard, operationId: "ops-token-revoke", revokedSubjects: [], tokenHashes: ["fixture"]
    };
    const toolTupleRevoke: NarrowingGuard = {
      ...guard, operationId: "ops-tool-tuple-revoke", revokedSubjects: [],
      affected: [{ subjectId: "ops-writer", tool: "lucy_ops_source_import", sourceKey: "*", rowGrantRef: "all", effect: "revoke" }]
    };
    const queryTupleNarrowing: NarrowingGuard = {
      ...guard, operationId: "ops-query-tuple-narrowing", effect: "revoke", revokedSubjects: [],
      affected: [{ subjectId: "ops-writer", tool: "lucy_query", sourceKey: changedSource, rowGrantRef: "all", effect: "revoke" }],
      catalogSourceKeys: [changedSource]
    };
    const catalogGuard: NarrowingGuard = {
      ...guard, operationId: "ops-catalog-concrete", effect: "unverified", revokedSubjects: [],
      affected: [], catalogSourceKeys: [changedSource]
    };
    const wildcard = { subjectId: "ops-writer", tool: "lucy_ops_source_import", sourceKey: "*", rowGrantRef: "all" } as const;
    const admissions: string[] = [];
    const marked = (guardUnderTest: NarrowingGuard, refs: AuthorizationRef[] = [wildcard]) => {
      const response = downstream();
      try {
        const handle = requestFor("ops-writer", response);
        handle.setAuthorizationRefs([...refs]);
        handle.markControlPlaneReceipt();
        fenceCommittedGuard(guardUnderTest);
        return handle.sendAdmission();
      } finally {
        response.emit("close");
      }
    };
    admissions.push(marked(subjectRevoke));          // 主体真实吊销 → 仍截断
    admissions.push(marked(tokenRevoke));            // Token 真实吊销 → 仍截断
    admissions.push(marked(toolTupleRevoke));        // ops 工具元组被吊销 → 仍截断
    admissions.push(marked(queryTupleNarrowing));    // 收窄的是 lucy_query 数据面元组 → 与无查询字节的回执无关，放行
    // 一旦绑定过具体授权元组，回执声明失效，目录围栏恢复全力。
    admissions.push(marked(catalogGuard, [wildcard, { subjectId: "ops-writer", tool: "lucy_query", sourceKey: changedSource, rowGrantRef: "all" }]));
    expect(admissions).toEqual(["revoke", "revoke", "revoke", "allow", "unverified"]);
    // 未声明控制面回执的同等请求（纯通配元组）在目录守卫下仍被切断。
    const unmarked = downstream();
    try {
      const handle = requestFor("ops-writer", unmarked);
      handle.setAuthorizationRefs([{ ...wildcard }]);
      fenceCommittedGuard(catalogGuard);
      expect(handle.sendAdmission()).toBe("unverified");
    } finally {
      unmarked.emit("close");
    }
  });
});
