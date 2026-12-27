#!/usr/bin/env node
/**
 * Shared product-version projection manifest (Spec REQ-030-072 §2.2).
 *
 * The same field list is used to:
 *   - lint every projection against repo-root VERSION,
 *   - render the opening patch (version-open.mjs),
 *   - re-render/verify an applied opening result against its original B.
 *
 * Every anchor must match exactly once. A missing or duplicated anchor is a hard
 * failure: silently replacing a stale field is how a wrong product number leaks
 * into an image. Historical release notes, Chart.version, KTX and packaging
 * exceptions are deliberately outside this manifest.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const PRODUCT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const PREVIEW_MARKER = "<!-- lucy:preview -->";
export const PREVIEW_TEXT = "预览开发中，尚未发布";
export const SCOPE_STATUS_PENDING = "待开线";
export const SCOPE_STATUS_DEVELOPING = "开发中";
export const SCOPE_STATUS_CUTOVER = "切版中";
export const SCOPE_STATUS_ENDED = "已结束";

export function assertProductVersion(value, label = "Lucy product version") {
  if (typeof value !== "string" || !PRODUCT_VERSION_RE.test(value)) {
    throw new Error(`${label} must use numeric X.Y.Z form without a v prefix; got ${JSON.stringify(value)}`);
  }
  return value;
}

export function parseProductVersion(value) {
  assertProductVersion(value);
  return value.split(".").map(BigInt);
}

/** Numeric comparison (-1 / 0 / 1). Invalid values throw; they are never coerced. */
export function compareProductVersions(left, right) {
  const a = parseProductVersion(left);
  const b = parseProductVersion(right);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

export function isGreaterProductVersion(left, right) {
  return compareProductVersions(left, right) > 0;
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function gitBlobSha(content) {
  return createHash("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex");
}

// ---------------------------------------------------------------------------
// Tree abstraction: read the same projections from the working tree or from a
// Git commit without trusting candidate-side configuration.
// ---------------------------------------------------------------------------

export function createFsTree(root) {
  return {
    kind: "fs",
    root,
    exists(rel) {
      return existsSync(path.join(root, rel));
    },
    read(rel) {
      return readFileSync(path.join(root, rel), "utf8");
    },
    listFiles(prefix = "") {
      const results = [];
      const walk = (dir, rel) => {
        let entries;
        try {
          entries = readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.name === ".git" || entry.name.startsWith("._")) continue;
          const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full, nextRel);
          else if (entry.isFile()) results.push(nextRel);
        }
      };
      const baseDir = prefix ? path.join(root, prefix) : root;
      if (!existsSync(baseDir)) return [];
      if (statSync(baseDir).isFile()) return [prefix];
      walk(baseDir, prefix);
      return results.sort();
    }
  };
}

export function createGitTree(repo, sha) {
  const git = (args) => execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024
  });
  const cache = new Map();
  // One immutable inventory and one batch read per tree. Avoid a subprocess
  // per field and treat a failed Git query as an error, never as an absent file.
  const files = git(["ls-tree", "-r", "--name-only", "-z", sha]).split("\0").filter(Boolean).sort();
  const inventory = new Set(files);
  const selected = new Set(FIELD_DEFINITIONS.map(({ path }) => path));
  const paths = files.filter(name => selected.has(name) || name === "CHANGELOG.md" ||
    /^docs\/releases\/(?:README|v[\d.]+-scope)\.md$/.test(name));
  if (paths.length) {
    const data = execFileSync("git", ["-C", repo, "cat-file", "--batch"], {
      input: paths.map(name => `${sha}:${name}\n`).join(""), maxBuffer: 64 * 1024 * 1024
    });
    let offset = 0;
    for (const name of paths) {
      const eol = data.indexOf(10, offset);
      const header = data.toString("ascii", offset, eol).match(/^[a-f0-9]+ blob (\d+)$/);
      if (!header) throw new Error(`Invalid Git object for ${name}`);
      const end = eol + 1 + Number(header[1]);
      if (data[end] !== 10) throw new Error(`Incomplete Git object for ${name}`);
      cache.set(name, data.toString("utf8", eol + 1, end));
      offset = end + 1;
    }
  }
  return {
    kind: "git", repo, sha,
    exists: rel => inventory.has(rel),
    read(rel) {
      if (!cache.has(rel)) cache.set(rel, git(["show", `${sha}:${rel}`]));
      return cache.get(rel);
    },
    listFiles(prefix = "") {
      if (!prefix) return files.slice();
      return files.filter((file) => file === prefix || file.startsWith(`${prefix}/`));
    }
  };
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function fail(label, detail) {
  throw new Error(`${label}: ${detail}`);
}

