import { describe, expect, it } from "vitest";
import {
  createPreviewProofLifecycle,
  hasExplicitPreviewProofField,
  parsePreviewProofWire,
  parseRowPolicyConfirmation,
  PREVIEW_PROOF_MAX_ENTRIES,
  PREVIEW_PROOF_TTL_MS,
  PREVIEW_PROOF_WIRE_LENGTH,
  ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
  type PreviewProofClaimInput,
  type PreviewProofMintInput
} from "../admin/row-policy-confirmation.js";
import {
  admitRowPolicyPreviewProof,
  type RowPolicyPreviewProofRouteBinding
} from "../proxy/row-policy-preview.js";

/**
 * REQ-0172 (B-1) — preview proof wire format + lifecycle.
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 * 「凭据线格式和生命周期（B-1）」.
 *
 * Covers: untrusted wire parsing (absent = legacy; malformed / null / empty /
 * non-canonical fail); mint shape + binding admissibility; TTL without
 * renewal; the 512 cap (expired-then-oldest eviction); exact mint-context
 * binding without consumption on drift; first-claim binding of operationId +
 * requestDigest (retry must match both, never switches; legacy null pair is
 * single-use); per-claim nonces (stale / foreign / late settles touch nothing).
 */

function makeConfirmation(proof?: string): Record<string, unknown> {
  return {
    vocabularyVersion: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
    candidateDigest: "cand",
    baseAccessVersion: "av-1",
    basePolicyVersion: "pv-1",
    compileInputsDigest: "cid",
    impactDigest: "iid",
    affectedTables: [{ connectionId: "conn", schema: "s", sourceName: "t" }],
    affectedAgentIds: ["agent-1"],
    ...(proof === undefined ? {} : { previewProof: proof })
  };
}

function makeMint(overrides?: Partial<PreviewProofMintInput>): PreviewProofMintInput {
  return {
    projectId: "proj-1",
    actorAccountId: "acct-1",
    actorIdentityId: "ident-1",
    operation: "role.patch",
    target: { roleId: "role-1", version: "v7" },
    source: null,
    candidateDigest: "cand",
    baseAccessVersion: "av-1",
    basePolicyVersion: "pv-1",
    compileInputsDigest: "cid",
    impactDigest: "iid",
    affectedTables: [{ connectionId: "conn", schema: "s", sourceName: "t" }],
    affectedAgentIds: ["agent-1", "agent-2"],
    ...overrides
  };
}

function makeClaim(overrides?: Partial<PreviewProofClaimInput>): PreviewProofClaimInput {
  return { ...makeMint(), operationId: "op-1", requestDigest: "req-1", ...overrides };
}

function makeLegacyClaim(overrides?: Partial<PreviewProofClaimInput>): PreviewProofClaimInput {
  return makeClaim({ operationId: null, requestDigest: null, ...overrides });
}

function makeLifecycle(startNow = 1_000_000): {
  lifecycle: ReturnType<typeof createPreviewProofLifecycle>;
  setNow: (next: number) => void;
} {
  let now = startNow;
  let counter = 0;
  const lifecycle = createPreviewProofLifecycle({
    now: () => now,
    randomBytes: (size: number) => {
      const bytes = Buffer.alloc(size);
      bytes.writeUInt32LE(counter, 0);
      counter += 1;
      return bytes;
    }
  });
  return { lifecycle, setNow: (next: number) => (now = next) };
}

