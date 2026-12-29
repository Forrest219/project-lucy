import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertProductVersion,
  collectVersionGovernanceErrors,
  hasCurrentChartRow,
  isCustomerImageRefForVersion,
  isReleaseTagForVersion,
  INSTANCE_EXAMPLE_PATHS
} from "./lucy-version-governance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The product version is read from the repo-root VERSION file instead of being hardcoded here.
// A release bump (VERSION 0.20.0 -> 0.25.0) used to leave these two contracts asserting a stale
// literal, which turned a version check into a version-drift failure. Reading VERSION keeps the
// assertion exactly as strong — the build script must still name the CURRENT repo version — and
// stops the next bump from breaking it.
const REPO_VERSION = collectVersionGovernanceErrors().version;
const REPO_VERSION_IN_REGEX = REPO_VERSION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A version that is guaranteed to disagree with the repo version, whatever the repo version is.
const WRONG_VERSION = (() => {
  const [major, minor, patch] = REPO_VERSION.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
})();

test("product version accepts only numeric X.Y.Z", () => {
  assert.equal(assertProductVersion("0.17.0"), "0.17.0");
  for (const invalid of ["v0.17.0", "0.17", "0.17.0-beta", "garbage", ""]) {
    assert.throws(() => assertProductVersion(invalid), /numeric X\.Y\.Z/);
  }
});

test("customer image tag must carry the exact Lucy product version", () => {
  assert.equal(
    isCustomerImageRefForVersion("registry.example.com:5000/lucy:customer-amd64-0.17.0-20260902-b262798", "0.17.0"),
    true
  );
  assert.equal(isCustomerImageRefForVersion("project-lucy:customer-amd64-0.16.0-20260902-b262798", "0.17.0"), false);
  assert.equal(isCustomerImageRefForVersion("project-lucy:0.17.0", "0.17.0"), false);
});

test("release tag accepts exact product releases and immutable customer tags", () => {
  for (const tag of ["0.17.0", "v0.17.0", "customer-amd64-0.17.0-20260902-b262798", "customer-multiarch-0.17.0-20260902-b262798"]) {
    assert.equal(isReleaseTagForVersion(tag, "0.17.0"), true, tag);
  }
  for (const tag of ["v0.16.0", "manual-deadbee", "customer-amd64-0.16.0-20260902-b262798"]) {
    assert.equal(isReleaseTagForVersion(tag, "0.17.0"), false, tag);
  }
});

test("all committed Lucy version projections match VERSION", () => {
  const result = collectVersionGovernanceErrors();
  assert.deepEqual(result.errors, []);
});

test("customer K8s instance examples project VERSION into lucy.version", () => {
  assert.equal(INSTANCE_EXAMPLE_PATHS.length, 4);
  for (const relativePath of INSTANCE_EXAMPLE_PATHS) {
    const sample = JSON.parse(readFileSync(path.join(ROOT, relativePath), "utf8"));
    assert.equal(sample.values?.lucy?.version, REPO_VERSION, relativePath);
  }
  const result = collectVersionGovernanceErrors();
  assert.equal(
    result.errors.some((error) => /instance\.(install|upgrade)\.(http|https)\.example\.json/.test(error)),
    false,
    result.errors.join("\n")
  );
});

test("stale customer K8s instance example lucy.version fails version governance", () => {
  const relativePath = INSTANCE_EXAMPLE_PATHS[0];
  const file = path.join(ROOT, relativePath);
  const original = readFileSync(file, "utf8");
  try {
    writeFileSync(file, original.replace(`"version": "${REPO_VERSION}"`, `"version": "${WRONG_VERSION}"`));
    const result = collectVersionGovernanceErrors();
    assert.equal(
      result.errors.some((error) => error.includes(relativePath) && error.includes(WRONG_VERSION)),
      true,
      result.errors.join("\n")
    );
  } finally {
    writeFileSync(file, original);
  }
});

test("identity surfaces that lagged the 0.30 open must stay aligned with VERSION", () => {
  const result = collectVersionGovernanceErrors();
  assert.equal(
    result.errors.some((error) => /SYSTEM_HANDBOOK|K8S_CONTRACT|handbook-baseline/i.test(error)),
    false,
    result.errors.join("\n")
  );
  assert.match(
    readFileSync(path.join(ROOT, "deploy/k8s/K8S_CONTRACT.md"), "utf8"),
    new RegExp(`current baseline \`${REPO_VERSION_IN_REGEX}\``)
  );
  assert.match(
    readFileSync(path.join(ROOT, "docs/SYSTEM_HANDBOOK.md"), "utf8"),
    new RegExp(`\\| 产品版本（\`VERSION\`） \\| ${REPO_VERSION_IN_REGEX} \\|`)
  );
});

test("customer build fails before Docker when IMAGE tag disagrees with VERSION", () => {
  const result = spawnSync("bash", ["scripts/release/build-customer-amd64-image.sh"], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      IMAGE: `project-lucy:customer-amd64-${WRONG_VERSION}-20260902-b262798`
    }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`customer image tag must be customer-amd64-${REPO_VERSION_IN_REGEX}`));
  assert.doesNotMatch(result.stdout + result.stderr, /building \(see/);
});

test("customer build rejects a LUCY_VERSION override that disagrees with VERSION", () => {
  const result = spawnSync("bash", ["scripts/release/build-customer-amd64-image.sh"], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      LUCY_VERSION: WRONG_VERSION
    }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`does not match repo VERSION=${REPO_VERSION_IN_REGEX}`));
  assert.doesNotMatch(result.stdout + result.stderr, /building \(see/);
});

test("compatibility requires the actual chart and product on the same unique Current row", () => {
  const row = "| `0.2.10` | `0.42.1` | `0.16.0` | HTTP | **Current** |";
  const check = text => hasCurrentChartRow(text, "0.2.10", "0.42.1");
  assert.ok(check(row));
  assert.ok(!check(row.replace("0.2.10", "0.2.8")));
  assert.ok(!check(row.replace("Current", "Older") + "\n" + row.replace("0.42.1", "0.42.0")));
  assert.ok(!check(row + "\n" + row));
});
