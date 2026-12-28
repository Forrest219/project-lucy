import type Database from "better-sqlite3";
import {
  dailySqlite,
  dailyWriterEnabled,
  isDailyWriteUnavailable,
  type DailySqliteOperation
} from "../runtime/daily-writer.js";
import type { SecurityFailure, SecurityResult } from "./types.js";

export function dailySecurityFailure(): SecurityFailure {
  return {
    ok: false,
    code: "SECURITY_STORE_UNAVAILABLE",
    reason: "busy",
    message: "daily_write_unavailable"
  };
}

/**
 * Admit a synchronous SecurityStore mutation with the current daily route.
 * The store method keeps its own transaction semantics (nested savepoints).
 */
export async function securityWrite<T>(
  store: { database: Database.Database },
  operation: DailySqliteOperation,
  body: () => SecurityResult<T>
): Promise<SecurityResult<T>> {
  if (!dailyWriterEnabled()) return body();
  if (!store.database.open) {
    return { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "closed", message: "security store is closed" };
  }
  try {
    return await dailySqlite(store.database, operation, body);
  } catch (error) {
    if (!store.database.open) {
      return { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "closed", message: "security store is closed" };
    }
    if (isDailyWriteUnavailable(error)) return dailySecurityFailure();
    throw error;
  }
}
