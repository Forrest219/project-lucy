#!/usr/bin/env node
// Controlled CI build receipt / proof and release archive verification (REQ-030-072, Spec §4, PV-10).
//
// A read-only build job builds the candidate image, runs the local gates, saves the image archive
// and writes a build receipt. The write job refuses to log in or push until it has:
//   1. verified the receipt and archive digest/bytes,
//   2. restored the archive and matched the image config ID, platform, label and build identity,
//   3. verified every recorded local gate passed and was bound to the local config ID.
// Only after push does it verify the registry manifest -> config ID relation, pull the digest
// back, re-check identity and write the final CI build proof consumed by CI import/reuse:
//
//   release/results/lucy-build-proof.json
//   {
//     "schemaVersion": 1,
//     "productVersion": "X.Y.Z",
//     "releaseChannel": "unknown",
//     "gitSha": "<40 lowercase hex>",
//     "gitDirty": false,
//     "platform": "linux/amd64",
//     "configId": "sha256:...",
//     "digest": "sha256:...",
//     "repository": "ghcr.io/owner/project-lucy"
//   }
//
// The image identity contract verified here is the unified build directory:
//   /usr/share/lucy/build/{VERSION,BUILD_REVISION,BUILD_INFO.json}
// where BUILD_INFO.json contains exactly schemaVersion=1, productVersion, releaseChannel,
// gitSha and gitDirty (boolean), the image carries label io.lucy.build.schema=1, and the
// compatibility copies /app/VERSION and /app/BUILD_REVISION match. A controlled build writes
// releaseChannel=unknown; an ordinary preview build must never pass this verification.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const PROOF_SCHEMA_VERSION = 1;
export const PROOF_PATH = "release/results/lucy-build-proof.json";
export const PLATFORM = "linux/amd64";
export const RELEASE_CHANNEL_UNKNOWN = "unknown";
export const RELEASE_CHANNEL_PREVIEW = "preview";
export const BUILD_SCHEMA_LABEL = "io.lucy.build.schema";
export const BUILD_SCHEMA_LABEL_VALUE = "1";
export const BUILD_FILES = Object.freeze({
  version: "/usr/share/lucy/build/VERSION",
  revision: "/usr/share/lucy/build/BUILD_REVISION",
  info: "/usr/share/lucy/build/BUILD_INFO.json",
  compatVersion: "/app/VERSION",
  compatRevision: "/app/BUILD_REVISION"
});
export const CI_REQUIRED_GATES = Object.freeze([
  "g1-metadata-arch",
  "g2-elf-arch",
  "g3-runtime-smoke",
  "g4-ktx-version",
  "g4b-python-runtime",
  "lucy-version-baked",
  "lucy-build-revision",
  "lucy-build-revision-not-env",
  "lucy-build-identity",
  "g8-k8s-contract"
]);
export const PROOF_FIELDS = Object.freeze([
  "schemaVersion",
  "productVersion",
  "releaseChannel",
  "gitSha",
  "gitDirty",
  "platform",
  "configId",
  "digest",
  "repository"
]);
const RECEIPT_FIELDS = Object.freeze([
  "schemaVersion",
  "kind",
  "productVersion",
  "releaseChannel",
  "gitSha",
  "gitDirty",
  "platform",
  "repository",
  "candidateTag",
  "configId",
  "archive"
]);
const PROJECT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA40_RE = /^[0-9a-f]{40}$/;
const SHA64_RE = /^[0-9a-f]{64}$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const REPOSITORY_RE = /^[a-z0-9][a-z0-9.-]*(?::[0-9]+)?\/[a-z0-9._/-]+$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, keys, label) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${label} must have exactly these fields: ${expected.join(", ")}`);
  }
}

function assertString(value, label, pattern) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new Error(`${label} is invalid: ${JSON.stringify(value)}`);
  }
  return value;
}

function assertProductVersion(value, label = "productVersion") {
  return assertString(value, label, PROJECT_VERSION_RE);
}

function assertSha40(value, label = "gitSha") {
  return assertString(value, label, SHA40_RE);
}

function assertDigest(value, label) {
  return assertString(value, label, DIGEST_RE);
}

function assertRepository(value, label = "repository") {
  assertString(value, label, REPOSITORY_RE);
  if (value.includes("@") || value.trim() !== value) throw new Error(`${label} is invalid: ${JSON.stringify(value)}`);
  return value;
}

function assertPlatform(value, label = "platform") {
  if (value !== PLATFORM) throw new Error(`${label} must be ${PLATFORM}; got ${JSON.stringify(value)}`);
  return value;
}

function assertControlledChannel(value, label = "releaseChannel") {
  if (value !== RELEASE_CHANNEL_UNKNOWN) {
    throw new Error(`${label} must be ${RELEASE_CHANNEL_UNKNOWN} for a controlled CI build proof; got ${JSON.stringify(value)}`);
  }
  return value;
}

export function buildProof(input) {
  const {
    productVersion,
    gitSha,
    configId,
    digest,
    repository,
    platform = PLATFORM,
    releaseChannel = RELEASE_CHANNEL_UNKNOWN,
    gitDirty = false
  } = input ?? {};
  const proof = {
    schemaVersion: PROOF_SCHEMA_VERSION,
    productVersion: assertProductVersion(productVersion),
    releaseChannel: assertControlledChannel(releaseChannel),
    gitSha: assertSha40(gitSha),
    gitDirty,
    platform: assertPlatform(platform),
    configId: assertDigest(configId, "configId"),
    digest: assertDigest(digest, "digest"),
    repository: assertRepository(repository)
  };
  if (gitDirty !== false) throw new Error("gitDirty must be false for a controlled CI build proof");
  return proof;
}

export function validateProof(doc, expected = {}) {
  if (!isPlainObject(doc)) throw new Error("build proof must be an object");
  exactKeys(doc, PROOF_FIELDS, "build proof");
  if (doc.schemaVersion !== PROOF_SCHEMA_VERSION) throw new Error("build proof schemaVersion must be 1");
  assertProductVersion(doc.productVersion);
  assertControlledChannel(doc.releaseChannel);
  assertSha40(doc.gitSha);
  if (doc.gitDirty !== false) throw new Error("build proof gitDirty must be false");
  assertPlatform(doc.platform);
  assertDigest(doc.configId, "configId");
  assertDigest(doc.digest, "digest");
  assertRepository(doc.repository);
  for (const key of PROOF_FIELDS) {
    if (key === "gitDirty") continue;
    if (expected[key] !== undefined && doc[key] !== expected[key]) {
      throw new Error(`build proof ${key}=${JSON.stringify(doc[key])} does not match expected ${JSON.stringify(expected[key])}`);
    }
  }
  return doc;
}

export function buildReceipt(input) {
  const {
    productVersion,
    gitSha,
    repository,
    candidateTag,
    configId,
    archiveFile,
    archiveSha256,
    archiveBytes,
    platform = PLATFORM,
    releaseChannel = RELEASE_CHANNEL_UNKNOWN,
    gitDirty = false
  } = input ?? {};
  const version = assertProductVersion(productVersion);
  const sha = assertSha40(gitSha);
  const repo = assertRepository(repository);
  const tag = assertString(candidateTag, "candidateTag", new RegExp(`^candidate-amd64-${version.replace(/\./g, "\\.")}-\\d{8}-${sha.slice(0, 7)}$`));
  if (typeof archiveFile !== "string" || archiveFile.trim() === "" || path.isAbsolute(archiveFile) || archiveFile.includes("..")) {
    throw new Error("archiveFile must be a relative path without parent traversal");
  }
  assertString(archiveSha256, "archiveSha256", SHA64_RE);
  if (!Number.isInteger(archiveBytes) || archiveBytes <= 0) throw new Error("archiveBytes must be a positive integer");
  if (gitDirty !== false) throw new Error("gitDirty must be false for a controlled CI build receipt");
  return {
    schemaVersion: 1,
    kind: "lucy-ci-build-receipt",
    productVersion: version,
    releaseChannel: assertControlledChannel(releaseChannel),
    gitSha: sha,
    gitDirty: false,
    platform: assertPlatform(platform),
    repository: repo,
    candidateTag: tag,
    configId: assertDigest(configId, "configId"),
    archive: { file: archiveFile, sha256: archiveSha256, bytes: archiveBytes }
  };
}

export function validateReceipt(doc, expected = {}) {
  if (!isPlainObject(doc)) throw new Error("build receipt must be an object");
  exactKeys(doc, RECEIPT_FIELDS, "build receipt");
  if (doc.schemaVersion !== 1) throw new Error("build receipt schemaVersion must be 1");
  if (doc.kind !== "lucy-ci-build-receipt") throw new Error("build receipt kind must be lucy-ci-build-receipt");
  buildReceipt({
    productVersion: doc.productVersion,
    gitSha: doc.gitSha,
    repository: doc.repository,
    candidateTag: doc.candidateTag,
    configId: doc.configId,
    archiveFile: doc.archive?.file,
    archiveSha256: doc.archive?.sha256,
    archiveBytes: doc.archive?.bytes,
    platform: doc.platform,
    releaseChannel: doc.releaseChannel,
    gitDirty: doc.gitDirty
  });
  if (!isPlainObject(doc.archive)) throw new Error("build receipt archive must be an object");
  exactKeys(doc.archive, ["file", "sha256", "bytes"], "build receipt archive");
  for (const key of ["productVersion", "gitSha", "repository", "candidateTag", "configId", "releaseChannel", "platform"]) {
    if (expected[key] !== undefined && doc[key] !== expected[key]) {
      throw new Error(`build receipt ${key}=${JSON.stringify(doc[key])} does not match expected ${JSON.stringify(expected[key])}`);
    }
  }
  if (expected.archiveSha256 !== undefined && doc.archive.sha256 !== expected.archiveSha256) {
    throw new Error("build receipt archive sha256 does not match expected");
  }
  return doc;
}

function readRegularFile(file, label) {
  const abs = path.resolve(file);
  let stats;
  try {
    stats = lstatSync(abs);
  } catch {
    throw new Error(`${label} is missing: ${file}`);
  }
  if (stats.isSymbolicLink()) throw new Error(`${label} must not be a symlink: ${file}`);
  if (!stats.isFile()) throw new Error(`${label} must be a regular file: ${file}`);
  return readFileSync(abs, "utf8");
}

function sha256File(file) {
  const fd = openSync(file, "r");
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let bytes = 0;
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      bytes += read;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return { sha256: hash.digest("hex"), bytes };
}

export function verifyArchiveFile(archivePath, receipt, expected = {}) {
  validateReceipt(receipt, expected);
  const stats = lstatSync(path.resolve(archivePath));
  if (stats.isSymbolicLink()) throw new Error("image archive must not be a symlink");
  if (!stats.isFile()) throw new Error("image archive must be a regular file");
  if (stats.size !== receipt.archive.bytes) {
    throw new Error(`image archive size ${stats.size} does not match receipt ${receipt.archive.bytes}`);
  }
  const digest = sha256File(archivePath);
  if (digest.sha256 !== receipt.archive.sha256) {
    throw new Error("image archive sha256 does not match the build receipt");
  }
  return { archiveSha256: digest.sha256, archiveBytes: digest.bytes };
}

function defaultDocker() {
  return (args) => execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024
  });
}

function readContainerFile(docker, imageRef, containerPath) {
  return docker([
    "run", "--rm", "--network=none", "--platform", PLATFORM, "--entrypoint", "cat", imageRef, containerPath
  ]);
}

function parseBuildInfo(text) {
  let info;
  try {
    info = JSON.parse(text.trim());
  } catch (error) {
    throw new Error(`BUILD_INFO.json is not valid JSON: ${error.message}`);
  }
  if (!isPlainObject(info)) throw new Error("BUILD_INFO.json must be an object");
  exactKeys(info, ["schemaVersion", "productVersion", "releaseChannel", "gitSha", "gitDirty"], "BUILD_INFO.json");
  if (info.schemaVersion !== 1) throw new Error("BUILD_INFO.json schemaVersion must be 1");
  if (typeof info.gitDirty !== "boolean") throw new Error("BUILD_INFO.json gitDirty must be a boolean");
  return info;
}

export function verifyImageIdentity({ imageRef, expected, docker = defaultDocker() }) {
  if (typeof imageRef !== "string" || imageRef.trim() === "") throw new Error("imageRef is required");
  const {
    productVersion,
    gitSha,
    releaseChannel = RELEASE_CHANNEL_UNKNOWN,
    platform = PLATFORM,
    configId
  } = expected ?? {};
  assertProductVersion(productVersion);
  assertSha40(gitSha);
  assertControlledChannel(releaseChannel);
  assertPlatform(platform);
  if (configId !== undefined) assertDigest(configId, "configId");

  const inspectRaw = docker(["image", "inspect", imageRef, "--format", "{{json .}}"]);
  let info;
  try {
    info = JSON.parse(inspectRaw);
  } catch (error) {
    throw new Error(`could not parse docker image inspect output: ${error.message}`);
  }
  if (!isPlainObject(info)) throw new Error("docker image inspect did not return an object");
  if (info.Os !== "linux" || info.Architecture !== "amd64" || `${info.Os}/${info.Architecture}` !== PLATFORM) {
    throw new Error(`image platform must be ${PLATFORM}; got ${info.Os}/${info.Architecture}`);
  }
  assertDigest(info.Id, "image config Id");
  if (configId !== undefined && info.Id !== configId) {
    throw new Error(`image config ID ${info.Id} does not match expected ${configId}`);
  }
  const labels = info.Config?.Labels ?? {};
  if (labels[BUILD_SCHEMA_LABEL] !== BUILD_SCHEMA_LABEL_VALUE) {
    throw new Error(`image label ${BUILD_SCHEMA_LABEL} must be ${BUILD_SCHEMA_LABEL_VALUE}; got ${JSON.stringify(labels[BUILD_SCHEMA_LABEL])}`);
  }
  const env = Array.isArray(info.Config?.Env) ? info.Config.Env : [];
  if (env.some((entry) => typeof entry === "string" && entry.startsWith("LUCY_GIT_SHA="))) {
    throw new Error("LUCY_GIT_SHA must not be baked into the image environment");
  }
  const versionEnv = env.find((entry) => typeof entry === "string" && entry.startsWith("LUCY_VERSION="));
  if (versionEnv !== `LUCY_VERSION=${productVersion}`) {
    throw new Error(`image environment LUCY_VERSION must equal ${productVersion}; got ${JSON.stringify(versionEnv ?? null)}`);
  }

  const buildVersion = readContainerFile(docker, imageRef, BUILD_FILES.version).trim();
  if (buildVersion !== productVersion) {
    throw new Error(`${BUILD_FILES.version}=${JSON.stringify(buildVersion)} does not match ${productVersion}`);
  }
  const buildRevision = readContainerFile(docker, imageRef, BUILD_FILES.revision).trim();
  if (buildRevision !== gitSha) {
    throw new Error(`${BUILD_FILES.revision}=${JSON.stringify(buildRevision)} must be the clean commit ${gitSha}`);
  }
  const buildInfo = parseBuildInfo(readContainerFile(docker, imageRef, BUILD_FILES.info));
  if (buildInfo.productVersion !== productVersion) {
    throw new Error("BUILD_INFO.json productVersion does not match the expected product version");
  }
  if (buildInfo.releaseChannel !== releaseChannel) {
    throw new Error(`BUILD_INFO.json releaseChannel=${JSON.stringify(buildInfo.releaseChannel)} must be ${releaseChannel}`);
  }
  if (buildInfo.gitSha !== gitSha) {
    throw new Error("BUILD_INFO.json gitSha does not match the expected clean commit");
  }
  if (buildInfo.gitDirty !== false) {
    throw new Error("BUILD_INFO.json gitDirty must be false for a controlled build");
  }
  const compatVersion = readContainerFile(docker, imageRef, BUILD_FILES.compatVersion).trim();
  if (compatVersion !== productVersion) {
    throw new Error(`${BUILD_FILES.compatVersion}=${JSON.stringify(compatVersion)} does not match ${productVersion}`);
  }
  const compatRevision = readContainerFile(docker, imageRef, BUILD_FILES.compatRevision).trim();
  if (compatRevision !== gitSha) {
    throw new Error(`${BUILD_FILES.compatRevision}=${JSON.stringify(compatRevision)} does not match ${gitSha}`);
  }
  return {
    configId: info.Id,
    platform: PLATFORM,
    productVersion,
    releaseChannel,
    gitSha,
    gitDirty: false,
    schemaLabel: BUILD_SCHEMA_LABEL_VALUE
  };
}

export function parseGatesDocument(doc) {
  if (!isPlainObject(doc) || doc.contract !== "lucy-existing-gates-v1" || !Array.isArray(doc.gates)) {
    throw new Error("existing-gates.json must be a lucy-existing-gates-v1 document");
  }
  return doc;
}

export function validateLocalGates(doc, { configId, requiredGates = CI_REQUIRED_GATES }) {
  parseGatesDocument(doc);
  assertDigest(configId, "configId");
  const byName = new Map();
  for (const gate of doc.gates) {
    if (!isPlainObject(gate) || typeof gate.name !== "string" || gate.name.trim() === "") {
      throw new Error("existing-gates.json contains a gate without a name");
    }
    if (gate.status !== "passed") throw new Error(`local gate ${gate.name} is not passed (status=${JSON.stringify(gate.status)})`);
    if (gate.imageDigest !== configId) {
      throw new Error(`local gate ${gate.name} is bound to ${gate.imageDigest}, not the built config ID ${configId}`);
    }
    byName.set(gate.name, gate);
  }
  for (const name of requiredGates) {
    if (!byName.has(name)) throw new Error(`local gate ${name} is missing from existing-gates.json`);
  }
  return doc;
}

export function rebindGates(doc, { configId, digest }) {
  parseGatesDocument(doc);
  validateLocalGates(doc, { configId });
  assertDigest(digest, "digest");
  return {
    ...doc,
    gates: doc.gates.map((gate) => ({
      ...gate,
      configDigest: configId,
      imageDigest: digest,
      boundBy: "manifest-config-id"
    }))
  };
}

export function verifyPushed({
  imageRef,
  repository,
  digest,
  configId,
  expected,
  docker = defaultDocker()
}) {
  assertRepository(repository);
  assertDigest(digest, "digest");
  assertDigest(configId, "configId");
  if (imageRef !== `${repository}@${digest}`) {
    throw new Error(`imageRef ${JSON.stringify(imageRef)} must equal ${repository}@${digest}`);
  }
  const raw = docker(["buildx", "imagetools", "inspect", "--raw", imageRef]);
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    throw new Error(`could not parse remote manifest: ${error.message}`);
  }
  if (!isPlainObject(manifest)) throw new Error("remote manifest must be an object");
  if (Array.isArray(manifest.manifests)) {
    throw new Error("remote image must be a single-platform manifest, not a multi-platform index");
  }
  if (manifest.schemaVersion !== 2) throw new Error("remote manifest schemaVersion must be 2");
  const remoteConfig = manifest.config?.digest;
  if (remoteConfig !== configId) {
    throw new Error(`remote manifest config digest ${JSON.stringify(remoteConfig ?? null)} does not match local config ID ${configId}`);
  }
  const resolved = docker(["buildx", "imagetools", "inspect", imageRef, "--format", "{{.Manifest.Digest}}"]).trim();
  if (resolved !== digest) {
    throw new Error(`resolved manifest digest ${resolved} does not match expected ${digest}`);
  }
  docker(["pull", "--platform", PLATFORM, imageRef]);
  const inspectRaw = docker(["image", "inspect", imageRef, "--format", "{{json .}}"]);
  let info;
  try {
    info = JSON.parse(inspectRaw);
  } catch (error) {
    throw new Error(`could not parse pulled image inspect output: ${error.message}`);
  }
  if (info.Id !== configId) throw new Error(`pulled image config ID ${info.Id} does not match ${configId}`);
  if (`${info.Os}/${info.Architecture}` !== PLATFORM) {
    throw new Error(`pulled image platform must be ${PLATFORM}; got ${info.Os}/${info.Architecture}`);
  }
  const repoDigests = Array.isArray(info.RepoDigests) ? info.RepoDigests : [];
  if (!repoDigests.some((entry) => typeof entry === "string" && entry.endsWith(`@${digest}`))) {
    throw new Error(`pulled image RepoDigests do not include @${digest}`);
  }
  const identity = verifyImageIdentity({
    imageRef,
    expected: { ...expected, configId },
    docker
  });
  return { manifestDigest: digest, configId, repository, identity };
}

function parseKeyValueFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const index = line.indexOf("=");
    if (index === -1) throw new Error(`invalid identity line: ${JSON.stringify(line)}`);
    values[line.slice(0, index)] = line.slice(index + 1);
  }
  return values;
}

export function verifyBundle({ dir, expected }) {
  const {
    productVersion,
    gitSha,
    digest,
    configId,
    repository,
    ktxVersion,
    releaseChannel = RELEASE_CHANNEL_UNKNOWN,
    platform = PLATFORM
  } = expected ?? {};
  assertProductVersion(productVersion);
  assertSha40(gitSha);
  assertDigest(digest, "digest");
  assertDigest(configId, "configId");
  assertRepository(repository);
  assertControlledChannel(releaseChannel);
  assertPlatform(platform);

  const proof = JSON.parse(readRegularFile(path.join(dir, "results/lucy-build-proof.json"), "build proof"));
  validateProof(proof, { productVersion, gitSha, digest, configId, repository, releaseChannel, platform, gitDirty: false });

  const identity = JSON.parse(readRegularFile(path.join(dir, "candidate-identity.json"), "candidate identity"));
  if (identity.gitSha !== gitSha) throw new Error("candidate-identity.json gitSha does not match the approved commit");
  if (identity.imageDigest !== digest) throw new Error("candidate-identity.json imageDigest does not match the proof digest");
  if (identity.platform !== platform) throw new Error(`candidate-identity.json platform must be ${platform}`);
  if (ktxVersion !== undefined && identity.ktxVersion !== ktxVersion) {
    throw new Error("candidate-identity.json ktxVersion does not match");
  }

  const identityText = parseKeyValueFile(readRegularFile(path.join(dir, "image-identity.txt"), "image identity"));
  if (identityText.git_sha !== gitSha) throw new Error("image-identity.txt git_sha does not match");
  if (identityText.manifest_digest !== digest) throw new Error("image-identity.txt manifest_digest does not match");
  if (identityText.lucy_version !== productVersion) throw new Error("image-identity.txt lucy_version does not match");
  if (identityText.platforms !== platform) throw new Error("image-identity.txt platforms must be linux/amd64");
  if (identityText.build_host !== "native-amd64-gha") throw new Error("image-identity.txt build_host must be native-amd64-gha");
  if (identityText.repository !== repository) throw new Error("image-identity.txt repository does not match");
  if (identityText.config_id !== configId) throw new Error("image-identity.txt config_id does not match");

  const configIdText = readRegularFile(path.join(dir, "image-config-id.txt"), "image config ID").trim();
  if (configIdText !== configId) throw new Error("image-config-id.txt does not match the build proof configId");

  const gates = JSON.parse(readRegularFile(path.join(dir, "results/existing-gates.json"), "existing gates"));
  parseGatesDocument(gates);
  const byName = new Map(gates.gates.map((gate) => [gate.name, gate]));
  for (const name of CI_REQUIRED_GATES) {
    const gate = byName.get(name);
    if (!gate || gate.status !== "passed" || gate.imageDigest !== digest) {
      throw new Error(`CI gate ${name} is missing or not a pass bound to digest ${digest}`);
    }
  }
  return { ok: true, productVersion, gitSha, digest, configId, repository };
}

function parseArgs(argv, specification) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new Error(`unexpected argument ${JSON.stringify(token)}`);
    const key = token.slice(2);
    if (!specification.includes(key)) throw new Error(`unknown option --${key}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} requires a value`);
    result[key] = value;
    index++;
  }
  return result;
}

function requireFlags(args, names) {
  for (const name of names) {
    if (!args[name]) throw new Error(`--${name} is required`);
  }
}

function writeJson(file, doc) {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "write") {
    const args = parseArgs(rest, [
      "out", "product-version", "git-sha", "config-id", "digest", "repository",
      "release-channel", "platform"
    ]);
    requireFlags(args, ["out", "product-version", "git-sha", "config-id", "digest", "repository"]);
    const proof = buildProof({
      productVersion: args["product-version"],
      gitSha: args["git-sha"],
      configId: args["config-id"],
      digest: args.digest,
      repository: args.repository,
      releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
      platform: args.platform ?? PLATFORM
    });
    writeJson(args.out, proof);
    process.stdout.write(`${JSON.stringify(proof)}\n`);
    return 0;
  }
  if (command === "verify") {
    const args = parseArgs(rest, [
      "file", "product-version", "git-sha", "config-id", "digest", "repository",
      "release-channel", "platform"
    ]);
    requireFlags(args, ["file", "product-version", "git-sha", "config-id", "digest", "repository"]);
    const proof = JSON.parse(readRegularFile(args.file, "build proof"));
    validateProof(proof, {
      productVersion: args["product-version"],
      gitSha: args["git-sha"],
      configId: args["config-id"],
      digest: args.digest,
      repository: args.repository,
      releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
      platform: args.platform ?? PLATFORM,
      gitDirty: false
    });
    process.stdout.write(`${JSON.stringify({ ok: true, ...proof })}\n`);
    return 0;
  }
  if (command === "write-receipt") {
    const args = parseArgs(rest, [
      "out", "product-version", "git-sha", "repository", "candidate-tag", "config-id",
      "archive", "archive-sha256", "archive-bytes", "release-channel", "platform"
    ]);
    requireFlags(args, [
      "out", "product-version", "git-sha", "repository", "candidate-tag", "config-id",
      "archive", "archive-sha256", "archive-bytes"
    ]);
    const receipt = buildReceipt({
      productVersion: args["product-version"],
      gitSha: args["git-sha"],
      repository: args.repository,
      candidateTag: args["candidate-tag"],
      configId: args["config-id"],
      archiveFile: args.archive,
      archiveSha256: args["archive-sha256"],
      archiveBytes: Number(args["archive-bytes"]),
      releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
      platform: args.platform ?? PLATFORM
    });
    writeJson(args.out, receipt);
    process.stdout.write(`${JSON.stringify(receipt)}\n`);
    return 0;
  }
  if (command === "verify-archive") {
    const args = parseArgs(rest, [
      "archive", "receipt", "product-version", "git-sha", "repository", "config-id",
      "release-channel", "platform", "gates", "out"
    ]);
    requireFlags(args, ["archive", "receipt", "product-version", "git-sha", "repository"]);
    const expected = {
      productVersion: args["product-version"],
      gitSha: args["git-sha"],
      repository: args.repository,
      releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
      platform: args.platform ?? PLATFORM,
      gitDirty: false,
      ...(args["config-id"] ? { configId: args["config-id"] } : {})
    };
    const receipt = JSON.parse(readRegularFile(args.receipt, "build receipt"));
    const archive = verifyArchiveFile(args.archive, receipt, expected);
    if (args.gates) {
      validateLocalGates(JSON.parse(readRegularFile(args.gates, "existing gates")), { configId: receipt.configId });
    }
    const docker = defaultDocker();
    docker(["load", "--input", args.archive]);
    const identity = verifyImageIdentity({
      imageRef: receipt.configId,
      expected: {
        productVersion: receipt.productVersion,
        gitSha: receipt.gitSha,
        releaseChannel: receipt.releaseChannel,
        platform: receipt.platform,
        configId: receipt.configId
      },
      docker
    });
    const summary = {
      ok: true,
      archiveSha256: archive.archiveSha256,
      archiveBytes: archive.archiveBytes,
      configId: receipt.configId,
      candidateTag: receipt.candidateTag,
      identity
    };
    if (args.out) writeJson(args.out, summary);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    return 0;
  }
  if (command === "verify-image") {
    const args = parseArgs(rest, [
      "image-ref", "product-version", "git-sha", "release-channel", "platform", "config-id"
    ]);
    requireFlags(args, ["image-ref", "product-version", "git-sha"]);
    const identity = verifyImageIdentity({
      imageRef: args["image-ref"],
      expected: {
        productVersion: args["product-version"],
        gitSha: args["git-sha"],
        releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
        platform: args.platform ?? PLATFORM,
        ...(args["config-id"] ? { configId: args["config-id"] } : {})
      }
    });
    process.stdout.write(`${JSON.stringify(identity)}\n`);
    return 0;
  }
  if (command === "verify-pushed") {
    const args = parseArgs(rest, [
      "image-ref", "repository", "digest", "config-id", "product-version", "git-sha",
      "release-channel", "platform"
    ]);
    requireFlags(args, [
      "image-ref", "repository", "digest", "config-id", "product-version", "git-sha"
    ]);
    const result = verifyPushed({
      imageRef: args["image-ref"],
      repository: args.repository,
      digest: args.digest,
      configId: args["config-id"],
      expected: {
        productVersion: args["product-version"],
        gitSha: args["git-sha"],
        releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
        platform: args.platform ?? PLATFORM
      }
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }
  if (command === "rebind-gates") {
    const args = parseArgs(rest, ["in", "out", "config-id", "digest"]);
    requireFlags(args, ["in", "out", "config-id", "digest"]);
    const doc = JSON.parse(readRegularFile(args.in, "existing gates"));
    const rebound = rebindGates(doc, { configId: args["config-id"], digest: args.digest });
    writeJson(args.out, rebound);
    process.stdout.write(`${JSON.stringify({ ok: true, gates: rebound.gates.length })}\n`);
    return 0;
  }
  if (command === "verify-bundle") {
    const args = parseArgs(rest, [
      "dir", "product-version", "git-sha", "digest", "config-id", "repository",
      "ktx-version", "release-channel", "platform"
    ]);
    requireFlags(args, ["dir", "product-version", "git-sha", "digest", "config-id", "repository"]);
    const result = verifyBundle({
      dir: args.dir,
      expected: {
        productVersion: args["product-version"],
        gitSha: args["git-sha"],
        digest: args.digest,
        configId: args["config-id"],
        repository: args.repository,
        ...(args["ktx-version"] ? { ktxVersion: args["ktx-version"] } : {}),
        releaseChannel: args["release-channel"] ?? RELEASE_CHANNEL_UNKNOWN,
        platform: args.platform ?? PLATFORM
      }
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }
  throw new Error("usage: release-build-proof.mjs <write|verify|write-receipt|verify-archive|verify-image|verify-pushed|rebind-gates|verify-bundle> [options]");
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`[release-build-proof] FAIL: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
