#!/usr/bin/env node
// Host-side installation verification for REQ-030-072.
// Compares the expected source snapshot, build receipt, image config, actual
// image/container IDs, mounts, identity files, compatibility copies and both
// public version interfaces. It is read-only: it never edits a running record.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILD_COMPAT_DIR,
  BUILD_IDENTITY_DIR,
  BUILD_INFO_FILE,
  BUILD_SCHEMA_LABEL,
  BUILD_SCHEMA_LABEL_VALUE,
  PRODUCT_VERSION_RE,
  parseBuildDirtyFlag,
  parseProductVersion,
  parseReleaseChannel,
  parseStampText
} from "../release/lucy-build-revision.mjs";
import { validateBuildReceipt } from "../release/lucy-build-receipt.mjs";

export const IDENTITY_ANCESTORS = Object.freeze(["/usr", "/usr/share", "/usr/share/lucy", BUILD_IDENTITY_DIR]);
export const PROTECTED_PATHS = Object.freeze([
  BUILD_IDENTITY_DIR,
  `${BUILD_COMPAT_DIR}/VERSION`,
  `${BUILD_COMPAT_DIR}/BUILD_REVISION`
]);
const SHA_RE = /^[0-9a-f]{40}$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const TARGET_UID = 10001;
const TARGET_GID = 10001;
const DATA_MOUNT = "/data/lucy";

function normalizeSlash(value) {
  if (typeof value !== "string" || value === "") return value;
  let normalized = value.replace(/\/+/g, "/");
  if (normalized.length > 1 && normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return normalized;
}

export function normalizeBindSource(source) {
  if (typeof source !== "string") return source;
  return process.platform === "darwin" ? source.replace(/^\/host_mnt(?=\/)/, "") : source;
}

export function pathsOverlap(destination, protectedPath) {
  const dest = normalizeSlash(destination);
  const target = normalizeSlash(protectedPath);
  if (!dest || !target) return false;
  if (dest === "/") return true;
  return dest === target || target.startsWith(`${dest}/`) || dest.startsWith(`${target}/`);
}

export function validateBuildInfoObject(value) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["BUILD_INFO.json must contain a JSON object"], info: null };
  }
  const expectedKeys = ["gitDirty", "gitSha", "productVersion", "releaseChannel", "schemaVersion"];
  const keys = Object.keys(value).sort();
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) {
    errors.push(`BUILD_INFO.json must contain only ${expectedKeys.join(", ")}; got ${keys.join(", ")}`);
  }
  if (value.schemaVersion !== 1) errors.push(`schemaVersion must be 1; got ${JSON.stringify(value.schemaVersion)}`);
  if (typeof value.productVersion !== "string" || !PRODUCT_VERSION_RE.test(value.productVersion)) {
    errors.push(`productVersion must be numeric X.Y.Z; got ${JSON.stringify(value.productVersion)}`);
  }
  if (value.releaseChannel !== "preview" && value.releaseChannel !== "unknown") {
    errors.push(`releaseChannel must be preview or unknown; got ${JSON.stringify(value.releaseChannel)}`);
  }
  if (typeof value.gitSha !== "string" || !SHA_RE.test(value.gitSha)) {
    errors.push(`gitSha must be 40 lowercase hex; got ${JSON.stringify(value.gitSha)}`);
  }
  if (typeof value.gitDirty !== "boolean") {
    errors.push(`gitDirty must be a boolean; got ${JSON.stringify(value.gitDirty)}`);
  }
  return { ok: errors.length === 0, errors, info: errors.length === 0 ? value : null };
}

export function parseVersionFileText(content) {
  if (typeof content !== "string") return null;
  if (content.endsWith("\r\n")) {
    if (content.slice(0, -2).includes("\n")) return null;
    const value = content.slice(0, -2);
    return PRODUCT_VERSION_RE.test(value) ? value : null;
  }
  if (content.endsWith("\n")) {
    if (content.slice(0, -1).includes("\n")) return null;
    const value = content.slice(0, -1);
    return PRODUCT_VERSION_RE.test(value) ? value : null;
  }
  if (content.includes("\n")) return null;
  return PRODUCT_VERSION_RE.test(content) ? content : null;
}

function parseRevisionFileText(content) {
  if (typeof content !== "string") return null;
  if (content.endsWith("\r\n")) {
    if (content.slice(0, -2).includes("\n")) return null;
    return parseStampText(content.slice(0, -2));
  }
  if (content.endsWith("\n")) {
    if (content.slice(0, -1).includes("\n")) return null;
    return parseStampText(content.slice(0, -1));
  }
  if (content.includes("\n")) return null;
  return parseStampText(content);
}

function permissionsFor(entry, uid = TARGET_UID, gid = TARGET_GID) {
  const mode = typeof entry?.mode === "number" ? entry.mode : 0;
  if (entry?.uid === uid) return (mode >> 6) & 7;
  if (entry?.gid === gid) return (mode >> 3) & 7;
  return mode & 7;
}

