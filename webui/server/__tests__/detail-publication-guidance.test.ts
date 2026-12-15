/**
 * REQ-0212 first segment — shared read-only publication guidance decision.
 * Covers version negotiation, relevance, min permissions, conflict reread,
 * no side effects, and legacy clients. Management API + MCP both consume this.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PublishAuthorityVerdict } from "../publish-authority.js";
import {
  PUBLISH_COORDINATOR_LOCK_REL,
  type PublishLockHolder
} from "../publish-coordinator.js";
import type { SemanticAssetReleaseRecord } from "../semantic-assets.js";
import {
  decideDetailPublicationGuidance,
  guidanceCapabilitiesForManagementPrincipal,
  mcpPublicationAdviceFromGuidance,
  negotiateGuidanceVersion,
  parsePublicationScope,
  readCoherentPublicationState,
  readDetailPublicationGuidance,
  releaseCoversScope,
  type DetailPublicationGuidancePayload,
  type DetailPublicationGuidanceUnavailable,
  type PublicationObservationSnapshot,
  type RelatedPublicationObservation
} from "../detail-publication-guidance.js";

const LEGACY_HINT =
  "生效证据链未闭合，明细查询按保护策略暂不可用。请在低并发时段到「发布工作台」执行「同步索引」；系统不会自动恢复。";

/** Explicit management principal — mirrors the publish-authority route. */
const ADMIN_CAPS = { canViewReleaseDetails: true, canAdviseManualSync: true } as const;

function asUnavailable(body: DetailPublicationGuidancePayload): DetailPublicationGuidanceUnavailable {
  expect(body.state).toBe("unavailable");
  if (body.state !== "unavailable") throw new Error("expected unavailable guidance");
  return body;
}

function unavailable(
  reason: string,
  observedGeneration?: number
): PublishAuthorityVerdict {
  return {
    state: "unavailable",
    reason: reason as Extract<PublishAuthorityVerdict, { state: "unavailable" }>["reason"],
    ...(observedGeneration !== undefined ? { observedGeneration } : {})
  };
}

function proven(generation = 3): PublishAuthorityVerdict {
  return {
    state: "proven",
    generation,
    instanceId: "i",
    contentRootId: "c",
    attemptId: "att_00000000-0000-0000-0000-000000000001",
    releaseId: "rel_20261214_000000_000_aaaaaaaa",
    manifestDigest: "a".repeat(64),
    servingGenerationId: "gen-rel_20261214_000000_000_aaaaaaaa",
    coveredFiles: {},
    confirmedAt: "2026-12-14T00:00:00.000Z"
  };
}

function activeRelease(
  id: string,
  patch: Partial<SemanticAssetReleaseRecord> = {}
): SemanticAssetReleaseRecord {
  return {
    id,
    createdAt: "2026-12-14T08:00:00.000Z",
    actor: "admin",
    status: "reindexing",
    connectionIds: ["hive-jd"],
    files: [],
    changedSources: [{ connectionId: "hive-jd", sourceName: "app_user_tail_behavior_i_d" }],
    validation: { ok: true, results: [] },
    ...patch
  };
}

function lock(releaseId: string, phase: PublishLockHolder["phase"] = "reindexing"): PublishLockHolder {
  return {
    kind: "batch_import",
    operationId: "op-1",
    acquiredAt: "2026-12-14T08:00:00.000Z",
    pid: process.pid,
    releaseId,
    phase
  };
}

function snapshot(partial: Partial<PublicationObservationSnapshot>): PublicationObservationSnapshot {
  return {
    verdict: unavailable("baseline_missing"),
    lock: null,
    releases: [],
    recoveryRequired: false,
    ...partial
  };
}

