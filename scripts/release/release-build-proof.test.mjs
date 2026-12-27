import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CI_REQUIRED_GATES,
  PLATFORM,
  RELEASE_CHANNEL_UNKNOWN,
  buildProof,
  buildReceipt,
  validateProof,
  validateReceipt,
  verifyArchiveFile,
  verifyImageIdentity,
  verifyPushed,
  parseGatesDocument,
  validateLocalGates,
  rebindGates,
  verifyBundle
} from "./release-build-proof.mjs";

const PRODUCT_VERSION = "0.45.0";
const GIT_SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const CONFIG_ID = `sha256:${"1".repeat(64)}`;
const DIGEST = `sha256:${"2".repeat(64)}`;
const OTHER_DIGEST = `sha256:${"3".repeat(64)}`;
const REPOSITORY = "ghcr.io/example/project-lucy";
const KTX_VERSION = "0.16.0";

function proofInput(overrides = {}) {
  return {
    productVersion: PRODUCT_VERSION,
    gitSha: GIT_SHA,
    configId: CONFIG_ID,
    digest: DIGEST,
    repository: REPOSITORY,
    ...overrides
  };
}

function inspectDocument(overrides = {}) {
  return {
    Id: CONFIG_ID,
    Os: "linux",
    Architecture: "amd64",
    Config: {
      Labels: { "io.lucy.build.schema": "1" },
      Env: [`LUCY_VERSION=${PRODUCT_VERSION}`]
    },
    RepoDigests: [`${REPOSITORY}@${DIGEST}`],
    ...overrides
  };
}

function buildInfo(overrides = {}) {
  return {
    schemaVersion: 1,
    productVersion: PRODUCT_VERSION,
    releaseChannel: RELEASE_CHANNEL_UNKNOWN,
    gitSha: GIT_SHA,
    gitDirty: false,
    ...overrides
  };
}

function imageFiles(overrides = {}) {
  return {
    "/usr/share/lucy/build/VERSION": `${PRODUCT_VERSION}\n`,
    "/usr/share/lucy/build/BUILD_REVISION": `${GIT_SHA}\n`,
    "/usr/share/lucy/build/BUILD_INFO.json": JSON.stringify(buildInfo()),
    "/app/VERSION": `${PRODUCT_VERSION}\n`,
    "/app/BUILD_REVISION": `${GIT_SHA}\n`,
    ...overrides
  };
}

function fakeDocker({ inspect = inspectDocument(), files = imageFiles(), manifest = null, resolved = DIGEST } = {}) {
  const rawManifest = manifest ?? {
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    config: { digest: CONFIG_ID }
  };
  const calls = [];
  const docker = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "image" && args[1] === "inspect") return JSON.stringify(inspect);
    if (args[0] === "run") return files[args[args.length - 1]];
    if (args[0] === "buildx" && args[1] === "imagetools") {
      if (args.includes("--raw")) return JSON.stringify(rawManifest);
      return `${resolved}\n`;
    }
    if (args[0] === "pull" || args[0] === "load") return "";
    throw new Error(`unexpected docker call: ${args.join(" ")}`);
  };
  docker.calls = calls;
  return docker;
}

test("CI build proof has the exact documented schema and rejects malformed identity", () => {
  const proof = buildProof(proofInput());
  assert.deepEqual(Object.keys(proof), [
    "schemaVersion", "productVersion", "releaseChannel", "gitSha", "gitDirty",
    "platform", "configId", "digest", "repository"
  ]);
  assert.deepEqual(proof, {
    schemaVersion: 1,
    productVersion: PRODUCT_VERSION,
    releaseChannel: "unknown",
    gitSha: GIT_SHA,
    gitDirty: false,
    platform: "linux/amd64",
    configId: CONFIG_ID,
    digest: DIGEST,
    repository: REPOSITORY
  });
  assert.deepEqual(validateProof(proof, { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA, digest: DIGEST }), proof);
  assert.throws(() => buildProof(proofInput({ releaseChannel: "preview" })), /must be unknown/);
  assert.throws(() => buildProof(proofInput({ gitDirty: true })), /gitDirty must be false/);
  assert.throws(() => buildProof(proofInput({ platform: "linux/arm64" })), /platform must be linux\/amd64/);
  assert.throws(() => buildProof(proofInput({ productVersion: "v0.45.0" })), /productVersion is invalid/);
  assert.throws(() => buildProof(proofInput({ gitSha: "short" })), /gitSha is invalid/);
  assert.throws(() => buildProof(proofInput({ configId: "sha256:abc" })), /configId is invalid/);
  assert.throws(() => buildProof(proofInput({ digest: "not-a-digest" })), /digest is invalid/);
  assert.throws(() => buildProof(proofInput({ repository: "ghcr.io/Example/Lucy" })), /repository is invalid/);
  assert.throws(() => buildProof(proofInput({ repository: `${REPOSITORY}@${DIGEST}` })), /repository is invalid/);
  assert.throws(() => validateProof({ ...proof, extra: true }), /exactly these fields/);
  assert.throws(() => validateProof({ ...proof, digest: OTHER_DIGEST }, { digest: DIGEST }), /does not match expected/);
  assert.throws(() => validateProof({ ...proof, releaseChannel: "preview" }), /must be unknown/);
  assert.throws(() => validateProof({ ...proof, gitDirty: true }), /gitDirty must be false/);
  assert.throws(() => validateProof({ ...proof, schemaVersion: 2 }), /schemaVersion must be 1/);
});