function addError(errors, code, message, extra = {}) {
  errors.push({ code, message, ...extra });
}

function checkRootOwnedDir(entry, label, errors, { directoryCode, ownershipCode, writableCode }) {
  if (!entry || entry.exists !== true) {
    addError(errors, "identity_path_missing", `${label} is missing`, { path: label });
    return false;
  }
  if (entry.symlink === true || entry.type !== "dir") {
    addError(errors, directoryCode, `${label} must be a real directory`, { path: label });
    return false;
  }
  if (entry.uid !== 0 || entry.gid !== 0) {
    addError(errors, ownershipCode, `${label} must be owned by root:root`, { path: label, uid: entry.uid, gid: entry.gid });
  }
  const perm = permissionsFor(entry);
  if ((perm & 0o2) !== 0) {
    addError(errors, writableCode, `${label} must not be writable by UID ${TARGET_UID}`, { path: label });
  }
  if ((perm & 0o5) !== 0o5) {
    addError(errors, directoryCode, `${label} must be readable and traversable by UID ${TARGET_UID}`, { path: label });
  }
  return true;
}

function checkIdentityFile(entry, name, errors) {
  if (!entry || entry.exists !== true) {
    addError(errors, "identity_file_missing", `${name} is missing`, { name });
    return false;
  }
  if (entry.symlink === true || entry.type !== "file") {
    addError(errors, "identity_file_not_regular", `${name} must be a regular file`, { name });
    return false;
  }
  if (entry.uid !== 0 || entry.gid !== 0) {
    addError(errors, "identity_file_ownership_invalid", `${name} must be owned by root:root`, { name });
  }
  const perm = permissionsFor(entry);
  if ((perm & 0o2) !== 0) {
    addError(errors, "identity_file_writable", `${name} must not be writable by UID ${TARGET_UID}`, { name });
  }
  if ((perm & 0o4) !== 0o4) {
    addError(errors, "identity_file_unreadable", `${name} must be readable by UID ${TARGET_UID}`, { name });
  }
  return true;
}

function checkCompatFile(entry, name, errors, prefix) {
  if (!entry || entry.exists !== true) {
    addError(errors, `${prefix}_missing`, `compatibility copy ${name} is missing`, { name });
    return false;
  }
  if (entry.symlink === true || entry.type !== "file") {
    addError(errors, `${prefix}_invalid`, `compatibility copy ${name} must be a regular file`, { name });
    return false;
  }
  return true;
}

function parseEnvEntries(env) {
  if (!env) return {};
  if (Array.isArray(env)) {
    const out = {};
    for (const entry of env) {
      if (typeof entry !== "string") continue;
      const eq = entry.indexOf("=");
      if (eq <= 0) continue;
      out[entry.slice(0, eq)] = entry.slice(eq + 1);
    }
    return out;
  }
  if (typeof env === "object") return { ...env };
  return {};
}

