import { createConnection } from "mysql2";
import { readDirectConnectionConfig } from "../catalog-show.js";
import { quoteMysqlIdent } from "../catalog-database.js";

type SqlValue = string | number | boolean | null;
type DorisReadResult = { rows: SqlValue[][] } | { truncated: true } | { tooWide: true; singleRowTooWide: boolean; fitRows: number };

const MAX_QUERY_BYTES = 8 * 1024 * 1024;
const MAX_QUERY_MS = 12_000;

/** Executes a bounded read produced by the server's approved detail planner. */
export async function readDorisDetailRows(
  projectRoot: string,
  connectionId: string,
  sql: string,
  maxRows: number,
  options?: { catalog?: string; expected?: { host?: string; port?: string | number; database?: string; externalCatalogName?: string | null }; leaseCurrent?: () => boolean }
): Promise<DorisReadResult> {
  const config = await readDirectConnectionConfig(projectRoot, connectionId, options?.expected);
  if (options?.catalog && !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(options.catalog)) return { truncated: true };
  if (options?.leaseCurrent && !options.leaseCurrent()) return { truncated: true };
  if (config.unsupportedOptions.length) return { truncated: true };

  return new Promise((resolve) => {
    const connection = createConnection({
      host: config.host, port: config.port, user: config.user, password: config.password,
      connectTimeout: MAX_QUERY_MS, multipleStatements: false, rowsAsArray: true,
      supportBigNumbers: true, bigNumberStrings: true, dateStrings: true
    });
    let finished = false;
    const timeout = setTimeout(() => finish({ truncated: true }), MAX_QUERY_MS);
    function finish(result: DorisReadResult) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      connection.destroy();
      resolve(result);
    }
    const rows: SqlValue[][] = [];
    let bytes = 0;
    connection.on("error", () => finish({ truncated: true }));
    const execute = () => {
      if (options?.leaseCurrent && !options.leaseCurrent()) { finish({ truncated: true }); return; }
      const request = connection.query({ sql, timeout: MAX_QUERY_MS, rowsAsArray: true });
      request.on("error", () => finish({ truncated: true }));
      request.on("result", (row: unknown) => {
        if (finished) return;
        if (!Array.isArray(row) || rows.length >= maxRows || !row.every((value) =>
          value === null || ["string", "number", "boolean"].includes(typeof value))) {
          finish({ truncated: true });
          return;
        }
        bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (bytes > MAX_QUERY_BYTES) {
          finish({ tooWide: true, singleRowTooWide: rows.length === 0, fitRows: rows.length });
          return;
        }
        rows.push(row);
      });
      request.on("end", () => finish({ rows }));
    };
    if (options?.catalog) {
      connection.query(`SWITCH ${quoteMysqlIdent(options.catalog)}`, (error) => {
        if (error) { finish({ truncated: true }); return; }
        execute();
      });
    } else execute();
  });
}
