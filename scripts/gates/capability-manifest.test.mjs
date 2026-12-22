import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_REPO_ROOT,
  buildCapabilityManifest,
  listNonOpsSubdirs,
  parseToolRegistrySource,
  queryPersonaEntries,
  renderCapabilitiesHtml,
  scanHtmlForForbiddenLeaks,
  validateScenarioCards,
  verifyCapabilityArtifacts,
  verifyOnboardingParity,
  writeCapabilityArtifacts,
} from "./capability-manifest.mjs";

function makeTempRepoCopy() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lucy-cap-manifest-"));
  const copyFile = (rel) => {
    const src = path.join(DEFAULT_REPO_ROOT, rel);
    const dst = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  };
  copyFile("webui/server/mcp/tool-registry.ts");
  copyFile("webui/src/lib/mcpEndpoint.ts");

  // Replicate root skills/ and wiki/ immediate directory names (including lucy-ops)
  for (const rootDir of ["skills", "wiki"]) {
    const absSrc = path.join(DEFAULT_REPO_ROOT, rootDir);
    for (const d of fs.readdirSync(absSrc, { withFileTypes: true })) {
      if (d.isDirectory()) {
        fs.mkdirSync(path.join(tmp, rootDir, d.name), { recursive: true });
      }
    }
  }
  return tmp;
}

test("derives exact query-persona manifest from repo truth sources", () => {
  const manifest = buildCapabilityManifest({ repoRoot: DEFAULT_REPO_ROOT });
  assert.equal(manifest.toolCount, 15);
  assert.equal(manifest.legacyAliasCount, 20);
  assert.equal(manifest.conditionalCount, 5);
  assert.equal(manifest.domainCount, 2);
  assert.equal(manifest.skillCount, 4);
  assert.equal(manifest.wikiPackCount, 1);
  assert.ok(!manifest.skillPacks.includes("lucy-ops"));
  assert.ok(!manifest.wikiPacks.includes("lucy-ops"));
  assert.ok(manifest.tools.every((t) => !t.canonicalName.startsWith("gov_") && !t.canonicalName.startsWith("obs_")));
  assert.ok(manifest.tools.every((t) => t.write === false));
  assert.equal(manifest.scenarios.length, 5);
  // Metadata-tier DataPlane tools (data_schema_get, data_query_explain) must be marked metadata-only
  const byName = Object.fromEntries(manifest.tools.map((t) => [t.canonicalName, t]));
  assert.equal(byName.data_schema_get.riskBadge, "只读（元数据）");
  assert.equal(byName.data_query_explain.riskBadge, "只读（元数据）");
  assert.equal(byName.data_query_run.riskBadge, "只读（数据行）");
  assert.equal(byName.data_detail_fetch.riskBadge, "只读（数据行）");
  assert.equal(byName.data_template_run.riskBadge, "只读（数据行）");
});

test("rejects config/wiki/ scanning", () => {
  assert.throws(
    () => listNonOpsSubdirs(DEFAULT_REPO_ROOT, "config/wiki"),
    /Forbidden directory: config\/wiki\//,
  );
});

test("rejects lucy-ops leak into skillPacks or wikiPacks", () => {
  assert.throws(
    () =>
      buildCapabilityManifest({
        repoRoot: DEFAULT_REPO_ROOT,
        skillPacks: ["answer-style", "lucy-ops"],
      }),
    /lucy-ops leaked/,
  );
  assert.throws(
    () =>
      buildCapabilityManifest({
        repoRoot: DEFAULT_REPO_ROOT,
        wikiPacks: ["global", "lucy-ops"],
      }),
    /lucy-ops leaked/,
  );
});

test("rejects gov_* / obs_* tool leak and write-state risk badge in scenario cards", () => {
  const regSrc = fs.readFileSync(
    path.join(DEFAULT_REPO_ROOT, "webui/server/mcp/tool-registry.ts"),
    "utf8",
  );
  const queryEntries = queryPersonaEntries(parseToolRegistrySource(regSrc));
  const manifest = buildCapabilityManifest({ repoRoot: DEFAULT_REPO_ROOT });

  // Inject gov_* tool into scenario card
  const govTampered = structuredClone(manifest.scenarios);
  govTampered[0].steps[0].tool = "gov_role_manage";
  assert.throws(() => validateScenarioCards(govTampered, queryEntries), /does not resolve/);

  // Inject obs_* tool into scenario card
  const obsTampered = structuredClone(manifest.scenarios);
  obsTampered[0].steps[0].tool = "obs_health_get";
  assert.throws(() => validateScenarioCards(obsTampered, queryEntries), /does not resolve/);

  // Inject write-state badge
  const writeBadgeTampered = structuredClone(manifest.scenarios);
  writeBadgeTampered[0].steps[0].riskBadge = "受控写（配置）";
  assert.throws(() => validateScenarioCards(writeBadgeTampered, queryEntries), /Forbidden riskBadge/);
});