export function evaluateInstall({ expected, receipt, observed }) {
  const errors = [];
  const warnings = [];

  if (!expected || typeof expected !== "object") {
    addError(errors, "expected_missing", "expected installation facts are required");
    return { ok: false, format: null, errors, warnings, summary: null };
  }
  const format = expected.format;
  if (format !== "schema1" && format !== "legacy") {
    addError(errors, "expected_format_invalid", `expected format must be schema1 or legacy; got ${JSON.stringify(format)}`);
  }
  try {
    parseProductVersion(expected.productVersion, "expected.productVersion");
    parseReleaseChannel(expected.releaseChannel, "expected.releaseChannel");
    if (format === "schema1") {
      if (typeof expected.gitSha !== "string" || !SHA_RE.test(expected.gitSha)) {
        throw new Error(`expected.gitSha must be 40 lowercase hex; got ${JSON.stringify(expected.gitSha)}`);
      }
    } else if (expected.gitSha !== "unknown" && (typeof expected.gitSha !== "string" || !SHA_RE.test(expected.gitSha))) {
      throw new Error(`expected.gitSha must be 40 lowercase hex or unknown; got ${JSON.stringify(expected.gitSha)}`);
    }
    if (typeof expected.gitDirty !== "boolean") {
      throw new Error(`expected.gitDirty must be a boolean; got ${JSON.stringify(expected.gitDirty)}`);
    }
  } catch (error) {
    addError(errors, "expected_invalid", error.message);
  }
  if (!expected.dataMount || typeof expected.dataMount !== "object") {
    addError(errors, "data_mount_unverified", "expected data mount was not provided");
  }

  let validReceipt = null;
  if (!receipt) {
    if (format === "schema1") addError(errors, "receipt_missing", "schema1 installation requires a build receipt");
  } else {
    try {
      validReceipt = validateBuildReceipt(receipt);
    } catch (error) {
      addError(errors, "receipt_invalid", error.message);
    }
    if (validReceipt) {
      if (validReceipt.identityFormat !== format) {
        addError(errors, "receipt_format_mismatch", `receipt format ${validReceipt.identityFormat} does not match expected ${format}`);
      }
      for (const [field, value] of Object.entries({
        productVersion: expected.productVersion,
        releaseChannel: expected.releaseChannel,
        gitSha: expected.gitSha,
        gitDirty: expected.gitDirty
      })) {
        if (validReceipt.source[field] !== value) {
          addError(errors, "receipt_source_mismatch", `receipt ${field} does not match expected source`, { field });
        }
      }
      if (expected.imageId && validReceipt.imageId !== expected.imageId) {
        addError(errors, "receipt_image_mismatch", "receipt image ID does not match expected image ID");
      }
    }
  }

  const image = observed?.image;
  if (!image || typeof image !== "object") {
    addError(errors, "image_missing", "image inspect evidence is missing");
  } else {
    if (typeof image.id !== "string" || !DIGEST_RE.test(image.id)) {
      addError(errors, "image_id_invalid", `image ID must be sha256:<64 hex>; got ${JSON.stringify(image.id)}`);
    }
    if (validReceipt && image.id !== validReceipt.imageId) {
      addError(errors, "local_tag_drift", "local image tag now resolves to a different image ID than the receipt");
    }
    if (expected.imageId && image.id !== expected.imageId) {
      addError(errors, "image_id_mismatch", "actual image ID does not match expected image ID");
    }
    if (validReceipt && image.platform !== validReceipt.platform) {
      addError(errors, "image_platform_mismatch", `image platform ${JSON.stringify(image.platform)} does not match receipt ${JSON.stringify(validReceipt.platform)}`);
    }
    if (format === "schema1") {
      if (image.schemaLabel !== BUILD_SCHEMA_LABEL_VALUE) {
        addError(errors, "image_schema_label_invalid", `image must declare ${BUILD_SCHEMA_LABEL}=${BUILD_SCHEMA_LABEL_VALUE}`);
      }
    } else if (image.schemaLabel === BUILD_SCHEMA_LABEL_VALUE) {
      addError(errors, "legacy_image_has_schema_label", `legacy image must not declare ${BUILD_SCHEMA_LABEL}=${BUILD_SCHEMA_LABEL_VALUE}`);
    }
    if (image.user !== undefined && image.user !== null && image.user !== "" &&
        image.user !== String(TARGET_UID) && image.user !== `${TARGET_UID}:${TARGET_GID}`) {
      addError(errors, "image_user_invalid", `image user must be UID ${TARGET_UID}`);
    }
  }

  const expectedImageId = validReceipt?.imageId ?? expected.imageId ?? image?.id ?? null;
  const container = observed?.container;
  if (!container || typeof container !== "object") {
    addError(errors, "container_missing", "container inspect evidence is missing");
  } else {
    if (container.imageId !== expectedImageId) {
      addError(errors, "container_image_mismatch", "running container does not reference the expected image ID");
    }
    if (container.running !== true) {
      addError(errors, "container_not_running", "container is not running");
    }
    if (container.health === null || container.health === undefined) {
      addError(errors, "health_unverified", "container health status is unavailable");
    } else if (container.health !== "healthy") {
      addError(errors, "container_unhealthy", `container health is ${JSON.stringify(container.health)}, not healthy`);
    }
    if (container.user !== undefined && container.user !== null && container.user !== "" &&
        container.user !== String(TARGET_UID) && container.user !== `${TARGET_UID}:${TARGET_GID}`) {
      addError(errors, "container_user_invalid", `container user must be UID ${TARGET_UID}`);
    }
    const mounts = Array.isArray(container.mounts) ? container.mounts : [];
    if (expected.dataMount) {
      const dataMount = mounts.find((mount) => normalizeSlash(mount?.destination) === DATA_MOUNT);
      if (!dataMount) {
        addError(errors, "data_mount_mismatch", `container has no ${DATA_MOUNT} mount`);
      } else if (dataMount.type !== expected.dataMount.type) {
        addError(errors, "data_mount_mismatch", `${DATA_MOUNT} mount type differs from expected`);
      } else if (expected.dataMount.type === "volume" && dataMount.name !== expected.dataMount.name) {
        addError(errors, "data_mount_mismatch", `${DATA_MOUNT} volume differs from expected`);
      } else if (expected.dataMount.type === "bind" &&
                 normalizeBindSource(dataMount.source) !== normalizeBindSource(expected.dataMount.source)) {
        addError(errors, "data_mount_mismatch", `${DATA_MOUNT} bind source differs from expected`);
      }
    }
    for (const mount of mounts) {
      const destination = normalizeSlash(mount?.destination);
      for (const protectedPath of PROTECTED_PATHS) {
        if (pathsOverlap(destination, protectedPath)) {
          addError(errors, "identity_shadowed", `mount at ${destination} shadows ${protectedPath}`, {
            destination,
            protectedPath
          });
        }
      }
    }
    const env = parseEnvEntries(container.env);
    const conflictCodes = [];
    if (env.LUCY_VERSION !== undefined && env.LUCY_VERSION !== expected.productVersion) conflictCodes.push("LUCY_VERSION");
    if (env.LUCY_RELEASE_CHANNEL !== undefined && env.LUCY_RELEASE_CHANNEL !== expected.releaseChannel) conflictCodes.push("LUCY_RELEASE_CHANNEL");
    if (env.LUCY_GIT_SHA !== undefined) conflictCodes.push("LUCY_GIT_SHA");
    if (env.LUCY_GIT_DIRTY !== undefined && env.LUCY_GIT_DIRTY !== (expected.gitDirty ? "1" : "0")) conflictCodes.push("LUCY_GIT_DIRTY");
    if (conflictCodes.length > 0) {
      warnings.push({
        code: "env_conflict_ignored",
        message: `container environment conflicts with the recorded identity and is ignored: ${conflictCodes.join(", ")}`
      });
    }
  }

  const probe = observed?.probe;
  const hasProbe = probe && typeof probe === "object" && !probe.error;
  if (!hasProbe) {
    addError(errors, "identity_probe_failed", probe?.error ? `identity probe failed: ${probe.error}` : "identity probe evidence is missing");
  } else if (format === "schema1") {
    const ancestors = probe.ancestors && typeof probe.ancestors === "object" ? probe.ancestors : {};
    for (const ancestor of IDENTITY_ANCESTORS.slice(0, -1)) {
      const entry = ancestors[ancestor];
      if (!entry || entry.exists !== true) {
        addError(errors, "identity_ancestor_invalid", `${ancestor} is missing`, { path: ancestor });
      } else if (entry.symlink === true || entry.type !== "dir") {
        addError(errors, "identity_ancestor_invalid", `${ancestor} must be a real directory`, { path: ancestor });
      } else if (entry.uid !== 0 || entry.gid !== 0) {
        addError(errors, "identity_ancestor_ownership_invalid", `${ancestor} must be owned by root:root`, { path: ancestor });
      } else if ((permissionsFor(entry) & 0o2) !== 0) {
        addError(errors, "identity_ancestor_writable", `${ancestor} must not be writable by UID ${TARGET_UID}`, { path: ancestor });
      } else if ((permissionsFor(entry) & 0o5) !== 0o5) {
        addError(errors, "identity_ancestor_invalid", `${ancestor} must be readable and traversable by UID ${TARGET_UID}`, { path: ancestor });
      }
    }
    const identityDir = probe.identityDir ?? ancestors[BUILD_IDENTITY_DIR];
    if (!identityDir || identityDir.exists !== true) {
      addError(errors, "identity_dir_missing", `${BUILD_IDENTITY_DIR} is missing`);
    } else if (identityDir.symlink === true || identityDir.type !== "dir") {
      addError(errors, "identity_dir_not_regular", `${BUILD_IDENTITY_DIR} must be a real directory`);
    } else {
      checkRootOwnedDir(identityDir, BUILD_IDENTITY_DIR, errors, {
        directoryCode: "identity_dir_not_regular",
        ownershipCode: "identity_dir_ownership_invalid",
        writableCode: "identity_dir_writable"
      });
    }

    const files = probe.files && typeof probe.files === "object" ? probe.files : {};
    const versionEntry = files.VERSION;
    const revisionEntry = files.BUILD_REVISION;
    const infoEntry = files[BUILD_INFO_FILE];
    const versionOk = checkIdentityFile(versionEntry, "VERSION", errors);
    const revisionOk = checkIdentityFile(revisionEntry, "BUILD_REVISION", errors);
    const infoOk = checkIdentityFile(infoEntry, BUILD_INFO_FILE, errors);

    let fileVersion = null;
    let fileRevision = null;
    if (versionOk) {
      fileVersion = parseVersionFileText(versionEntry.content);
      if (fileVersion === null) {
        addError(errors, "identity_version_invalid", "VERSION file is not a valid numeric X.Y.Z version");
      } else if (fileVersion !== expected.productVersion) {
        addError(errors, "identity_version_mismatch", "VERSION file does not match expected product version");
      }
    }
    if (revisionOk) {
      fileRevision = parseRevisionFileText(revisionEntry.content);
      if (!fileRevision || fileRevision.gitSha === "unknown") {
        addError(errors, "identity_revision_invalid", "BUILD_REVISION file is not a valid commit stamp");
        fileRevision = null;
      } else if (fileRevision.gitSha !== expected.gitSha || fileRevision.gitDirty !== expected.gitDirty) {
        addError(errors, "identity_revision_mismatch", "BUILD_REVISION file does not match expected source revision");
      }
    }
    if (infoOk) {
      let info;
      let infoParsed = false;
      try {
        info = JSON.parse(infoEntry.content);
        infoParsed = true;
      } catch {
        addError(errors, "identity_info_invalid", "BUILD_INFO.json is not valid JSON");
      }
      if (infoParsed) {
        const verdict = validateBuildInfoObject(info);
        if (!verdict.ok) {
          addError(errors, "identity_info_invalid", verdict.errors.join("; "));
        } else {
          const validInfo = verdict.info;
          if (validInfo.productVersion !== expected.productVersion) {
            addError(errors, "identity_version_mismatch", "BUILD_INFO productVersion does not match expected product version");
          }
          if (fileVersion !== null && validInfo.productVersion !== fileVersion) {
            addError(errors, "identity_fields_conflict", "BUILD_INFO productVersion conflicts with VERSION");
          }
          if (validInfo.releaseChannel !== expected.releaseChannel) {
            addError(errors, "identity_channel_mismatch", "BUILD_INFO releaseChannel does not match expected release channel");
          }
          if (validInfo.gitSha !== expected.gitSha || validInfo.gitDirty !== expected.gitDirty) {
            addError(errors, "identity_revision_mismatch", "BUILD_INFO revision does not match expected source revision");
          }
          if (fileRevision && (validInfo.gitSha !== fileRevision.gitSha || validInfo.gitDirty !== fileRevision.gitDirty)) {
            addError(errors, "identity_fields_conflict", "BUILD_INFO revision conflicts with BUILD_REVISION");
          }
        }
      }
    }

    const compat = probe.compat && typeof probe.compat === "object" ? probe.compat : {};
    if (checkCompatFile(compat.VERSION, "VERSION", errors, "compat_version")) {
      const compatVersion = parseVersionFileText(compat.VERSION.content);
      if (compatVersion === null) {
        addError(errors, "compat_version_invalid", "compatibility VERSION is invalid");
      } else if (compatVersion !== expected.productVersion || (fileVersion !== null && compatVersion !== fileVersion)) {
        addError(errors, "compat_version_mismatch", "compatibility VERSION does not match the authoritative VERSION");
      }
    }
    if (checkCompatFile(compat.BUILD_REVISION, "BUILD_REVISION", errors, "compat_revision")) {
      const compatRevision = parseRevisionFileText(compat.BUILD_REVISION.content);
      if (!compatRevision || compatRevision.gitSha === "unknown") {
        addError(errors, "compat_revision_invalid", "compatibility BUILD_REVISION is invalid");
      } else if (
        compatRevision.gitSha !== expected.gitSha ||
        compatRevision.gitDirty !== expected.gitDirty ||
        (fileRevision && (compatRevision.gitSha !== fileRevision.gitSha || compatRevision.gitDirty !== fileRevision.gitDirty))
      ) {
        addError(errors, "compat_revision_mismatch", "compatibility BUILD_REVISION does not match the authoritative BUILD_REVISION");
      }
    }
  } else if (probe && typeof probe === "object") {
    const ancestors = probe.ancestors && typeof probe.ancestors === "object" ? probe.ancestors : {};
    const identityDir = probe.identityDir ?? ancestors[BUILD_IDENTITY_DIR];
    const files = probe.files && typeof probe.files === "object" ? probe.files : {};
    if ((identityDir && identityDir.exists === true) || Object.keys(files).some((key) => files[key]?.exists === true)) {
      addError(errors, "legacy_identity_dir_present", "legacy image unexpectedly contains the new identity directory");
    }
    const compat = probe.compat && typeof probe.compat === "object" ? probe.compat : {};
    if (checkCompatFile(compat.VERSION, "VERSION", errors, "legacy_version")) {
      const compatVersion = parseVersionFileText(compat.VERSION.content);
      if (compatVersion === null) {
        addError(errors, "legacy_version_invalid", "compatibility VERSION is invalid");
      } else if (compatVersion !== expected.productVersion) {
        addError(errors, "legacy_version_mismatch", "compatibility VERSION does not match expected product version");
      }
    }
    if (checkCompatFile(compat.BUILD_REVISION, "BUILD_REVISION", errors, "legacy_revision")) {
      const compatRevision = parseRevisionFileText(compat.BUILD_REVISION.content);
      if (!compatRevision) {
        addError(errors, "legacy_revision_invalid", "compatibility BUILD_REVISION is invalid");
      } else {
        if (expected.gitSha !== "unknown") {
          if (compatRevision.gitSha !== expected.gitSha || compatRevision.gitDirty !== expected.gitDirty) {
            addError(errors, "legacy_revision_mismatch", "compatibility BUILD_REVISION does not match expected source revision");
          }
        } else if (compatRevision.gitSha !== "unknown" && compatRevision.gitDirty !== expected.gitDirty) {
          addError(errors, "legacy_revision_mismatch", "compatibility BUILD_REVISION dirty flag does not match expected");
        }
      }
    }
  }

  const checkInterface = (entry, label, codePrefix) => {
    if (!entry || typeof entry !== "object") {
      addError(errors, `${codePrefix}_missing`, `${label} response evidence is missing`);
      return null;
    }
    if (entry.status !== 200 || !entry.body || entry.body.ok !== true || !entry.body.data || typeof entry.body.data !== "object") {
      addError(errors, `${codePrefix}_invalid`, `${label} response is not a successful JSON envelope`);
      return null;
    }
    const data = entry.body.data;
    if (typeof data.productVersion !== "string" || !PRODUCT_VERSION_RE.test(data.productVersion) ||
        typeof data.lucyVersion !== "string" || !PRODUCT_VERSION_RE.test(data.lucyVersion)) {
      addError(errors, `${codePrefix}_product_version_invalid`, `${label} productVersion/lucyVersion must be numeric X.Y.Z`);
    } else {
      if (data.productVersion !== data.lucyVersion) {
        addError(errors, `${codePrefix}_product_version_invalid`, `${label} productVersion and lucyVersion differ`);
      }
      if (data.productVersion !== expected.productVersion) {
        addError(errors, `${codePrefix}_product_version_mismatch`, `${label} product version does not match expected`);
      }
    }
    if (typeof data.gitDirty !== "boolean") {
      addError(errors, `${codePrefix}_revision_invalid`, `${label} gitDirty must be a boolean`);
    } else if (data.gitDirty !== expected.gitDirty) {
      addError(errors, `${codePrefix}_revision_mismatch`, `${label} gitDirty does not match expected`);
    }
    if (format === "schema1") {
      if (typeof data.gitSha !== "string" || !SHA_RE.test(data.gitSha)) {
        addError(errors, `${codePrefix}_revision_invalid`, `${label} gitSha must be 40 lowercase hex`);
      } else if (data.gitSha !== expected.gitSha) {
        addError(errors, `${codePrefix}_revision_mismatch`, `${label} gitSha does not match expected`);
      }
    } else {
      if (data.gitSha !== "unknown" && (typeof data.gitSha !== "string" || !SHA_RE.test(data.gitSha))) {
        addError(errors, `${codePrefix}_revision_invalid`, `${label} gitSha must be 40 hex or unknown`);
      } else if (expected.gitSha !== "unknown" && data.gitSha !== expected.gitSha) {
        addError(errors, `${codePrefix}_revision_mismatch`, `${label} gitSha does not match expected`);
      }
    }
    if (typeof data.bundledKtxVersion !== "string" || data.bundledKtxVersion.trim() === "") {
      addError(errors, `${codePrefix}_ktx_invalid`, `${label} bundledKtxVersion is missing`);
    }
    if (format === "schema1") {
      if (data.releaseChannel !== expected.releaseChannel) {
        addError(errors, `${codePrefix}_channel_mismatch`, `${label} releaseChannel does not match expected`);
      }
      if (!("candidateVersion" in data) || data.candidateVersion !== null) {
        addError(errors, `${codePrefix}_candidate_invalid`, `${label} candidateVersion must be null`);
      }
      const expectedDisplay = expected.releaseChannel === "preview"
        ? `${expected.productVersion} Preview`
        : expected.productVersion;
      if (data.displayVersion !== expectedDisplay) {
        addError(errors, `${codePrefix}_display_mismatch`, `${label} displayVersion does not match expected`);
      }
    } else {
      if ("releaseChannel" in data && data.releaseChannel !== "unknown") {
        addError(errors, `${codePrefix}_channel_mismatch`, `${label} legacy releaseChannel must be unknown`);
      }
      if ("candidateVersion" in data && data.candidateVersion !== null) {
        addError(errors, `${codePrefix}_candidate_invalid`, `${label} candidateVersion must be null`);
      }
      if ("displayVersion" in data && data.displayVersion !== expected.productVersion) {
        addError(errors, `${codePrefix}_display_mismatch`, `${label} legacy displayVersion must be the plain product version`);
      }
    }
    return data;
  };

  const versionData = checkInterface(observed?.version, "/api/version", "version_api");
  const healthData = checkInterface(observed?.health, "/api/health", "health_api");
  if (versionData && healthData) {
    const fields = ["productVersion", "lucyVersion", "gitSha", "gitDirty", "bundledKtxVersion", "releaseChannel", "candidateVersion", "displayVersion"];
    for (const field of fields) {
      const inVersion = Object.prototype.hasOwnProperty.call(versionData, field);
      const inHealth = Object.prototype.hasOwnProperty.call(healthData, field);
      if (inVersion !== inHealth || versionData[field] !== healthData[field]) {
        addError(errors, "dual_interface_mismatch", `/api/version and /api/health differ on ${field}`, { field });
      }
    }
  }

  const ok = errors.length === 0;
  const summary = {
    format,
    productVersion: expected.productVersion,
    releaseChannel: expected.releaseChannel,
    gitSha: expected.gitSha,
    gitDirty: expected.gitDirty,
    imageId: validReceipt?.imageId ?? expected.imageId ?? image?.id ?? null,
    containerId: container?.id ?? null
  };
  return { ok, format, errors, warnings, summary };
}

