// Every replay uses fresh credentials. Never persist, log or pass them as arguments.
import { randomBytes } from "node:crypto";

function generate() {
  return randomBytes(24).toString("base64url") + "aA1!";
}

export const buildAdminPassword = process.env.LUCY_BUILD2_ADMIN_PASSWORD;
if (!buildAdminPassword || buildAdminPassword.length < 24) {
  throw new Error("请先为本次隔离测试设置随机的 LUCY_BUILD2_ADMIN_PASSWORD。");
}
delete process.env.LUCY_BUILD2_ADMIN_PASSWORD;
export const buildOwnerPassword = generate();
export const buildOpsPassword = generate();
