#!/usr/bin/env node
// Independent host-side build receipt for a Lucy image.
// Records the expected identity format, entry, source snapshot, platform, image
// ID and available digest types/values. The receipt lives on the host; the image
// itself never embeds its own digest.
import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILD_SCHEMA_LABEL,
  BUILD_SCHEMA_LABEL_VALUE,
  BUILD_SCHEMA_VERSION,
  parseBuildDirtyFlag,
  parseProductVersion,
  parseReleaseChannel
} from "./lucy-build-revision.mjs";

export const RECEIPT_SCHEMA_VERSION = 1;
export const RECEIPT_IDENTITY_FORMATS = Object.freeze(["schema1", "legacy"]);
const ENTRY_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PLATFORM_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const DIGEST_TYPE_RE = /^[a-z][a-z0-9-]{0,63}$/;

function parseGitShaValue(raw, label = "gitSha") {
  if (typeof raw !== "string" || !/^[0-9a-f]{40}$/.test(raw)) {
    throw new Error(`${label} must be 40 lowercase hex; got ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function normalizeDigestEntries(digests, imageId) {
  if (!Array.isArray(digests) || digests.length === 0) {
    throw new Error("digests must contain at least the image-id digest");
  }
  const seen = new Set();
  const normalized = [];
  for (const entry of digests) {
    if (!entry || typeof entry !== "object") throw new Error("digest entry must be an object");
    const type = entry.type;
    const value = entry.value;
    if (typeof type !== "string" || !DIGEST_TYPE_RE.test(type)) {
      throw new Error(`digest type must match ${DIGEST_TYPE_RE}; got ${JSON.stringify(type)}`);
    }
    if (typeof value !== "string" || !DIGEST_RE.test(value)) {
      throw new Error(`digest value must be sha256:<64 lowercase hex>; got ${JSON.stringify(value)}`);
    }
    if (seen.has(type)) throw new Error(`duplicate digest type ${JSON.stringify(type)}`);
    seen.add(type);
    normalized.push({ type, value });
  }
  // Docker containerd can expose the index digest as .Id. This is a local image ID, not evidence of the manifest config digest.
  const localId = normalized.find((entry) => entry.type === "image-id");
  if (!localId || localId.value !== imageId) {
    throw new Error("digests must include image-id equal to the image ID");
  }
  return normalized;
}

export function createBuildReceipt({
  entry,
  identityFormat = "schema1",
  source,
  platform,
  imageId,
  imageRef,
  digests,
  recordedAt = new Date().toISOString()
}) {
  if (typeof entry !== "string" || !ENTRY_RE.test(entry)) {
    throw new Error(`entry must match ${ENTRY_RE}; got ${JSON.stringify(entry)}`);
  }
  if (!RECEIPT_IDENTITY_FORMATS.includes(identityFormat)) {
    throw new Error(`identityFormat must be one of ${RECEIPT_IDENTITY_FORMATS.join(", ")}; got ${JSON.stringify(identityFormat)}`);
  }
  if (!source || typeof source !== "object") throw new Error("source snapshot is required");
  const productVersion = parseProductVersion(source.productVersion, "source.productVersion");
  const releaseChannel = parseReleaseChannel(source.releaseChannel, "source.releaseChannel");
  const gitSha = parseGitShaValue(source.gitSha, "source.gitSha");
  if (typeof source.gitDirty !== "boolean") {
    throw new Error(`source.gitDirty must be a boolean; got ${JSON.stringify(source.gitDirty)}`);
  }
  if (typeof platform !== "string" || !PLATFORM_RE.test(platform)) {
    throw new Error(`platform must be <os>/<arch>; got ${JSON.stringify(platform)}`);
  }
  if (typeof imageId !== "string" || !DIGEST_RE.test(imageId)) {
    throw new Error(`imageId must be sha256:<64 lowercase hex>; got ${JSON.stringify(imageId)}`);
  }
  if (imageRef !== undefined) {
    if (typeof imageRef !== "string" || imageRef.trim() === "" || /\s/.test(imageRef)) {
      throw new Error(`imageRef must be a non-empty reference without whitespace; got ${JSON.stringify(imageRef)}`);
    }
  }
  if (typeof recordedAt !== "string" || Number.isNaN(Date.parse(recordedAt))) {
    throw new Error(`recordedAt must be an ISO timestamp; got ${JSON.stringify(recordedAt)}`);
  }
  const receiptDigests = normalizeDigestEntries(
    digests ?? [{ type: "image-id", value: imageId }],
    imageId
  );
  const receipt = {
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    identityFormat,
    entry,
    source: { productVersion, releaseChannel, gitSha, gitDirty: source.gitDirty },
    platform,
    imageId
  };
  if (imageRef !== undefined) receipt.imageRef = imageRef;
  receipt.digests = receiptDigests;
  receipt.recordedAt = recordedAt;
  return receipt;
}

export function validateBuildReceipt(receipt) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    throw new Error("receipt must be a JSON object");
  }
  const allowedKeys = ["schemaVersion", "identityFormat", "entry", "source", "platform", "imageId", "imageRef", "digests", "recordedAt"];
  for (const key of Object.keys(receipt)) {
    if (!allowedKeys.includes(key)) throw new Error(`unexpected receipt field ${JSON.stringify(key)}`);
  }
  if (receipt.schemaVersion !== BUILD_SCHEMA_VERSION) {
    throw new Error(`unsupported receipt schemaVersion ${JSON.stringify(receipt.schemaVersion)}`);
  }
  for (const key of ["identityFormat", "digests", "recordedAt"]) {
    if (!Object.hasOwn(receipt, key)) throw new Error(`missing receipt field ${key}`);
  }
  return createBuildReceipt({
    entry: receipt.entry,
    identityFormat: receipt.identityFormat,
    source: receipt.source,
    platform: receipt.platform,
    imageId: receipt.imageId,
    imageRef: receipt.imageRef,
    digests: receipt.digests,
    recordedAt: receipt.recordedAt
  });
}

export function inspectDockerImage(imageRef) {
  const result = spawnSync("docker", ["image", "inspect", imageRef], {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024
  });
  if (result.error) throw new Error(`cannot inspect image ${imageRef}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`docker image inspect ${imageRef} failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`docker image inspect ${imageRef} returned invalid JSON: ${error.message}`);
  }
  const info = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!info || typeof info.Id !== "string") throw new Error(`docker image inspect ${imageRef} has no image ID`);
  const labels = info.Config?.Labels && typeof info.Config.Labels === "object" ? info.Config.Labels : {};
  return {
    id: info.Id,
    platform: `${info.Os ?? ""}/${info.Architecture ?? ""}`,
    schemaLabel: labels[BUILD_SCHEMA_LABEL] ?? null
  };
}

function writeReceiptAtomically(outPath, receipt) {
  const target = path.resolve(outPath);
  mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o644 });
    renameSync(tmp, target);
  } catch (error) {
    try { rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}

export function buildReceiptFromInspect({
  entry,
  identityFormat = "schema1",
  source,
  platform,
  imageRef,
  imageId,
  digests,
  inspectImage = inspectDockerImage,
  recordedAt
}) {
  const inspected = inspectImage(imageRef);
  if (imageId !== undefined && inspected.id !== imageId) {
    throw new Error(`--image-id ${imageId} does not match actual image ID ${inspected.id}`);
  }
  if (platform !== undefined && inspected.platform !== platform) {
    throw new Error(`--platform ${platform} does not match actual image platform ${inspected.platform}`);
  }
  if (identityFormat === "schema1") {
    if (inspected.schemaLabel !== BUILD_SCHEMA_LABEL_VALUE) {
      throw new Error(
        `schema1 receipt requires image label ${BUILD_SCHEMA_LABEL}=${BUILD_SCHEMA_LABEL_VALUE}; ` +
        `got ${JSON.stringify(inspected.schemaLabel)}`
      );
    }
  } else if (inspected.schemaLabel === BUILD_SCHEMA_LABEL_VALUE) {
    throw new Error(`legacy receipt rejected: image declares ${BUILD_SCHEMA_LABEL}=${BUILD_SCHEMA_LABEL_VALUE}`);
  }
  const baseDigests = digests ?? [{ type: "image-id", value: inspected.id }];
  const finalDigests = baseDigests.some((entry) => entry?.type === "image-id")
    ? baseDigests
    : [{ type: "image-id", value: inspected.id }, ...baseDigests];
  return createBuildReceipt({
    entry,
    identityFormat,
    source,
    platform: inspected.platform,
    imageId: inspected.id,
    imageRef,
    digests: finalDigests,
    recordedAt
  });
}

export function parseReceiptCli(argv) {
  const options = { digests: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`unexpected positional argument ${JSON.stringify(arg)}`);
    const key = arg.slice(2);
    if (key === "help" || key === "h") {
      options.help = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) throw new Error(`--${key} requires a value`);
    i += 1;
    switch (key) {
      case "out": options.out = next; break;
      case "entry": options.entry = next; break;
      case "identity-format": options.identityFormat = next; break;
      case "image-ref": options.imageRef = next; break;
      case "image-id": options.imageId = next; break;
      case "platform": options.platform = next; break;
      case "product-version": options.productVersion = next; break;
      case "release-channel": options.releaseChannel = next; break;
      case "git-sha": options.gitSha = next; break;
      case "git-dirty": options.gitDirty = next; break;
      case "digest": {
        const eq = next.indexOf("=");
        if (eq <= 0 || eq === next.length - 1) {
          throw new Error(`--digest expects <type>=<value>; got ${JSON.stringify(next)}`);
        }
        options.digests.push({ type: next.slice(0, eq), value: next.slice(eq + 1) });
        break;
      }
      case "manifest-digest": options.digests.push({ type: "manifest", value: next }); break;
      case "index-digest": options.digests.push({ type: "index", value: next }); break;
      case "recorded-at": options.recordedAt = next; break;
      default:
        throw new Error(`unknown argument --${key}`);
    }
  }
  return options;
}

export function runReceiptCli(argv, { inspectImage = inspectDockerImage } = {}) {
  const options = parseReceiptCli(argv);
  if (options.help) {
    return {
      help: "Usage: node scripts/release/lucy-build-receipt.mjs --out <file> --entry <name> --image-ref <ref> " +
        "--product-version <X.Y.Z> --release-channel <preview|unknown> --git-sha <40hex> --git-dirty <0|1> " +
        "[--identity-format schema1|legacy] [--image-id <sha256:...>] [--platform <os/arch>] [--digest <type>=<value>]"
    };
  }
  for (const required of ["out", "entry", "imageRef", "productVersion", "releaseChannel", "gitSha", "gitDirty"]) {
    if (options[required] === undefined) throw new Error(`--${required.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)} is required`);
  }
  const gitDirtyFlag = parseBuildDirtyFlag(options.gitDirty, "--git-dirty");
  const identityFormat = options.identityFormat ?? "schema1";
  const digests = options.digests.length > 0
    ? options.digests
    : undefined;
  const receipt = buildReceiptFromInspect({
    entry: options.entry,
    identityFormat,
    source: {
      productVersion: options.productVersion,
      releaseChannel: options.releaseChannel,
      gitSha: options.gitSha,
      gitDirty: gitDirtyFlag === "1"
    },
    platform: options.platform,
    imageRef: options.imageRef,
    imageId: options.imageId,
    digests,
    inspectImage,
    recordedAt: options.recordedAt
  });
  writeReceiptAtomically(options.out, receipt);
  return { out: path.resolve(options.out), receipt };
}

function main() {
  try {
    const outcome = runReceiptCli(process.argv.slice(2));
    if (outcome.help) {
      console.log(outcome.help);
      return;
    }
    console.log(
      `[lucy-build-receipt] wrote ${outcome.out} imageId=${outcome.receipt.imageId} ` +
      `format=${outcome.receipt.identityFormat} entry=${outcome.receipt.entry}`
    );
  } catch (error) {
    console.error(`[lucy-build-receipt] FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