test("build receipt binds source, repository, candidate tag and archive digest", () => {
  const receipt = buildReceipt({
    productVersion: PRODUCT_VERSION,
    gitSha: GIT_SHA,
    repository: REPOSITORY,
    candidateTag: `candidate-amd64-${PRODUCT_VERSION}-20261227-${GIT_SHA.slice(0, 7)}`,
    configId: CONFIG_ID,
    archiveFile: "customer-amd64-image.tar",
    archiveSha256: "c".repeat(64),
    archiveBytes: 123,
    platform: PLATFORM,
    releaseChannel: RELEASE_CHANNEL_UNKNOWN
  });
  assert.deepEqual(validateReceipt(receipt), receipt);
  assert.throws(() => buildReceipt({
    productVersion: PRODUCT_VERSION,
    gitSha: GIT_SHA,
    repository: REPOSITORY,
    candidateTag: `candidate-amd64-${PRODUCT_VERSION}-20261227-${OTHER_SHA.slice(0, 7)}`,
    configId: CONFIG_ID,
    archiveFile: "customer-amd64-image.tar",
    archiveSha256: "c".repeat(64),
    archiveBytes: 123
  }), /candidateTag is invalid/);
  assert.throws(() => buildReceipt({
    productVersion: PRODUCT_VERSION,
    gitSha: GIT_SHA,
    repository: REPOSITORY,
    candidateTag: `candidate-amd64-${PRODUCT_VERSION}-20261227-${GIT_SHA.slice(0, 7)}`,
    configId: CONFIG_ID,
    archiveFile: "../escape.tar",
    archiveSha256: "c".repeat(64),
    archiveBytes: 123
  }), /archiveFile/);
  assert.throws(() => validateReceipt({ ...receipt, archive: { ...receipt.archive, sha256: "short" } }), /archiveSha256 is invalid/);
  assert.throws(() => validateReceipt({ ...receipt, gitDirty: true }), /gitDirty must be false/);
  assert.throws(() => validateReceipt(receipt, { repository: "ghcr.io/other/repo" }), /does not match expected/);
});

test("archive verification checks regular file, byte size and sha256 before any write", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-archive-"));
  const archive = path.join(dir, "image.tar");
  const body = Buffer.from("synthetic-image-archive");
  writeFileSync(archive, body);
  const sha256 = "f".repeat(64);
  const real = createHash("sha256").update(body).digest("hex");
  const receipt = buildReceipt({
    productVersion: PRODUCT_VERSION,
    gitSha: GIT_SHA,
    repository: REPOSITORY,
    candidateTag: `candidate-amd64-${PRODUCT_VERSION}-20261227-${GIT_SHA.slice(0, 7)}`,
    configId: CONFIG_ID,
    archiveFile: "image.tar",
    archiveSha256: real,
    archiveBytes: body.length
  });
  assert.deepEqual(verifyArchiveFile(archive, receipt, { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA }), { archiveSha256: real, archiveBytes: body.length });
  assert.throws(() => verifyArchiveFile(archive, { ...receipt, archive: { ...receipt.archive, sha256 } }), /sha256 does not match/);
  assert.throws(() => verifyArchiveFile(archive, { ...receipt, archive: { ...receipt.archive, bytes: body.length + 1 } }), /size/);
  writeFileSync(archive, Buffer.from("X".repeat(body.length)));
  assert.throws(() => verifyArchiveFile(archive, receipt), /sha256 does not match/);
  const link = path.join(dir, "image-link.tar");
  symlinkSync(archive, link);
  assert.throws(() => verifyArchiveFile(link, receipt), /symlink/);
});