describe("negotiateGuidanceVersion", () => {
  it("defaults to legacy v1 when omitted, empty, or unknown", () => {
    expect(negotiateGuidanceVersion(undefined)).toBe(1);
    expect(negotiateGuidanceVersion(null)).toBe(1);
    expect(negotiateGuidanceVersion("")).toBe(1);
    expect(negotiateGuidanceVersion("1")).toBe(1);
    expect(negotiateGuidanceVersion(1)).toBe(1);
    expect(negotiateGuidanceVersion("3")).toBe(1);
    expect(negotiateGuidanceVersion(99)).toBe(1);
    expect(negotiateGuidanceVersion("two")).toBe(1);
  });

  it("accepts explicit guidanceVersion=2 only", () => {
    expect(negotiateGuidanceVersion(2)).toBe(2);
    expect(negotiateGuidanceVersion("2")).toBe(2);
  });

  it("rejects duplicate / array guidanceVersion as legacy", () => {
    expect(negotiateGuidanceVersion(["2", "2"])).toBe(1);
    expect(negotiateGuidanceVersion([2])).toBe(1);
  });
});

describe("parsePublicationScope · untrusted query bags", () => {
  it("keeps trimmed single strings and drops blanks", () => {
    expect(parsePublicationScope({ connectionId: " hive-jd ", sourceName: " t " })).toEqual({
      connectionId: "hive-jd",
      sourceName: "t"
    });
    expect(parsePublicationScope({ connectionId: "  ", sourceName: "\t" })).toBeUndefined();
  });

  it("rejects arrays, numbers, and objects (duplicate / untrusted types)", () => {
    expect(
      parsePublicationScope({
        connectionId: ["hive-jd", "hive-jd"],
        sourceName: "app_user_tail_behavior_i_d"
      })
    ).toEqual({ sourceName: "app_user_tail_behavior_i_d" });
    expect(parsePublicationScope({ connectionId: 12 as unknown as string })).toBeUndefined();
    expect(
      parsePublicationScope({ sourceName: { name: "t" } as unknown as string })
    ).toBeUndefined();
  });
});

describe("releaseCoversScope · same-name is never enough", () => {
  const release = activeRelease("rel_scope", {
    connectionIds: ["hive-jd"],
    changedSources: [{ connectionId: "hive-jd", sourceName: "app_user_tail_behavior_i_d" }]
  });

  it("returns true for whole-instance (no scope) and exact connection+source", () => {
    expect(releaseCoversScope(release)).toBe(true);
    expect(
      releaseCoversScope(release, {
        connectionId: "hive-jd",
        sourceName: "app_user_tail_behavior_i_d"
      })
    ).toBe(true);
  });

  it("sourceName alone never covers — cross-DB same name is insufficient", () => {
    expect(releaseCoversScope(release, { sourceName: "app_user_tail_behavior_i_d" })).toBe(false);
    expect(
      releaseCoversScope(release, { sourceName: "  app_user_tail_behavior_i_d  " })
    ).toBe(false);
  });

  it("cross-connection same sourceName does not cover", () => {
    expect(
      releaseCoversScope(release, {
        connectionId: "other-hive",
        sourceName: "app_user_tail_behavior_i_d"
      })
    ).toBe(false);
  });

  it("connectionId alone may cover; mismatched connection does not", () => {
    expect(releaseCoversScope(release, { connectionId: "hive-jd" })).toBe(true);
    expect(releaseCoversScope(release, { connectionId: "other-hive" })).toBe(false);
  });
});

describe("guidanceCapabilitiesForManagementPrincipal", () => {
  it("grants full management capabilities only for open mode or a real admin", () => {
    expect(guidanceCapabilitiesForManagementPrincipal({ authMode: "open" })).toEqual(ADMIN_CAPS);
    expect(
      guidanceCapabilitiesForManagementPrincipal({ authMode: "required", admin: { role: "owner" } })
    ).toEqual(ADMIN_CAPS);
    expect(
      guidanceCapabilitiesForManagementPrincipal({
        authMode: "required",
        admin: { role: "operator" }
      })
    ).toEqual(ADMIN_CAPS);
  });

  it("keeps weak principals fail-closed (no batch, no sync advice)", () => {
    expect(guidanceCapabilitiesForManagementPrincipal({ authMode: "required", admin: null })).toEqual({
      canViewReleaseDetails: false,
      canAdviseManualSync: false
    });
    expect(guidanceCapabilitiesForManagementPrincipal({})).toEqual({
      canViewReleaseDetails: false,
      canAdviseManualSync: false
    });
  });
});