describe("B-1 wire parsing", () => {
  it("keeps the legacy confirmation shape when previewProof is absent", () => {
    const parsed = parseRowPolicyConfirmation(makeConfirmation());
    expect(parsed).toBeDefined();
    expect(parsed?.previewProof).toBeUndefined();
    expect(parsed?.candidateDigest).toBe("cand");
    expect(parsed?.baseAccessVersion).toBe("av-1");
    expect(parsed?.basePolicyVersion).toBe("pv-1");
    expect(parsed?.compileInputsDigest).toBe("cid");
    expect(parsed?.impactDigest).toBe("iid");
    expect(parsed?.affectedTables).toEqual([{ connectionId: "conn", schema: "s", sourceName: "t" }]);
    expect(parsed?.affectedAgentIds).toEqual(["agent-1"]);
  });

  it("classifies absent / malformed / valid proof fields", () => {
    expect(parsePreviewProofWire(undefined)).toEqual({ kind: "absent" });
    expect(parsePreviewProofWire(null)).toEqual({ kind: "malformed" });
    expect(parsePreviewProofWire("")).toEqual({ kind: "malformed" });
    expect(parsePreviewProofWire(123)).toEqual({ kind: "malformed" });
    expect(parsePreviewProofWire("abc")).toEqual({ kind: "malformed" });
    // Padded (44 chars) and non-base64url alphabets are malformed …
    expect(parsePreviewProofWire(`${"A".repeat(43)}=`)).toEqual({ kind: "malformed" });
    expect(parsePreviewProofWire(`${"+/".repeat(21)}A`)).toEqual({ kind: "malformed" });
    // … and so is a NON-canonical encoding of a valid 32-byte payload:
    // 43 'A's encode 32 zero bytes; a trailing 'B' decodes identically but
    // re-encodes to 'A', so it is not the canonical wire form.
    expect(parsePreviewProofWire(`${"A".repeat(42)}B`)).toEqual({ kind: "malformed" });
    const valid = Buffer.alloc(32, 7).toString("base64url");
    expect(parsePreviewProofWire(valid)).toEqual({ kind: "valid", proof: valid });
  });

  it("fails the whole confirmation parse on null / empty / malformed / non-canonical proof", () => {
    expect(parseRowPolicyConfirmation(makeConfirmation(null as unknown as string))).toBeUndefined();
    expect(parseRowPolicyConfirmation(makeConfirmation(""))).toBeUndefined();
    expect(parseRowPolicyConfirmation(makeConfirmation("not-a-proof"))).toBeUndefined();
    expect(parseRowPolicyConfirmation(makeConfirmation("A".repeat(44)))).toBeUndefined();
    expect(parseRowPolicyConfirmation(makeConfirmation(`${"A".repeat(42)}B`))).toBeUndefined();
  });

  it("carries a valid proof through the confirmation parser", () => {
    const proof = Buffer.alloc(32, 9).toString("base64url");
    const parsed = parseRowPolicyConfirmation(makeConfirmation(proof));
    expect(parsed?.previewProof).toBe(proof);
  });
});

describe("B-1 write admission boundary classification", () => {
  const binding: RowPolicyPreviewProofRouteBinding = {
    operation: "role.patch",
    projectId: "proj-1",
    actorAccountId: "acct-1",
    actorIdentityId: "ident-1",
    target: { roleId: "role-1", version: "v7" },
    source: null,
    operationId: null,
    requestDigest: null
  };

  it("detects the explicitly present field regardless of its value", () => {
    expect(hasExplicitPreviewProofField(undefined)).toBe(false);
    expect(hasExplicitPreviewProofField(null)).toBe(false);
    expect(hasExplicitPreviewProofField({})).toBe(false);
    expect(hasExplicitPreviewProofField(makeConfirmation())).toBe(false);
    expect(hasExplicitPreviewProofField({ previewProof: undefined })).toBe(false);
    expect(hasExplicitPreviewProofField({ previewProof: null })).toBe(true);
    expect(hasExplicitPreviewProofField({ previewProof: "x" })).toBe(true);
  });

  it("treats a missing confirmation or a legacy envelope as legacy", () => {
    expect(admitRowPolicyPreviewProof(undefined, binding)).toEqual({ kind: "legacy" });
    expect(admitRowPolicyPreviewProof(null, binding)).toEqual({ kind: "legacy" });
    expect(admitRowPolicyPreviewProof("junk", binding)).toEqual({ kind: "legacy" });
    expect(admitRowPolicyPreviewProof(makeConfirmation(), binding)).toEqual({ kind: "legacy" });
    // An envelope malformed for UNRELATED reasons but without the field: legacy.
    expect(admitRowPolicyPreviewProof({ vocabularyVersion: "nope" }, binding)).toEqual({ kind: "legacy" });
  });

  it("rejects an explicit proof field that does not survive parsing as malformed", () => {
    expect(admitRowPolicyPreviewProof(makeConfirmation(null as unknown as string), binding))
      .toEqual({ kind: "rejected", reason: "malformed" });
    expect(admitRowPolicyPreviewProof(makeConfirmation("not-a-proof"), binding))
      .toEqual({ kind: "rejected", reason: "malformed" });
    // The bare field on an otherwise unusable envelope: still malformed, never legacy.
    expect(admitRowPolicyPreviewProof({ previewProof: "x" }, binding))
      .toEqual({ kind: "rejected", reason: "malformed" });
  });

  it("rejects a well-formed but never-issued proof as unknown (never claimed, never legacy)", () => {
    const forged = Buffer.alloc(32, 42).toString("base64url");
    expect(admitRowPolicyPreviewProof(makeConfirmation(forged), binding))
      .toEqual({ kind: "rejected", reason: "unknown" });
  });
});

