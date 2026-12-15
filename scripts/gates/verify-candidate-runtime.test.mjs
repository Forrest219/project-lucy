import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertImageIdentity,
  buildProjectName,
  parseCandidateImageRef,
  verifyCandidateRuntime,
} from "./verify-candidate-runtime.mjs";

const DIGEST = `sha256:${"a".repeat(64)}`;
const REF = `ghcr.io/example/project-lucy@${DIGEST}`;

describe("verify-candidate-runtime contracts", () => {
  it("accepts repository@sha256 and refuses tag refs", () => {
    assert.deepEqual(parseCandidateImageRef(REF), {
      repository: "ghcr.io/example/project-lucy",
      digest: DIGEST,
      ref: REF,
    });
    assert.throws(() => parseCandidateImageRef("ghcr.io/example/project-lucy:candidate-amd64-1"), /refusing tag-based/);
    assert.throws(() => parseCandidateImageRef("project-lucy:demo"), /refusing tag-based/);
  });

  it("rejects identity or architecture mismatches", () => {
    assert.throws(
      () => assertImageIdentity({
        expectedRef: REF,
        repoDigests: [`ghcr.io/example/project-lucy@sha256:${"b".repeat(64)}`],
        architecture: "amd64",
        os: "linux",
      }),
      /identity mismatch/,
    );
    assert.throws(
      () => assertImageIdentity({
        expectedRef: REF,
        repoDigests: [REF],
        architecture: "arm64",
        os: "linux",
      }),
      /architecture mismatch/,
    );
    assert.doesNotThrow(() => assertImageIdentity({
      expectedRef: REF,
      repoDigests: [REF],
      architecture: "amd64",
      os: "linux",
    }));
  });

  it("builds an explicit unique compose project name", () => {
    const name = buildProjectName({ runId: "49460", pid: 42 });
    assert.match(name, /^lucy-cand-42-49460-[0-9a-f]{12}$/);
  });

  const id = "sha256:" + "b".repeat(64);
  const sha = "d".repeat(40);
  function fixture(fault) {
    const calls = [];
    const docker = (args, opts) => {
      calls.push(args);
      if (args[0] === "image") {
        assert.equal(args[2], REF);
        return { stdout: JSON.stringify({
          Id: id, RepoDigests: [fault === "ref" ? REF.replace("example", "other") : REF],
          Architecture: "amd64", Os: "linux",
        }) };
      }
      if (args[0] === "container") {
        assert.equal(args.at(-1), "c".repeat(64));
        return { stdout: fault === "missing" ? "" : fault === "wrong image" ? DIGEST : id };
      }
      assert.equal(args[0], "compose");
      assert.equal(opts.env.LUCY_CANDIDATE_IMAGE, REF);
      assert.equal(args[1], "-p");
      assert.match(args[4], /docker-compose.candidate-amd64-probe.yml$/);
      switch (args[5]) {
        case "up":
          assert.deepEqual(args.slice(6), ["-d", "--no-build", "--pull", "never"]);
          if (fault === "up") throw new Error("startup failed");
          return { stdout: "" };
        case "ps": return { stdout: fault === "stopped" ? "" : "c".repeat(64) };
        case "port": return { stdout: (fault === "port" ? "0.0.0.0:" : "127.0.0.1:") + args.at(-1) };
        case "exec": return { stdout: fault === "cli" ? "@kaelio/ktx 0.16.01" : "@kaelio/ktx 0.16.0\n" };
        case "down":
          if (fault === "cleanup") throw new Error("teardown failed");
          return { stdout: "" };
        default: throw new Error("unexpected Docker command");
      }
    };
    const run = () => verifyCandidateRuntime({
      imageRef: REF, expectedLucyVersion: "0.42.2", expectedKtxVersion: "0.16.0", expectedSha: sha, docker,
      waitHealth: async url => {
        assert.equal(url, "http://127.0.0.1:5174/api/health");
        if (fault === "timeout") throw new Error("probe timeout");
        return { ok: true, data: {
          lucyVersion: fault === "version" ? undefined : "0.42.2", bundledKtxVersion: "0.16.0",
          gitSha: fault === "sha" ? "old" : sha,
        } };
      },
      waitMcp: async url => {
        assert.equal(url, "http://127.0.0.1:7879/mcp");
        if (fault === "mcp") throw new Error("MCP failed");
        return 401;
      },
    });
    return { run, calls };
  }

  it("probes only the gated image and removes the dedicated project volume", async () => {
    const { run, calls } = fixture();
    const result = await run();
    assert.equal(result.imageId, id);
    assert.equal(result.digest, DIGEST);
    assert.ok(calls.filter(a => a[0] === "compose").every(a => a[2] === result.project));
    assert.deepEqual(calls.at(-1).slice(5), ["down", "-v", "--remove-orphans"]);
  });

  it("rejects the wrong repository before starting Compose", async () => {
    const { run, calls } = fixture("ref");
    await assert.rejects(run, /identity mismatch/);
    assert.equal(calls.length, 1);
  });

  for (const [fault, message] of [
    ["up", /startup failed/], ["stopped", /one running/], ["missing", /image ID mismatch/],
    ["wrong image", /image ID mismatch/], ["port", /loopback/], ["timeout", /probe timeout/],
    ["version", /version or revision/], ["sha", /version or revision/], ["mcp", /MCP failed/],
    ["cli", /KTX CLI/], ["cleanup", /teardown failed/],
  ]) {
    it("fails closed and attempts teardown on " + fault, async () => {
      const { run, calls } = fixture(fault);
      await assert.rejects(run, message);
      assert.deepEqual(calls.at(-1).slice(5), ["down", "-v", "--remove-orphans"]);
    });
  }
});
