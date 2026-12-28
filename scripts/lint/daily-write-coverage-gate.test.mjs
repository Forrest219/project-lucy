import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { evaluateCoverage, scanSource } from "./daily-write-coverage-gate.mjs";

describe("daily-write-coverage-gate", () => {
  it("detects fs writes only from fs imports and ignores unrelated same-name helpers", () => {
    const unrelated = `
      const rename = (from: string, to: string) => ({ from, to });
      rename("a", "b");
    `;
    assert.deepEqual(scanSource(unrelated, "sample.ts"), []);

    const src = `
      import { rename, writeFile } from "node:fs/promises";
      export async function save(file: string) {
        await writeFile(file, "x", "utf8");
        await rename(file, file + ".bak");
      }
    `;
    const writes = scanSource(src, "sample.ts");
    assert.deepEqual(writes.map((write) => write.kind), ["file", "file"]);
    assert.equal(writes[0].admitted, false);
  });

  it("tracks SQLite write execution through statement variables and ignores prepare-only code", () => {
    const src = `
      const INSERT_SQL = "INSERT INTO t (id) VALUES (?)";
      const stmt = db.prepare(INSERT_SQL);
      const view = db.prepare(\`SELECT * FROM t WHERE id = ?\`);
      function write() { stmt.run(1); }
      function read() { view.get(1); }
      function ddl() { db.exec("CREATE TEMP TABLE scratch (id INTEGER)"); }
    `;
    const writes = scanSource(src, "sample.ts");
    assert.deepEqual(writes.map((write) => write.kind), ["sql-run"]);
  });

  it("treats lexical admission wrappers as covered, but not a read-only check", () => {
    const src = `
      import { writeFile } from "node:fs/promises";
      import { dailyAdmissionOpen, dailySqlite, dailyWrite } from "./daily-writer.js";
      async function covered(file: string, db: any) {
        await dailyAdmissionOpen("background");
        await dailyWrite("file-write", () => writeFile(file, "x"));
        await dailySqlite(db, "purge", () => db.prepare("DELETE FROM t").run());
      }
      async function uncovered(file: string) {
        if (!(await dailyAdmissionOpen("background"))) return;
        await writeFile(file, "x");
      }
    `;
    const writes = scanSource(src, "sample.ts");
    assert.equal(writes.length, 3);
    assert.deepEqual(writes.map((write) => write.admitted), [true, true, false]);
  });

  it("does not count deferred callbacks or argument expressions as admitted", () => {
    const src = `
      import { writeFile } from "node:fs/promises";
      import { dailySqlite, dailyWrite } from "./daily-writer.js";
      async function run(db: any) {
        await dailySqlite(db, "purge", () => {
          setTimeout(() => writeFile("a", "x"), 1);
        });
        await dailySqlite(db, "purge", () => Promise.resolve().then(() => writeFile("b", "x")));
        await dailyWrite("file-write", async () => {
          await queueMicrotask(() => writeFile("c", "x"));
        });
        await dailySqlite(db, "purge", sideEffect(writeFile("d", "x")));
        await dailySqlite(db, "purge", () => {
          writeFile("e", "x");
        });
      }
    `;
    const writes = scanSource(src, "sample.ts");
    assert.deepEqual(writes.map((write) => write.admitted), [false, false, false, false, true]);
  });

  it("enforces the allowlist ratchet and reports shrinkable entries", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "daily-write-gate-"));
    try {
      mkdirSync(path.join(dir, "webui/server"), { recursive: true });
      writeFileSync(
        path.join(dir, "webui/server/demo.ts"),
        `import { writeFile } from "node:fs/promises";\nexport const w = (p: string) => writeFile(p, "x");\n`,
        "utf8"
      );
      const rootDir = path.join(dir, "webui/server");
      const base = { repoRoot: dir };
      const unlisted = evaluateCoverage({ ...base, rootDir, allowlist: { entries: [] } });
      assert.equal(unlisted.violations.length, 1);
      assert.equal(unlisted.violations[0].file, "webui/server/demo.ts");

      const allowed = evaluateCoverage({
        ...base,
        rootDir,
        allowlist: {
          entries: [{ file: "webui/server/demo.ts", categories: ["pending-coverage"], evidence: "fixture", maxUncovered: 1 }]
        }
      });
      assert.deepEqual(allowed.violations, []);

      const exceeded = evaluateCoverage({
        ...base,
        rootDir,
        allowlist: {
          entries: [{ file: "webui/server/demo.ts", categories: ["pending-coverage"], evidence: "fixture", maxUncovered: 0 }]
        }
      });
      assert.equal(exceeded.violations.length, 1);

      const shrinkable = evaluateCoverage({
        ...base,
        rootDir,
        allowlist: {
          entries: [{ file: "webui/server/demo.ts", categories: ["pending-coverage"], evidence: "fixture", maxUncovered: 2 }]
        }
      });
      assert.deepEqual(shrinkable.violations, []);
      assert.equal(shrinkable.shrinkable[0].actual, 1);
      assert.equal(shrinkable.shrinkable[0].allowed, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects allowlist entries without a known category or evidence", () => {
    const result = evaluateCoverage({
      allowlist: {
        entries: [
          { file: "webui/server/demo.ts", categories: ["made-up"], evidence: "x", maxUncovered: 1 },
          { file: "webui/server/other.ts", categories: ["ticketed"], evidence: "  ", maxUncovered: 1 }
        ]
      }
    });
    assert.equal(result.configErrors.length, 2);
  });
});
