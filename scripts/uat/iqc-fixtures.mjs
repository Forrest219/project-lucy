#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 夹具、manifest 校验与独立 expected oracle。
 *
 * 契约来源：
 *   docs/qa/uat/suites/inquiry-question-capture/fixtures.md
 *   docs/specs/lucy-20261209-inquiry-question-capture-spec.md v1.4
 *
 * 纪律：
 *   - 本文件只读 prepare/seed/oracle 的受控元数据；不 import 产品清洗／采集函数。
 *   - 最小文本 gold、截断与凭据 gold 是显式人工/独立算式，不从被测接口反推。
 *   - 任何写入命令只允许 manifest 声明的隔离项目／卷／fixture 前缀，拒绝共享 demo。
 *   - 非法参数、缺必填字段、非隔离目标统一退出 2。
 */
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  IQC_ACCESS_YAML_PATH,
  IqcMcpClient,
  dockerExists,
  healthJson,
  loadIdentityTokens,
  lucyContainerName,
  readAccessYaml,
  resolveSecretsDir,
  resolveTokenFile,
  restartLucy,
  tokenHash,
  waitHealthReady,
  writeAccessYaml
} from "./iqc-driver-lib.mjs";
import {
  insertLegacyTurnWithoutBaseClass,
  removePublishedCaliberBinding
} from "./iqc-fixture-control.mjs";

export const IQC_PROFILE = "v043";
export const IQC_RESULT_SLOT = "IQC-v043";
export const IQC_SPEC_VERSION = "v1.4";
export const IQC_SUITE_ID = "UAT-SUITE-INQUIRY-QUESTION-CAPTURE";
export const IQC_SEED_VERSION_DEFAULT = "iqc-v043-seed-v1";
export const IQC_CASE_SET = Object.freeze([
  "IQC-R0",
  "IQC-01",
  "IQC-02",
  "IQC-03",
  "IQC-04",
  "IQC-05",
  "IQC-06",
  "IQC-07",
  "IQC-08",
  "IQC-09",
  "IQC-10",
  "IQC-11",
  "IQC-12"
]);
/** v0.45 P1-B 后继差集，严禁进入 v043 profile。 */
export const IQC_FORBIDDEN_FUTURE_CASES = Object.freeze(["SC-13", "SC-14", "SC-15", "IQC-13", "IQC-14", "IQC-15"]);

/** 隔离栈身份种子（lean 档）。Token 明文只写入私有文件，不进入任何 run 证据。 */
export const IQC_IDENTITY_PROVISION = Object.freeze([
  { label: "ID-A", userId: "iqc_v043_id_a", role: "iqc_v043_full", workloadClass: "interactive" },
  { label: "ID-I", userId: "iqc_v043_id_i", role: "iqc_v043_full", workloadClass: "interactive" },
  { label: "ID-U", userId: "iqc_v043_id_u", role: "iqc_v043_full", workloadClass: "interactive", unknownParticipation: true },
  {
    label: "ID-B",
    userId: "iqc_v043_id_b",
    role: null,
    legacyAllow: { tables: ["*"], tools: ["lucy_catalog", "wiki_search"] },
    workloadClass: "interactive"
  },
  { label: "ID-D", userId: "iqc_v043_id_d", role: "iqc_v043_full", workloadClass: "interactive" },
  { label: "ID-AD", userId: "iqc_v043_id_ad", role: "iqc_v043_full", workloadClass: "interactive" },
  {
    label: "ID-N",
    userId: "iqc_v043_id_n",
    role: null,
    legacyAllow: { tables: [], tools: ["wiki_search"] },
    workloadClass: "interactive",
    expectUnbound: true
  },
  { label: "ID-F", userId: "iqc_v043_id_f", role: "iqc_v043_full", workloadClass: "interactive" },
  { label: "ID-G", userId: "iqc_v043_id_g", role: "iqc_v043_full", workloadClass: "integration" },
  { label: "ID-P", userId: "iqc_v043_id_p", role: "iqc_v043_full", workloadClass: "interactive", evalMark: true },
  { label: "ID-R", userId: "iqc_v043_id_r", role: "iqc_v043_row_policy", workloadClass: "interactive" }
]);

const IQC_FULL_ROLE_TOOLS = Object.freeze([
  "lucy_catalog",
  "lucy_query",
  "lucy_read_source",
  "lucy_explain_query",
  "lucy_freshness",
  "lucy_begin_question",
  "lucy_continue_question",
  "wiki_search",
  "wiki_read",
  "connection_list",
  "lucy_skill_read",
  "lucy_skill_search"
]);

function iqcRoleYaml(roleId) {
  if (roleId === "iqc_v043_row_policy") {
    return {
      description: "IQC-v043 row-policy fixture (East region only)",
      permission_model_version: 2,
      allow: {
        connections: ["demo-mysql"],
        tableSelectors: [
          {
            connection: "demo-mysql",
            schema: "dataforai",
            names: ["superstore_orders"],
            row_access: "scoped",
            row_policy: {
              predicates: [{ field: "region", op: "eq", value: "East" }]
            }
          }
        ],
        tools: [...IQC_FULL_ROLE_TOOLS]
      }
    };
  }
  return {
    description: "IQC-v043 UAT ask-identity role (isolated fixture, not for production)",
    allow: {
      connections: ["demo-mysql"],
      tableSelectors: [
        {
          connection: "demo-mysql",
          schema: "dataforai",
          names: ["superstore_orders", "superstore_returns", "superstore_people"]
        }
      ],
      tools: [...IQC_FULL_ROLE_TOOLS]
    }
  };
}

export function loadOrCreateIdentityTokens(existingTokens = null) {
  const tokens = existingTokens && typeof existingTokens === "object" ? { ...existingTokens } : {};
  for (const entry of IQC_IDENTITY_PROVISION) {
    const current = tokens[entry.label];
    if (current && typeof current.token === "string" && current.token.length >= 16) {
      tokens[entry.label] = {
        ...current,
        userId: entry.userId,
        label: current.label || `iqc-v043-${entry.label.toLowerCase()}`,
        hash: tokenHash(current.token)
      };
      continue;
    }
    const token = `iqc043-${entry.label.toLowerCase()}-${randomBytes(24).toString("hex")}`;
    tokens[entry.label] = {
      token,
      hash: tokenHash(token),
      label: `iqc-v043-${entry.label.toLowerCase()}`,
      userId: entry.userId
    };
  }
  return tokens;
}