describe("B-1 mint + binding admissibility", () => {
  it("mints the canonical 43-char base64url over 32 bytes with a fixed TTL", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    expect(issue.previewProof).toHaveLength(PREVIEW_PROOF_WIRE_LENGTH);
    expect(Buffer.from(issue.previewProof, "base64url")).toHaveLength(32);
    expect(Buffer.from(issue.previewProof, "base64url").toString("base64url")).toBe(issue.previewProof);
    expect(parsePreviewProofWire(issue.previewProof)).toEqual({ kind: "valid", proof: issue.previewProof });
    expect(issue.expiresAt - issue.issuedAt).toBe(PREVIEW_PROOF_TTL_MS);
    const again = lifecycle.mint(makeMint());
    expect(again.previewProof).not.toBe(issue.previewProof);
    expect(lifecycle.size()).toBe(2);
  });

  it("rejects inadmissible mint bindings", () => {
    const { lifecycle } = makeLifecycle();
    expect(() => lifecycle.mint(makeMint({ actorAccountId: "" }))).toThrow(TypeError);
    expect(() => lifecycle.mint(makeMint({ actorIdentityId: "  " }))).toThrow(TypeError);
    // patch must bind the current object version.
    expect(() => lifecycle.mint(makeMint({ target: { roleId: "role-1", version: null } }))).toThrow(TypeError);
    // create / copy targets must not exist yet.
    expect(() =>
      lifecycle.mint(makeMint({ operation: "role.create", target: { roleId: "role-9", version: "v1" } }))
    ).toThrow(TypeError);
    // copy must bind a source id + version; non-copy must not carry a source.
    expect(() =>
      lifecycle.mint(
        makeMint({ operation: "role.copy", target: { roleId: "role-9", version: null }, source: null })
      )
    ).toThrow(TypeError);
    expect(() =>
      lifecycle.mint(
        makeMint({
          operation: "role.copy",
          target: { roleId: "role-9", version: null },
          source: { roleId: "role-1", version: null }
        })
      )
    ).toThrow(TypeError);
    expect(() => lifecycle.mint(makeMint({ source: { roleId: "role-2", version: "v1" } }))).toThrow(TypeError);
  });

  it("works on the production defaults (monotonic clock + CSPRNG)", () => {
    const lifecycle = createPreviewProofLifecycle();
    const issue = lifecycle.mint(makeMint());
    expect(lifecycle.claim(issue.previewProof, makeClaim()).ok).toBe(true);
  });
});

