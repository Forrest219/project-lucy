import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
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

  const rejectionCases: Array<[string, string, Record<string, unknown>]> = [
    ["inline password", baseLines().replace("password: file:.ktx/secrets/tblu-password", "password: plain"), { status: "unavailable", reason: "unsupported_option", optionKey: "password" }],
    ["missing password file", baseLines().replace(".ktx/secrets/tblu-password", ".ktx/secrets/missing-password"), { status: "unavailable", reason: "file_ref_missing" }],
    ["socket option", baseLines("    socket: /tmp/mysql.sock"), { status: "unavailable", reason: "unsupported_option", optionKey: "socket" }],
    ["socket_path option", baseLines("    socket_path: /tmp/mysql.sock"), { status: "unavailable", reason: "unsupported_option", optionKey: "socket" }],
    ["url option", baseLines("    url: mysql://db/tblu"), { status: "unavailable", reason: "unsupported_option", optionKey: "url" }],
    ["dsn option", baseLines("    dsn: mysql://db/tblu"), { status: "unavailable", reason: "unsupported_option", optionKey: "dsn" }],
    ["insecure option", baseLines("    insecure: true"), { status: "unavailable", reason: "unsupported_option", optionKey: "insecure" }],
    ["invalid charset", baseLines("    charset: bad-charset!"), { status: "unavailable", reason: "unsupported_option", optionKey: "charset" }],
    ["conflicting wire protocol", baseLines("    wire_protocol: postgres"), { status: "unavailable", reason: "config_conflict" }],
    ["invalid port", baseLines().replace("port: 3307", "port: 0"), { status: "unavailable", reason: "config_invalid" }]
  ];
  it.each(rejectionCases)("rejects %s as a controlled configuration failure", async (_name, yaml, expected) => {
    await writeConfig(yaml);
    expect(await readPlainMysqlDetailConnection(input())).toEqual(expected);
  });

  it.each([
    ["Asia/Shanghai", "+08:00"],
    ["Asia/Hong_Kong", "+08:00"],
    ["Asia/Macau", "+08:00"],
    ["Asia/Taipei", "+08:00"],
    ["Asia/Singapore", "+08:00"],
    ["Asia/Kuala_Lumpur", "+08:00"],
    ["Asia/Tokyo", "+09:00"],
    ["Asia/Seoul", "+09:00"],
    ["Asia/Kolkata", "+05:30"],
    ["Asia/Calcutta", "+05:30"],
    ["UTC", "Z"],
    ["Etc/UTC", "Z"],
    ["local", "local"],
    ["+08:00", "+08:00"]
  ])("maps controlled timezone %s to %s", async (zone, expected) => {
    await writeConfig(baseLines(`    timezone: ${zone}`));
    const result = await readPlainMysqlDetailConnection(input());
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.snapshot.timezone).toBe(expected);
  });

  it.each([
    "America/New_York",
    "Europe/London",
    "GMT+8",
    "local+8",
    "asia/shanghai"
  ])("rejects unsupported timezone %s with controlled optionKey", async (zone) => {
    await writeConfig(baseLines(`    timezone: ${zone}`));
    expect(await readPlainMysqlDetailConnection(input())).toEqual({
      status: "unavailable",
      reason: "unsupported_option",
      optionKey: "timezone"
    });
  });

  it("rejects weak TLS material paths, password traversal and symlinks with controlled optionKeys", async () => {
    await writeConfig(baseLines("    ssl: true\n    ssl_ca: ../outside-ca.pem"));
    expect(await readPlainMysqlDetailConnection(input())).toEqual({
      status: "unavailable",
      reason: "unsupported_option",
      optionKey: "tls_material"
    });

    await symlink(path.join(root, "certs", "ca.pem"), path.join(root, "certs", "link.pem"));
    await writeConfig(baseLines("    ssl: true\n    ssl_ca: certs/link.pem"));
    expect(await readPlainMysqlDetailConnection(input())).toEqual({
      status: "unavailable",
      reason: "unsupported_option",
      optionKey: "tls_material"
    });

    await writeConfig(baseLines().replace("file:.ktx/secrets/tblu-password", "file:../outside-secret"));
    expect(await readPlainMysqlDetailConnection(input())).toEqual({
      status: "unavailable",
      reason: "unsupported_option",
      optionKey: "password"
    });

    await symlink(
      path.join(root, ".ktx", "secrets", "tblu-password"),
      path.join(root, ".ktx", "secrets", "link-password")
    );
    await writeConfig(baseLines().replace("file:.ktx/secrets/tblu-password", "file:.ktx/secrets/link-password"));
    expect(await readPlainMysqlDetailConnection(input())).toEqual({
      status: "unavailable",
      reason: "unsupported_option",
      optionKey: "password"
    });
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

    const tlsFailures: Array<[string, Record<string, unknown>]> = [
      ["    ssl: false\n    sslmode: require", { status: "unavailable", reason: "config_conflict" }],
      ["    ssl: true\n    rejectUnauthorized: false", { status: "unavailable", reason: "unsupported_option", optionKey: "reject_unauthorized" }],
      ["    ssl: true\n    ssl_unknown: 1", { status: "unavailable", reason: "unsupported_option", optionKey: "ssl_option" }],
      ["    ssl: true\n    ca: missing-ca.pem", { status: "unavailable", reason: "file_ref_missing" }],
      ["    ssl: false\n    sslmode: insecure", { status: "unavailable", reason: "unsupported_option", optionKey: "sslmode" }],
      ["    ssl:\n      ca: certs/ca.pem\n      bogus: 1", { status: "unavailable", reason: "unsupported_option", optionKey: "ssl_option" }],
      ["    ssl: true\n    ssl_min_version: TLSv9", { status: "unavailable", reason: "unsupported_option", optionKey: "ssl_option" }],
      ["    ssl: true\n    ssl_max_version: v1.2", { status: "unavailable", reason: "unsupported_option", optionKey: "ssl_option" }],
      ["    ssl: 123", { status: "unavailable", reason: "unsupported_option", optionKey: "ssl" }],
      ["    tls: 123", { status: "unavailable", reason: "unsupported_option", optionKey: "tls" }]
    ];
    for (const [extra, expected] of tlsFailures) {
      await writeConfig(baseLines(extra));
      expect(await readPlainMysqlDetailConnection(input())).toEqual(expected);
    }
  });
});
