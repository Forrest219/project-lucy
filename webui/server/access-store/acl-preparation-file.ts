import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";

const PREPARATION_FORMAT = "lucy-acl-preparation-v1";
const FILE_NAME = "acl-preparation.v1.json";
const MAX_BYTES = 16 * 1024 * 1024;

type Envelope = {
  format: string;
  accessVersion: string;
  payload: string;
  checksum: string;
};

function checksum(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function validVersion(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function filePath(projectRoot: string): string {
  return path.join(projectRoot, ".ktx-ui", FILE_NAME);
}

/** The control process publishes a complete private preparation with one rename. */
export async function writeAclPreparationFile(projectRoot: string, accessVersion: string, bytes: Buffer): Promise<void> {
  if (!validVersion(accessVersion) || bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    throw new Error("invalid_policy_preparation");
  }
  const envelope: Envelope = {
    format: PREPARATION_FORMAT,
    accessVersion,
    payload: bytes.toString("base64"),
    checksum: checksum(bytes)
  };
  const destination = filePath(projectRoot);
  const parent = path.dirname(destination);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const temporary = `${destination}.tmp-${randomUUID()}`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(envelope), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, destination);
    const directory = await open(parent, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } finally {
    await rm(temporary, { force: true });
  }
}

/** The Proxy may read the exact version it independently proved. It never repairs the carrier. */
export async function readAclPreparationFile(projectRoot: string, accessVersion: string): Promise<Buffer | null> {
  if (!validVersion(accessVersion)) return null;
  try {
    const handle = await open(filePath(projectRoot), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || stats.nlink !== 1 || (stats.mode & 0o077) !== 0 ||
        (typeof process.getuid === "function" && stats.uid !== process.getuid()) ||
        stats.size > Math.ceil(MAX_BYTES / 3) * 4 + 2_048) return null;
      const envelope: unknown = JSON.parse(await handle.readFile("utf8"));
      if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return null;
      const record = envelope as Partial<Envelope>;
      if (record.format !== PREPARATION_FORMAT || record.accessVersion !== accessVersion ||
          typeof record.payload !== "string" || typeof record.checksum !== "string") return null;
      const bytes = Buffer.from(record.payload, "base64");
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES ||
          bytes.toString("base64") !== record.payload || checksum(bytes) !== record.checksum) return null;
      return bytes;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