describe("B-1 TTL + capacity", () => {
  it("admits claims inside the TTL and expires at exactly TTL", () => {
    const { lifecycle, setNow } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    const first = lifecycle.claim(issue.previewProof, makeClaim());
    expect(first.ok).toBe(true);
    if (first.ok) lifecycle.settle(first.claim, "confirmed_not_committed");
    setNow(1_000_000 + PREVIEW_PROOF_TTL_MS - 1);
    const second = lifecycle.claim(issue.previewProof, makeClaim());
    expect(second.ok).toBe(true);
    if (second.ok) lifecycle.settle(second.claim, "confirmed_not_committed");
    setNow(1_000_000 + PREVIEW_PROOF_TTL_MS);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "expired" });
    expect(lifecycle.size()).toBe(0);
  });

  it("does not renew on claim", () => {
    const { lifecycle, setNow } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    setNow(1_000_000 + PREVIEW_PROOF_TTL_MS - 1);
    const claim = lifecycle.claim(issue.previewProof, makeClaim());
    expect(claim.ok).toBe(true);
    if (claim.ok) lifecycle.settle(claim.claim, "confirmed_not_committed");
    setNow(1_000_000 + PREVIEW_PROOF_TTL_MS);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "expired" });
  });

  it("evicts the oldest-issued entry at the cap", () => {
    const { lifecycle } = makeLifecycle();
    const proofs: string[] = [];
    for (let index = 0; index < PREVIEW_PROOF_MAX_ENTRIES; index += 1) {
      proofs.push(lifecycle.mint(makeMint()).previewProof);
    }
    expect(lifecycle.size()).toBe(PREVIEW_PROOF_MAX_ENTRIES);
    const extra = lifecycle.mint(makeMint());
    expect(lifecycle.size()).toBe(PREVIEW_PROOF_MAX_ENTRIES);
    expect(lifecycle.claim(proofs[0], makeClaim())).toEqual({ ok: false, reason: "unknown" });
    expect(lifecycle.claim(extra.previewProof, makeClaim()).ok).toBe(true);
    expect(lifecycle.claim(proofs[1], makeClaim()).ok).toBe(true);
  });

  it("evicts expired entries before the oldest live one", () => {
    const { lifecycle, setNow } = makeLifecycle();
    const half = PREVIEW_PROOF_MAX_ENTRIES / 2;
    for (let index = 0; index < half; index += 1) lifecycle.mint(makeMint());
    setNow(1_000_000 + PREVIEW_PROOF_TTL_MS + 1); // first half is expired
    const liveProofs: string[] = [];
    for (let index = 0; index < half; index += 1) liveProofs.push(lifecycle.mint(makeMint()).previewProof);
    expect(lifecycle.size()).toBe(PREVIEW_PROOF_MAX_ENTRIES);
    const fresh = lifecycle.mint(makeMint());
    // The 256 expired entries went first; the live half remains intact.
    expect(lifecycle.size()).toBe(half + 1);
    expect(lifecycle.claim(fresh.previewProof, makeClaim()).ok).toBe(true);
    expect(lifecycle.claim(liveProofs[0], makeClaim()).ok).toBe(true);
  });

  it("loses every proof on process restart (fresh instance)", () => {
    const issue = makeLifecycle().lifecycle.mint(makeMint());
    const afterRestart = makeLifecycle();
    expect(afterRestart.lifecycle.claim(issue.previewProof, makeClaim())).toEqual({
      ok: false,
      reason: "unknown"
    });
  });
});

