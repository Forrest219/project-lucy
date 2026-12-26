import { execFileSync } from "node:child_process";

// These runners freeze processes and write fixtures. Check both transport
// endpoints and the writable volume before authenticating or injecting faults.
export function assertIsolatedStack({ container, web, mcp }, inspect = execFileSync) {
  if (!container || !/^[a-z0-9][a-z0-9._-]*$/i.test(container)) throw new Error("explicit test container required");
  const format = [
    '{{index .Config.Labels "com.docker.compose.project"}}',
    '{{index .Config.Labels "com.docker.compose.service"}}',
    '{{.Image}}', '{{.HostConfig.NanoCpus}}', '{{.HostConfig.Memory}}',
    '{{range .Mounts}}{{if eq .Destination "/data/lucy"}}{{.Name}}{{end}}{{end}}',
    '{{json .NetworkSettings.Ports}}'
  ].join("|");
  const info = inspect("docker", ["inspect", "--format", format, container], { encoding: "utf8", timeout: 15_000 });
  const [project, service, image, cpu, memory, volume, rawPorts] = info.trim().split("|");
  if (!/^lucy-uat-req0316-[a-z0-9-]+$/.test(project) || service !== "lucy"
      || !image || volume !== project + "_lucy-sqlite-demo-data"
      || cpu !== "2000000000" || memory !== "4294967296") {
    throw new Error("expected an isolated lucy-uat-req0316-* sqlite-demo project at 2C/4Gi");
  }
  const ports = JSON.parse(rawPorts);
  for (const [root, port, suffix] of [[web, "5174/tcp", ""], [mcp, "7879/tcp", "/mcp"]]) {
    const bindings = ports[port];
    if (bindings?.length !== 1 || bindings[0].HostIp !== "127.0.0.1"
        || root !== "http://127.0.0.1:" + bindings[0].HostPort + suffix) {
      throw new Error("expected loopback-only WebUI and MCP ports of the same container");
    }
  }
  return { project, image, volume, cpu, memory };
}