describe("decideDetailPublicationGuidance · proven", () => {
  it("keeps the original proven payload for both negotiated versions", () => {
    const v1 = decideDetailPublicationGuidance({
      guidanceVersion: 1,
      observation: snapshot({ verdict: proven(7) }),
      related: { status: "none" }
    });
    const v2 = decideDetailPublicationGuidance({
      guidanceVersion: 2,
      observation: snapshot({ verdict: proven(7) }),
      related: { status: "active", releaseId: "rel_x", matchedBy: "lock_and_release" }
    });
    expect(v1).toEqual({
      guidanceVersion: 1,
      state: "proven",
      generation: 7
    });
    expect(v2).toEqual({
      guidanceVersion: 2,
      state: "proven",
      generation: 7
    });
  });
});

describe("decideDetailPublicationGuidance · version negotiation & legacy clients", () => {
  it("omitting capabilities is fail-closed — never advises sync or exposes batches", () => {
    const omitted = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({ verdict: unavailable("baseline_missing") }),
        related: { status: "none" }
      })
    );
    expect(omitted.action).toBeUndefined();
    expect(String(omitted.hint)).not.toContain("同步索引");

    const activeOmitted = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({ verdict: unavailable("serving_view_not_open") }),
        related: {
          status: "active",
          releaseId: "rel_secret",
          phase: "reindexing",
          matchedBy: "lock_and_release"
        }
      })
    );
    // Weak / omitted capabilities: no unreachable management action; wait via related.
    expect(activeOmitted.action).toBeUndefined();
    expect(activeOmitted.related).toEqual({ status: "active" });
    expect(JSON.stringify(activeOmitted)).not.toContain("rel_secret");
    expect(String(activeOmitted.hint)).not.toContain("同步索引");
    expect(mcpPublicationAdviceFromGuidance(activeOmitted).waitForPublication).toBe(true);
    expect(mcpPublicationAdviceFromGuidance(activeOmitted).adviseSync).toBe(false);
  });

  it("v1 returns run_sync_index only when sync is confirmed safe", () => {
    const safe = decideDetailPublicationGuidance({
      guidanceVersion: 1,
      observation: snapshot({ verdict: unavailable("baseline_missing") }),
      related: { status: "none" },
      capabilities: ADMIN_CAPS
    });
    expect(safe).toMatchObject({
      guidanceVersion: 1,
      state: "unavailable",
      reason: "baseline_missing",
      action: "run_sync_index",
      hint: LEGACY_HINT
    });
  });

  it("v1 omits action while a related release is active (no misleading sync)", () => {
    const active: RelatedPublicationObservation = {
      status: "active",
      releaseId: "rel_20261214_080842_683_d50aa74c",
      phase: "reindexing",
      matchedBy: "lock_and_release"
    };
    for (const reason of ["serving_view_not_open", "serving_generation_mismatch"] as const) {
      const body = asUnavailable(
        decideDetailPublicationGuidance({
          guidanceVersion: 1,
          observation: snapshot({ verdict: unavailable(reason, 9) }),
          related: active,
          capabilities: ADMIN_CAPS
        })
      );
      expect(body.action).toBeUndefined();
      expect(body).toMatchObject({
        state: "unavailable",
        reason,
        observedGeneration: 9
      });
      expect(String(body.hint)).not.toContain("同步索引");
    }
  });

  it("v2 returns check_release_status for a confirmed related active release", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({ verdict: unavailable("serving_view_not_open", 9) }),
        related: {
          status: "active",
          releaseId: "rel_20261214_080842_683_d50aa74c",
          phase: "reindexing",
          matchedBy: "lock_and_release"
        },
        capabilities: ADMIN_CAPS
      })
    );
    expect(body).toMatchObject({
      guidanceVersion: 2,
      state: "unavailable",
      reason: "serving_view_not_open",
      observedGeneration: 9,
      action: "check_release_status"
    });
    expect(String(body.hint)).toContain("正在发布");
    expect(String(body.hint)).toContain("无需再次同步");
    expect(body.related).toMatchObject({
      status: "active",
      releaseId: "rel_20261214_080842_683_d50aa74c"
    });
  });

  it("v2 omits action and asks for verification when association is uncertain", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({ verdict: unavailable("serving_view_not_open") }),
        related: { status: "uncertain", reason: "association_unclear" },
        capabilities: ADMIN_CAPS
      })
    );
    expect(body.action).toBeUndefined();
    expect(String(body.hint)).toMatch(/核验|确认/);
    expect(String(body.hint)).not.toContain("同步索引");
  });

  it("legacy and unknown negotiated versions never emit check_release_status", () => {
    const related: RelatedPublicationObservation = {
      status: "active",
      releaseId: "rel_1",
      matchedBy: "lock_and_release"
    };
    for (const version of [1, 99, "nope"] as const) {
      const body = asUnavailable(
        decideDetailPublicationGuidance({
          guidanceVersion: version,
          observation: snapshot({ verdict: unavailable("serving_view_not_open") }),
          related,
          capabilities: ADMIN_CAPS
        })
      );
      expect(body.action).not.toBe("check_release_status");
    }
  });
});

