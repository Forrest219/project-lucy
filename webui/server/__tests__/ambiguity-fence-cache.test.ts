import { describe, expect, it } from "vitest";
import type { PublishAuthorityProof } from "../publish-authority.js";
import {
  createSameGenerationFenceVerifier,
  fenceProofCacheKey,
  readGuardCatalogDiagnostic,
  resolveAmbiguityCatalogForGuard
} from "../proxy/ambiguity-catalog-share.js";

function proof(overrides: Partial<PublishAuthorityProof> = {}): PublishAuthorityProof {
  return {
    state: "proven",
    instanceId: "inst-1",
    contentRootId: "root-1",
    generation: 3,
    manifestDigest: "digest-a",
    coveredFiles: {},
    ...overrides
  } as PublishAuthorityProof;
}

describe("REQ-0316 G-03 same-generation fence proof cache", () => {
  it("keys the cache by instance, content root, generation and manifest digest", () => {
    expect(JSON.parse(fenceProofCacheKey(proof()))).toEqual(["inst-1", "root-1", 3, "digest-a"]);
    expect(fenceProofCacheKey(proof({ generation: 4 }))).not.toBe(fenceProofCacheKey(proof()));
  });

  it("reuses a same-generation proof and live-verifies when the proof changes", async () => {
    let liveCalls = 0;
    const verifier = createSameGenerationFenceVerifier(async () => {
      liveCalls += 1;
      return "managed";
    });

    expect(await verifier({ projectRoot: "/tmp/p", proof: proof() })).toBe("managed");
    expect(await verifier({ projectRoot: "/tmp/p", proof: proof() })).toBe("managed");
    expect(liveCalls).toBe(1);

    expect(await verifier({ projectRoot: "/tmp/p", proof: proof({ generation: 4, manifestDigest: "digest-b" }) })).toBe(
      "managed"
    );
    expect(liveCalls).toBe(2);
  });

  it("does not carry an answer across verifiers, roots, or a change back to the previous proof", async () => {
    const context = { projectRoot: "/tmp/p", proof: proof() };
    let liveCalls = 0;
    const owner = createSameGenerationFenceVerifier(async () => {
      liveCalls += 1;
      return "managed";
    });
    await owner(context);
    await owner({ ...context, projectRoot: "/tmp/q" });
    await owner(context);
    expect(liveCalls).toBe(3);
    let checks = 0;
    const other = createSameGenerationFenceVerifier(async () => ++checks === 1 ? "unknown" : "managed");
    expect(await other(context)).toBe("unknown");
    expect(await other(context)).toBe("managed");
    expect(checks).toBe(2);
  });

  it.each(["ordinary", "afterRecovery"] as const)("records strict fallback without a verifier for %s", async (scope) => {
    const before = readGuardCatalogDiagnostic();
    expect(before.verifierAvailable).toBe(false);
    let verifierProvided = true;
    const outcome = await resolveAmbiguityCatalogForGuard({
      scope,
      projectRoot: "/tmp/p",
      semanticLayerDir: "/tmp/p/semantic-layer",
      assessReuse: async (_, options) => {
        verifierProvided = options?.verifyManagedContentFence !== undefined;
        return { verdict: proof(), reuse: { enabled: false, reason: "content_fence_not_verified" } };
      },
      loadStrictCatalog: async () => ({ sources: [], aliases: [], aggregatedMeasures: [] })
    });
    expect(verifierProvided).toBe(false);
    expect(outcome).toMatchObject({ provenance: "strict" });
    expect(readGuardCatalogDiagnostic().strictFallbacks).toBe(before.strictFallbacks + 1);
  });

  it("does not treat TTL or mtime as authority: missing proof always live-verifies", async () => {
    let liveCalls = 0;
    const verifier = createSameGenerationFenceVerifier(async () => {
      liveCalls += 1;
      return "unknown";
    });
    const incomplete = proof({ manifestDigest: "" });
    expect(await verifier({ projectRoot: "/tmp/p", proof: incomplete })).toBe("unknown");
    expect(await verifier({ projectRoot: "/tmp/p", proof: incomplete })).toBe("unknown");
    expect(liveCalls).toBe(2);
  });
});