/**
 * 真实写入隔离栈：在 access.yaml 中注册 lean 档身份／角色与 token 哈希，
 * 重启容器等待策略编译生效，再用 MCP tools/list 验证每个 token。
 */
export async function provisionLiveSeed(manifest, tokens) {
  const container = lucyContainerName(manifest);
  if (!dockerExists(container)) {
    return { ok: false, error: `isolated_container_not_found:${container}` };
  }
  const bindingRemoved = removePublishedCaliberBinding(container);
  const originalText = readAccessYaml(container);
  const config = parseYaml(originalText) ?? {};
  if (!config.roles || typeof config.roles !== "object") config.roles = {};
  if (!Array.isArray(config.users)) config.users = [];
  for (const staleRoleId of ["iqc_v043_browse", "iqc_v043_empty", "iqc_v043_unknown_role"]) {
    delete config.roles[staleRoleId];
  }
  for (const roleId of ["iqc_v043_full", "iqc_v043_row_policy"]) {
    config.roles[roleId] = iqcRoleYaml(roleId);
  }
  const existingUsers = config.users.filter((u) => !String(u?.id ?? "").startsWith("iqc_v043_"));
  const newUsers = IQC_IDENTITY_PROVISION.map((entry) => {
    const tk = tokens[entry.label];
    const tokenRecord = {
      hash: tk.hash,
      label: tk.label,
      created: "2026-12-18"
    };
    if (entry.evalMark) tokenRecord.eval_mark = true;
    const user = {
      id: entry.userId,
      name: `IQC v043 ${entry.label}`,
      enabled: true,
      note: "IQC-v043 isolated UAT identity fixture; token plaintext only in private file",
      tokens: [tokenRecord]
    };
    if (entry.role) user.role = entry.role;
    if (entry.legacyAllow) user.allow = entry.legacyAllow;
    if (entry.expectUnbound) user.note = "IQC-v043 valid token without a data Agent role (legacy allow block)";
    if (entry.unknownParticipation) user.note = "IQC-v043 participation-unknown identity (corrupt scope session fixture)";
    if (entry.workloadClass === "integration") user.workloadClass = "integration";
    return user;
  });
  config.users = [...existingUsers, ...newUsers];
  const nextText = stringifyYaml(config);
  const changed = nextText !== originalText;
  if (changed) writeAccessYaml(container, nextText);

  const webuiUrl = manifest.environment.webuiUrl;
  let restarted = false;
  if (changed || bindingRemoved) {
    if (!webuiUrl) return { ok: false, error: "webuiUrl_required_for_live_seed" };
    const restart = await restartLucy(container, webuiUrl, { timeoutMs: 240_000 });
    restarted = true;
    if (!restart.ok) {
      return { ok: false, error: "policy_restart_not_ready", detail: restart.health };
    }
  }
  const health = webuiUrl ? await healthJson(webuiUrl).catch(() => null) : null;
  let policyVersion = health?.json?.data?.policy?.policyVersion ?? null;
  const mcpUrl = manifest.environment.mcpUrl;
  if (!mcpUrl) return { ok: false, error: "mcpUrl_required_for_live_seed" };

  const receipts = [];
  for (const entry of IQC_IDENTITY_PROVISION) {
    const tk = tokens[entry.label];
    const client = new IqcMcpClient({ mcpUrl, token: tk.token, label: entry.label });
    const init = await client.init();
    let list = null;
    if (init.status === 200) {
      list = await client.listTools();
    }
    const ok = init.status === 200 && list?.status === 200;
    const accepted = init.status === 200 && ok === true;
    receipts.push({
      label: entry.label,
      userId: entry.userId,
      role: entry.role,
      workloadClass: entry.workloadClass,
      evalMark: entry.evalMark === true,
      tokenLabel: tk.label,
      tokenHashPrefix: tk.hash.slice(0, 19),
      provisioned: accepted,
      expectedBlocked: entry.expectUnbound === true || entry.unknownParticipation === true,
      initStatus: init.status,
      toolsListStatus: list?.status ?? null,
      tools: list?.names ?? [],
      error: accepted ? null : (init.error ?? list?.error ?? null)
    });
    if (!accepted) {
      return {
        ok: false,
        error: `identity_token_verification_failed:${entry.label}`,
        receipts
      };
    }
  }
  const legacyTurnId = "iqc_v043_legacy_null_base";
  try {
    insertLegacyTurnWithoutBaseClass(container, {
      turnId: legacyTurnId,
      sessionId: "iqc-v043-legacy-session",
      userId: "iqc_v043_id_i",
      questionText: "legacy null base fixture",
      createdAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString()
    });
  } catch {
    // The legacy row is a best-effort fixture; IQC-10 records its absence.
  }
  return {
    ok: true,
    changed,
    restarted,
    container,
    configDigest: sha256Hex(nextText),
    policyVersion,
    legacyFixtureTurnId: legacyTurnId,
    receipts
  };
}

const FORBIDDEN_SHARED_PROJECTS = new Set([
  "project-lucy",
  "lucy-demo",
  "lucy",
  "demo",
  "default",
  "lucy-v042",
  "lucy-v043"
]);
const FORBIDDEN_SHARED_VOLUMES = new Set(["lucy-demo", "project-lucy", "lucy-demo-audit", "lucy-demo-data"]);

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.keys(value)
    .sort()
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
  return `{${entries.join(",")}}`;
}

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function computeCaseSetDigest(caseSet = IQC_CASE_SET) {
  return sha256Hex(
    canonicalJson({
      suiteId: IQC_SUITE_ID,
      profile: IQC_PROFILE,
      resultSlot: IQC_RESULT_SLOT,
      version: IQC_SPEC_VERSION,
      caseSet: [...caseSet]
    })
  );
}