test("image identity verifies platform, config ID, schema label, env and unified build files", () => {
  const docker = fakeDocker();
  const result = verifyImageIdentity({
    imageRef: CONFIG_ID,
    expected: {
      productVersion: PRODUCT_VERSION,
      gitSha: GIT_SHA,
      releaseChannel: "unknown",
      platform: "linux/amd64",
      configId: CONFIG_ID
    },
    docker
  });
  assert.deepEqual(result, {
    configId: CONFIG_ID,
    platform: "linux/amd64",
    productVersion: PRODUCT_VERSION,
    releaseChannel: "unknown",
    gitSha: GIT_SHA,
    gitDirty: false,
    schemaLabel: "1"
  });
  assert.ok(docker.calls.includes(`run --rm --network=none --platform linux/amd64 --entrypoint cat ${CONFIG_ID} /usr/share/lucy/build/BUILD_INFO.json`));

  const bad = [
    [inspectDocument({ Architecture: "arm64" }), /platform/],
    [inspectDocument({ Id: OTHER_DIGEST }), /config ID/],
    [inspectDocument({ Config: { Labels: {}, Env: [`LUCY_VERSION=${PRODUCT_VERSION}`] } }), /label io\.lucy\.build\.schema/],
    [inspectDocument({ Config: { Labels: { "io.lucy.build.schema": "2" }, Env: [`LUCY_VERSION=${PRODUCT_VERSION}`] } }), /label io\.lucy\.build\.schema/],
    [inspectDocument({ Config: { Labels: { "io.lucy.build.schema": "1" }, Env: [`LUCY_VERSION=${PRODUCT_VERSION}`, `LUCY_GIT_SHA=${GIT_SHA}`] } }), /LUCY_GIT_SHA/],
    [inspectDocument({ Config: { Labels: { "io.lucy.build.schema": "1" }, Env: ["LUCY_VERSION=0.44.2"] } }), /LUCY_VERSION/]
  ];
  for (const [inspect, pattern] of bad) {
    assert.throws(() => verifyImageIdentity({
      imageRef: CONFIG_ID,
      expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA, configId: CONFIG_ID },
      docker: fakeDocker({ inspect })
    }), pattern);
  }
  const fileCases = [
    [{ "/usr/share/lucy/build/VERSION": "0.44.2\n" }, /build\/VERSION/],
    [{ "/usr/share/lucy/build/BUILD_REVISION": `${GIT_SHA}-dirty\n` }, /BUILD_REVISION/],
    [{ "/usr/share/lucy/build/BUILD_INFO.json": JSON.stringify(buildInfo({ releaseChannel: "preview" })) }, /releaseChannel/],
    [{ "/usr/share/lucy/build/BUILD_INFO.json": JSON.stringify(buildInfo({ gitDirty: true })) }, /gitDirty/],
    [{ "/usr/share/lucy/build/BUILD_INFO.json": JSON.stringify({ ...buildInfo(), extra: 1 }) }, /exactly these fields/],
    [{ "/usr/share/lucy/build/BUILD_INFO.json": JSON.stringify(buildInfo({ schemaVersion: 2 })) }, /schemaVersion must be 1/],
    [{ "/usr/share/lucy/build/BUILD_INFO.json": JSON.stringify(buildInfo({ gitSha: OTHER_SHA })) }, /gitSha/],
    [{ "/usr/share/lucy/build/BUILD_INFO.json": "not-json" }, /not valid JSON/],
    [{ "/app/VERSION": "0.44.2\n" }, /\/app\/VERSION/],
    [{ "/app/BUILD_REVISION": OTHER_SHA }, /\/app\/BUILD_REVISION/]
  ];
  for (const [override, pattern] of fileCases) {
    assert.throws(() => verifyImageIdentity({
      imageRef: CONFIG_ID,
      expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
      docker: fakeDocker({ files: imageFiles(override) })
    }), pattern);
  }
  assert.throws(() => verifyImageIdentity({
    imageRef: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA, releaseChannel: "preview" },
    docker: fakeDocker()
  }), /must be unknown/);
});