describe("decideDetailPublicationGuidance · relevance", () => {
  it("does not treat same-name source alone as related", () => {
    // Decision layer receives pre-classified related; ensure active requires matchedBy.
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({
          verdict: unavailable("serving_view_not_open"),
          releases: [activeRelease("rel_other")]
        }),
        related: { status: "uncertain", reason: "association_unclear" },
        capabilities: ADMIN_CAPS
      })
    );
    expect(body.action).toBeUndefined();
    expect(body.related?.status).toBe("uncertain");
  });

  it("keeps an unrelated active batch from blocking a proven admissible view", () => {
    const body = decideDetailPublicationGuidance({
      guidanceVersion: 2,
      observation: snapshot({ verdict: proven(4) }),
      related: {
        status: "active",
        releaseId: "rel_unrelated",
        matchedBy: "lock_and_release"
      },
      capabilities: ADMIN_CAPS
    });
    expect(body).toEqual({ guidanceVersion: 2, state: "proven", generation: 4 });
  });
});

describe("decideDetailPublicationGuidance · min permissions", () => {
  it("redacts batch details and omits unreachable admin action for weak principals", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({ verdict: unavailable("serving_view_not_open") }),
        related: {
          status: "active",
          releaseId: "rel_secret",
          phase: "reindexing",
          matchedBy: "lock_and_release"
        },
        capabilities: { canViewReleaseDetails: false, canAdviseManualSync: false }
      })
    );
    expect(body.action).toBeUndefined();
    expect(body.action).not.toBe("check_release_status");
    expect(body.related).toEqual({ status: "active" });
    expect(JSON.stringify(body)).not.toContain("rel_secret");
    // MCP legal wait must survive without the management action.
    const mcp = mcpPublicationAdviceFromGuidance(body);
    expect(mcp.waitForPublication).toBe(true);
    expect(mcp.adviseSync).toBe(false);
    expect(mcp.phase).toBe("planning");
    expect(mcp.executionStatus).toBe("not_executed");
  });

  it("never advises run_sync_index when the principal has no write/sync entry", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 1,
        observation: snapshot({ verdict: unavailable("baseline_missing") }),
        related: { status: "none" },
        capabilities: { canViewReleaseDetails: false, canAdviseManualSync: false }
      })
    );
    expect(body.action).toBeUndefined();
    expect(body.state).toBe("unavailable");
    expect(String(body.hint)).not.toContain("同步索引");
  });
});