export const CONTAINER_PROBE_SCRIPT = `
const fs = require("node:fs");
const entry = (p) => {
  try {
    const st = fs.lstatSync(p);
    const base = {
      exists: true,
      type: st.isDirectory() ? "dir" : st.isFile() ? "file" : st.isSymbolicLink() ? "symlink" : "other",
      uid: st.uid,
      gid: st.gid,
      mode: st.mode & 0o7777,
      symlink: st.isSymbolicLink()
    };
    if (st.isFile() && !st.isSymbolicLink()) {
      try { base.content = fs.readFileSync(p, "utf8"); } catch (e) { base.readError = e.code || "read-failed"; }
    }
    return base;
  } catch (e) {
    return { exists: false, error: e.code || "stat-failed" };
  }
};
const out = { ancestors: {}, identityDir: null, files: {}, compat: {} };
for (const p of ["/usr", "/usr/share", "/usr/share/lucy", "/usr/share/lucy/build"]) out.ancestors[p] = entry(p);
out.identityDir = out.ancestors["/usr/share/lucy/build"];
for (const name of ["VERSION", "BUILD_REVISION", "BUILD_INFO.json"]) out.files[name] = entry("/usr/share/lucy/build/" + name);
for (const name of ["VERSION", "BUILD_REVISION"]) out.compat[name] = entry("/app/" + name);
process.stdout.write(JSON.stringify(out));
`;