function exactlyOneMatch(text, pattern, label) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const matches = [...text.matchAll(re)];
  if (matches.length !== 1) fail(label, `anchor must match exactly once, found ${matches.length}`);
  return { re, match: matches[0] };
}

function regexField(label, pattern) {
  return {
    label,
    optional: false,
    read(text) {
      const { match } = exactlyOneMatch(text, pattern, label);
      const value = match[0].trim();
      if (!PRODUCT_VERSION_RE.test(value)) fail(label, `expected numeric X.Y.Z, got ${JSON.stringify(value)}`);
      return value;
    },
    render(text, oldVersion, newVersion) {
      const { re, match } = exactlyOneMatch(text, pattern, label);
      if (match[0].trim() !== oldVersion) fail(label, `expected ${oldVersion}, got ${match[0]}`);
      const next = text.replace(re, () => newVersion);
      if (this.read(next) !== newVersion) fail(label, `render did not produce ${newVersion}`);
      return next;
    }
  };
}

function groupField(label, pattern, valueGroup, rebuild) {
  return {
    label,
    optional: false,
    read(text) {
      const { match } = exactlyOneMatch(text, pattern, label);
      const value = (match[valueGroup] ?? "").trim();
      if (!PRODUCT_VERSION_RE.test(value)) fail(label, `expected numeric X.Y.Z, got ${JSON.stringify(value)}`);
      return value;
    },
    render(text, oldVersion, newVersion) {
      const { re, match } = exactlyOneMatch(text, pattern, label);
      if ((match[valueGroup] ?? "").trim() !== oldVersion) {
        fail(label, `expected ${oldVersion}, got ${JSON.stringify(match[valueGroup])}`);
      }
      const next = text.replace(re, (...args) => rebuild(args, newVersion));
      if (this.read(next) !== newVersion) fail(label, `render did not produce ${newVersion}`);
      return next;
    }
  };
}

function customField(label, readImpl, renderImpl, { optional = false } = {}) {
  return {
    label,
    optional,
    read(text) {
      const value = readImpl(text);
      if (value === null) return null;
      if (typeof value !== "string" || !PRODUCT_VERSION_RE.test(value.trim())) {
        fail(label, `expected numeric X.Y.Z, got ${JSON.stringify(value)}`);
      }
      return value.trim();
    },
    render(text, oldVersion, newVersion) {
      const current = this.read(text);
      if (current === null) return text;
      if (current !== oldVersion) fail(label, `expected ${oldVersion}, got ${current}`);
      const next = renderImpl(text, oldVersion, newVersion);
      if (this.read(next) !== newVersion) fail(label, `render did not produce ${newVersion}`);
      return next;
    }
  };
}

function yamlSectionRange(text, section) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => new RegExp(`^${escapeRegExp(section)}:\\s*(?:#.*)?$`).test(line));
  if (start === -1) fail(`YAML section ${section}`, "top-level section not found");
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^[^\s#]/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { lines, start, end };
}

function yamlScalarInfo(text, section, key, label) {
  const { lines, start, end } = yamlSectionRange(text, section);
  const pattern = new RegExp(`^(\\s+)${escapeRegExp(key)}:(\\s+)("?)([^"#\\r\\n]*?)("?)(\\s*(?:#.*)?)$`);
  const found = [];
  for (let i = start + 1; i < end; i += 1) {
    const match = pattern.exec(lines[i]);
    if (!match) continue;
    if ((match[3] === '"') !== (match[5] === '"')) continue;
    found.push({ index: i, match });
  }
  if (found.length !== 1) fail(label, `key ${section}.${key} must occur exactly once, found ${found.length}`);
  const { index, match } = found[0];
  return {
    value: match[4].trim(),
    render(newValue) {
      const next = [...lines];
      next[index] = `${match[1]}${key}:${match[2]}${match[3]}${newValue}${match[5]}${match[6]}`;
      return next.join("\n");
    }
  };
}

function yamlScalarField(label, section, key) {
  return customField(
    label,
    (text) => yamlScalarInfo(text, section, key, label).value,
    (text, _old, next) => yamlScalarInfo(text, section, key, label).render(next)
  );
}

// ---------------------------------------------------------------------------
// Projection files and descriptors
// ---------------------------------------------------------------------------