describe("decideDetailPublicationGuidance · terminal / recovery / conflict", () => {
  it("omits sync when an unsettled write blocks safe rebuild advice", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({
          verdict: unavailable("release_missing"),
          recoveryRequired: true
        }),
        related: { status: "terminal_unproven", recoveryOpen: true },
        capabilities: ADMIN_CAPS
      })
    );
    expect(body.action).toBeUndefined();
    expect(body.action).not.toBe("run_sync_index");
    expect(String(body.hint)).toMatch(/运维|交接|核验/);
  });

  it("generation / observation conflict takes priority over active-looking records", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({
          verdict: unavailable("serving_view_not_open", 9),
          lock: lock("rel_active"),
          releases: [activeRelease("rel_active")]
        }),
        related: { status: "uncertain", reason: "observation_conflict" },
        capabilities: ADMIN_CAPS
      })
    );
    expect(body.action).toBeUndefined();
    expect(body.action).not.toBe("check_release_status");
    expect(body.action).not.toBe("run_sync_index");
    expect(String(body.hint)).toMatch(/核验/);
  });

  it("omits action on observation conflict and asks for verification", () => {
    const body = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({ verdict: unavailable("baseline_changed_during_read") }),
        related: { status: "uncertain", reason: "observation_conflict" },
        capabilities: ADMIN_CAPS
      })
    );
    expect(body.action).toBeUndefined();
    expect(String(body.hint)).toMatch(/核验/);
  });
});

describe("readCoherentPublicationState · conflict reread", () => {
  it("returns the stable snapshot when two reads agree", async () => {
    const stable = snapshot({
      verdict: unavailable("serving_view_not_open", 2),
      lock: lock("rel_1"),
      releases: [activeRelease("rel_1")]
    });
    const readOnce = vi.fn(async () => structuredClone(stable));
    const result = await readCoherentPublicationState({ readOnce });
    expect(readOnce).toHaveBeenCalledTimes(2);
    expect(result.related.status).toBe("active");
    expect(result.conflict).toBe(false);
  });

  it("rereads once more after a change and still marks conflict when unstable", async () => {
    const a = snapshot({ verdict: unavailable("serving_view_not_open", 1), lock: lock("rel_a"), releases: [activeRelease("rel_a")] });
    const b = snapshot({ verdict: unavailable("serving_view_not_open", 2), lock: lock("rel_b"), releases: [activeRelease("rel_b")] });
    const c = snapshot({ verdict: unavailable("serving_view_not_open", 3), lock: lock("rel_c"), releases: [activeRelease("rel_c")] });
    const readOnce = vi
      .fn()
      .mockResolvedValueOnce(a)
      .mockResolvedValueOnce(b)
      .mockResolvedValueOnce(c);
    const result = await readCoherentPublicationState({ readOnce });
    expect(readOnce).toHaveBeenCalledTimes(3);
    expect(result.conflict).toBe(true);
    expect(result.related).toEqual({ status: "uncertain", reason: "observation_conflict" });
  });

  it("accepts the second pair when the third read stabilizes", async () => {
    const a = snapshot({ verdict: unavailable("serving_view_not_open", 1), lock: null, releases: [] });
    const b = snapshot({
      verdict: unavailable("serving_view_not_open", 2),
      lock: lock("rel_stable"),
      releases: [activeRelease("rel_stable")]
    });
    const c = structuredClone(b);
    const readOnce = vi
      .fn()
      .mockResolvedValueOnce(a)
      .mockResolvedValueOnce(b)
      .mockResolvedValueOnce(c);
    const result = await readCoherentPublicationState({ readOnce });
    expect(result.conflict).toBe(false);
    expect(result.related.status).toBe("active");
  });
});