export function runDockerSync(args) {
  const result = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (result.error) throw new Error(`docker ${args[0]} failed: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`docker ${args.slice(0, 2).join(" ")} failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
  return result.stdout;
}

function parseInspectJson(text, label) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${error.message}`);
  }
  const item = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!item || typeof item !== "object") throw new Error(`${label} returned no object`);
  return item;
}

export async function collectInstallEvidence({
  imageRef,
  container,
  dataMount,
  webuiUrl,
  versionUrl,
  healthUrl,
  timeoutMs = 10_000,
  docker = runDockerSync,
  fetchImpl = fetch
}) {
  const imageInfo = parseInspectJson(docker(["image", "inspect", imageRef]), "docker image inspect");
  const labels = imageInfo.Config?.Labels && typeof imageInfo.Config.Labels === "object" ? imageInfo.Config.Labels : {};
  const image = {
    id: imageInfo.Id ?? null,
    platform: `${imageInfo.Os ?? ""}/${imageInfo.Architecture ?? ""}`,
    schemaLabel: labels[BUILD_SCHEMA_LABEL] ?? null,
    user: imageInfo.Config?.User ?? null
  };
  const containerInfo = parseInspectJson(docker(["inspect", container]), "docker inspect");
  const mounts = Array.isArray(containerInfo.Mounts)
    ? containerInfo.Mounts.map((mount) => ({
      type: mount.Type,
      source: normalizeBindSource(mount.Source),
      name: mount.Name,
      destination: mount.Destination
    }))
    : [];
  const observedContainer = {
    id: containerInfo.Id ?? null,
    imageId: containerInfo.Image ?? null,
    running: containerInfo.State?.Running === true,
    health: typeof containerInfo.State?.Health?.Status === "string" ? containerInfo.State.Health.Status : null,
    mounts,
    env: containerInfo.Config?.Env ?? [],
    user: containerInfo.Config?.User ?? image.user
  };
  let probe;
  try {
    const probeText = docker(["exec", container, "node", "--input-type=commonjs", "-e", CONTAINER_PROBE_SCRIPT]);
    probe = JSON.parse(probeText);
  } catch (error) {
    probe = { error: error.message };
  }
  const base = webuiUrl ? String(webuiUrl).replace(/\/+$/, "") : "";
  const readInterface = async (url) => {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      const text = await response.text();
      let body = null;
      try { body = JSON.parse(text); } catch { body = null; }
      return { status: response.status, body };
    } catch (error) {
      return { status: 0, error: error?.name === "TimeoutError" ? "timeout" : "request failed", body: null };
    }
  };
  const version = await readInterface(versionUrl ?? `${base}/api/version`);
  const health = await readInterface(healthUrl ?? `${base}/api/health`);
  return {
    image,
    container: observedContainer,
    probe,
    version,
    health,
    dataMount
  };
}

export function parseInstallVerifyCli(argv) {
  const options = {};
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
      case "expected-format": options.expectedFormat = next; break;
      case "receipt": options.receipt = next; break;
      case "product-version": options.productVersion = next; break;
      case "release-channel": options.releaseChannel = next; break;
      case "git-sha": options.gitSha = next; break;
      case "git-dirty": options.gitDirty = next; break;
      case "image-ref": options.imageRef = next; break;
      case "image-id": options.imageId = next; break;
      case "container": options.container = next; break;
      case "data-volume": options.dataVolume = next; break;
      case "data-bind": options.dataBind = next; break;
      case "webui-url": options.webuiUrl = next; break;
      case "version-url": options.versionUrl = next; break;
      case "health-url": options.healthUrl = next; break;
      case "timeout-ms": options.timeoutMs = Number(next); break;
      case "out": options.out = next; break;
      default:
        throw new Error(`unknown argument --${key}`);
    }
  }
  return options;
}

export async function runInstallVerifyCli(argv, deps = {}) {
  const options = parseInstallVerifyCli(argv);
  if (options.help) {
    return {
      help: "Usage: node scripts/upgrade/lucy-install-verify.mjs --image-ref <ref> --container <name|id> " +
        "--data-volume <name> | --data-bind <source> --webui-url <url> --receipt <file> " +
        "| --expected-format <schema1|legacy> --product-version <X.Y.Z> --release-channel <preview|unknown> " +
        "--git-sha <40hex|unknown> --git-dirty <0|1> [--image-id <sha256:...>] [--out <file>]"
    };
  }
  for (const required of ["imageRef", "container", "webuiUrl"]) {
    if (options[required] === undefined) throw new Error(`--${required.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)} is required`);
  }
  if ((options.dataVolume === undefined) === (options.dataBind === undefined)) {
    throw new Error("exactly one of --data-volume or --data-bind is required");
  }
  let receipt = null;
  if (options.receipt) {
    let raw;
    try {
      raw = readFileSync(options.receipt, "utf8");
    } catch (error) {
      throw new Error(`cannot read receipt ${options.receipt}: ${error.message}`);
    }
    try {
      receipt = JSON.parse(raw);
    } catch (error) {
      throw new Error(`receipt ${options.receipt} is not valid JSON: ${error.message}`);
    }
    // Validate early so malformed receipts cannot supply expected facts.
    validateBuildReceipt(receipt);
  }
  if (options.expectedFormat === undefined && receipt) options.expectedFormat = receipt.identityFormat;
  if (options.expectedFormat === undefined) options.expectedFormat = "schema1";
  if (options.expectedFormat !== "schema1" && options.expectedFormat !== "legacy") {
    throw new Error(`--expected-format must be schema1 or legacy; got ${JSON.stringify(options.expectedFormat)}`);
  }
  const receiptSource = receipt?.source ?? null;
  const productVersion = options.productVersion ?? receiptSource?.productVersion;
  const releaseChannel = options.releaseChannel ?? receiptSource?.releaseChannel;
  const gitSha = options.gitSha ?? receiptSource?.gitSha;
  let gitDirty;
  if (options.gitDirty !== undefined) {
    gitDirty = parseBuildDirtyFlag(options.gitDirty, "--git-dirty") === "1";
  } else if (receiptSource && typeof receiptSource.gitDirty === "boolean") {
    gitDirty = receiptSource.gitDirty;
  }
  for (const [name, value] of Object.entries({ productVersion, releaseChannel, gitSha, gitDirty })) {
    if (value === undefined) throw new Error(`missing expected ${name}; pass a receipt or explicit flags`);
  }
  parseProductVersion(productVersion, "productVersion");
  parseReleaseChannel(releaseChannel, "releaseChannel");
  if (options.expectedFormat === "schema1" && (typeof gitSha !== "string" || !SHA_RE.test(gitSha))) {
    throw new Error(`schema1 gitSha must be 40 lowercase hex; got ${JSON.stringify(gitSha)}`);
  }
  const expected = {
    format: options.expectedFormat,
    productVersion,
    releaseChannel,
    gitSha,
    gitDirty,
    imageId: options.imageId,
    platform: undefined,
    dataMount: options.dataVolume !== undefined
      ? { type: "volume", name: options.dataVolume }
      : { type: "bind", source: options.dataBind }
  };
  const observed = await collectInstallEvidence({
    imageRef: options.imageRef,
    container: options.container,
    dataMount: expected.dataMount,
    webuiUrl: options.webuiUrl,
    versionUrl: options.versionUrl,
    healthUrl: options.healthUrl,
    timeoutMs: Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 10_000,
    docker: deps.docker,
    fetchImpl: deps.fetchImpl
  });
  const result = evaluateInstall({ expected, receipt, observed });
  if (options.out) {
    const target = path.resolve(options.out);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o644 });
  }
  return result;
}

function main() {
  runInstallVerifyCli(process.argv.slice(2))
    .then((result) => {
      if (result.help) {
        console.log(result.help);
        return;
      }
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.ok) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`[lucy-install-verify] FAIL: ${error.message}`);
      process.exitCode = 1;
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
