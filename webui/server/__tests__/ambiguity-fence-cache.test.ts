import { describe, expect, it } from "vitest";
import type { PublishAuthorityProof } from "../publish-authority.js";
import {
  createSameGenerationFenceVerifier,
  fenceProofCacheKey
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
    expect(fenceProofCacheKey(proof())).toBe("inst-1:root-1:3:digest-a");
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