test("dual-tamper negative test: tampering manifest JSON fails gate", () => {
  const tmp = makeTempRepoCopy();
  try {
    writeCapabilityArtifacts({ repoRoot: tmp });
    // Verify clean pass first
    assert.equal(verifyCapabilityArtifacts({ repoRoot: tmp }).ok, true);

    // Tamper manifest toolCount
    const manifestPath = path.join(tmp, "docs/user-guide/assets/capability-manifest.json");
    const tampered = fs.readFileSync(manifestPath, "utf8").replace('"toolCount": 15', '"toolCount": 99');
    fs.writeFileSync(manifestPath, tampered, "utf8");

    assert.throws(
      () => verifyCapabilityArtifacts({ repoRoot: tmp }),
      /capability-manifest\.json is out of sync/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("dual-tamper negative test: tampering generated HTML fails gate", () => {
  const tmp = makeTempRepoCopy();
  try {
    writeCapabilityArtifacts({ repoRoot: tmp });
    assert.equal(verifyCapabilityArtifacts({ repoRoot: tmp }).ok, true);

    // Tamper HTML hero number
    const htmlPath = path.join(tmp, "docs/user-guide/capabilities.html");
    const tampered = fs
      .readFileSync(htmlPath, "utf8")
      .replace('data-manifest-field="toolCount">15<', 'data-manifest-field="toolCount">88<');
    fs.writeFileSync(htmlPath, tampered, "utf8");

    assert.throws(
      () => verifyCapabilityArtifacts({ repoRoot: tmp }),
      /capabilities\.html is out of sync/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("detects mcpEndpoint.ts drift in embedded onboarding snippets", () => {
  const manifest = buildCapabilityManifest({ repoRoot: DEFAULT_REPO_ROOT });
  const html = renderCapabilitiesHtml(manifest);
  // Clean parity passes
  verifyOnboardingParity(html, manifest);

  // Tamper serverName in codex snippet
  const driftedCodex = html.replace("[mcp_servers.lucy-data-agent]", "[mcp_servers.wrong-server]");
  assert.throws(() => verifyOnboardingParity(driftedCodex, manifest), /TOML drift detected/);

  // Tamper Authorization header in claude-code JSON snippet
  const driftedJson = html.replace(
    'id="snippet-claude-code" data-client="claude-code" data-format="json"><code>',
    'id="snippet-claude-code" data-client="claude-code" data-format="json"><code> ',
  ).replace(
    'id="snippet-generic" data-client="generic" data-format="json"><code>{\n  &quot;mcpServers&quot;: {\n    &quot;lucy-data-agent&quot;:',
    'id="snippet-generic" data-client="generic" data-format="json"><code>{\n  &quot;mcpServers&quot;: {\n    &quot;drifted-name&quot;:',
  );
  assert.throws(() => verifyOnboardingParity(driftedJson, manifest), /Structured JSON drift detected/);
});

test("full-HTML negative scan blocks lucy-ops, concrete gov_*/obs_*, and write badges", () => {
  const manifest = buildCapabilityManifest({ repoRoot: DEFAULT_REPO_ROOT });
  const cleanHtml = renderCapabilitiesHtml(manifest);
  // Clean HTML passes (literal gov_* boundary placeholder is permitted)
  scanHtmlForForbiddenLeaks(cleanHtml);

  assert.throws(
    () => scanHtmlForForbiddenLeaks(`${cleanHtml}\n<!-- lucy-ops -->`),
    /lucy-ops/,
  );
  assert.throws(
    () => scanHtmlForForbiddenLeaks(`${cleanHtml}\n<p>gov_role_manage</p>`),
    /gov_role_manage/,
  );
  assert.throws(
    () => scanHtmlForForbiddenLeaks(`${cleanHtml}\n<p>obs_health_get</p>`),
    /obs_health_get/,
  );
  assert.throws(
    () => scanHtmlForForbiddenLeaks(`${cleanHtml}\n<span data-risk-badge="受控写">x</span>`),
    /Forbidden risk badge/,
  );
});

test("checked-in artifacts pass verifyCapabilityArtifacts", () => {
  const res = verifyCapabilityArtifacts({ repoRoot: DEFAULT_REPO_ROOT });
  assert.equal(res.ok, true);
  assert.equal(res.toolCount, 15);
  assert.equal(res.scenarioCount, 5);
});
