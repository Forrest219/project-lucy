import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import path from "node:path";

const pattern = /^(\d{10,13}-\d{1,10}-\d{1,10})\.(\d{9})\.(parent|fatal)\.json$/;
const actions = new Set(["unexpected_exit", "instance_stop", "cooldown_elapsed", "startup_deadline", "confirmed_stall"]);

const stallReasons = new Set(["unschedulable", "business_stall", "write_overdue", "requested"]);

/** Admit only the two fixed schemas. Never copy arbitrary files or error text into the bundle. */
export async function readExitEvidence(root: string | null, since: number, until: number) {
  const rows: object[] = [];
  let rejected = 0;
  if (!root) return { rows, rejected };
  const dir = path.join(root, "runtime-exits");
  let names: string[];
  try {
    names = (await readdir(dir)).filter(name => pattern.test(name)).sort().reverse();
  } catch (error) {
    return { rows, rejected: (error as NodeJS.ErrnoException).code === "ENOENT" ? 0 : 1 };
  }
  rejected = Math.max(0, names.length - 64);
  for (const name of names.slice(0, 64)) {
    const [, batch, gen, kind] = pattern.exec(name)!;
    try {
      const handle = await open(path.join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 2048) { rejected++; continue; }
        const buf = Buffer.alloc(2049);
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
        if (bytesRead !== stat.size) { rejected++; continue; }
        const record = JSON.parse(buf.toString("utf8", 0, bytesRead));
        const { pid, generation, tsMs, status, action, parentSignal, origin } = record;
        if (record.batch !== batch || record.kind !== kind || generation !== Number(gen) || generation < 1 ||
            !Number.isSafeInteger(pid) || pid < 1 || !Number.isSafeInteger(tsMs)) {
          rejected++; continue;
        }
        if (tsMs < since || tsMs > until) continue;
        const base = { batch, generation, pid, tsMs, kind };
        if (kind === "parent" && Number.isInteger(status) && status >= 0 && status <= 255 &&
            actions.has(action) && ["none", "TERM", "KILL"].includes(parentSignal)) {
          const row = { ...base, status, action, parentSignal };
          const { reasons } = record;
          if (reasons === undefined) {
            rows.push(row); // Older supervisors have no subreason.
          } else if (action === "confirmed_stall" && Array.isArray(reasons) &&
              reasons.length > 0 && reasons.length <= stallReasons.size &&
              reasons.every(code => stallReasons.has(code)) && new Set(reasons).size === reasons.length) {
            rows.push({ ...row, reasons });
          } else {
            // Flag incomplete evidence while retaining the independently valid wait status.
            rejected++;
            rows.push(row);
          }
        } else if (kind === "fatal" && ["uncaughtException", "unhandledRejection"].includes(origin)) {
          rows.push({ ...base, origin });
        } else rejected++;
      } finally { await handle.close(); }
    } catch { rejected++; }
  }
  return { rows, rejected };
}