export const PROJECTION_PATHS = {
  version: "VERSION",
  packageJson: "package.json",
  packageLock: "package-lock.json",
  dockerfile: "Dockerfile",
  compose: "docker-compose.yml",
  demo: "deploy/compose/docker-compose.demo.yml",
  vite: "webui/vite.config.ts",
  serverVersion: "webui/server/lucy-version.ts",
  clientVersion: "webui/src/lib/lucyVersion.ts",
  helmGate: "scripts/gates/helm-lucy-gate.sh",
  chart: "deploy/k8s/helm/lucy/Chart.yaml",
  helmValues: "deploy/k8s/helm/lucy/values.yaml",
  helmReadme: "deploy/k8s/helm/lucy/README.md",
  helmUpgrade: "deploy/k8s/helm/lucy/UPGRADE.md",
  k8sContract: "deploy/k8s/K8S_CONTRACT.md",
  handbook: "docs/SYSTEM_HANDBOOK.md",
  versionMatrix: "docs/governance/version-matrix.md",
  releaseIndex: "docs/releases/README.md",
  changelog: "CHANGELOG.md"
};

export const INSTANCE_EXAMPLE_FILES = [
  "deploy/k8s/examples/instance.install.http.example.json",
  "deploy/k8s/examples/instance.install.https.example.json",
  "deploy/k8s/examples/instance.upgrade.http.example.json",
  "deploy/k8s/examples/instance.upgrade.https.example.json"
];

export const HELM_EXAMPLE_FILES = [
  "deploy/k8s/helm/lucy/examples/values.local-test.yaml",
  "deploy/k8s/helm/lucy/examples/values.customer.example.yaml",
  "deploy/k8s/helm/lucy/examples/values.k3s-test.yaml"
];

