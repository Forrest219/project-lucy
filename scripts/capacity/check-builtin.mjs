#!/usr/bin/env node
/**
 * REQ-0374 G7 — 内置资产、官方副本、安装链、作者规则与配置重推 CI 门禁（`npm run lint:capacity`）。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assessCapacityWithConfig,
  isConfigStale,
  validateContextCapacityConfig
} from "../../webui/shared/context-capacity.ts";
import { deriveFromReportObject } from "./derive-threshold.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const OFFICIAL_COPY_GROUPS = [
  {
    id: "skills/ops-questioning",
    kind: "skill",
    paths: [
      "skills/lucy-ops/ops-questioning.md",
      "config/skills/lucy-ops/ops-questioning.md",
      "webui/config/ops-evidence/skills/lucy-ops/ops-questioning.md"
    ]
  },
  {
    id: "skills/ops-questioning-diagnostics",
    kind: "skill",
    paths: [
      "skills/lucy-ops/ops-questioning-diagnostics.md",
      "config/skills/lucy-ops/ops-questioning-diagnostics.md",
      "webui/config/ops-evidence/skills/lucy-ops/ops-questioning-diagnostics.md"
    ]
  },
  {
    id: "skills/asset-authoring",
    kind: "skill",
    paths: [
      "skills/lucy-ops/asset-authoring.md",
      "config/skills/lucy-ops/asset-authoring.md",
      "webui/config/ops-evidence/skills/lucy-ops/asset-authoring.md"
    ]
  },
  {
    id: "wiki/ops-questioning",
    kind: "wiki",
    paths: [
      "wiki/lucy-ops/ops-questioning.md",
      "config/wiki/lucy-ops/ops-questioning.md",
      "webui/config/ops-evidence/wiki/lucy-ops/ops-questioning.md"
    ]
  },
  {
    id: "wiki/ops-questioning-diagnostics-and-boards",
    kind: "wiki",
    paths: [
      "wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md",
      "config/wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md",
      "webui/config/ops-evidence/wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md"
    ]
  }
];

export const OPS_AUTHORING_SKILL_PATHS = [
  ".cursor/skills/lucy-semantic-author/SKILL.md",
  ".cursor/skills/lucy-business-skill-author/SKILL.md",
  ".cursor/skills/lucy-wiki-author/SKILL.md",
  ".cursor/skills/lucy-config-package/SKILL.md",
  ".cursor/skills/lucy-semantic-reviewer/SKILL.md"
];

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function parseSimpleFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

function parseRoleArray(raw) {
  if (!raw) return [];
  const m = raw.match(/^\[(.*)\]$/);
  if (!m) return [];
  return m[1]
    .split(",")
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean);
}

/**
 * 执行全部 G7 / SC-10 校验，可传入 repoRoot / configPath 便于变异负例单测。
 */