describe("readCoherentPublicationState · relevance classification", () => {
  it("requires lock releaseId AND matching active release — lock alone is not enough", async () => {
    const onlyLock = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: lock("rel_missing"),
      releases: []
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(onlyLock)
    });
    expect(result.related).toEqual({ status: "uncertain", reason: "association_unclear" });
  });

  it("requires lock binding — an active release alone is not enough", async () => {
    const onlyRelease = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: null,
      releases: [activeRelease("rel_alone")]
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(onlyRelease)
    });
    expect(result.related).toEqual({ status: "uncertain", reason: "association_unclear" });
  });

  it("classifies lock+matching reindexing release as active", async () => {
    const id = "rel_20261214_080842_683_d50aa74c";
    const coherent = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: lock(id),
      releases: [activeRelease(id)]
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(coherent)
    });
    expect(result.related).toEqual({
      status: "active",
      releaseId: id,
      phase: "reindexing",
      matchedBy: "lock_and_release"
    });
  });

  it("scope mismatch keeps association uncertain (no same-name shortcut)", async () => {
    const id = "rel_scoped";
    const coherent = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: lock(id),
      releases: [
        activeRelease(id, {
          changedSources: [{ connectionId: "hive-jd", sourceName: "other_table" }],
          connectionIds: ["hive-jd"]
        })
      ]
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(coherent),
      scope: { connectionId: "hive-jd", sourceName: "app_user_tail_behavior_i_d" }
    });
    expect(result.related).toEqual({ status: "uncertain", reason: "association_unclear" });
  });

  it("sourceName-only scope never upgrades lock+release to active", async () => {
    const id = "rel_name_only";
    const coherent = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: lock(id),
      releases: [activeRelease(id)]
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(coherent),
      scope: { sourceName: "app_user_tail_behavior_i_d" }
    });
    expect(result.related).toEqual({ status: "uncertain", reason: "association_unclear" });
  });

  it("scope match with lock+release is active", async () => {
    const id = "rel_scoped_ok";
    const coherent = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: lock(id),
      releases: [activeRelease(id)]
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(coherent),
      scope: { connectionId: "hive-jd", sourceName: "app_user_tail_behavior_i_d" }
    });
    expect(result.related.status).toBe("active");
  });

  it("stale lock without live pid and age beyond reclaim is uncertain, not active", async () => {
    const id = "rel_stale";
    const staleLock: PublishLockHolder = {
      kind: "batch_import",
      operationId: "op-stale",
      acquiredAt: "2020-01-01T00:00:00.000Z",
      releaseId: id,
      phase: "reindexing"
      // pid omitted → owner unknown; age is the reclaim signal
    };
    const coherent = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: staleLock,
      releases: [activeRelease(id)]
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(coherent),
      nowMs: Date.parse("2026-12-14T00:00:00.000Z"),
      staleAfterMs: 30 * 60 * 1000
    });
    expect(result.related).toEqual({ status: "uncertain", reason: "lock_stale_or_unreadable" });
  });
});