function buildDescriptors() {
  const list = [];
  const add = (id, filePath, field) => list.push({ id, path: filePath, field });

  add("VERSION", PROJECTION_PATHS.version, customField(
    "VERSION",
    (text) => text.trim(),
    (text, _old, next) => (text.endsWith("\n") ? `${next}\n` : next)
  ));
  add("package.json version", PROJECTION_PATHS.packageJson, regexField(
    "package.json version",
    /(?<=^  "version": ")[^"]+(?=",?$)/m
  ));
  add("package-lock.json version", PROJECTION_PATHS.packageLock, regexField(
    "package-lock.json version",
    /(?<=^  "version": ")[^"]+(?=",?$)/m
  ));
  add("package-lock.json root package version", PROJECTION_PATHS.packageLock, customField(
    "package-lock.json root package version",
    (text) => {
      const parsed = JSON.parse(text);
      const value = parsed.packages?.[""]?.version;
      if (typeof value !== "string") fail("package-lock.json root package version", "missing packages[''].version");
      return value;
    },
    (text, oldVersion, newVersion) => {
      const block = /("packages"\s*:\s*\{\s*"":\s*\{)([\s\S]*?)(\n\s*\})/;
      const match = block.exec(text);
      if (!match) fail("package-lock.json root package version", "packages[''] block not found");
      const root = match[2];
      const versionRe = /(\n\s*"version"\s*:\s*")([^"]+)(")/;
      const versionMatch = root.match(new RegExp(versionRe.source, "g"));
      if (!versionMatch || versionMatch.length !== 1) {
        fail("package-lock.json root package version", "packages[''].version anchor must match exactly once");
      }
      if (versionMatch[0].includes(`"${oldVersion}"`) === false) {
        fail("package-lock.json root package version", `expected ${oldVersion}`);
      }
      const replaced = root.replace(versionRe, `$1${newVersion}$3`);
      return text.slice(0, match.index) + match[1] + replaced + match[3] + text.slice(match.index + match[0].length);
    }
  ));
  add("Dockerfile ARG LUCY_VERSION", PROJECTION_PATHS.dockerfile, regexField(
    "Dockerfile ARG LUCY_VERSION",
    /(?<=^ARG LUCY_VERSION=)[^\s]+(?=$)/m
  ));
  add("docker-compose build arg", PROJECTION_PATHS.compose, regexField(
    "docker-compose build arg",
    /(?<=LUCY_VERSION: "\$\{LUCY_VERSION:-)[^}]+(?=\}")/
  ));
  add("demo build arg", PROJECTION_PATHS.demo, regexField(
    "demo build arg",
    /(?<=LUCY_VERSION: "\$\{LUCY_VERSION:-)[^}]+(?=\}")/
  ));
  add("Vite fallback", PROJECTION_PATHS.vite, regexField(
    "Vite fallback",
    /(?<=^    return ")[0-9]+\.[0-9]+\.[0-9]+(?=";$)/m
  ));
  add("server fallback", PROJECTION_PATHS.serverVersion, regexField(
    "server fallback",
    /(?<=^const FALLBACK = ")[0-9]+\.[0-9]+\.[0-9]+(?=";$)/m
  ));
  add("client fallback", PROJECTION_PATHS.clientVersion, regexField(
    "client fallback",
    /(?<=^const FALLBACK = ")[0-9]+\.[0-9]+\.[0-9]+(?=";$)/m
  ));
  add("Helm gate LUCY_VERSION", PROJECTION_PATHS.helmGate, regexField(
    "Helm gate LUCY_VERSION",
    /(?<="LUCY_VERSION" ")[0-9]+\.[0-9]+\.[0-9]+(?=")/
  ));
  add("Chart.appVersion", PROJECTION_PATHS.chart, regexField(
    "Chart.appVersion",
    /(?<=^appVersion: ")[^"]+(?="$)/m
  ));
  add("Chart current note", PROJECTION_PATHS.chart, regexField(
    "Chart current note",
    /(?<=description: Main development appVersion is )[0-9]+\.[0-9]+\.[0-9]+/
  ));
  add("values lucy.version", PROJECTION_PATHS.helmValues, yamlScalarField(
    "values lucy.version",
    "lucy",
    "version"
  ));
  add("values image.tag", PROJECTION_PATHS.helmValues, yamlScalarField(
    "values image.tag",
    "image",
    "tag"
  ));
  add("Helm README product version", PROJECTION_PATHS.helmReadme, regexField(
    "Helm README product version",
    /(?<=- Lucy product version: `)[0-9]+\.[0-9]+\.[0-9]+(?=`)/,
  ));
  add("Helm UPGRADE product version", PROJECTION_PATHS.helmUpgrade, groupField(
    "Helm UPGRADE product version",
    /^Current chart: \*\*([^*]+)\*\* \(Lucy `([0-9]+\.[0-9]+\.[0-9]+)`, bundled KTX `([^`]+)`\)\.$/m,
    2,
    (args, next) => `Current chart: **${args[1]}** (Lucy \`${next}\`, bundled KTX \`${args[3]}\`).`
  ));
  add("K8S_CONTRACT current row", PROJECTION_PATHS.k8sContract, customField(
    "K8S_CONTRACT current row",
    (text) => {
      const lines = text.split("\n");
      const rows = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].trim().startsWith("|")) continue;
        const cells = lines[i].split("|").map((cell) => cell.trim());
        if (cells[5]?.startsWith("**Current**")) rows.push({ line: lines[i], parts: lines[i].split("|"), cells });
      }
      if (rows.length !== 1) fail("K8S_CONTRACT current row", `expected exactly one **Current** row, found ${rows.length}`);
      const match = /^`([^`]+)`$/.exec(rows[0].cells[2] ?? "");
      if (!match) fail("K8S_CONTRACT current row", `product cell is ${JSON.stringify(rows[0].cells[2])}`);
      return match[1];
    },
    (text, oldVersion, newVersion) => {
      const lines = text.split("\n");
      let index = -1;
      let parts = null;
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].trim().startsWith("|")) continue;
        const cells = lines[i].split("|").map((cell) => cell.trim());
        if (!cells[5]?.startsWith("**Current**")) continue;
        if (index !== -1) fail("K8S_CONTRACT current row", "duplicate **Current** row");
        index = i;
        parts = lines[i].split("|");
      }
      if (index === -1) fail("K8S_CONTRACT current row", "missing **Current** row");
      if (parts[2].trim() !== `\`${oldVersion}\``) fail("K8S_CONTRACT current row", "product cell mismatch");
      parts[2] = parts[2].replace(`\`${oldVersion}\``, `\`${newVersion}\``);
      lines[index] = parts.join("|");
      return lines.join("\n");
    }
  ));
  add("K8S_CONTRACT LUCY_VERSION baseline", PROJECTION_PATHS.k8sContract, regexField(
    "K8S_CONTRACT LUCY_VERSION baseline",
    /(?<=Lucy product version; current baseline `)[0-9]+\.[0-9]+\.[0-9]+(?=`)/
  ));
  add("K8S_CONTRACT customer tag example", PROJECTION_PATHS.k8sContract, regexField(
    "K8S_CONTRACT customer tag example",
    /(?<=customer-amd64-)[0-9]+\.[0-9]+\.[0-9]+(?=-YYYYMMDD-<gitShortSha>)/
  ));
  // Distinct anchors for the baseline and the explanatory table, which share a row label.
  const handbookFields = [
    ["version", /(?<=^\| 产品版本（`VERSION`） \| )[\d.]+(?= \| `VERSION` \|$)/m],
    ["label", /(?<=^\| 产品版本标签 \| )[\d.]+(?= \|)/m],
    ["appVersion", /(?<=^\| Helm `appVersion` \| )[\d.]+(?= \|)/m],
    ["line", /(?<=^\| 产品版本（`VERSION`） \| 产品线换代 \| `)[\d.]+(?=`)/m],
    ["chart", /(?<=产品版本是 `)[\d.]+(?=` \|$)/m],
    ["delivery", /(?<=^\| 客户镜像 tag \/ 交付包修订号 \| 真正构建或交付时才有 \| `)[\d.]+(?=`)/m],
    ["patch", /(?<=主干开发版为 `)[\d.]+(?=` \|$)/m],
    ["tag", /(?<=^\*\*客户镜像 tag 形式\*\*：`customer-amd64-)[\d.]+(?=-YYYYMMDD-)/m]
  ];
  for (const [name, pattern] of handbookFields) {
    const id = "SYSTEM_HANDBOOK " + name;
    add(id, PROJECTION_PATHS.handbook, regexField(id, pattern));
  }
  add("version-matrix current baseline", PROJECTION_PATHS.versionMatrix, regexField(
    "version-matrix current baseline",
    /(?<=\| \*\*Lucy product version\*\* \| \*\*`)[0-9]+\.[0-9]+\.[0-9]+(?=`\*\* \|)/
  ));
  add("version-matrix package", PROJECTION_PATHS.versionMatrix, regexField(
    "version-matrix package",
    /(?<=\| Lucy package \| `project-lucy-eval@)[0-9]+\.[0-9]+\.[0-9]+(?=` \|)/
  ));
  add("version-matrix identity table", PROJECTION_PATHS.versionMatrix, groupField(
    "version-matrix identity table",
    /^\| Lucy product version \(`VERSION`\) \| The product line changes \| `([0-9]+\.[0-9]+\.[0-9]+)` \|$/m,
    1,
    (args, next) => `| Lucy product version (\`VERSION\`) | The product line changes | \`${next}\` |`
  ));
  add("version-matrix chart row", PROJECTION_PATHS.versionMatrix, regexField(
    "version-matrix chart row",
    /(?<=Product version is `)[0-9]+\.[0-9]+\.[0-9]+(?=` on this branch)/
  ));
  add("version-matrix ordering", PROJECTION_PATHS.versionMatrix, groupField(
    "version-matrix ordering",
    /line is ordered `(\d+\.\d+\.\d+) > /,
    1,
    (args, next) => "line is ordered `" + next + " > " + args[1] + " > "
  ));

  INSTANCE_EXAMPLE_FILES.forEach((filePath) => {
    add(`${filePath} values.lucy.version`, filePath, customField(
      `${filePath} values.lucy.version`,
      (text) => {
        const parsed = JSON.parse(text);
        const value = parsed.values?.lucy?.version;
        if (typeof value !== "string") fail(`${filePath} values.lucy.version`, "missing values.lucy.version");
        return value;
      },
      (text, oldVersion, newVersion) => {
        const matches = [...text.matchAll(/(\n\s*"version"\s*:\s*")([^"]+)(")/g)];
        if (matches.length !== 1) fail(`${filePath} values.lucy.version`, `anchor count ${matches.length}`);
        if (matches[0][2] !== oldVersion) fail(`${filePath} values.lucy.version`, "value mismatch");
        return text.replace(/(\n\s*"version"\s*:\s*")([^"]+)(")/, `$1${newVersion}$3`);
      }
    ));
  });

  // values.local-test
  add("values.local-test lucy.version", "deploy/k8s/helm/lucy/examples/values.local-test.yaml", yamlScalarField(
    "values.local-test lucy.version", "lucy", "version"
  ));
  add("values.local-test image.tag", "deploy/k8s/helm/lucy/examples/values.local-test.yaml", yamlScalarField(
    "values.local-test image.tag", "image", "tag"
  ));
  // values.customer.example: tag carries the product number inside the customer tag pattern.
  add("values.customer.example lucy.version", "deploy/k8s/helm/lucy/examples/values.customer.example.yaml", yamlScalarField(
    "values.customer.example lucy.version", "lucy", "version"
  ));
  add("values.customer.example image.tag", "deploy/k8s/helm/lucy/examples/values.customer.example.yaml", customField(
    "values.customer.example image.tag",
    (text) => {
      const value = yamlScalarInfo(text, "image", "tag", "values.customer.example image.tag").value;
      const match = /^customer-(?:amd64|multiarch)-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-(?:\d{8}-[0-9a-f]{7,}|YYYYMMDD-<gitShortSha>)$/.exec(value);
      if (!match) fail("values.customer.example image.tag", `not a customer tag: ${JSON.stringify(value)}`);
      return match[1];
    },
    (text, oldVersion, newVersion) => {
      const info = yamlScalarInfo(text, "image", "tag", "values.customer.example image.tag");
      if (!info.value.includes(oldVersion)) fail("values.customer.example image.tag", "missing old version");
      return info.render(info.value.replace(oldVersion, newVersion));
    }
  ));
  // values.k3s-test image.tag may be the pack-time placeholder; only tags that carry a product number are projections.
  add("values.k3s-test lucy.version", "deploy/k8s/helm/lucy/examples/values.k3s-test.yaml", yamlScalarField(
    "values.k3s-test lucy.version", "lucy", "version"
  ));
  add("values.k3s-test image.tag", "deploy/k8s/helm/lucy/examples/values.k3s-test.yaml", customField(
    "values.k3s-test image.tag",
    (text) => {
      const value = yamlScalarInfo(text, "image", "tag", "values.k3s-test image.tag").value;
      if (PRODUCT_VERSION_RE.test(value)) return value;
      const match = /^customer-(?:amd64|multiarch)-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-(?:\d{8}-[0-9a-f]{7,}|YYYYMMDD-<gitShortSha>)$/.exec(value);
      return match ? match[1] : null;
    },
    (text, oldVersion, newVersion) => {
      const info = yamlScalarInfo(text, "image", "tag", "values.k3s-test image.tag");
      return info.render(info.value.replace(oldVersion, newVersion));
    },
    { optional: true }
  ));

  return list;
}

export const FIELD_DEFINITIONS = buildDescriptors();

export const PRODUCT_VERSION_FILES = [...new Set([
  ...Object.values(PROJECTION_PATHS).filter((p) => p !== PROJECTION_PATHS.changelog),
  ...INSTANCE_EXAMPLE_FILES,
  ...HELM_EXAMPLE_FILES
])];

// ---------------------------------------------------------------------------
// Lint
// ---------------------------------------------------------------------------

function readVersion(tree, errors) {
  if (!tree.exists(PROJECTION_PATHS.version)) {
    errors.push("VERSION file is missing");
    return null;
  }
  const version = tree.read(PROJECTION_PATHS.version).trim();
  try {
    assertProductVersion(version, "VERSION");
  } catch (error) {
    errors.push(error.message);
    return null;
  }
  return version;
}

function checkArgChain(tree, errors, version) {
  const demoPath = "deploy/compose/docker-compose.demo.yml";
  if (tree.exists(demoPath)) {
    const demo = tree.read(demoPath);
    const matches = [...demo.matchAll(/LUCY_VERSION:\s*"\$\{LUCY_VERSION:-([^}]+)\}"/g)];
    if (matches.length > 1) {
      errors.push(`${demoPath}: multiple LUCY_VERSION build-arg anchors`);
    } else if (matches.length === 1 && matches[0][1] !== version) {
      errors.push(`${demoPath} LUCY_VERSION default=${matches[0][1]} does not match VERSION=${version}`);
    }
  }
  const splitPath = "scripts/demo/upgrade-demo-split.sh";
  if (tree.exists(splitPath)) {
    const split = tree.read(splitPath);
    const matches = [...split.matchAll(/--build-arg "LUCY_VERSION=\$\{LUCY_VERSION:-([^}]+)\}"/g)];
    if (matches.length > 1) {
      errors.push(`${splitPath}: multiple LUCY_VERSION build-arg anchors`);
    } else if (matches.length === 1 && matches[0][1] !== version) {
      errors.push(`${splitPath} LUCY_VERSION default=${matches[0][1]} does not match VERSION=${version}`);
    }
  }
}

export function collectProjectionErrors(tree) {
  const errors = [];
  const version = readVersion(tree, errors);
  if (version === null) return { version: null, errors };

  for (const { id, path: filePath, field } of FIELD_DEFINITIONS) {
    if (!tree.exists(filePath)) {
      errors.push(`${id}: file ${filePath} is missing`);
      continue;
    }
    try {
      const actual = field.read(tree.read(filePath));
      if (actual === null) continue;
      if (actual !== version) {
        errors.push(`${id}=${JSON.stringify(actual)} does not match VERSION=${version}`);
      }
    } catch (error) {
      errors.push(error.message);
    }
  }

  // Release index must link the current version's scope document.
  if (!tree.exists(PROJECTION_PATHS.releaseIndex)) {
    errors.push(`release index: ${PROJECTION_PATHS.releaseIndex} is missing`);
  } else if (!tree.read(PROJECTION_PATHS.releaseIndex).includes(`](v${version}-scope.md)`)) {
    errors.push(`release index: ${PROJECTION_PATHS.releaseIndex} has no entry linking v${version}-scope.md`);
  }

  // Root Compose must not let a host LUCY_VERSION override the image identity.
  if (tree.exists(PROJECTION_PATHS.compose)) {
    const compose = tree.read(PROJECTION_PATHS.compose);
    const lines = compose.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const match = /^(\s+)environment:\s*$/.exec(lines[i]);
      if (!match) continue;
      const indent = match[1].length;
      for (let j = i + 1; j < lines.length; j += 1) {
        const line = lines[j];
        if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
        const leading = /^\s*/.exec(line)[0].length;
        if (leading <= indent) break;
        if (/^\s*LUCY_VERSION\s*:/.test(line)) {
          errors.push("docker-compose.yml must not set runtime LUCY_VERSION; use the image-baked ENV from the Dockerfile ARG");
          i = lines.length;
          break;
        }
      }
    }
  }

  checkArgChain(tree, errors, version);
  return { version, errors };
}

// ---------------------------------------------------------------------------
// Changelog / placeholder ledger rendering for the opening patch
// ---------------------------------------------------------------------------

export function renderChangelogOpen(text, { line, oldVersion, newVersion }) {
  if (new RegExp(`^## ${escapeRegExp(newVersion)}\\s*$`, "m").test(text)) {
    fail("CHANGELOG.md", `heading ## ${newVersion} already exists`);
  }
  if (text.includes(PREVIEW_MARKER)) {
    fail("CHANGELOG.md", "another preview marker already exists");
  }
  const devLine = new RegExp(`The development version on \`[^\`]+\` is \`${escapeRegExp(oldVersion)}\`\\.`, "m");
  const devMatches = [...text.matchAll(new RegExp(devLine.source, "gm"))];
  if (devMatches.length !== 1) {
    fail("CHANGELOG.md", `development version line for ${oldVersion} must occur exactly once`);
  }
  let next = text.replace(devLine, `The development version on \`${line}\` is \`${newVersion}\`.`);
  const separator = /^---[ \t]*$/m.exec(next);
  if (!separator) fail("CHANGELOG.md", "missing `---` separator after the header");
  const insertAt = separator.index + separator[0].length;
  const section = [
    "",
    "",
    `## ${newVersion}`,
    "",
    PREVIEW_MARKER,
    "",
    `${PREVIEW_TEXT}。`,
    "",
    "---"
  ].join("\n");
  next = next.slice(0, insertAt) + section + next.slice(insertAt);
  return next;
}

export function renderPlaceholderLedger(version) {
  assertProductVersion(version);
  const ledger = {
    productVersion: version,
    releaseTag: `v${version}`,
    commit: "PENDING",
    releasedAt: null,
    deliveryPackage: null,
    runs: [],
    gates: [],
    noDeliveryReason: "开线占位：预览开发中，尚未发布，无交付包。",
    notes: [
      `独立版本开线占位：${version} 正在预览开发中，尚未发布。`,
      "未切 tag，未生成正式 release notes 或交付包；productionReady=false。"
    ]
  };
  return `${JSON.stringify(ledger, null, 2)}\n`;
}

export function renderReleaseIndexOpen(text, targetVersion) {
  const link = `(v${targetVersion}-scope.md)`;
  const lines = text.split("\n");
  const matches = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^- \[/.test(line) && line.includes(link));
  if (matches.length > 1) fail("release index", `multiple entries link v${targetVersion}-scope.md`);
  const canonical = `- [v${targetVersion}-scope.md](v${targetVersion}-scope.md) — **v${targetVersion} 范围单**（开发中，预览构建）；尚未发布，不构成放行。`;
  if (matches.length === 1) {
    lines[matches[0].index] = canonical;
    return lines.join("\n");
  }
  const heading = lines.findIndex((line) => /^## 文件\s*$/.test(line));
  if (heading === -1) fail("release index", "missing `## 文件` section to add the scope entry");
  let insertAt = heading + 1;
  while (insertAt < lines.length && lines[insertAt].trim() === "") insertAt += 1;
  lines.splice(insertAt, 0, canonical, "");
  return lines.join("\n");
}

/**
 * Render every projection change for opening `targetVersion` on `line` from
 * baseline `tree` (the B tree). Returns the changed files only; the caller
 * merges the scope-document status transition.
 */
export function renderOpenChanges(tree, targetVersion, { line = "main" } = {}) {
  const errors = [];
  const changes = new Map();
  const oldVersion = readVersion(tree, errors);
  if (oldVersion === null) return { oldVersion: null, changes, errors };
  try {
    assertProductVersion(targetVersion, "target version");
  } catch (error) {
    errors.push(error.message);
    return { oldVersion, changes, errors };
  }

  const working = new Map();
  for (const { id, path: filePath, field } of FIELD_DEFINITIONS) {
    if (!tree.exists(filePath)) {
      errors.push(`${id}: file ${filePath} is missing`);
      continue;
    }
    try {
      const base = working.has(filePath) ? working.get(filePath) : tree.read(filePath);
      const next = field.render(base, oldVersion, targetVersion);
      if (next !== base) {
        working.set(filePath, next);
        changes.set(filePath, next);
      }
    } catch (error) {
      errors.push(error.message);
    }
  }

  // Optional demo-split build-arg chain: only rendered when the script exposes
  // an anchored LUCY_VERSION default (the T3 entry chain may add it later).
  const splitPath = "scripts/demo/upgrade-demo-split.sh";
  if (tree.exists(splitPath)) {
    try {
      const base = working.get(splitPath) ?? tree.read(splitPath);
      const matches = [...base.matchAll(/--build-arg "LUCY_VERSION=\$\{LUCY_VERSION:-([^}]+)\}"/g)];
      if (matches.length > 1) {
        errors.push(`${splitPath}: multiple LUCY_VERSION build-arg anchors`);
      } else if (matches.length === 1) {
        if (matches[0][0] === undefined || !matches[0][0].startsWith("--build-arg")) {
          errors.push(`${splitPath}: invalid LUCY_VERSION anchor`);
        } else if (matches[0][1] !== oldVersion) {
          errors.push(`${splitPath} LUCY_VERSION default=${matches[0][1]} does not match VERSION=${oldVersion}`);
        } else {
          const next = base.replace(
            /--build-arg "LUCY_VERSION=\$\{LUCY_VERSION:-([^}]+)\}"/,
            (match) => match.replace(oldVersion, targetVersion)
          );
          working.set(splitPath, next);
          changes.set(splitPath, next);
        }
      }
    } catch (error) {
      errors.push(error.message);
    }
  }

  if (tree.exists(PROJECTION_PATHS.releaseIndex)) {
    try {
      const base = working.get(PROJECTION_PATHS.releaseIndex) ?? tree.read(PROJECTION_PATHS.releaseIndex);
      const next = renderReleaseIndexOpen(base, targetVersion);
      if (next !== base) {
        working.set(PROJECTION_PATHS.releaseIndex, next);
        changes.set(PROJECTION_PATHS.releaseIndex, next);
      }
    } catch (error) {
      errors.push(error.message);
    }
  } else {
    errors.push(`release index: ${PROJECTION_PATHS.releaseIndex} is missing`);
  }

  if (!tree.exists(PROJECTION_PATHS.changelog)) {
    errors.push("CHANGELOG.md is missing");
  } else {
    try {
      const base = tree.read(PROJECTION_PATHS.changelog);
      const next = renderChangelogOpen(base, { line, oldVersion, newVersion: targetVersion });
      changes.set(PROJECTION_PATHS.changelog, next);
    } catch (error) {
      errors.push(error.message);
    }
  }

  const ledgerPath = `docs/releases/v${targetVersion}.json`;
  if (tree.exists(ledgerPath)) {
    errors.push(`${ledgerPath} already exists; target version is already occupied`);
  } else {
    changes.set(ledgerPath, renderPlaceholderLedger(targetVersion));
  }

  return { oldVersion, changes, errors };
}

export { renderReleaseIndexOpen as renderReleaseIndex };