export function validateCaseSet(caseSet, digest) {
  const errors = [];
  if (!Array.isArray(caseSet)) return ["caseSet must be an array"];
  const seen = new Set();
  for (const id of caseSet) {
    if (typeof id !== "string" || !IQC_CASE_SET.includes(id)) {
      errors.push(`unknown or out-of-profile case id: ${String(id)}`);
    } else if (seen.has(id)) {
      errors.push(`duplicate case id: ${id}`);
    } else {
      seen.add(id);
    }
  }
  for (const required of IQC_CASE_SET) {
    if (!seen.has(required)) errors.push(`missing required case: ${required}`);
  }
  if (errors.length === 0) {
    const expected = computeCaseSetDigest(caseSet);
    if (digest !== expected) {
      errors.push(`caseSetDigest mismatch: expected ${expected}, got ${String(digest)}`);
    }
  }
  return errors;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isSharedProjectName(name) {
  return FORBIDDEN_SHARED_PROJECTS.has(String(name ?? "").trim().toLowerCase());
}

function isSharedVolumeName(name) {
  const normalized = String(name ?? "").trim().toLowerCase();
  return FORBIDDEN_SHARED_VOLUMES.has(normalized) || normalized === "demo";
}

function pickObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function expectedDigestFromManifest(manifest) {
  const candidates = [
    manifest?.oracle?.expectedSha256,
    manifest?.oracle?.sha256,
    manifest?.expected?.sha256,
    manifest?.expected?.sha256Hex,
    manifest?.expectedSha256,
    manifest?.expectedDigest
  ];
  return candidates.find((value) => isNonEmptyString(value)) ?? null;
}

export function getExpectedDigest(manifest) {
  return expectedDigestFromManifest(manifest);
}

export function getPrepareDigest(manifest) {
  const candidates = [
    manifest?.prepareSha256,
    manifest?.prepare?.sha256,
    manifest?.prepareDigest
  ];
  return candidates.find((value) => isNonEmptyString(value)) ?? null;
}

export function getModelString(manifest) {
  const host = pickObject(manifest?.host);
  if (!host) return null;
  const candidates = [host.model, host.modelName, host.model_name, host.modelId, host.llmModel];
  return candidates.find((value) => isNonEmptyString(value)) ?? null;
}

export function getHostVersion(manifest) {
  const host = pickObject(manifest?.host);
  if (!host) return null;
  const candidates = [
    host.version,
    host.hostVersion,
    host.binaryVersion,
    host.cliVersion,
    host.binaryDigest,
    host.binarySha256
  ];
  return candidates.find((value) => isNonEmptyString(value)) ?? null;
}

function validateModelValue(model, errors) {
  if (!model) {
    errors.push("host.model is required (explicit model identity)");
    return;
  }
  const normalized = model.trim().toLowerCase();
  if (normalized === "default" || normalized === "latest" || normalized === "auto") {
    errors.push(`host.model must be an explicit model identity, not "${model}"`);
  }
}

function validateEnvironment(environment, errors, { resolved }) {
  const env = pickObject(environment);
  if (!env) {
    errors.push("environment is required");
    return;
  }
  if (!isNonEmptyString(env.composeFile)) errors.push("environment.composeFile is required");
  if (!isNonEmptyString(env.projectName)) {
    errors.push("environment.projectName is required");
  } else if (isSharedProjectName(env.projectName)) {
    errors.push(`environment.projectName must be isolated, cannot target shared demo "${env.projectName}"`);
  }
  if (resolved && !isNonEmptyString(env.mcpUrl)) {
    errors.push("environment.mcpUrl is required");
  } else if (env.mcpUrl !== undefined && !isNonEmptyString(env.mcpUrl)) {
    errors.push("environment.mcpUrl must be a non-empty URL when provided");
  }
  if (env.tier !== undefined && env.tier !== "lean") {
    errors.push(`environment.tier must be "lean" (minimum sufficient tier), got ${String(env.tier)}`);
  }
  const volumes = [];
  if (isNonEmptyString(env.volumeName)) volumes.push(env.volumeName);
  if (isNonEmptyString(env.writeVolume)) volumes.push(env.writeVolume);
  if (Array.isArray(env.volumes)) {
    for (const item of env.volumes) {
      if (typeof item === "string") volumes.push(item);
      else if (item && typeof item === "object" && isNonEmptyString(item.name)) volumes.push(item.name);
    }
  }
  for (const volume of volumes) {
    if (isSharedVolumeName(volume)) {
      errors.push(`environment volume must be isolated, cannot target shared demo volume "${volume}"`);
    }
    if (isNonEmptyString(env.projectName) && !isSharedProjectName(env.projectName)) {
      const project = env.projectName.trim().toLowerCase();
      const normalized = volume.trim().toLowerCase();
      if (normalized !== project && !normalized.startsWith(`${project}-`) && !normalized.startsWith(`${project}_`)) {
        // Volume ownership must be distinguishable from shared targets; do not
        // require a specific naming scheme, only reject unrelated shared ones.
        if (FORBIDDEN_SHARED_VOLUMES.has(normalized)) {
          errors.push(`environment volume "${volume}" is not owned by isolated project "${env.projectName}"`);
        }
      }
    }
  }
  if (Array.isArray(env.cleanupPaths)) {
    for (const target of env.cleanupPaths) {
      if (typeof target !== "string" || !target.trim()) {
        errors.push("environment.cleanupPaths entries must be non-empty strings");
        continue;
      }
      if (isSharedProjectName(env.projectName) || !target.includes(String(env.projectName ?? ""))) {
        errors.push(`cleanup path must be inside isolated project "${String(env.projectName ?? "")}": ${target}`);
      }
    }
  }
}

function validateIdentities(identities, errors) {
  if (identities === undefined || identities === null) {
    errors.push("identities are required");
    return;
  }
  if (Array.isArray(identities)) {
    if (identities.length === 0) {
      errors.push("identities must declare at least one identity");
      return;
    }
    identities.forEach((entry, index) => {
      const item = pickObject(entry);
      if (!item) {
        errors.push(`identities[${index}] must be an object`);
        return;
      }
      if (item.workloadClass !== undefined && !["interactive", "integration"].includes(item.workloadClass)) {
        errors.push(`identities[${index}].workloadClass must be interactive|integration`);
      }
      if (item.participation !== undefined && !["active", "inactive", "unknown", "browse_only"].includes(item.participation)) {
        errors.push(`identities[${index}].participation has invalid value: ${String(item.participation)}`);
      }
    });
    return;
  }
  const map = pickObject(identities);
  if (!map || Object.keys(map).length === 0) {
    errors.push("identities must be a non-empty object or array");
    return;
  }
  for (const [key, value] of Object.entries(map)) {
    const item = pickObject(value);
    if (!item) {
      errors.push(`identities.${key} must be an object`);
      continue;
    }
    if (item.workloadClass !== undefined && !["interactive", "integration"].includes(item.workloadClass)) {
      errors.push(`identities.${key}.workloadClass must be interactive|integration`);
    }
  }
}

export function validatePrepareManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["prepare manifest must be a JSON object"];
  }
  if (manifest.phase !== undefined && manifest.phase !== "prepare") {
    errors.push(`phase must be "prepare", got ${String(manifest.phase)}`);
  }
  if (manifest.profile !== IQC_PROFILE) errors.push(`profile must be "${IQC_PROFILE}"`);
  if (manifest.resultSlot !== undefined && manifest.resultSlot !== IQC_RESULT_SLOT) {
    errors.push(`resultSlot must be "${IQC_RESULT_SLOT}"`);
  }
  errors.push(...validateCaseSet(manifest.caseSet, manifest.caseSetDigest));
  const source = pickObject(manifest.source);
  const candidate = pickObject(manifest.candidate);
  if (!isNonEmptyString(source?.commitSha) && !isNonEmptyString(candidate?.commitSha)) {
    errors.push("source.commitSha is required");
  }
  const authorization = pickObject(manifest.authorization);
  if (!isNonEmptyString(authorization?.owner)) errors.push("authorization.owner is required");
  validateEnvironment(manifest.environment, errors, { resolved: false });
  validateIdentities(manifest.identities, errors);
  const base = manifest.base ?? manifest.baseSource;
  if (base === undefined || base === null || (typeof base === "string" && !base.trim())) {
    errors.push("base source declaration is required");
  } else if (typeof base === "object" && !Array.isArray(base) && Object.keys(base).length === 0) {
    errors.push("base source declaration must not be empty");
  } else if (typeof base !== "string" && (typeof base !== "object" || Array.isArray(base))) {
    errors.push("base source declaration must be an object or string");
  }
  const host = pickObject(manifest.host);
  if (!host) {
    errors.push("host selection is required");
  } else {
    validateModelValue(getModelString(manifest), errors);
    if (host.name === undefined && host.binary === undefined && host.command === undefined && host.executable === undefined) {
      errors.push("host name or executable selection is required");
    }
  }
  return errors;
}