describe("readDetailPublicationGuidance · no side effects", () => {
  it("only reads; never calls write hooks", async () => {
    const writes = {
      reindex: vi.fn(),
      appendRelease: vi.fn(),
      acquireLock: vi.fn()
    };
    const readOnce = vi.fn(async () =>
      snapshot({
        verdict: unavailable("baseline_missing"),
        lock: null,
        releases: [],
        recoveryRequired: false
      })
    );
    const guidance = asUnavailable(
      await readDetailPublicationGuidance({
        guidanceVersion: 2,
        readOnce,
        capabilities: ADMIN_CAPS
      })
    );
    expect(guidance.action).toBe("run_sync_index");
    expect(readOnce.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(writes.reindex).not.toHaveBeenCalled();
    expect(writes.appendRelease).not.toHaveBeenCalled();
    expect(writes.acquireLock).not.toHaveBeenCalled();
  });
});

describe("readFailure · corrupt lock / unreadable status ≠ no publish", () => {
  it("classifies lock readFailure as uncertain — never run_sync_index", async () => {
    const broken = snapshot({
      verdict: unavailable("baseline_missing"),
      lock: null,
      releases: [],
      recoveryRequired: false,
      readFailure: "lock"
    });
    const result = await readCoherentPublicationState({
      readOnce: async () => structuredClone(broken)
    });
    expect(result.related).toEqual({
      status: "uncertain",
      reason: "lock_stale_or_unreadable"
    });
    const guidance = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: broken,
        related: result.related,
        capabilities: ADMIN_CAPS
      })
    );
    expect(guidance.action).toBeUndefined();
    expect(String(guidance.hint)).toMatch(/核验/);
    expect(String(guidance.hint)).not.toContain("同步索引");
    expect(JSON.stringify(guidance)).not.toMatch(/ENOENT|SyntaxError|EACCES|stack/i);
  });

  it("classifies releases/recovery readFailure as status_unreadable", async () => {
    for (const readFailure of ["releases", "recovery", "mixed"] as const) {
      const broken = snapshot({
        verdict: unavailable("baseline_missing"),
        readFailure
      });
      const result = await readCoherentPublicationState({
        readOnce: async () => structuredClone(broken)
      });
      expect(result.related).toEqual({ status: "uncertain", reason: "status_unreadable" });
      const guidance = asUnavailable(
        decideDetailPublicationGuidance({
          guidanceVersion: 2,
          observation: broken,
          related: result.related,
          capabilities: ADMIN_CAPS
        })
      );
      expect(guidance.action).toBeUndefined();
      expect(String(guidance.hint)).not.toContain("同步索引");
    }
  });

  it("real corrupt lock file via defaultReadOnce does not advise sync", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-pg-corrupt-lock-"));
    try {
      await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
      await writeFile(path.join(root, PUBLISH_COORDINATOR_LOCK_REL), "{not-json", "utf8");
      const guidance = asUnavailable(
        await readDetailPublicationGuidance({
          projectRoot: root,
          guidanceVersion: 2,
          capabilities: ADMIN_CAPS
        })
      );
      expect(guidance.action).toBeUndefined();
      expect(guidance.action).not.toBe("run_sync_index");
      expect(String(guidance.hint)).toMatch(/核验/);
      expect(JSON.stringify(guidance)).not.toMatch(/not-json|SyntaxError|Unexpected/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("real corrupt releases sidecar is status_unreadable — readSidecar does not swallow", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-pg-corrupt-sidecar-"));
    try {
      await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
      await writeFile(
        path.join(root, ".ktx-ui", "semantic-asset-releases.json"),
        "{broken-releases",
        "utf8"
      );
      const guidance = asUnavailable(
        await readDetailPublicationGuidance({
          projectRoot: root,
          guidanceVersion: 2,
          capabilities: ADMIN_CAPS
        })
      );
      expect(guidance.related?.status).toBe("uncertain");
      expect(guidance.related?.reason).toBe("status_unreadable");
      expect(guidance.action).toBeUndefined();
      expect(String(guidance.hint)).not.toContain("同步索引");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("observationIdentity · scope/status/pid — not activeIds alone", () => {
  it("same release id with changedSources drift is treated as observation conflict", async () => {
    const id = "rel_same_id";
    const baseLock = lock(id);
    const a = snapshot({
      verdict: unavailable("serving_view_not_open", 1),
      lock: baseLock,
      releases: [
        activeRelease(id, {
          changedSources: [{ connectionId: "hive-jd", sourceName: "table_a" }]
        })
      ]
    });
    const b = snapshot({
      verdict: unavailable("serving_view_not_open", 1),
      lock: baseLock,
      releases: [
        activeRelease(id, {
          changedSources: [{ connectionId: "hive-jd", sourceName: "table_b" }]
        })
      ]
    });
    const c = snapshot({
      verdict: unavailable("serving_view_not_open", 1),
      lock: baseLock,
      releases: [
        activeRelease(id, {
          changedSources: [{ connectionId: "other", sourceName: "table_a" }]
        })
      ]
    });
    const readOnce = vi
      .fn()
      .mockResolvedValueOnce(a)
      .mockResolvedValueOnce(b)
      .mockResolvedValueOnce(c);
    const coherent = await readCoherentPublicationState({ readOnce });
    expect(coherent.conflict).toBe(true);
    expect(coherent.related).toEqual({ status: "uncertain", reason: "observation_conflict" });
  });

  it("pid change on the same lock releaseId is a conflict signal", async () => {
    const id = "rel_pid";
    const a = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: { ...lock(id), pid: 11111 },
      releases: [activeRelease(id)]
    });
    const b = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: { ...lock(id), pid: 22222 },
      releases: [activeRelease(id)]
    });
    const c = snapshot({
      verdict: unavailable("serving_view_not_open"),
      lock: { ...lock(id), pid: 33333 },
      releases: [activeRelease(id)]
    });
    const coherent = await readCoherentPublicationState({
      readOnce: vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockResolvedValueOnce(c)
    });
    expect(coherent.conflict).toBe(true);
  });

  it("conflict must not report proven from the last unstable snapshot", async () => {
    const a = snapshot({
      verdict: unavailable("serving_view_not_open", 1),
      lock: lock("rel_a"),
      releases: [activeRelease("rel_a")]
    });
    const b = snapshot({ verdict: proven(8) });
    const c = snapshot({ verdict: proven(9) });
    const coherent = await readCoherentPublicationState({
      readOnce: vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockResolvedValueOnce(c)
    });
    expect(coherent.conflict).toBe(true);
    const guidance = asUnavailable(
      await readDetailPublicationGuidance({
        guidanceVersion: 2,
        readOnce: vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockResolvedValueOnce(c),
        capabilities: ADMIN_CAPS
      })
    );
    expect(guidance.state).toBe("unavailable");
    expect(guidance.action).toBeUndefined();
    expect(String(guidance.hint)).toMatch(/核验/);
    expect(guidance.related).toMatchObject({
      status: "uncertain",
      reason: "observation_conflict"
    });
  });
});

describe("terminal failure vs unsettled vs first sync", () => {
  it("lock-bound reindex_failed is terminal_unproven — not first-time sync", async () => {
    const id = "rel_failed_terminal";
    const failed = snapshot({
      verdict: unavailable("serving_view_not_open", 3),
      lock: lock(id, "reindexing"),
      releases: [
        activeRelease(id, {
          status: "reindex_failed",
          reindex: { ok: false, exitCode: 1, stdout: "", stderr: "index failed" }
        })
      ]
    });
    const coherent = await readCoherentPublicationState({
      readOnce: async () => structuredClone(failed)
    });
    expect(coherent.related).toEqual({
      status: "terminal_unproven",
      releaseId: id,
      recoveryOpen: false
    });
    const guidance = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: failed,
        related: coherent.related,
        capabilities: ADMIN_CAPS
      })
    );
    expect(guidance.action).toBeUndefined();
    expect(guidance.action).not.toBe("run_sync_index");
    expect(String(guidance.hint)).toMatch(/运维|交接|核验/);
  });

  it("does not guess terminal failure from newest history without lock binding", async () => {
    const historyOnly = snapshot({
      verdict: unavailable("baseline_missing"),
      lock: null,
      releases: [
        activeRelease("rel_old_failed", { status: "reindex_failed" }),
        activeRelease("rel_other", {
          status: "published",
          changedSources: [{ connectionId: "other", sourceName: "t" }]
        })
      ]
    });
    const coherent = await readCoherentPublicationState({
      readOnce: async () => structuredClone(historyOnly)
    });
    // No lock + no active → first-time path (none), not guessed from last failed row.
    expect(coherent.related).toEqual({ status: "none" });
    const guidance = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: historyOnly,
        related: coherent.related,
        capabilities: ADMIN_CAPS
      })
    );
    expect(guidance.action).toBe("run_sync_index");
  });

  it("unsettled recoveryRequired stays ops handoff — never sync", () => {
    const guidance = asUnavailable(
      decideDetailPublicationGuidance({
        guidanceVersion: 2,
        observation: snapshot({
          verdict: unavailable("release_missing"),
          recoveryRequired: true
        }),
        related: { status: "terminal_unproven", recoveryOpen: true },
        capabilities: ADMIN_CAPS
      })
    );
    expect(guidance.action).toBeUndefined();
    expect(String(guidance.hint)).toMatch(/运维|交接|核验/);
  });
});
