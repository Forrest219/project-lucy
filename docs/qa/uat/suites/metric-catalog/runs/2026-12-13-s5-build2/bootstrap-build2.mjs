import { execFileSync } from "node:child_process";
import { buildAdminPassword } from "./run-credentials.mjs";

const base = "http://127.0.0.1:55251";
const bootstrap = execFileSync("docker", [
  "exec", "lucy-s5-build2-20261213-lucy-1", "cat", "/run/secrets/webui_bootstrap_token"
], { encoding: "utf8" }).trim();
if (!bootstrap) throw new Error("缺少隔离测试引导密钥。");
const response = await fetch(base + "/api/auth/bootstrap", {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(15000),
  headers: { "content-type": "application/json", origin: base, "x-lucy-bootstrap-token": bootstrap },
  body: JSON.stringify({ adminId: "s5b2_admin", displayName: "Build2 Admin", password: buildAdminPassword })
});
if (!response.ok) throw new Error("引导失败，HTTP " + response.status);
console.log("reset=ok bootstrap=" + response.status);