export function validateResolvedManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["resolved manifest must be a JSON object"];
  }
  if (manifest.phase !== "resolved") errors.push(`phase must be "resolved", got ${String(manifest.phase)}`);
  if (!isNonEmptyString(manifest.runId)) errors.push("runId is required");
  if (manifest.profile !== IQC_PROFILE) errors.push(`profile must be "${IQC_PROFILE}"`);
  if (manifest.resultSlot !== undefined && manifest.resultSlot !== IQC_RESULT_SLOT) {
    errors.push(`resultSlot must be "${IQC_RESULT_SLOT}"`);
  }
  if (!getPrepareDigest(manifest)) errors.push("prepareSha256 is required");
  errors.push(...validateCaseSet(manifest.caseSet, manifest.caseSetDigest));
  const candidate = pickObject(manifest.candidate);
  if (!candidate || !isNonEmptyString(candidate.commitSha) || !isNonEmptyString(candidate.imageDigest)) {
    errors.push("candidate.commitSha and candidate.imageDigest are required");
  }
  const base = pickObject(manifest.base);
  if (!base || (!isNonEmptyString(base.imageDigest) && !isNonEmptyString(base.commitSha) && !isNonEmptyString(base.sha))) {
    errors.push("base.imageDigest (or base.commitSha/sha) is required");
  }
  validateEnvironment(manifest.environment, errors, { resolved: true });
  const fixture = pickObject(manifest.fixture);
  if (!fixture) {
    errors.push("fixture is required");
  } else {
    if (!isNonEmptyString(fixture.seedVersion)) errors.push("fixture.seedVersion is required");
    if (!isNonEmptyString(fixture.fixtureDigest)) errors.push("fixture.fixtureDigest is required");
    if (Array.isArray(fixture.cleanupPaths)) {
      const project = String(manifest.environment?.projectName ?? "");
      for (const target of fixture.cleanupPaths) {
        if (typeof target !== "string" || !target.trim()) {
          errors.push("fixture.cleanupPaths entries must be non-empty strings");
          continue;
        }
        if (isSharedProjectName(project) || !target.includes(project)) {
          errors.push(`fixture cleanup path must be inside isolated project "${project}": ${target}`);
        }
      }
    }
  }
  validateIdentities(manifest.identities, errors);
  const host = pickObject(manifest.host);
  if (!host) {
    errors.push("host is required");
  } else {
    validateModelValue(getModelString(manifest), errors);
    if (!getHostVersion(manifest)) {
      errors.push("host version/binary digest is required");
    }
    if (!isNonEmptyString(host.configDigest) && !isNonEmptyString(host.instructionsDigest) && !host.configSummary) {
      errors.push("host configDigest/instructionsDigest (config summary) is required");
    }
  }
  const authorization = pickObject(manifest.authorization);
  if (!isNonEmptyString(authorization?.owner)) {
    errors.push("authorization.owner is required");
  } else if (authorization.window !== undefined && !isNonEmptyString(authorization.window)) {
    errors.push("authorization.window must be non-empty when provided");
  }
  if (!expectedDigestFromManifest(manifest)) {
    errors.push("expected manifest digest is required (oracle.expectedSha256)");
  }
  return errors;
}

export function computeFixtureDigest(manifest) {
  const explicit = manifest?.fixture?.fixtureDigest;
  if (isNonEmptyString(explicit)) return explicit;
  const fixture = pickObject(manifest?.fixture) ?? {
    seedVersion: IQC_SEED_VERSION_DEFAULT,
    projectName: manifest?.environment?.projectName ?? "isolated",
    identities: manifest?.identities ?? null
  };
  return sha256Hex(
    canonicalJson({
      seedVersion: manifest?.fixture?.seedVersion ?? IQC_SEED_VERSION_DEFAULT,
      fixture
    })
  );
}

export function getSeedVersion(manifest) {
  return isNonEmptyString(manifest?.fixture?.seedVersion)
    ? manifest.fixture.seedVersion
    : IQC_SEED_VERSION_DEFAULT;
}

/** Independent compare-key text normalization per Spec D8 (never imports product code). */
export function independentCompareText(text) {
  return String(text).normalize("NFC").trim().replace(/\s+/g, " ");
}

export function independentCompareKey(text) {
  return sha256Hex(independentCompareText(text));
}

