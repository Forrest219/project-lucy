import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectBlockers, formatBlockerSummary } from "./summarize-candidate-blockers.mjs";

describe("summarize-candidate-blockers", () => {
  it("lists non-passed gates and never invents a pass from empty evidence", () => {
    const blockers = collectBlockers({
      gates: [
        { name: "g8-k8s-contract", status: "passed", exitCode: 0 },
        { name: "candidate-runtime", status: "failed", exitCode: 1 },
        { name: "g4-ktx-version", status: "blocked", exitCode: 2 },
      ],
    });
    assert.deepEqual(blockers.map((b) => b.name), ["candidate-runtime", "g4-ktx-version"]);
    const summary = formatBlockerSummary({ blockers, imageRef: "ghcr.io/x/project-lucy@sha256:abc" });
    assert.match(summary, /Candidate blocked/);
    assert.match(summary, /candidate-runtime/);
    assert.match(summary, /g4-ktx-version/);
    assert.equal(collectBlockers(null).length, 0);
    assert.match(formatBlockerSummary({ blockers: [] }), /missing evidence/);
  });
});
