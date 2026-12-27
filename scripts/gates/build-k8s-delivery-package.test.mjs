#!/usr/bin/env node
/**
 * F-05 regression: packaging must not expand Markdown backticks as command substitution.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(new URL("../..", import.meta.url).pathname);
const packScript = path.join(repoRoot, "scripts/gates/build-k8s-delivery-package.sh");

test("packaging verifies schema-1 controlled identity and records the unknown channel", async () => {
  const src = await readFile(packScript, "utf8");
  assert.match(src, /scripts\/release\/offline\/proof\.py" check-image/);
  assert.match(src, /--product-version "\$\{LUCY_VERSION\}" --git-sha "\$\{GIT_FULL\}"/);
  assert.match(src, /"releaseChannel": "unknown"/);
  assert.doesNotMatch(src, /docker run /);
  assert.ok(src.indexOf("verify controlled image identity") < src.indexOf("STAGING="));
});

test("pack script uses quoted heredocs for README and RELEASE_NOTES", async () => {
  const src = await readFile(packScript, "utf8");
  assert.match(src, /cat <<'EOF'/);
  const notesBlock = src.slice(src.indexOf("Release Notes"));
  assert.doesNotMatch(notesBlock, /<<EOF\n[\s\S]*`git init`/);
  assert.match(src, /`git init`/);
  assert.match(src, /CHART_YAML=.*Chart\.yaml/);
  assert.match(src, /CHART_VERSION=.*CHART_YAML/);
  assert.match(src, /Chart: `%s` \(appVersion `%s`\)/);
  assert.doesNotMatch(src, /Chart: `0\.2\.1`/);
});

test("customer README uses the instance entry and ships HTTPS and recovery dependencies", async () => {
  const src = await readFile(packScript, "utf8");
  const readme = src.slice(src.indexOf('# Lucy K8s Integration Delivery'), src.indexOf('} > "${PKG_DIR}/README.md"'));
  assert.match(readme, /prepare-customer-instance\.py/);
  assert.match(readme, /deploy\.sh --dry-run/);
  assert.doesNotMatch(readme, /helm upgrade/);
  for (const file of ['image_identity.py', 'instance.upgrade.https.example.json', 'instance.install.https.example.json', 'instance.install.http.example.json', 'CUSTOMER-UPGRADE.md', 'CUSTOMER-INSTALL.md', 'ACCEPTANCE.md']) {
    assert.ok(src.includes(file), `${file} must ship`);
  }
});

test("every build requires clean source and verifies the final archive's customer entry", async () => {
  const src = await readFile(packScript, 'utf8');
  assert.match(src, /clean committed source required/);
  assert.match(src, /image tag must match the committed package source/);
  assert.match(src, /python3 -m unittest discover/);
  assert.match(src, /customer-v2-upgrade-release-checklist\.md/);
  assert.match(src, /verify-customer-upgrade-package\.py" --tar "\$\{OUTPUT\}"/);
  assert.ok(src.indexOf('verify-customer-upgrade-package.py') > src.indexOf('COPYFILE_DISABLE=1 tar'));
  assert.match(src, /existing artifacts must not be overwritten/);
});

test("customer builds ship the private bootstrap attachment and run the C20 bundle gate", async () => {
  const src = await readFile(packScript, 'utf8');
  assert.match(src, /build-bootstrap-attachment\.mjs/);
  assert.match(src, /verify-bootstrap-attachment\.py/);
  assert.match(src, /--public-release/);
  assert.match(src, /--existing-admin/);
  assert.match(src, /--customer/);
  assert.match(src, /build-bootstrap-attachment\.test\.mjs/);
  assert.ok(src.indexOf('build-bootstrap-attachment.mjs') > src.indexOf('verify-customer-upgrade-package.py'));
  assert.ok(src.indexOf('verify-bootstrap-attachment.py') > src.indexOf('build-bootstrap-attachment.mjs'));
  assert.match(src, /existing attachment artifacts must not be overwritten/);
  assert.match(src, /removed incomplete \$\{OUTPUT\} and any bootstrap attachment artifacts/);
  assert.match(src, /never prints key material/);
  // The public archive itself must still contain no credential directory.
  const notes = src.slice(src.indexOf('Release Notes'));
  assert.match(notes, /private bootstrap\s*$/m);
});

test("quoted heredoc preserves literal backticks and does not run git init", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lucy-pack-heredoc-"));
  const out = path.join(dir, "RELEASE_NOTES.md");
  const helper = path.join(dir, "write-notes.sh");
  const before = spawnSync("git", ["-C", repoRoot, "status", "--porcelain=v1"], { encoding: "utf8" });
  assert.equal(before.status, 0);

  await writeFile(
    helper,
    [
      "#!/usr/bin/env bash",
      "set -Eeuo pipefail",
      'VERSION_SUFFIX="test-v3"',
      'OUT="$1"',
      "{",
      "  printf '%s\\n' \"# Release Notes — ${VERSION_SUFFIX}\"",
      "  cat <<'EOF'",
      "",
      "- Entrypoint idempotently runs `git init` on `/data/lucy` (**sole authority**)",
      "- `project-migrate` init: **chown only** (no git init)",
      "EOF",
      '} > "${OUT}"',
      ""
    ].join("\n")
  );

  const result = spawnSync("bash", [helper, out], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);

  const body = await readFile(out, "utf8");
  assert.match(body, /`git init`/);
  assert.match(body, /`project-migrate`/);
  assert.match(body, /`\/data\/lucy`/);
  assert.doesNotMatch(body, /Reinitialized existing Git repository/);

  const after = spawnSync("git", ["-C", repoRoot, "status", "--porcelain=v1"], { encoding: "utf8" });
  assert.equal(after.status, 0);
  assert.equal(after.stdout, before.stdout);

  await rm(dir, { recursive: true, force: true });
});

test("unquoted heredoc regression fixture still demonstrates the bug class", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lucy-pack-heredoc-bad-"));
  const out = path.join(dir, "bad.md");
  const helper = path.join(dir, "bad.sh");
  await writeFile(
    helper,
    [
      "#!/usr/bin/env bash",
      "set +e",
      `cat > "${out}" <<EOF`,
      "runs `printf HIT` here",
      "EOF",
      ""
    ].join("\n")
  );
  spawnSync("bash", [helper], { cwd: dir, encoding: "utf8" });
  const body = await readFile(out, "utf8");
  assert.match(body, /runs HIT here/);
  await rm(dir, { recursive: true, force: true });
});