test("registry verification resolves manifest digest to config ID, pulls back and re-checks identity", () => {
  const docker = fakeDocker();
  const result = verifyPushed({
    imageRef: `${REPOSITORY}@${DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker
  });
  assert.equal(result.manifestDigest, DIGEST);
  assert.equal(result.configId, CONFIG_ID);
  assert.equal(result.repository, REPOSITORY);
  assert.equal(result.identity.productVersion, PRODUCT_VERSION);
  assert.ok(docker.calls.some((call) => call.startsWith("pull --platform linux/amd64")));

  assert.throws(() => verifyPushed({
    imageRef: `${REPOSITORY}@${DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker: fakeDocker({ manifest: { schemaVersion: 2, config: { digest: OTHER_DIGEST } } })
  }), /config digest/);
  assert.throws(() => verifyPushed({
    imageRef: `${REPOSITORY}@${DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker: fakeDocker({ manifest: { schemaVersion: 2, manifests: [{ digest: OTHER_DIGEST }] } })
  }), /multi-platform index/);
  assert.throws(() => verifyPushed({
    imageRef: `${REPOSITORY}@${DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker: fakeDocker({ resolved: OTHER_DIGEST })
  }), /resolved manifest digest/);
  assert.throws(() => verifyPushed({
    imageRef: `${REPOSITORY}@${DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker: fakeDocker({ inspect: inspectDocument({ Id: OTHER_DIGEST }) })
  }), /config ID/);
  assert.throws(() => verifyPushed({
    imageRef: `${REPOSITORY}@${DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker: fakeDocker({ inspect: inspectDocument({ RepoDigests: [`${REPOSITORY}@${OTHER_DIGEST}`] }) })
  }), /RepoDigests/);
  assert.throws(() => verifyPushed({
    imageRef: `${REPOSITORY}@${OTHER_DIGEST}`,
    repository: REPOSITORY,
    digest: DIGEST,
    configId: CONFIG_ID,
    expected: { productVersion: PRODUCT_VERSION, gitSha: GIT_SHA },
    docker: fakeDocker()
  }), /imageRef/);
});

function gatesDocument(configId = CONFIG_ID, overrides = {}) {
  return {
    contract: "lucy-existing-gates-v1",
    gates: CI_REQUIRED_GATES.map((name) => ({
      name,
      status: "passed",
      imageDigest: configId,
      exitCode: 0,
      ...(overrides[name] ?? {})
    }))
  };
}

test("local gates must all pass and be bound to the built config ID before rebinding to the digest", () => {
  const doc = gatesDocument();
  assert.equal(parseGatesDocument(doc), doc);
  assert.equal(validateLocalGates(doc, { configId: CONFIG_ID }), doc);
  const rebound = rebindGates(doc, { configId: CONFIG_ID, digest: DIGEST });
  assert.ok(rebound.gates.every((gate) => gate.imageDigest === DIGEST && gate.configDigest === CONFIG_ID && gate.boundBy === "manifest-config-id"));
  assert.ok(doc.gates.every((gate) => gate.imageDigest === CONFIG_ID && gate.configDigest === undefined), "input gate document must not be mutated");
  assert.throws(() => validateLocalGates(gatesDocument(DIGEST), { configId: CONFIG_ID }), /bound to/);
  assert.throws(() => validateLocalGates(gatesDocument(CONFIG_ID, { "g2-elf-arch": { status: "failed" } }), { configId: CONFIG_ID }), /is not passed/);
  assert.throws(() => validateLocalGates({ contract: "lucy-existing-gates-v1", gates: doc.gates.filter((gate) => gate.name !== "g8-k8s-contract") }, { configId: CONFIG_ID }), /g8-k8s-contract/);
  assert.throws(() => parseGatesDocument({ contract: "other", gates: [] }), /lucy-existing-gates-v1/);
});

function bundleDir(overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-bundle-"));
  mkdirSync(path.join(dir, "results"), { recursive: true });
  const proof = buildProof(proofInput());
  const identity = {
    gitSha: GIT_SHA,
    treeDigest: `sha256:${"d".repeat(64)}`,
    imageDigest: DIGEST,
    platform: "linux/amd64",
    ktxVersion: KTX_VERSION,
    chartVersion: "0.2.11"
  };
  const identityText = [
    `git_sha=${GIT_SHA}`,
    `image=${REPOSITORY}:candidate-amd64-${PRODUCT_VERSION}-20261227-${GIT_SHA.slice(0, 7)}`,
    `manifest_digest=${DIGEST}`,
    `lucy_version=${PRODUCT_VERSION}`,
    `ktx_version=${KTX_VERSION}`,
    "platforms=linux/amd64",
    "build_host=native-amd64-gha",
    `repository=${REPOSITORY}`,
    `config_id=${CONFIG_ID}`,
    ""
  ].join("\n");
  const files = {
    "results/lucy-build-proof.json": JSON.stringify(proof),
    "candidate-identity.json": JSON.stringify(identity),
    "image-identity.txt": identityText,
    "image-config-id.txt": `${CONFIG_ID}\n`,
    "results/existing-gates.json": JSON.stringify(gatesDocument(DIGEST)),
    ...overrides
  };
  for (const [rel, content] of Object.entries(files)) {
    if (content === undefined) continue;
    writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

const BUNDLE_EXPECTED = {
  productVersion: PRODUCT_VERSION,
  gitSha: GIT_SHA,
  digest: DIGEST,
  configId: CONFIG_ID,
  repository: REPOSITORY,
  ktxVersion: KTX_VERSION,
  releaseChannel: "unknown",
  platform: "linux/amd64"
};

test("candidate bundle verification binds proof, identity, config ID and gates to one digest", () => {
  const dir = bundleDir();
  assert.deepEqual(verifyBundle({ dir, expected: BUNDLE_EXPECTED }), {
    ok: true,
    productVersion: PRODUCT_VERSION,
    gitSha: GIT_SHA,
    digest: DIGEST,
    configId: CONFIG_ID,
    repository: REPOSITORY
  });
  const mutations = [
    [{ "results/lucy-build-proof.json": JSON.stringify(buildProof(proofInput({ digest: OTHER_DIGEST }))) }, /does not match expected/],
    [{ "candidate-identity.json": JSON.stringify({ gitSha: OTHER_SHA, imageDigest: DIGEST, platform: "linux/amd64", ktxVersion: KTX_VERSION }) }, /candidate-identity\.json gitSha/],
    [{ "candidate-identity.json": JSON.stringify({ gitSha: GIT_SHA, imageDigest: OTHER_DIGEST, platform: "linux/amd64", ktxVersion: KTX_VERSION }) }, /imageDigest/],
    [{ "candidate-identity.json": JSON.stringify({ gitSha: GIT_SHA, imageDigest: DIGEST, platform: "linux/arm64", ktxVersion: KTX_VERSION }) }, /platform/],
    [{ "candidate-identity.json": JSON.stringify({ gitSha: GIT_SHA, imageDigest: DIGEST, platform: "linux/amd64", ktxVersion: "9.9.9" }) }, /ktxVersion/],
    [{ "image-identity.txt": `git_sha=${OTHER_SHA}\nmanifest_digest=${DIGEST}\nlucy_version=${PRODUCT_VERSION}\nplatforms=linux/amd64\nbuild_host=native-amd64-gha\nrepository=${REPOSITORY}\nconfig_id=${CONFIG_ID}\n` }, /git_sha/],
    [{ "image-identity.txt": `git_sha=${GIT_SHA}\nmanifest_digest=${OTHER_DIGEST}\nlucy_version=${PRODUCT_VERSION}\nplatforms=linux/amd64\nbuild_host=native-amd64-gha\nrepository=${REPOSITORY}\nconfig_id=${CONFIG_ID}\n` }, /manifest_digest/],
    [{ "image-identity.txt": `git_sha=${GIT_SHA}\nmanifest_digest=${DIGEST}\nlucy_version=${PRODUCT_VERSION}\nplatforms=linux/amd64\nbuild_host=local\nrepository=${REPOSITORY}\nconfig_id=${CONFIG_ID}\n` }, /build_host/],
    [{ "image-identity.txt": `git_sha=${GIT_SHA}\nmanifest_digest=${DIGEST}\nlucy_version=${PRODUCT_VERSION}\nplatforms=linux/amd64\nbuild_host=native-amd64-gha\nrepository=ghcr.io/other/repo\nconfig_id=${CONFIG_ID}\n` }, /repository/],
    [{ "image-identity.txt": `git_sha=${GIT_SHA}\nmanifest_digest=${DIGEST}\nlucy_version=${PRODUCT_VERSION}\nplatforms=linux/amd64\nbuild_host=native-amd64-gha\nrepository=${REPOSITORY}\nconfig_id=${OTHER_DIGEST}\n` }, /config_id/],
    [{ "image-config-id.txt": `${OTHER_DIGEST}\n` }, /image-config-id/],
    [{ "results/existing-gates.json": undefined }, /is missing/],
    [{ "results/existing-gates.json": JSON.stringify(gatesDocument(DIGEST, { "g4b-python-runtime": { status: "failed" } })) }, /g4b-python-runtime/],
    [{ "results/existing-gates.json": JSON.stringify(gatesDocument(OTHER_DIGEST)) }, /existing-gates|g1|bound|pass/]
  ];
  for (const [override, pattern] of mutations) {
    const mutated = bundleDir(override);
    assert.throws(() => verifyBundle({ dir: mutated, expected: BUNDLE_EXPECTED }), pattern);
  }
});