export function runBuiltinCapacityLint({
  repoRoot = REPO_ROOT,
  configPath = path.join(repoRoot, "webui/config/context-capacity.json"),
  reviewsDir = path.join(repoRoot, "docs/reviews"),
  stockDigestsFile = path.join(repoRoot, "webui/server/ops-evidence/stock-digests.ts")
} = {}) {
  const errors = [];
  const warnings = [];

  // 1. Load & validate config + re-derive from machine-readable report
  let configState;
  if (!existsSync(configPath)) {
    configState = { kind: "not_configured", reason: `config not found: ${configPath}` };
    warnings.push(`[warn] context-capacity config not found (${configPath}); skipping numeric capacity & report re-derivation checks.`);
  } else {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(configPath, "utf8"));
      configState = validateContextCapacityConfig(parsed);
    } catch (err) {
      configState = { kind: "config_invalid", reason: err instanceof Error ? err.message : String(err) };
    }
    if (configState.kind !== "valid") {
      errors.push(`Config invalid (${configPath}): ${configState.reason}`);
    } else {
      const cfg = configState.config;
      if (isConfigStale(cfg)) {
        warnings.push(`[warn] context-capacity config is stale (measuredAt=${cfg.measuredAt}, staleAfterDays=${cfg.staleAfterDays})`);
      }
      const reportJsonPath = path.join(reviewsDir, `${cfg.reportId}.json`);
      if (!existsSync(reportJsonPath)) {
        errors.push(`Report file missing for configured reportId=${cfg.reportId}: ${reportJsonPath}`);
      } else {
        try {
          const reportObj = JSON.parse(readFileSync(reportJsonPath, "utf8"));
          const rederived = deriveFromReportObject(reportObj);
          if (!rederived.ok) {
            errors.push(`Report re-derivation failed (${rederived.code}): ${rederived.message}`);
          } else {
            const v = rederived.value;
            const fields = [
              ["recommendTokens", v.recommendTokens, cfg.recommendTokens],
              ["estimatorDivisor", v.estimatorDivisor, cfg.estimatorDivisor],
              ["binding", v.binding, cfg.binding],
              ["reportId", v.reportId, cfg.reportId],
              ["matrixId", v.matrixId, cfg.matrixId],
              ["measuredAt", v.measuredAt, cfg.measuredAt],
              ["decidedBy", JSON.stringify(v.decidedBy), JSON.stringify(cfg.decidedBy)]
            ];
            for (const [field, expected, actual] of fields) {
              if (expected !== actual) {
                errors.push(`Config mismatch on ${field}: report derived=${expected}, config=${actual}`);
              }
            }
          }
        } catch (err) {
          errors.push(`Failed reading report ${reportJsonPath}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  // 2. Check official copies exist, same-type copies byte-equal, and capacity <= recommendTokens when configured
  const canonicalContents = new Map();
  for (const group of OFFICIAL_COPY_GROUPS) {
    let firstText = null;
    for (const rel of group.paths) {
      const full = path.join(repoRoot, rel);
      if (!existsSync(full)) {
        errors.push(`Missing official copy (${group.id}): ${rel}`);
        continue;
      }
      const text = readFileSync(full, "utf8");
      if (firstText === null) {
        firstText = text;
        canonicalContents.set(group.id, text);
      } else if (text !== firstText) {
        errors.push(`Official copy drift (${group.id}): ${rel} differs from ${group.paths[0]}`);
      }
      if (configState.kind === "valid") {
        const cap = assessCapacityWithConfig(group.kind, text, configState, sha256(text));
        if (cap.state === "advise") {
          errors.push(
            `Builtin asset exceeds recommendTokens (${rel}): estTokens=${cap.estTokens} > ${cap.recommendTokens}`
          );
        }
      }
    }
  }

  // 2b. Guard Ops authoring skills (.cursor/skills/lucy-*/SKILL.md) when present in repoRoot
  if (configState.kind === "valid") {
    for (const rel of OPS_AUTHORING_SKILL_PATHS) {
      const full = path.join(repoRoot, rel);
      if (!existsSync(full)) continue;
      const text = readFileSync(full, "utf8");
      const cap = assessCapacityWithConfig("skill", text, configState, sha256(text));
      if (cap.state === "advise") {
        errors.push(
          `Ops authoring skill exceeds recommendTokens (${rel}): estTokens=${cap.estTokens} > ${cap.recommendTokens}`
        );
      }
    }
  }

  // 3. Check ops-questioning reference integrity, non-narrower roles, and NO threshold marker
  const opsSkill = canonicalContents.get("skills/ops-questioning");
  const opsSkillRef = canonicalContents.get("skills/ops-questioning-diagnostics");
  const opsWiki = canonicalContents.get("wiki/ops-questioning");
  const opsWikiRef = canonicalContents.get("wiki/ops-questioning-diagnostics-and-boards");

  if (opsSkill) {
    if (!opsSkill.includes("ops-questioning-diagnostics")) {
      errors.push("skills/ops-questioning missing explicit reference key: ops-questioning-diagnostics");
    }
    if (opsSkill.includes("capacity-threshold:")) {
      errors.push("skills/ops-questioning must NOT contain capacity threshold markers (belongs only in asset-authoring)");
    }
    if (opsSkillRef) {
      const entryFm = parseSimpleFrontmatter(opsSkill);
      const refFm = parseSimpleFrontmatter(opsSkillRef);
      if (refFm.domain !== entryFm.domain) {
        errors.push(`Reference skill domain mismatch: ${refFm.domain} vs ${entryFm.domain}`);
      }
      if (refFm.status !== "published") {
        errors.push(`Reference skill must be published, got: ${refFm.status}`);
      }
      const entryRoles = parseRoleArray(entryFm.roles_allowed);
      const refRoles = parseRoleArray(refFm.roles_allowed);
      for (const r of entryRoles) {
        if (!refRoles.includes(r)) {
          errors.push(`Reference skill narrows roles_allowed: missing role ${r}`);
        }
      }
    }
  }

  if (opsWiki) {
    if (!opsWiki.includes("lucy-ops/ops-questioning-diagnostics-and-boards.md")) {
      errors.push("wiki/ops-questioning missing explicit reference key: lucy-ops/ops-questioning-diagnostics-and-boards.md");
    }
    if (opsWikiRef) {
      const entryRoles = parseRoleArray(parseSimpleFrontmatter(opsWiki).allowed_roles);
      const refRoles = parseRoleArray(parseSimpleFrontmatter(opsWikiRef).allowed_roles);
      for (const r of entryRoles) {
        if (!refRoles.includes(r)) {
          errors.push(`Reference wiki narrows allowed_roles: missing role ${r}`);
        }
      }
    }
  }

  // 4. Check asset-authoring rule lines <= 8, roles_allowed without "*", and cited threshold equals config
  const authoring = canonicalContents.get("skills/asset-authoring");
  if (authoring) {
    const fm = parseSimpleFrontmatter(authoring);
    const roles = parseRoleArray(fm.roles_allowed);
    if (roles.length === 0 || roles.includes("*")) {
      errors.push(`skills/asset-authoring roles_allowed must be explicit non-wildcard roles, got: ${fm.roles_allowed}`);
    }
    const rulesMatch = authoring.match(
      /<!-- capacity-rules:start -->([\s\S]*?)<!-- capacity-rules:end -->/
    );
    if (!rulesMatch) {
      errors.push("skills/asset-authoring missing capacity-rules markers");
    } else {
      const ruleLines = rulesMatch[1]
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      if (ruleLines.length === 0 || ruleLines.length > 8) {
        errors.push(`skills/asset-authoring rule lines must be 1..8, got ${ruleLines.length}`);
      }
    }
    const citedMatch = authoring.match(/<!-- capacity-threshold:([a-z0-9_]+) -->/i);
    if (!citedMatch) {
      errors.push("skills/asset-authoring missing capacity-threshold marker");
    } else if (configState.kind === "valid") {
      const expected = String(configState.config.recommendTokens);
      if (citedMatch[1] !== expected) {
        errors.push(
          `skills/asset-authoring cited threshold (${citedMatch[1]}) != config recommendTokens (${expected})`
        );
      }
    }
  }

  // 5. Check stock-digests.ts does NOT list current template digest as historical stock (Spec 20261104 H5)
  //    and DOES retain historical pre-split digests for ops-questioning
  if (existsSync(stockDigestsFile)) {
    const stockSrc = readFileSync(stockDigestsFile, "utf8");
    for (const id of ["skills/ops-questioning", "wiki/ops-questioning"]) {
      const txt = canonicalContents.get(id);
      if (txt) {
        const curDigest = sha256(txt);
        if (stockSrc.includes(curDigest)) {
          errors.push(`Current template digest for ${id} must not be listed in stock-digests.ts`);
        }
      }
    }
    for (const preSplitDigest of [
      "09e10afd0259f2b0ec4548d910e679d44dc94c629b4c77621dba38e1670ccad3",
      "bd19acf3652c323dc488f86a4edd3a326128c368f79aba7f663e69231997ddea"
    ]) {
      if (!stockSrc.includes(preSplitDigest)) {
        errors.push(`Pre-split official digest missing from stock-digests.ts: ${preSplitDigest}`);
      }
    }
  } else {
    errors.push(`stock-digests.ts not found: ${stockDigestsFile}`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const res = runBuiltinCapacityLint();
  for (const w of res.warnings) console.warn(w);
  if (!res.ok) {
    console.error("Capacity lint FAILED:");
    for (const e of res.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log("Capacity lint passed.");
  process.exit(0);
}
