import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readPlainMysqlConnectionFamily,
  readPlainMysqlDetailConnection
} from "./plain-mysql-detail-connection.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-mysql-conn-"));
  await mkdir(path.join(root, ".ktx", "secrets"), { recursive: true });
  await mkdir(path.join(root, "certs"), { recursive: true });
  await writeFile(path.join(root, ".ktx", "secrets", "tblu-password"), "s3cret\n", "utf8");
  await writeFile(path.join(root, "certs", "ca.pem"), "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n", "utf8");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeConfig(connectionYaml: string, extra = "") {
  await writeFile(path.join(root, "ktx.yaml"), `connections:
  tblu:
${connectionYaml}
${extra}`, "utf8");
}

const baseLines = (extra = "") => `    driver: mysql
    host: db.internal
    port: 3307
    database: tblu
    username: lucy_readonly
    password: file:.ktx/secrets/tblu-password
    enabled_tables:
      - tblu.qm_dau_weather_month
${extra}`;

const input = () => ({ projectRoot: root, connectionId: "tblu", physicalTable: "tblu.qm_dau_weather_month" });

describe("REQ-0267 plain MySQL connection snapshot", () => {
  it("reads one authoritative snapshot and accepts driver-only plain MySQL", async () => {
    await writeConfig(baseLines());
    expect(await readPlainMysqlConnectionFamily(root, "tblu")).toEqual({ status: "ok", database: "tblu" });
    const result = await readPlainMysqlDetailConnection(input());
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.snapshot).toMatchObject({
      connectionId: "tblu", physicalTable: "tblu.qm_dau_weather_month",
      database: "tblu", table: "qm_dau_weather_month",
      host: "db.internal", port: 3307, user: "lucy_readonly",
      password: "s3cret\n", ssl: null
    });
    expect(result.snapshot.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("never routes unreadable or malformed configuration to grouped detail", async () => {
    for (const contents of [undefined, "connections: [", "connections: []", "connections:\n  tblu: false"]) {
      if (contents !== undefined) await writeFile(path.join(root, "ktx.yaml"), contents);
      const failure = { status: "unavailable", reason: "config_invalid" };
      expect(await readPlainMysqlConnectionFamily(root, "tblu")).toEqual(failure);
      expect(await readPlainMysqlDetailConnection(input())).toEqual(failure);
    }
  });

  it("leaves connections absent from ktx.yaml on the existing path", async () => {
    await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
    expect(await readPlainMysqlConnectionFamily(root, "tblu")).toEqual({ status: "not_applicable" });
    expect(await readPlainMysqlDetailConnection(input())).toEqual({ status: "not_applicable" });
  });

  it("invalidates the digest when the password file or connection changes", async () => {
    await writeConfig(baseLines());
    const first = await readPlainMysqlDetailConnection(input());
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    await writeFile(path.join(root, ".ktx", "secrets", "tblu-password"), "rotated\n", "utf8");
    const rotated = await readPlainMysqlDetailConnection(input());
    expect(rotated.status).toBe("ok");
    if (rotated.status !== "ok") return;
    expect(rotated.snapshot.digest).not.toBe(first.snapshot.digest);
    await writeConfig(baseLines().replace("db.internal", "db2.internal"));
    const moved = await readPlainMysqlDetailConnection(input());
    expect(moved.status).toBe("ok");
    if (moved.status !== "ok") return;
    expect(moved.snapshot.digest).not.toBe(rotated.snapshot.digest);
  });

  it("supports controlled env credential references and detects env rotation", async () => {
    await writeConfig(baseLines().replace("password: file:.ktx/secrets/tblu-password", "password: env:REQ0267_TEST_DB_PASSWORD"));
    const previous = process.env.REQ0267_TEST_DB_PASSWORD;
    try {
      process.env.REQ0267_TEST_DB_PASSWORD = "env-secret\n";
      const first = await readPlainMysqlDetailConnection(input());
      expect(first.status).toBe("ok");
      if (first.status !== "ok") return;
      expect(first.snapshot.password).toBe("env-secret\n");
      process.env.REQ0267_TEST_DB_PASSWORD = "env-secret-rotated";
      const rotated = await readPlainMysqlDetailConnection(input());
      expect(rotated.status).toBe("ok");
      if (rotated.status !== "ok") return;
      expect(rotated.snapshot.digest).not.toBe(first.snapshot.digest);
      delete process.env.REQ0267_TEST_DB_PASSWORD;
      expect(await readPlainMysqlDetailConnection(input())).toEqual({ status: "unavailable", reason: "env_ref_missing" });
    } finally {
      if (previous === undefined) delete process.env.REQ0267_TEST_DB_PASSWORD;
      else process.env.REQ0267_TEST_DB_PASSWORD = previous;
    }
  });

  it.each([
    ["inline password", baseLines().replace("password: file:.ktx/secrets/tblu-password", "password: plain"), "unsupported_option"],
    ["missing password file", baseLines().replace(".ktx/secrets/tblu-password", ".ktx/secrets/missing-password"), "file_ref_missing"],
    ["socket option", baseLines("    socket: /tmp/mysql.sock"), "unsupported_option"],
    ["dsn option", baseLines("    url: mysql://db/tblu"), "unsupported_option"],
    ["conflicting wire protocol", baseLines("    wire_protocol: postgres"), "config_conflict"],
    ["invalid port", baseLines().replace("port: 3307", "port: 0"), "config_invalid"]
  ])("rejects %s as a controlled configuration failure", async (_name, yaml, reason) => {
    await writeConfig(yaml);
    expect(await readPlainMysqlDetailConnection(input())).toEqual({ status: "unavailable", reason });
  });

  it("keeps explicit other engines and legacy catalog scopes not applicable", async () => {
    await writeConfig(`    driver: mysql
    engine: doris
    host: db.internal
    database: tblu
    username: u
    password: file:.ktx/secrets/tblu-password
    enabled_tables: [tblu.qm_dau_weather_month]`);
    expect(await readPlainMysqlDetailConnection(input())).toEqual({ status: "not_applicable" });
    await writeConfig(baseLines().replace("database: tblu", "database: hive.dw"));
    expect(await readPlainMysqlConnectionFamily(root, "tblu")).toEqual({ status: "not_applicable" });
  });

  it("requires exact enabled database.table and keeps non-default databases rejected", async () => {
    await writeConfig(baseLines());
    expect(await readPlainMysqlDetailConnection({ ...input(), physicalTable: "other.qm_dau_weather_month" }))
      .toEqual({ status: "unavailable", reason: "source_not_enabled" });
    await writeConfig(baseLines().replace("      - tblu.qm_dau_weather_month\n", "      - tblu.other\n"));
    expect(await readPlainMysqlDetailConnection(input()))
      .toEqual({ status: "unavailable", reason: "source_not_enabled" });
  });

  it("carries TLS material with mandatory chain/host validation and never falls back plaintext", async () => {
    await writeConfig(baseLines("    ssl: true\n    ssl_ca: certs/ca.pem"));
    const tls = await readPlainMysqlDetailConnection(input());
    expect(tls.status).toBe("ok");
    if (tls.status !== "ok") return;
    expect(tls.snapshot.ssl).toMatchObject({ rejectUnauthorized: true, servername: "db.internal" });
    expect(tls.snapshot.ssl?.ca?.toString("utf8")).toContain("BEGIN CERTIFICATE");
    await writeConfig(baseLines("    ssl: true\n    ssl_min_version: TLSv1.2\n    ssl_max_version: TLSv1.3"));
    const bounded = await readPlainMysqlDetailConnection(input());
    expect(bounded.status).toBe("ok");
    if (bounded.status === "ok") {
      expect(bounded.snapshot.ssl).toMatchObject({ minVersion: "TLSv1.2", maxVersion: "TLSv1.3" });
    }

    await writeConfig(baseLines("    sslmode: require"));
    const mode = await readPlainMysqlDetailConnection(input());
    expect(mode.status).toBe("ok");
    if (mode.status === "ok") expect(mode.snapshot.ssl).not.toBeNull();

    for (const [extra, reason] of [
      ["    ssl: false\n    sslmode: require", "config_conflict"],
      ["    ssl: true\n    rejectUnauthorized: false", "unsupported_option"],
      ["    ssl: true\n    ssl_unknown: 1", "unsupported_option"],
      ["    ssl: true\n    ca: missing-ca.pem", "file_ref_missing"],
      ["    ssl: false\n    sslmode: insecure", "unsupported_option"],
      ["    timezone: Asia/Shanghai", "unsupported_option"]
    ] as const) {
      await writeConfig(baseLines(extra));
      expect(await readPlainMysqlDetailConnection(input())).toEqual({ status: "unavailable", reason });
    }
  });
});
