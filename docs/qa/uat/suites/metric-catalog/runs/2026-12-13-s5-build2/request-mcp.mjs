// Only use the isolated fixture's own identity. Do not expose credentials in argv.
import { execFileSync } from "node:child_process";

const credential = process.env.LUCY_BUILD2_MCP_TOKEN;
delete process.env.LUCY_BUILD2_MCP_TOKEN;
if (!credential || /\s/.test(credential)) {
  throw new Error("请为隔离夹具注入 LUCY_BUILD2_MCP_TOKEN。");
}

const request = `
  const { credential, body } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  fetch("http://127.0.0.1:7879/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + credential },
    body: JSON.stringify(body)
  }).then(async r => console.log(JSON.stringify({httpStatus:r.status,body:await r.text()})))
    .catch(() => { process.exitCode = 1; });
`;

export function requestMcp(container, body) {
  const output = execFileSync("docker", ["exec", "-i", container, "node", "-e", request], {
    encoding: "utf8", input: JSON.stringify({ credential, body })
  });
  return JSON.parse(output);
}