describe("B-1 exact mint-context binding", () => {
  it("rejects actor / project / operation / object / digest drift without consuming", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    for (const drifted of [
      makeClaim({ actorAccountId: "acct-2" }),
      makeClaim({ actorIdentityId: "ident-2" }),
      makeClaim({ projectId: "proj-2" }),
      makeClaim({ operation: "role.delete" }),
      makeClaim({ candidateDigest: "other" }),
      makeClaim({ target: { roleId: "role-1", version: "v8" } })
    ]) {
      expect(lifecycle.claim(issue.previewProof, drifted)).toEqual({ ok: false, reason: "binding_mismatch" });
    }
    expect(lifecycle.claim(issue.previewProof, makeClaim()).ok).toBe(true);
  });

  it("rejects copy source drift", () => {
    const { lifecycle } = makeLifecycle();
    const copyContext = makeMint({
      operation: "role.copy",
      target: { roleId: "role-9", version: null },
      source: { roleId: "role-1", version: "v7" }
    });
    const issue = lifecycle.mint(copyContext);
    expect(
      lifecycle.claim(issue.previewProof, makeClaim({ ...copyContext, source: { roleId: "role-1", version: "v8" } }))
    ).toEqual({ ok: false, reason: "binding_mismatch" });
    expect(
      lifecycle.claim(issue.previewProof, makeClaim({ ...copyContext, target: { roleId: "role-10", version: null } }))
    ).toEqual({ ok: false, reason: "binding_mismatch" });
    expect(lifecycle.claim(issue.previewProof, makeClaim(copyContext)).ok).toBe(true);
  });

  it("rejects impact drift but accepts canonical-equivalent arrays", () => {
    const { lifecycle } = makeLifecycle();
    const drift = lifecycle.mint(makeMint());
    expect(lifecycle.claim(drift.previewProof, makeClaim({ affectedAgentIds: ["agent-1", "agent-3"] }))).toEqual({
      ok: false,
      reason: "binding_mismatch"
    });

    const issue = lifecycle.mint(
      makeMint({
        affectedAgentIds: ["agent-2", "agent-1", "agent-1"],
        affectedTables: [
          { connectionId: "conn", schema: "s", sourceName: "t" },
          { connectionId: "CONN", schema: "S", sourceName: "T" }
        ]
      })
    );
    const reordered = makeClaim({
      affectedAgentIds: ["agent-1", "agent-2"],
      affectedTables: [{ connectionId: "conn", schema: "s", sourceName: "t" }]
    });
    expect(lifecycle.claim(issue.previewProof, reordered).ok).toBe(true);
  });

  it("returns the server's minted authority evidence for independent comparison", () => {
    const { lifecycle } = makeLifecycle();
    const withAuthority = lifecycle.mint(makeMint({ authorityProof: "auth-1" }));
    expect(lifecycle.claim(withAuthority.previewProof, makeClaim())).toMatchObject({ ok: true, authorityProof: "auth-1" });
    const withoutAuthority = lifecycle.mint(makeMint());
    expect(lifecycle.claim(withoutAuthority.previewProof, makeClaim())).toMatchObject({ ok: true, authorityProof: null });
  });

  it("rejects malformed proofs at claim time without touching the cache", () => {
    const { lifecycle } = makeLifecycle();
    lifecycle.mint(makeMint());
    for (const bad of [null, "", "A".repeat(44), `${"A".repeat(42)}B`]) {
      expect(lifecycle.claim(bad, makeClaim())).toEqual({ ok: false, reason: "malformed" });
    }
    expect(lifecycle.size()).toBe(1);
  });
});

describe("B-1 attempt identity (bound on FIRST claim)", () => {
  it("binds operationId + requestDigest on first claim; retry must match both", () => {
    const { lifecycle } = makeLifecycle();
    // The preview cannot know the write's operationId / request digest.
    const issue = lifecycle.mint(makeMint());
    // The normal RACS save attempt binds this attempt's identity …
    const first = lifecycle.claim(issue.previewProof, makeClaim());
    expect(first.ok).toBe(true);
    if (first.ok) expect(lifecycle.settle(first.claim, "confirmed_not_committed")).toBe(true);
    // … and the SAME operation ID + request digest retries successfully.
    const retry = lifecycle.claim(issue.previewProof, makeClaim());
    expect(retry.ok).toBe(true);
    if (retry.ok) expect(lifecycle.settle(retry.claim, "confirmed_not_committed")).toBe(true);
    // A switched operation ID / payload digest / legacy pair is rejected —
    // and never consumes the proof.
    for (const switched of [
      makeClaim({ operationId: "op-2" }),
      makeClaim({ requestDigest: "req-2" }),
      makeLegacyClaim()
    ]) {
      expect(lifecycle.claim(issue.previewProof, switched)).toEqual({ ok: false, reason: "binding_mismatch" });
    }
    const intact = lifecycle.claim(issue.previewProof, makeClaim());
    expect(intact.ok).toBe(true);
    if (intact.ok) expect(lifecycle.settle(intact.claim, "committed")).toBe(true);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "unknown" });
  });

  it("requires the attempt identity as a PAIR (id + digest together)", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    expect(lifecycle.claim(issue.previewProof, makeClaim({ requestDigest: null }))).toEqual({
      ok: false,
      reason: "binding_mismatch"
    });
    expect(lifecycle.claim(issue.previewProof, makeClaim({ operationId: null }))).toEqual({
      ok: false,
      reason: "binding_mismatch"
    });
    expect(lifecycle.claim(issue.previewProof, makeClaim()).ok).toBe(true);
  });

  it("treats a legacy (null / null) attempt as single-use", () => {
    const { lifecycle } = makeLifecycle();
    const legacy = makeLegacyClaim();
    const issue = lifecycle.mint(makeMint());
    const claim = lifecycle.claim(issue.previewProof, legacy);
    expect(claim.ok).toBe(true);
    if (claim.ok) expect(lifecycle.settle(claim.claim, "confirmed_not_committed")).toBe(true);
    // Even after confirmed-not-committed there is no retry: a legacy write
    // retries through a fresh preview instead.
    expect(lifecycle.claim(issue.previewProof, legacy)).toEqual({ ok: false, reason: "unknown" });
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "unknown" });
  });
});

