import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import {
  CATEGORY,
  classifyPath,
  detectContentCategories,
  formatFindings,
  scanBuffer,
  scanCi,
  scanPrePush,
  scanStaged,
} from "./evidence-redaction-gate.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = path.join(HERE, "evidence-redaction-gate.mjs");
const ROOT = path.resolve(HERE, "../..");

const JOINED = (parts, separator = "") => parts.join(separator);
const KEY = (parts) => JOINED(parts);

const synthetic = {
  aws: "AKIA" + "ABCDEFGHIJKLMNOP",
  gh: "ghp_" + "a".repeat(36),
  bearerValue: "AbCdEf0123456789" + "GhIjKlMnOpQrStUvWx",
  pemLine: JOINED(["-----BEGIN", "RSA", "PRIVATE", "KEY-----"], " "),
  assignmentLine:
    KEY(["pass", "word"]) + " = " + JSON.stringify("S3cr3t-Value-123"),
  bearerLine: JOINED(["Authorization:", "Bearer", "AbCdEf0123456789GhIjKlMnOpQrStUvWx"], " "),
  flagLine: JOINED(["--", "token", "=", "SyntheticFlagValue123"]),
  connectionLine:
    "postgres" + "://" + "user:" + "DbSecret123" + "@db:5432/app",
  procLine: JOINED(["/proc/", "4242", "/cmdline"]),
  receiptMarker: String.fromCharCode(0x7b7e, 0x53d1, 0x56de, 0x6267),
  receiptFile: JOINED(["issuance", "receipt"], "-") + ".json",
  payloadAssignment: JOINED(["tok", "en"]) + " = " + JSON.stringify("SyntheticReceiptToken123"),
  normalReceipt: JSON.stringify({ status: "PASS", cases: 3 }),
};

const ALL_CATEGORIES = Object.values(CATEGORY);

function assertOnlyPathAndCategory(output) {
  const lines = output.split("\n").filter((line) => line.trim().length > 0);
  for (const line of lines) {
    assert.match(line, /^.+: .+$/);
    const category = line.slice(line.lastIndexOf(": ") + 2);
    assert.ok(ALL_CATEGORIES.includes(category), `unexpected diagnostic line: ${line}`);
  }
}

function assertHasDiagnostic(output, pathPattern) {
  const lines = output.split("\n").filter((line) => line.trim().length > 0);
  assert.ok(
    lines.some((line) => {
      if (!pathPattern.test(line)) return false;
      const category = line.slice(line.lastIndexOf(": ") + 2);
      return ALL_CATEGORIES.includes(category);
    }),
    `missing path/category diagnostic for ${pathPattern}`,
  );
}

function assertNoLeak(output, secrets) {
  for (const secret of secrets) {
    assert.ok(!output.includes(secret), "matched content leaked into diagnostics");
  }
}