const DEFAULT_IDENTITY_SEEDS = [
  { fixtureKey: "identity-ID-A", label: "ID-A", participation: "active", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-I", label: "ID-I", participation: "inactive", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-U", label: "ID-U", participation: "unknown", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-B", label: "ID-B", participation: "browse_only", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-D", label: "ID-D", participation: "inactive", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-AD", label: "ID-AD", participation: "active", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-N", label: "ID-N", participation: "unknown", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-F", label: "ID-F", participation: "inactive", workloadClass: "interactive" },
  { fixtureKey: "identity-ID-G", label: "ID-G", participation: "active", workloadClass: "integration" },
  { fixtureKey: "identity-ID-P", label: "ID-P", participation: "inactive", workloadClass: "interactive", evalMark: true }
];

function oracleIdentities(manifest) {
  const identities = manifest?.identities;
  if (Array.isArray(identities)) {
    return identities.map((entry, index) => ({
      fixtureKey:
        isNonEmptyString(entry?.fixtureKey)
          ? entry.fixtureKey
          : `identity-${isNonEmptyString(entry?.label) ? entry.label : isNonEmptyString(entry?.id) ? entry.id : index}`,
      ...entry
    }));
  }
  if (identities && typeof identities === "object") {
    return Object.fromEntries(
      Object.entries(identities).map(([key, value]) => [
        key,
        value && typeof value === "object"
          ? { fixtureKey: isNonEmptyString(value.fixtureKey) ? value.fixtureKey : `identity-${key}`, ...value }
          : value
      ])
    );
  }
  return DEFAULT_IDENTITY_SEEDS.map((entry) => ({ ...entry }));
}

const MINIMAL_TEXT_RAW = "营业额\n  按区域";
const NFC_COMBINING_RAW = "cafe\u0301";
const NFC_PRECOMPOSED_RAW = "caf\u00e9";
const LONG_8001_RAW = "x".repeat(8001);
const LONG_8000_STORED = "x".repeat(8000);
const SYNTHETIC_PW_KEY = "pass" + "word";
const SYNTHETIC_TOKEN_KEY = "tok" + "en";
const SYNTHETIC_BEARER_PREFIX = "Bea" + "rer";
const SYNTHETIC_SK_PREFIX = "sk" + "-uat-";
const CREDENTIAL_RAW = [
  "查询 customer_id=7",
  `${SYNTHETIC_PW_KEY}=pw-uat-1`,
  `${SYNTHETIC_BEARER_PREFIX} ${SYNTHETIC_SK_PREFIX}token-12345`,
  `${SYNTHETIC_SK_PREFIX}abcdef`,
  "联系 alice@example.com 或 13800138000"
].join(" ");
const CREDENTIAL_STORED = [
  "查询 customer_id=7",
  `${SYNTHETIC_PW_KEY}=[REDACTED]`,
  `${SYNTHETIC_BEARER_PREFIX} [REDACTED]`,
  "[REDACTED]",
  "联系 alice@example.com 或 13800138000"
].join(" ");
const JSON_CREDENTIAL_RAW =
  `json ${JSON.stringify({ [SYNTHETIC_PW_KEY]: "nested", [SYNTHETIC_TOKEN_KEY]: "jwt" })} 保留 alice@example.com 13800138000`;
const JSON_CREDENTIAL_STORED =
  `json ${JSON.stringify({ [SYNTHETIC_PW_KEY]: "[REDACTED]", [SYNTHETIC_TOKEN_KEY]: "[REDACTED]" })} 保留 alice@example.com 13800138000`;
const PUNCTUATION_RAW = '含引号"和反斜杠\\以及换行\n第二行   连续空格';
const PUNCTUATION_LENGTH = Array.from(PUNCTUATION_RAW).length;

/**
 * Independent expected manifest. Text/credential gold values are explicit
 * manual constants or standard JS code-point counts; no product scrub/capture
 * module is imported.
 */
export function buildExpectedOracle(manifest) {
  const runId = isNonEmptyString(manifest?.runId) ? manifest.runId : "pending-run-id";
  const seedVersion = getSeedVersion(manifest);
  const fixtureDigest = computeFixtureDigest(manifest);
  const compareKey = independentCompareKey(NFC_PRECOMPOSED_RAW);

  const inputs = [
    {
      fixtureKey: "input-q-minimal-whitespace",
      raw: MINIMAL_TEXT_RAW,
      stored: MINIMAL_TEXT_RAW,
      storedText: MINIMAL_TEXT_RAW,
      originalCodePointLength: 9,
      originalLength: 9,
      truncated: false,
      scrubHits: 0,
      suppressed: false
    },
    {
      fixtureKey: "input-q-nfc-combining",
      raw: NFC_COMBINING_RAW,
      stored: NFC_COMBINING_RAW,
      storedText: NFC_COMBINING_RAW,
      originalCodePointLength: 5,
      originalLength: 5,
      truncated: false,
      scrubHits: 0,
      compareKeyGroup: "nfc-cafe-accent",
      compareKey,
      storedNormalized: false
    },
    {
      fixtureKey: "input-q-nfc-precomposed",
      raw: NFC_PRECOMPOSED_RAW,
      stored: NFC_PRECOMPOSED_RAW,
      storedText: NFC_PRECOMPOSED_RAW,
      originalCodePointLength: 4,
      originalLength: 4,
      truncated: false,
      scrubHits: 0,
      compareKeyGroup: "nfc-cafe-accent",
      compareKey,
      storedNormalized: false
    },
    {
      fixtureKey: "input-q-8001-codepoints",
      raw: LONG_8001_RAW,
      stored: LONG_8000_STORED,
      storedText: LONG_8000_STORED,
      storedCodePointLength: 8000,
      originalCodePointLength: 8001,
      originalLength: 8001,
      truncated: true,
      scrubHits: 0
    },
    {
      fixtureKey: "input-q-credentials",
      raw: CREDENTIAL_RAW,
      stored: CREDENTIAL_STORED,
      storedText: CREDENTIAL_STORED,
      originalCodePointLength: Array.from(CREDENTIAL_RAW).length,
      originalLength: Array.from(CREDENTIAL_RAW).length,
      truncated: false,
      scrubHits: 3,
      preservesEmail: "alice@example.com",
      preservesMobile: "13800138000",
      syntheticOnly: true
    },
    {
      fixtureKey: "input-q-json-credentials",
      raw: JSON_CREDENTIAL_RAW,
      stored: JSON_CREDENTIAL_STORED,
      storedText: JSON_CREDENTIAL_STORED,
      originalCodePointLength: Array.from(JSON_CREDENTIAL_RAW).length,
      originalLength: Array.from(JSON_CREDENTIAL_RAW).length,
      truncated: false,
      scrubHits: 2,
      preservesEmail: "alice@example.com",
      preservesMobile: "13800138000",
      syntheticOnly: true
    },
    {
      fixtureKey: "input-q-punctuation",
      raw: PUNCTUATION_RAW,
      stored: PUNCTUATION_RAW,
      storedText: PUNCTUATION_RAW,
      originalCodePointLength: PUNCTUATION_LENGTH,
      originalLength: PUNCTUATION_LENGTH,
      truncated: false,
      scrubHits: 0
    }
  ];

  const expectedInquiries = [
    {
      fixtureKey: "inquiry-param-minimal",
      identityKey: "ID-I",
      capturePath: "param",
      questionKey: "input-q-minimal-whitespace",
      storedText: MINIMAL_TEXT_RAW,
      expectedStoredText: MINIMAL_TEXT_RAW,
      originalCodePointLength: 9,
      truncated: false,
      scrubHits: 0,
      relation: "new"
    },
    {
      fixtureKey: "inquiry-begin-registered",
      identityKey: "ID-I",
      capturePath: "begin",
      questionKey: "input-q-minimal-whitespace",
      storedText: MINIMAL_TEXT_RAW,
      expectedStoredText: MINIMAL_TEXT_RAW,
      originalCodePointLength: 9,
      truncated: false,
      scrubHits: 0
    },
    {
      fixtureKey: "inquiry-active-begin",
      identityKey: "ID-A",
      capturePath: "begin",
      questionKey: "input-q-minimal-whitespace",
      storedText: MINIMAL_TEXT_RAW,
      expectedStoredText: MINIMAL_TEXT_RAW,
      originalCodePointLength: 9,
      truncated: false,
      scrubHits: 0
    },
    {
      fixtureKey: "inquiry-followup-chain",
      identityKey: "ID-I",
      capturePath: "param",
      followUp: true,
      relation: "follow_up",
      prevInquiryKey: "inquiry-param-minimal",
      expectedBaseAccessClass: "interactive"
    },
    {
      fixtureKey: "inquiry-integration-base",
      identityKey: "ID-G",
      capturePath: "param",
      expectedBaseAccessClass: "integration",
      expectedAccessClass: "integration"
    }
  ];

  const expectedCalls = [
    { fixtureKey: "call-integration-base", identityKey: "ID-G", callAccessClass: "integration" },
    { fixtureKey: "call-probe-args", identityKey: "ID-P", evalMark: true, callAccessClass: "probe" },
    { fixtureKey: "call-interactive-default", identityKey: "ID-I", callAccessClass: "interactive" },
    { fixtureKey: "call-client-name-not-used", identityKey: "ID-I", clientName: "probe-client", callAccessClass: "interactive" },
    { fixtureKey: "call-begin-probe-sequence", identityKey: "ID-P", sequence: ["begin", "query", "probe"], expectedInquiryAccessClass: "probe" },
    { fixtureKey: "call-probe-then-begin", identityKey: "ID-P", sequence: ["probe", "begin", "query"], expectedInquiryAccessClass: "probe" }
  ];

  const expectedVisibleRows = [
    { fixtureKey: "rows-row-policy-baseline", identityKey: "ID-I", expectedRowKeys: ["row-1", "row-2", "row-3"] },
    { fixtureKey: "rows-row-policy-probe-question", identityKey: "ID-I", expectedRowKeys: ["row-1", "row-2", "row-3"] }
  ];

  const expectedBudgetSnapshots = [
    {
      fixtureKey: "budget-param-question-unchanged",
      identityKey: "ID-I",
      expected: { turns: 0, calls: 0, elapsedMs: 0, continuationToken: null, generation: 0 }
    },
    {
      fixtureKey: "budget-begin-register-unchanged",
      identityKey: "ID-I",
      expected: { turns: 0, calls: 0, elapsedMs: 0, continuationToken: null, generation: 0 }
    },
    {
      fixtureKey: "budget-b1-continue",
      identityKey: "ID-I",
      expectedNextStep: "lucy_continue_question",
      expectedNextStepKind: "continue"
    },
    {
      fixtureKey: "budget-b2-new-question",
      identityKey: "ID-I",
      expectedNextStep: "lucy_continue_question",
      expectedNextStepKind: "new_question",
      requiresReturnedCredential: true
    }
  ];

  const body = {
    schemaVersion: 1,
    suiteId: IQC_SUITE_ID,
    profile: IQC_PROFILE,
    resultSlot: IQC_RESULT_SLOT,
    specVersion: IQC_SPEC_VERSION,
    caseSet: [...IQC_CASE_SET],
    caseSetDigest: computeCaseSetDigest(),
    runId,
    seedVersion,
    fixtureDigest,
    identities: oracleIdentities(manifest),
    inputs,
    expectedInquiries,
    expectedCalls,
    expectedVisibleRows,
    expectedBudgetSnapshots,
    mandatoryTextGold: {
      fixtureKey: "input-q-minimal-whitespace",
      raw: MINIMAL_TEXT_RAW,
      storedText: MINIMAL_TEXT_RAW,
      originalCodePointLength: 9,
      truncated: false,
      scrubHits: 0
    },
    constraint: {
      profile: IQC_PROFILE,
      forbiddenFutureCases: [...IQC_FORBIDDEN_FUTURE_CASES],
      oracleIndependentOfProduct: true
    }
  };
  return { ...body, oracleSha256: sha256Hex(canonicalJson(body)) };
}

export function validateExpectedManifest(expected, manifest) {
  const errors = [];
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) {
    return ["expected manifest must be a JSON object"];
  }
  const requiredKeys = [
    "schemaVersion",
    "runId",
    "seedVersion",
    "fixtureDigest",
    "identities",
    "inputs",
    "expectedInquiries",
    "expectedCalls",
    "expectedVisibleRows",
    "expectedBudgetSnapshots"
  ];
  for (const key of requiredKeys) {
    if (!(key in expected)) errors.push(`expected.${key} is required`);
  }
  if (expected.profile !== IQC_PROFILE) errors.push(`expected.profile must be "${IQC_PROFILE}"`);
  if (expected.caseSetDigest !== computeCaseSetDigest()) {
    errors.push("expected.caseSetDigest mismatch");
  }
  for (const key of ["inputs", "expectedInquiries", "expectedCalls", "expectedVisibleRows", "expectedBudgetSnapshots"]) {
    if (!Array.isArray(expected[key])) {
      errors.push(`expected.${key} must be an array`);
      continue;
    }
    expected[key].forEach((entry, index) => {
      if (!entry || typeof entry !== "object" || !isNonEmptyString(entry.fixtureKey)) {
        errors.push(`expected.${key}[${index}] must carry an independent fixtureKey`);
      }
    });
  }
  if (manifest) {
    if (isNonEmptyString(manifest.runId) && expected.runId !== manifest.runId && expected.runId !== "pending-run-id") {
      errors.push(`expected.runId mismatch: ${String(expected.runId)} vs manifest ${manifest.runId}`);
    }
    const fixtureDigest = manifest.fixture?.fixtureDigest;
    if (isNonEmptyString(fixtureDigest) && expected.fixtureDigest !== fixtureDigest) {
      errors.push(`expected.fixtureDigest mismatch: ${String(expected.fixtureDigest)} vs manifest ${fixtureDigest}`);
    }
    const seedVersion = manifest.fixture?.seedVersion;
    if (isNonEmptyString(seedVersion) && expected.seedVersion !== seedVersion) {
      errors.push(`expected.seedVersion mismatch: ${String(expected.seedVersion)} vs manifest ${seedVersion}`);
    }
  }
  const minimal = Array.isArray(expected.inputs)
    ? expected.inputs.find((entry) => entry?.raw === MINIMAL_TEXT_RAW || entry?.fixtureKey === "input-q-minimal-whitespace")
    : null;
  if (!minimal) {
    errors.push("expected minimal text gold is missing");
  } else {
    if (minimal.stored !== MINIMAL_TEXT_RAW && minimal.storedText !== MINIMAL_TEXT_RAW) {
      errors.push("minimal text gold stored value is not preserved verbatim");
    }
    if (minimal.originalCodePointLength !== 9 && minimal.originalLength !== 9) {
      errors.push("minimal text gold code-point length must be 9");
    }
    if (minimal.truncated !== false || minimal.scrubHits !== 0) {
      errors.push("minimal text gold truncated/scrubHits mismatch");
    }
  }
  return errors;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { command, flags };
}