describe("B-1 claim / terminal / settle-handle semantics", () => {
  it("allows only one outstanding claim at a time", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    const first = lifecycle.claim(issue.previewProof, makeClaim());
    expect(first.ok).toBe(true);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "in_flight" });
    if (first.ok) lifecycle.settle(first.claim, "uncertain");
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "unknown" });
  });

  it("consumes on committed and on uncertain terminals", () => {
    const { lifecycle } = makeLifecycle();
    for (const terminal of ["committed", "uncertain"] as const) {
      const issue = lifecycle.mint(makeMint());
      const claim = lifecycle.claim(issue.previewProof, makeClaim());
      expect(claim.ok).toBe(true);
      if (claim.ok) expect(lifecycle.settle(claim.claim, terminal)).toBe(true);
      expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "unknown" });
    }
  });

  it("a stale handle cannot settle a second outstanding claim", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    const first = lifecycle.claim(issue.previewProof, makeClaim());
    if (!first.ok) throw new Error("expected the first claim to succeed");
    expect(lifecycle.settle(first.claim, "confirmed_not_committed")).toBe(true);
    const second = lifecycle.claim(issue.previewProof, makeClaim());
    if (!second.ok) throw new Error("expected the second claim to succeed");
    expect(first.claim.nonce).not.toBe(second.claim.nonce);
    // The first handle is stale: it must not settle or consume ANYTHING.
    expect(lifecycle.settle(first.claim, "committed")).toBe(false);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "in_flight" });
    // The second claim is untouched.
    expect(lifecycle.settle(second.claim, "committed")).toBe(true);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "unknown" });
  });

  it("rejects late / foreign settle handles", () => {
    const { lifecycle, setNow } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    const claim = lifecycle.claim(issue.previewProof, makeClaim());
    if (!claim.ok) throw new Error("expected the claim to succeed");
    const other = makeLifecycle().lifecycle;
    const otherIssue = other.mint(makeMint());
    expect(otherIssue.previewProof).toBe(issue.previewProof);
    const foreign = other.claim(otherIssue.previewProof, makeClaim());
    if (!foreign.ok) throw new Error("expected the other claim to succeed");
    expect(lifecycle.settle(foreign.claim, "committed")).toBe(false);
    setNow(1_000_000 + PREVIEW_PROOF_TTL_MS);
    expect(lifecycle.settle(claim.claim, "committed")).toBe(false);
    expect(lifecycle.settle({ key: "not-a-real-key", nonce: Symbol() }, "committed")).toBe(false);
    expect(lifecycle.claim(issue.previewProof, makeClaim())).toEqual({ ok: false, reason: "unknown" });
  });

  it("rejects double settles", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    const claim = lifecycle.claim(issue.previewProof, makeClaim());
    if (!claim.ok) throw new Error("expected the claim to succeed");
    expect(lifecycle.settle(claim.claim, "committed")).toBe(true);
    expect(lifecycle.settle(claim.claim, "committed")).toBe(false);
  });

  it("round-trips: mint → confirmation wire parse → claim with the parsed proof", () => {
    const { lifecycle } = makeLifecycle();
    const issue = lifecycle.mint(makeMint());
    const parsed = parseRowPolicyConfirmation(makeConfirmation(issue.previewProof));
    expect(parsed?.previewProof).toBe(issue.previewProof);
    expect(lifecycle.claim(parsed?.previewProof, makeClaim()).ok).toBe(true);
  });
});