function runGate(args, { cwd = ROOT, env = {} } = {}) {
  const result = spawnSync(process.execPath, [GATE, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.ifError(result.error);
  return result;
}

function makeRepo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-redaction-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const repo = path.join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  const env = {
    ...process.env,
    LUCY_SKIP_HOOKS: "0",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };
  delete env.NODE_TEST_CONTEXT;
  function git(...args) {
    return spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", env });
  }
  function ok(...args) {
    const result = git(...args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
  }
  ok("init", "-q", "--template=", "-b", "main");
  ok("config", "user.name", "Lucy redaction fixture");
  ok("config", "user.email", "fixture@example.invalid");
  ok("config", "commit.gpgsign", "false");
  return {
    dir,
    repo,
    env,
    git,
    ok,
    write(relativePath, content) {
      const target = path.join(repo, relativePath);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
    },
  };
}

function installHooks(repo) {
  mkdirSync(path.join(repo, ".githooks"), { recursive: true });
  mkdirSync(path.join(repo, "scripts/gates"), { recursive: true });
  for (const file of [
    ".githooks/pre-commit",
    ".githooks/pre-push",
    ".githooks/snapshot.sh",
    "scripts/gates/evidence-redaction-gate.mjs",
    "scripts/gates/evidence-archive.py",
  ]) {
    const target = path.join(repo, file);
    copyFileSync(path.join(ROOT, file), target);
    if (file.startsWith(".githooks/")) chmodSync(target, 0o755);
  }
  writeFileSync(
    path.join(repo, "scripts/gates/run-spec-suite.sh"),
    "#!/usr/bin/env bash\nexit 0\n",
  );
  chmodSync(path.join(repo, "scripts/gates/run-spec-suite.sh"), 0o755);
}

function tarHeader(name, content) {
  const header = Buffer.alloc(512, 0);
  header.write(name.slice(0, 100), 0, 100, "utf8");
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(content.length.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write("        ", 148, 8, "ascii");
  header.write("0", 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return header;
}

function makeTar(entries) {
  const chunks = [];
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    chunks.push(tarHeader(name, data));
    chunks.push(data);
    const padding = (512 - (data.length % 512)) % 512;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

describe("path classification", () => {
  it("blocks private runtime files but keeps demo templates and examples", () => {
    assert.ok(classifyPath(".ktx/secrets/db-password").some((x) => x.category === CATEGORY.PRIVATE_FILE));
    assert.ok(classifyPath("webui/config/access.yaml").some((x) => x.category === CATEGORY.PRIVATE_FILE));
    assert.ok(classifyPath("ktx.yaml").some((x) => x.category === CATEGORY.PRIVATE_FILE));
    assert.ok(classifyPath(".env").some((x) => x.category === CATEGORY.PRIVATE_FILE));
    assert.ok(classifyPath("certs/server.pem").some((x) => x.category === CATEGORY.PRIVATE_FILE));
    assert.ok(classifyPath("webui-bootstrap-token").some((x) => x.category === CATEGORY.PRIVATE_FILE));

    for (const allowed of [
      "webui/config/access.yaml.example",
      "examples/docker-demo/project-template/ktx.yaml",
      "examples/docker-demo/project-template/webui/config/access.yaml",
      "customer-config.example/ktx.yaml",
      "scripts/uat/req0246-multi-engine/project-template/webui/config/access.yaml",
      "docs/qa/uat/suites/sqlite-connection-full-loop/runs/r1/evidence/access.yaml",
      ".env.example",
    ]) {
      assert.deepEqual(classifyPath(allowed), [], `demo/example path was blocked: ${allowed}`);
    }
  });

  it("classifies UAT issuance documents and process cmdline paths", () => {
    const receiptPath = "docs/qa/uat/suites/demo/runs/r1/" + synthetic.receiptFile;
    assert.ok(classifyPath(receiptPath).some((x) => x.category === CATEGORY.UAT_RECEIPT));
    assert.ok(
      classifyPath("docs/qa/uat/suites/demo/runs/r1/proc/4242/cmdline").some(
        (x) => x.category === CATEGORY.PROCESS_ARGUMENTS,
      ),
    );
  });
});

describe("content detection", () => {
  it("detects fixed credentials and keeps placeholders out", () => {
    const found = detectContentCategories(
      [synthetic.pemLine, synthetic.assignmentLine, synthetic.bearerLine, synthetic.connectionLine].join("\n"),
      "docs/qa/uat/suites/demo/runs/r1/evidence/note.txt",
    );
    assert.ok(found.includes(CATEGORY.CREDENTIAL_LITERAL));

    const placeholder = detectContentCategories(
      KEY(["pass", "word"]) + " = " + '"CHANGE_ME_PLACEHOLDER"',
      "docs/qa/uat/suites/demo/runs/r1/evidence/note.txt",
    );
    assert.ok(!placeholder.includes(CATEGORY.CREDENTIAL_LITERAL));
  });

  it("detects process-argument captures without printing their values", () => {
    const raw = [synthetic.procLine, synthetic.flagLine].join("\n");
    const found = detectContentCategories(raw, "docs/qa/uat/suites/demo/runs/r1/process.txt");
    assert.ok(found.includes(CATEGORY.PROCESS_ARGUMENTS));

    const nulJoined = ["node", JOINED(["--", "token"]), "SyntheticNulValue123"].join("\0");
    assert.ok(
      detectContentCategories(
        nulJoined,
        "docs/qa/uat/suites/demo/runs/r1/args.bin",
      ).includes(CATEGORY.PROCESS_ARGUMENTS),
    );
    const argvJson = JSON.stringify({
      argv: [JOINED(["--", "token"]), "SyntheticArgvValue123"],
    });
    assert.ok(
      detectContentCategories(
        argvJson,
        "docs/qa/uat/suites/demo/runs/r1/args.json",
      ).includes(CATEGORY.PROCESS_ARGUMENTS),
    );

    const formatted = formatFindings([
      { path: "docs/qa/uat/suites/demo/runs/r1/process.txt", category: CATEGORY.PROCESS_ARGUMENTS },
    ]);
    assertNoLeak(formatted, [synthetic.flagLine, "SyntheticFlagValue123"]);
  });

  it("detects UAT issuance markers but not an ordinary receipt", () => {
    const receiptPath = "docs/qa/uat/suites/demo/runs/r1/" + synthetic.receiptFile;
    const marked = detectContentCategories(
      synthetic.receiptMarker + "\n" + synthetic.payloadAssignment,
      receiptPath,
    );
    assert.ok(marked.includes(CATEGORY.UAT_RECEIPT));

    const plain = detectContentCategories(
      synthetic.normalReceipt,
      "docs/qa/uat/suites/demo/runs/r1/receipt.json",
    );
    assert.deepEqual(plain, []);
  });

  it("treats bare numeric token limits as non-credentials", () => {
    const health = JSON.stringify({
      ok: true,
      data: {
        mcpCapacity: {
          limits: { token: 8, agent: 16, connection: 32, global: 48 },
          rejectedByScope: { token: 0, agent: 0 },
        },
      },
    });
    assert.deepEqual(
      detectContentCategories(
        health,
        "docs/qa/uat/suites/demo/runs/r1/hive-health.json",
      ),
      [],
    );
    // A quoted numeric string is still a credential literal.
    assert.ok(
      detectContentCategories(
        KEY(["tok", "en"]) + ' = "12345678"',
        "docs/qa/uat/suites/demo/runs/r1/note.txt",
      ).includes(CATEGORY.CREDENTIAL_LITERAL),
    );
  });
});

describe("archive scanning", () => {
  it("scans gzip evidence", () => {
    const archive = gzipSync(Buffer.from(synthetic.aws + "\n"));
    const findings = scanBuffer(
      archive,
      "docs/qa/uat/suites/demo/runs/r1/events.jsonl.gz",
    );
    assert.ok(
      findings.some(
        (item) =>
          item.path === "docs/qa/uat/suites/demo/runs/r1/events.jsonl.gz" &&
          item.category === CATEGORY.CREDENTIAL_LITERAL,
      ),
    );
    assertNoLeak(formatFindings(findings), [synthetic.aws]);
  });

  it("scans tar.gz members and enforces private member paths", () => {
    const archive = gzipSync(
      makeTar([
        ["proof/note.txt", synthetic.bearerLine + "\n"],
        [".ktx/secrets/db", "irrelevant\n"],
      ]),
    );
    const archivePath = "docs/qa/uat/suites/demo/runs/r1/raw-evidence.tar.gz";
    const findings = scanBuffer(archive, archivePath);
    assert.ok(
      findings.some(
        (item) =>
          item.path === archivePath + "!proof/note.txt" &&
          item.category === CATEGORY.CREDENTIAL_LITERAL,
      ),
    );
    assert.ok(
      findings.some(
        (item) =>
          item.path === archivePath + "!.ktx/secrets/db" &&
          item.category === CATEGORY.PRIVATE_FILE,
      ),
    );
    assertNoLeak(formatFindings(findings), [synthetic.bearerValue]);
  });

  it("accepts a clean archive and reports unreadable archives safely", () => {
    const clean = gzipSync(makeTar([["proof/note.txt", "status=ok\n"]]));
    assert.deepEqual(
      scanBuffer(clean, "docs/qa/uat/suites/demo/runs/r1/clean.tar.gz"),
      [],
    );
    const broken = scanBuffer(Buffer.from("not-a-gzip"), "docs/qa/uat/evidence/broken.gz");
    assert.ok(broken.some((item) => item.category === CATEGORY.ARCHIVE_UNREADABLE));
  });
});

describe("staged scanning", () => {
  it("blocks a staged secret from the index even when the working copy is clean", (t) => {
    const { repo, git, ok, write } = makeRepo(t);
    write("README.md", "initial\n");
    ok("add", "README.md");
    ok("commit", "-qm", "initial");

    const secretPath = "docs/qa/uat/suites/demo/runs/r1/evidence/note.txt";
    write(secretPath, synthetic.assignmentLine + "\n");
    ok("add", secretPath);
    write(secretPath, "clean working copy\n");

    const result = runGate(["--repo", repo, "--staged"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /docs\/qa\/uat\/suites\/demo\/runs\/r1\/evidence\/note\.txt: /);
    assertOnlyPathAndCategory(result.stderr);
    assertNoLeak(result.stdout + result.stderr, ["S3cr3t-Value-123"]);
    assert.equal(git("status", "--short").stdout.includes("AM " + secretPath), true);
  });

  it("blocks private files but accepts demo templates and placeholder env files", (t) => {
    const { repo, ok, write } = makeRepo(t);
    write("README.md", "initial\n");
    ok("add", "README.md");
    ok("commit", "-qm", "initial");

    write("webui/config/access.yaml", "tokens: []\n");
    ok("add", "webui/config/access.yaml");
    const blocked = runGate(["--repo", repo, "--staged"]);
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /webui\/config\/access\.yaml: /);
    assertOnlyPathAndCategory(blocked.stderr);
    ok("reset", "-q", "HEAD", "--", "webui/config/access.yaml");

    write(
      "examples/docker-demo/project-template/ktx.yaml",
      KEY(["pass", "word"]) + ": demo\n",
    );
    write("examples/docker-demo/project-template/webui/config/access.yaml", "tokens: []\n");
    write(".env.example", "PASSWORD=CHANGE_ME_PLACEHOLDER\n");
    ok("add", "examples", ".env.example");
    const allowed = runGate(["--repo", repo, "--staged"]);
    assert.equal(allowed.status, 0, allowed.stderr);
  });
});

describe("commit range and push coverage", () => {
  it("checks intermediate commits even when a later commit removes the secret", (t) => {
    const { repo, ok, write, git } = makeRepo(t);
    write("README.md", "base\n");
    ok("add", "README.md");
    ok("commit", "-qm", "base");
    const base = ok("rev-parse", "HEAD");

    const secretPath = "docs/qa/uat/suites/demo/runs/r1/events.jsonl";
    write(secretPath, JSON.stringify({ detail: synthetic.aws }) + "\n");
    ok("add", secretPath);
    ok("commit", "-qm", "add evidence");
    git("rm", "-q", secretPath);
    ok("commit", "-qm", "redact evidence");
    const head = ok("rev-parse", "HEAD");

    const range = runGate(["--repo", repo, "--range", base, head]);
    assert.equal(range.status, 1);
    assert.match(range.stderr, /docs\/qa\/uat\/suites\/demo\/runs\/r1\/events\.jsonl: /);
    assertOnlyPathAndCategory(range.stderr);
    assertNoLeak(range.stdout + range.stderr, [synthetic.aws]);

    const commit = runGate(["--repo", repo, "--commit", head]);
    assert.equal(commit.status, 0, commit.stderr);
  });

  it("handles a branch first push and no remote baseline", (t) => {
    const { repo, ok, write, git } = makeRepo(t);
    write("README.md", "base\n");
    ok("add", "README.md");
    ok("commit", "-qm", "base");

    const secretPath = "docs/qa/uat/suites/demo/runs/r1/token.json";
    write(secretPath, JSON.stringify({ value: synthetic.gh }) + "\n");
    ok("add", secretPath);
    ok("commit", "-qm", "add token");
    git("rm", "-q", secretPath);
    ok("commit", "-qm", "remove token");
    const head = ok("rev-parse", "HEAD");
    const zero = "0".repeat(40);

    const noBaseline = runGate(["--repo", repo, "--pre-push", head, zero]);
    assert.equal(noBaseline.status, 1);
    assert.match(noBaseline.stderr, /docs\/qa\/uat\/suites\/demo\/runs\/r1\/token\.json: /);
    assertOnlyPathAndCategory(noBaseline.stderr);
    assertNoLeak(noBaseline.stdout + noBaseline.stderr, [synthetic.gh]);

    const direct = scanPrePush(repo, head, zero);
    assert.ok(direct.some((item) => item.category === CATEGORY.CREDENTIAL_LITERAL));
  });

  it("falls back safely when the base is missing in a shallow clone", (t) => {
    const { dir, repo, ok, write } = makeRepo(t);
    write("README.md", "base\n");
    ok("add", "README.md");
    ok("commit", "-qm", "base");
    const base = ok("rev-parse", "HEAD");

    const secretPath = "docs/qa/uat/suites/demo/runs/r1/shallow.txt";
    write(secretPath, synthetic.bearerLine + "\n");
    ok("add", secretPath);
    ok("commit", "-qm", "secret at tip");

    const clone = path.join(dir, "shallow");
    const cloneEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
    delete cloneEnv.NODE_TEST_CONTEXT;
    const cloneResult = spawnSync(
      "git",
      ["clone", "-q", "--depth", "1", pathToFileURL(repo).href, clone],
      { encoding: "utf8", env: cloneEnv },
    );
    assert.equal(cloneResult.status, 0, cloneResult.stderr);

    const ci = runGate(["--repo", clone, "--range", base, "HEAD"]);
    assert.equal(ci.status, 1);
    assert.match(ci.stderr, /docs\/qa\/uat\/suites\/demo\/runs\/r1\/shallow\.txt: /);
    assertOnlyPathAndCategory(ci.stderr);
    assertNoLeak(ci.stdout + ci.stderr, [synthetic.bearerValue]);
  });

  it("reads CI pull-request ranges from the environment", (t) => {
    const { repo, ok, write, git } = makeRepo(t);
    write("README.md", "base\n");
    ok("add", "README.md");
    ok("commit", "-qm", "base");
    const base = ok("rev-parse", "HEAD");

    const secretPath = "docs/qa/uat/suites/demo/runs/r1/ci.txt";
    write(secretPath, synthetic.assignmentLine + "\n");
    ok("add", secretPath);
    ok("commit", "-qm", "secret");
    git("rm", "-q", secretPath);
    ok("commit", "-qm", "redact");
    const head = ok("rev-parse", "HEAD");

    const findings = scanCi(repo, {
      LUCY_REDACTION_EVENT: "pull_request",
      LUCY_REDACTION_BASE_SHA: base,
      LUCY_REDACTION_HEAD_SHA: head,
    });
    assert.ok(
      findings.some(
        (item) =>
          item.path === secretPath && item.category === CATEGORY.CREDENTIAL_LITERAL,
      ),
    );

    const cli = runGate(["--repo", repo, "--ci"], {
      env: {
        LUCY_REDACTION_EVENT: "pull_request",
        LUCY_REDACTION_BASE_SHA: base,
        LUCY_REDACTION_HEAD_SHA: head,
      },
    });
    assert.equal(cli.status, 1);
    assertOnlyPathAndCategory(cli.stderr);
    assertNoLeak(cli.stdout + cli.stderr, ["S3cr3t-Value-123"]);
  });
});

describe("repository hook wiring", () => {
  it("rejects a staged secret in pre-commit without leaking matched content", (t) => {
    const { env, repo, ok, write } = makeRepo(t);
    write("README.md", "initial\n");
    installHooks(repo);
    ok("add", ".");
    ok("-c", "core.hooksPath=/dev/null", "commit", "-qm", "initial");
    ok("config", "core.hooksPath", ".githooks");

    const secretPath = "docs/qa/uat/suites/demo/runs/r1/evidence/note.txt";
    write(secretPath, synthetic.pemLine + "\n");
    ok("add", secretPath);
    const commit = spawnSync("git", ["-C", repo, "commit", "-m", "secret"], {
      encoding: "utf8",
      env: { ...env, LUCY_SKIP_HOOKS: "0" },
    });
    assert.notEqual(commit.status, 0);
    assertHasDiagnostic(
      commit.stderr,
      /^docs\/qa\/uat\/suites\/demo\/runs\/r1\/evidence\/note\.txt: /,
    );
    assertNoLeak(commit.stdout + commit.stderr, [synthetic.pemLine]);
    assert.equal(ok("rev-list", "--count", "HEAD"), "1");

    ok("reset", "-q", "HEAD", "--", secretPath);
    rmSync(path.join(repo, secretPath), { force: true });
    write("docs/qa/uat/suites/demo/runs/r1/evidence/ok.txt", "status: PASS\n");
    ok("add", "docs/qa/uat/suites/demo/runs/r1/evidence/ok.txt");
    const clean = spawnSync("git", ["-C", repo, "commit", "-m", "clean"], {
      encoding: "utf8",
      env: { ...env, LUCY_SKIP_HOOKS: "0" },
    });
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.equal(ok("rev-list", "--count", "HEAD"), "2");
  });

  it("rejects an outgoing branch first push in pre-push", (t) => {
    const { dir, env, repo, ok, write } = makeRepo(t);
    const remote = path.join(dir, "remote.git");
    const initRemote = spawnSync(
      "git",
      ["init", "--bare", "-q", "--template=", remote],
      { encoding: "utf8", env },
    );
    assert.equal(initRemote.status, 0, initRemote.stderr);

    write("README.md", "initial\n");
    installHooks(repo);
    ok("add", ".");
    ok("-c", "core.hooksPath=/dev/null", "commit", "-qm", "initial");
    ok("config", "core.hooksPath", ".githooks");
    ok("remote", "add", "origin", remote);
    ok("-c", "core.hooksPath=/dev/null", "push", "-qu", "origin", "main");

    ok("switch", "-qc", "topic");
    const secretPath = "docs/qa/uat/suites/demo/runs/r1/push.txt";
    write(secretPath, synthetic.bearerLine + "\n");
    ok("add", secretPath);
    ok("-c", "core.hooksPath=/dev/null", "commit", "-qm", "outgoing secret");
    const push = spawnSync("git", ["-C", repo, "push", "origin", "topic"], {
      encoding: "utf8",
      env: { ...env, LUCY_SKIP_HOOKS: "0" },
    });
    assert.notEqual(push.status, 0);
    assertHasDiagnostic(
      push.stderr,
      /^docs\/qa\/uat\/suites\/demo\/runs\/r1\/push\.txt: /,
    );
    assertNoLeak(push.stdout + push.stderr, [synthetic.bearerValue]);
    const remoteTopic = spawnSync("git", ["-C", remote, "rev-parse", "--verify", "-q", "refs/heads/topic"], {
      encoding: "utf8",
    });
    assert.notEqual(remoteTopic.status, 0);
  });
});

describe("evidence policy", () => {
  it("permits redacted issuance receipts, fingerprints and runtime references", () => {
    const receipt = JSON.stringify({ written: true, token: "[REDACTED]", token_hint: "masked", token_hash: "a".repeat(64) });
    assert.deepEqual(scanBuffer(receipt, "docs/qa/uat/issuance-receipt.json"), []);
    assert.deepEqual(scanBuffer("签发回执已脱敏，保留状态。", "report.md"), []);
    assert.deepEqual(scanBuffer("password: buildAdminPassword", "docs/qa/uat/driver.mjs"), []);
    assert.deepEqual(scanBuffer("const secret = process.env.PRIVATE_VALUE;", "test.mjs"), []);
  });
  it("blocks credentials in templates, test fixtures, outputs and nested archives", () => {
    for (const path of [".env.example", "docs/qa/uat/driver.mjs", ".github/workflows/demo.yml", "inbox/results.log"]) {
      assert.ok(scanBuffer(synthetic.assignmentLine, path).length > 0);
    }
    const nested = gzipSync(gzipSync(Buffer.from(synthetic.bearerLine)));
    assert.ok(scanBuffer(nested, "raw.bin").some(item => item.category === CATEGORY.CREDENTIAL_LITERAL));
    const zip = spawnSync("python3", ["-I", "-c", [
      "import io, sys, zipfile",
      "data = io.BytesIO()",
      "with zipfile.ZipFile(data, 'w', zipfile.ZIP_DEFLATED) as z:",
      "    z.writestr('evidence.json', sys.stdin.buffer.read())",
      "sys.stdout.buffer.write(data.getvalue())",
    ].join("\n")], {input: synthetic.bearerLine});
    assert.equal(zip.status, 0);
    const findings = scanBuffer(zip.stdout, "evidence.zip");
    assert.ok(findings.some(item => item.category === CATEGORY.CREDENTIAL_LITERAL));
    assertNoLeak(formatFindings(findings), [synthetic.bearerValue]);
  });
  it("fails closed on an incomplete pull request range", () => {
    assert.throws(() => scanCi(ROOT, {LUCY_REDACTION_EVENT: "pull_request"}));
  });
});