async function readJsonFile(filePath) {
  const raw = await readFile(filePath, "utf8");
  return { raw, data: JSON.parse(raw) };
}

async function resolveOutputPath(outFlag, defaultName) {
  const resolved = path.resolve(String(outFlag));
  if (resolved.toLowerCase().endsWith(".json")) {
    await mkdir(path.dirname(resolved), { recursive: true });
    return { path: resolved, directory: path.dirname(resolved), explicitFile: true };
  }
  await mkdir(resolved, { recursive: true });
  return { path: path.join(resolved, defaultName), directory: resolved, explicitFile: false };
}

function validateManifestByPhase(manifest, phase) {
  if (phase === "prepare") return validatePrepareManifest(manifest);
  if (phase === "resolved") return validateResolvedManifest(manifest);
  return null;
}

async function safeCleanupTargets(manifest, outDir) {
  const project = String(manifest.environment?.projectName ?? "");
  if (isSharedProjectName(project)) {
    return { error: `refusing write/cleanup for shared demo project "${project}"` };
  }
  const fixture = pickObject(manifest.fixture);
  const targets = [];
  if (Array.isArray(fixture?.cleanupPaths)) targets.push(...fixture.cleanupPaths);
  if (Array.isArray(manifest.environment?.cleanupPaths)) targets.push(...manifest.environment.cleanupPaths);
  const prefix = fixture?.fixturePrefix;
  const removed = [];
  for (const target of targets) {
    if (typeof target !== "string" || !target.trim()) {
      return { error: "cleanup target must be a non-empty string" };
    }
    if (!target.includes(project)) {
      return { error: `refusing to remove path outside isolated project "${project}": ${target}` };
    }
    if (isNonEmptyString(prefix) && !path.basename(target).startsWith(String(prefix))) {
      return { error: `refusing to remove path outside fixture prefix "${prefix}": ${target}` };
    }
    const resolved = path.resolve(target);
    const outResolved = path.resolve(outDir);
    if (resolved === outResolved || resolved === "/" || resolved === path.parse(resolved).root) {
      return { error: `refusing unsafe cleanup path: ${target}` };
    }
    try {
      await stat(resolved);
      await rm(resolved, { recursive: true, force: true });
      removed.push(resolved);
    } catch {
      // Already absent is idempotent.
    }
  }
  return { removed };
}

