/**
 * REQ-0270 RC2 · real mysql2 client against a controlled loopback createServer.
 * Integration-marked: no customer hosts/credentials; local TCP only.
 */
import { createServer } from "net";
import { afterEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2";
import { recoveryForRawDetailExecution } from "./detail-recovery.js";

type Mode =
  | "success"
  | "handshake-stall"
  | "handshake-delay"
  | "catalog-reject"
  | "mid-read-disconnect"
  | "sql-reject";

const state = vi.hoisted(() => ({
  port: 0,
  mode: "success" as Mode,
  handshakeDelayMs: 200
}));

vi.mock("../catalog-show.js", () => ({
  readDirectConnectionConfig: vi.fn(async () => ({
    host: "127.0.0.1",
    port: state.port,
    user: "rc2",
    password: "rc2",
    unsupportedOptions: [] as string[]
  }))
}));

import { readDorisDetailRows } from "./detail-fetch-doris.js";

type ControlledServer = {
  close(): Promise<void>;
};

async function listenPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      if (!addr || typeof addr === "string") {
        probe.close();
        reject(new Error("no port"));
        return;
      }
      const port = addr.port;
      probe.close(() => resolve(port));
    });
  });
}

type LoopbackServer = {
  listen(port: number, host: string, cb: (err?: Error) => void): void;
  close(cb?: (error?: Error, count?: number) => void): void;
};

async function startControlledServer(mode: Mode): Promise<ControlledServer> {
  state.mode = mode;
  state.port = await listenPort();
  // mysql2 Server/Connection typings omit the server-protocol helpers used here.
  type ServerConn = {
    on(event: string, handler: (...args: unknown[]) => void): void;
    serverHandshake(hello: Record<string, unknown>): void;
    writeError(packet: { code: number; message: string }): void;
    writeOk(packet: { affectedRows: number }): void;
    writeColumns(columns: Array<Record<string, unknown>>): void;
    writeTextRow(row: string[]): void;
    writeEof(): void;
    stream: { destroy(): void };
  };
  const server = mysql.createServer((raw) => {
    const conn = raw as unknown as ServerConn;
    if (mode === "handshake-stall") {
      conn.on("error", () => {});
      return;
    }

    const beginHandshake = () => {
      conn.serverHandshake({
        protocolVersion: 10,
        serverVersion: "rc2-mock-5.7.0",
        connectionId: 1,
        statusFlags: 2,
        characterSet: 33,
        capabilityFlags: 0xf7ff
      });
    };

    if (mode === "handshake-delay") {
      setTimeout(beginHandshake, state.handshakeDelayMs);
    } else {
      beginHandshake();
    }

    conn.on("query", (sql: unknown) => {
      const text = String(sql);
      if (/^SWITCH\b/i.test(text)) {
        if (mode === "catalog-reject") {
          conn.writeError({ code: 1105, message: "catalog denied" });
          return;
        }
        conn.writeOk({ affectedRows: 0 });
        return;
      }
      if (mode === "sql-reject") {
        conn.writeError({ code: 1064, message: "You have an error in your SQL syntax" });
        return;
      }
      if (mode === "mid-read-disconnect") {
        try {
          conn.writeColumns([
            {
              catalog: "def",
              schema: "rc2",
              table: "t",
              orgTable: "t",
              name: "c",
              orgName: "c",
              characterSet: 33,
              columnLength: 10,
              columnType: 0x03,
              flags: 0,
              decimals: 0
            }
          ]);
        } catch {
          // ignore write races
        }
        setImmediate(() => {
          try {
            conn.stream.destroy();
          } catch {
            // ignore
          }
        });
        return;
      }
      const columns = [
        {
          catalog: "def",
          schema: "rc2",
          table: "t",
          orgTable: "t",
          name: "c",
          orgName: "c",
          characterSet: 33,
          columnLength: 10,
          columnType: 0x03,
          flags: 0,
          decimals: 0
        }
      ];
      conn.writeColumns(columns);
      conn.writeTextRow(["1"]);
      conn.writeEof();
    });

    conn.on("error", () => {});
  }) as unknown as LoopbackServer;

  await new Promise<void>((resolve, reject) => {
    server.listen(state.port, "127.0.0.1", (err?: Error) => {
      if (err) reject(err);
      else resolve();
    });
  });

  return {
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      })
  };
}

let active: ControlledServer | null = null;

afterEach(async () => {
  if (active) {
    await active.close();
    active = null;
  }
});

describe("REQ-0270 RC2 mysql2 loopback (integration)", () => {
  it("success returns rows after real handshake", async () => {
    active = await startControlledServer("success");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1 AS c", 5, {
      traceId: "loop_success"
    });
    expect(result).toEqual({ rows: [[1]] });
  });

  it("short handshake delay recovers within the original 12s budget", async () => {
    active = await startControlledServer("handshake-delay");
    const started = Date.now();
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1 AS c", 5, {
      traceId: "loop_delay"
    });
    const elapsed = Date.now() - started;
    expect(result).toEqual({ rows: [[1]] });
    expect(elapsed).toBeGreaterThanOrEqual(state.handshakeDelayMs - 20);
    expect(elapsed).toBeLessThan(12_000);
  });

  it("handshake stall classifies as connect (not catalog_switch/read)", async () => {
    active = await startControlledServer("handshake-stall");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1 AS c", 5, {
      catalog: "hive_x",
      traceId: "loop_stall"
    });
    expect(result).toMatchObject({
      truncated: true,
      detailExecution: {
        stage: "connect",
        dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
      }
    });
    const cause = (result as { detailExecution: { cause: string } }).detailExecution.cause;
    expect(["deadline", "driver_error"]).toContain(cause);
  }, 20_000);

  it("catalog switch reject is catalog_switch/driver_error with not_sent", async () => {
    active = await startControlledServer("catalog-reject");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1 AS c", 5, {
      catalog: "hive_x",
      traceId: "loop_switch"
    });
    expect(result).toMatchObject({
      truncated: true,
      detailExecution: {
        stage: "catalog_switch",
        cause: "driver_error",
        dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
      }
    });
  });

  it("clear server SQL reject is read/driver_error with sent → failed", async () => {
    active = await startControlledServer("sql-reject");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT BAD", 5, {
      traceId: "loop_sql"
    });
    expect(result).toMatchObject({
      truncated: true,
      detailExecution: {
        stage: "read",
        cause: "driver_error",
        dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
      }
    });
    const recovery = recoveryForRawDetailExecution({
      detailExecution: (result as { detailExecution: Parameters<typeof recoveryForRawDetailExecution>[0]["detailExecution"] })
        .detailExecution,
      traceId: "loop_sql"
    });
    expect(recovery?.executionStatus).toBe("failed");
  });

  it("mid-read server disconnect is read/interrupt + unconfirmed → unknown", async () => {
    active = await startControlledServer("mid-read-disconnect");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1 AS c", 5, {
      traceId: "loop_disconnect"
    });
    expect(result).toMatchObject({
      truncated: true,
      detailExecution: {
        stage: "read",
        cause: "interrupt",
        dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" }
      }
    });
    const recovery = recoveryForRawDetailExecution({
      detailExecution: (result as { detailExecution: Parameters<typeof recoveryForRawDetailExecution>[0]["detailExecution"] })
        .detailExecution,
      traceId: "loop_disconnect"
    });
    expect(recovery?.executionStatus).toBe("unknown");
  });
});
