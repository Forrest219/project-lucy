/** REQ-0178 §7.4. An opt-in, local, owner-provisioned host verifies a live
 * recipient out of band. No caller-controlled path, bearer, locator or inbox.
 * The host must bind the target lifetime and recipient independently of Lucy.
 * Both sides run as the service uid in a private, non-symlink directory. */
import { createConnection, type Socket } from "node:net";
import { lstat, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { planDigestOf } from "./ops-idempotency.js";

export interface Recipient {
  target_id: string;
  target_generation: string;
  recipient_uid: string;
  channel_id: string;
}

async function endpoint() {
  const dir = process.env.LUCY_PRIVATE_CREDENTIAL_DIR;
  if (!dir || !path.isAbsolute(dir) || (await realpath(dir)) !== dir) throw new Error("private_channel_missing");
  const file = path.join(dir, "receiver.sock");
  if (Buffer.byteLength(file) > 100) throw new Error("private_channel_invalid");
  const folder = await lstat(dir), socket = await lstat(file);
  if (!folder.isDirectory() || !socket.isSocket() || ![folder, socket].every(s =>
    s.uid === process.geteuid?.() && (s.mode & 0o077) === 0)) throw new Error("private_channel_invalid");
  return { file, stamp: planDigestOf([folder.dev, folder.ino, socket.dev, socket.ino, socket.ctimeMs]) };
}

function exchange(socket: Socket, body: object): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const fail = () => { clean(); socket.destroy(); reject(new Error("private_channel_unavailable")); };
    const timer = setTimeout(fail, 2000);
    let line = "";
    function read(chunk: Buffer) {
      line += chunk.toString("utf8");
      if (line.length > 2048) return fail();
      if (!line.includes("\n")) return;
      try {
        const value = JSON.parse(line);
        if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
        clean();
        resolve(value);
      } catch { fail(); }
    }
    function clean() {
      clearTimeout(timer);
      socket.off("data", read).off("close", fail).off("error", fail);
    }
    socket.on("data", read).once("close", fail).once("error", fail);
    socket.write(JSON.stringify(body) + "\n");
  });
}

export async function openCredentialChannel(target: Recipient) {
  const { file, stamp } = await endpoint();
  const socket = createConnection(file);
  socket.on("error", () => socket.destroy());
  const close = () => socket.destroy();
  const check = async () => {
    if (socket.destroyed || (await endpoint()).stamp !== stamp) throw new Error("private_channel_changed");
    const challenge = randomUUID();
    const reply = await exchange(socket, { type: "verify", challenge, target_id: target.target_id });
    if (reply.challenge !== challenge || reply.verified !== true ||
        !Object.entries(target).every(([k, v]) => reply[k] === v)) throw new Error("recipient_unverified");
  };
  try {
    await check();
    let used = false;
    return { stamp, close, check, deliver: async (operationId: string, token: string, expiresAt: number,
      onDispatch: () => void | Promise<void>) => {
      // Re-challenge the original peer after the final authority read. Re-stat
      // after its reply with no asynchronous gap before the single socket.write.
      await check();
      if ((await endpoint()).stamp !== stamp || used || socket.destroyed || Date.now() >= expiresAt) return false;
      used = true;
      // The durable dispatch fence must settle before the only socket write.
      await onDispatch();
      const receipt = await exchange(socket, { type: "deliver", operation_id: operationId, ...target, token });
      return receipt.received === true && receipt.operation_id === operationId &&
        Object.entries(target).every(([k, v]) => receipt[k] === v);
    } };
  } catch {
    close();
    throw new Error("private_channel_unavailable");
  }
}