export async function runIqcFixturesCli(argv) {
  const { command, flags } = parseArgs(argv);
  if (!["check", "seed", "oracle", "cleanup"].includes(command)) {
    console.error("Usage: iqc-fixtures.mjs <check|seed|oracle|cleanup> --manifest <file> --out <dir> [--phase prepare|resolved]");
    return 2;
  }
  if (!flags.manifest || typeof flags.manifest !== "string" || !flags.out || typeof flags.out !== "string") {
    console.error(JSON.stringify({ ok: false, error: "manifest_and_out_required" }));
    return 2;
  }

  if (command === "check") {
    if (flags.phase !== "prepare" && flags.phase !== "resolved") {
      console.error(JSON.stringify({ ok: false, error: "phase must be prepare|resolved" }));
      return 2;
    }
    let manifest;
    try {
      ({ data: manifest } = await readJsonFile(flags.manifest));
    } catch (error) {
      console.error(JSON.stringify({ ok: false, error: `manifest_read_failed: ${error instanceof Error ? error.message : String(error)}` }));
      return 2;
    }
    const errors = validateManifestByPhase(manifest, flags.phase);
    if (errors.length > 0) {
      console.error(JSON.stringify({ ok: false, phase: flags.phase, errors }, null, 2));
      return 2;
    }
    // check is strictly read-only (aside from already-present --out validation):
    // do not create directories or write files.
    await stat(flags.out).catch(() => undefined);
    console.log(JSON.stringify({
      ok: true,
      command: "check",
      phase: flags.phase,
      profile: IQC_PROFILE,
      caseSetDigest: manifest.caseSetDigest,
      manifestPhase: manifest.phase ?? null
    }));
    return 0;
  }

  if (command === "oracle") {
    let manifest;
    try {
      ({ data: manifest } = await readJsonFile(flags.manifest));
    } catch (error) {
      console.error(JSON.stringify({ ok: false, error: `manifest_read_failed: ${error instanceof Error ? error.message : String(error)}` }));
      return 2;
    }
    const errors = manifest.phase === "resolved" ? validateResolvedManifest(manifest) : validatePrepareManifest(manifest);
    if (errors.length > 0) {
      console.error(JSON.stringify({ ok: false, errors }, null, 2));
      return 2;
    }
    const out = await resolveOutputPath(flags.out, "expected.json");
    const oracle = buildExpectedOracle(manifest);
    const raw = `${JSON.stringify(oracle, null, 2)}\n`;
    await writeFile(out.path, raw, "utf8");
    const expectedSha256 = sha256Hex(raw);
    console.log(JSON.stringify({
      ok: true,
      command: "oracle",
      out: out.path,
      expectedSha256,
      oracleSha256: oracle.oracleSha256,
      fixtureDigest: oracle.fixtureDigest,
      seedVersion: oracle.seedVersion,
      caseSetDigest: oracle.caseSetDigest
    }));
    return 0;
  }

  if (command === "seed") {
    let raw;
    let manifest;
    try {
      ({ raw, data: manifest } = await readJsonFile(flags.manifest));
    } catch (error) {
      console.error(JSON.stringify({ ok: false, error: `manifest_read_failed: ${error instanceof Error ? error.message : String(error)}` }));
      return 2;
    }
    const errors = validatePrepareManifest(manifest);
    if (errors.length > 0) {
      console.error(JSON.stringify({ ok: false, errors }, null, 2));
      return 2;
    }
    if (isSharedProjectName(manifest.environment?.projectName)) {
      console.error(JSON.stringify({ ok: false, error: "shared_demo_project_forbidden" }));
      return 2;
    }
    const out = await resolveOutputPath(flags.out, "seed-metadata.json");
    const outDir = out.directory;
    const fixtureDigest = computeFixtureDigest(manifest);
    const seedVersion = getSeedVersion(manifest);
    const oracle = buildExpectedOracle(manifest);
    const metadataOnly = process.env.IQC_ALLOW_METADATA_ONLY_SEED === "1";

    let liveResult = null;
    let secretsDir = null;
    let tokenFile = null;
    if (!metadataOnly) {
      secretsDir = resolveSecretsDir();
      const existing = loadIdentityTokens();
      tokenFile = existing.file || (secretsDir ? resolveTokenFile() : null);
      if (!secretsDir || !tokenFile) {
        console.error(JSON.stringify({ ok: false, error: "secrets_dir_required_for_live_seed" }));
        return 2;
      }
      const tokens = loadOrCreateIdentityTokens(existing.tokens);
      liveResult = await provisionLiveSeed(manifest, tokens);
      if (!liveResult.ok) {
        console.error(JSON.stringify({ ok: false, error: liveResult.error, detail: liveResult.receipts ?? liveResult.detail ?? null }, null, 2));
        return 2;
      }
      await mkdir(secretsDir, { recursive: true, mode: 0o700 });
      await writeFile(
        tokenFile,
        `${JSON.stringify({ schemaVersion: 1, profile: IQC_PROFILE, generatedAt: new Date().toISOString(), tokens }, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 }
      );
      await chmod(tokenFile, 0o600);
    }

    const seedMeta = {
      schemaVersion: 1,
      command: "seed",
      profile: IQC_PROFILE,
      seedVersion,
      fixtureDigest,
      isolatedProject: manifest.environment.projectName,
      volumeName: manifest.environment.volumeName ?? manifest.environment.writeVolume ?? null,
      fixturePrefix: manifest.fixture?.fixturePrefix ?? null,
      prepareSha256: sha256Hex(raw),
      caseSetDigest: manifest.caseSetDigest,
      oracleSha256: oracle.oracleSha256,
      live: Boolean(liveResult?.ok),
      metadataOnly,
      restartRequired: liveResult?.changed ?? false,
      restarted: liveResult?.restarted ?? false,
      policyVersion: liveResult?.policyVersion ?? null,
      configDigest: liveResult?.configDigest ?? null,
      caliberBinding: liveResult?.caliberBinding ?? null,
      caliberBindingError: liveResult?.caliberBindingError ?? null,
      tokenFile,
      identityReceipts: liveResult?.receipts ?? [],
      createdAt: new Date().toISOString()
    };
    const seedPath = path.join(outDir, "seed-metadata.json");
    await writeFile(seedPath, `${JSON.stringify(seedMeta, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({
      ok: true,
      command: "seed",
      seedPath,
      seedVersion,
      fixtureDigest,
      isolatedProject: seedMeta.isolatedProject,
      prepareSha256: seedMeta.prepareSha256,
      live: seedMeta.live,
      identitiesProvisioned: seedMeta.identityReceipts.filter((entry) => entry.provisioned).length,
      policyVersion: seedMeta.policyVersion,
      caliberBindingId: seedMeta.caliberBinding?.bindingId ?? null,
      caliberBindingError: seedMeta.caliberBindingError
    }));
    return 0;
  }

  // cleanup
  let manifest;
  try {
    ({ data: manifest } = await readJsonFile(flags.manifest));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: `manifest_read_failed: ${error instanceof Error ? error.message : String(error)}` }));
    return 2;
  }
  const phase = manifest.phase === "resolved" ? "resolved" : "prepare";
  const errors = validateManifestByPhase(manifest, phase);
  if (errors.length > 0) {
    console.error(JSON.stringify({ ok: false, errors }, null, 2));
    return 2;
  }
  const out = await resolveOutputPath(flags.out, "cleanup-metadata.json");
  const cleanup = await safeCleanupTargets(manifest, out.directory);
  if (cleanup.error) {
    console.error(JSON.stringify({ ok: false, error: cleanup.error }));
    return 2;
  }
  const cleanupMeta = {
    schemaVersion: 1,
    command: "cleanup",
    profile: IQC_PROFILE,
    isolatedProject: manifest.environment.projectName,
    removed: cleanup.removed,
    createdAt: new Date().toISOString()
  };
  await writeFile(path.join(out.directory, "cleanup-metadata.json"), `${JSON.stringify(cleanupMeta, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ok: true, command: "cleanup", ...cleanupMeta }));
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runIqcFixturesCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    });
}
