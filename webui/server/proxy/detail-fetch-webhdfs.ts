import { createHash } from "node:crypto";

type Endpoint = { nameNode: string; dataNodes: readonly string[]; hdfsAuthority: string; reader: string };

const safePath = /^\/(?:[A-Za-z0-9_.=:@-]+\/)*[A-Za-z0-9_.=:@-]+$/;

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid HDFS response");
  return value as Record<string, unknown>;
}

export function createFrozenWebHdfs(endpoint: Endpoint) {
  const origin = new URL(endpoint.nameNode);
  const origins = new Set([origin.origin, ...endpoint.dataNodes.map((uri) => new URL(uri).origin)]);
  if (!/^https?:$/.test(origin.protocol) || origin.username || origin.password || origin.pathname !== "/"
    || !/^[a-zA-Z0-9._-]{1,128}$/.test(endpoint.reader)) throw new Error("Invalid HDFS reader endpoint");

  async function request(path: string, op: string, fsaction?: string) {
    const source = new URL(path);
    if (source.protocol !== "hdfs:" || source.host !== endpoint.hdfsAuthority
      || source.username || source.password || source.search || source.hash || !safePath.test(source.pathname)) {
      throw new Error("Invalid HDFS view location");
    }
    const url = new URL(`/webhdfs/v1${source.pathname}`, origin);
    url.searchParams.set("op", op);
    url.searchParams.set("user.name", endpoint.reader);
    if (fsaction) url.searchParams.set("fsaction", fsaction);
    const options = { redirect: "manual" as const, signal: AbortSignal.timeout(8000) };
    const response = await fetch(url, options);
    if (response.status !== 307 || op !== "OPEN") return response;
    await response.body?.cancel();
    const target = new URL(response.headers.get("location") ?? "");
    if (!origins.has(target.origin) || target.username || target.password
      || target.pathname !== url.pathname || target.searchParams.get("op") !== op) {
      throw new Error("Invalid HDFS DataNode redirect");
    }
    return fetch(target, options);
  }

  return {
    async list(path: string) {
      const result = await request(path, "LISTSTATUS");
      if (!result.ok) throw new Error("HDFS inventory unavailable");
      const list = asRecord(asRecord(await result.json()).FileStatuses).FileStatus;
      if (!Array.isArray(list)) throw new Error("Invalid HDFS file list");
      return list.map((value: unknown) => {
        const file = asRecord(value);
        const { pathSuffix, length, fileId, modificationTime } = file;
        if (file.type !== "FILE" || typeof pathSuffix !== "string" || typeof length !== "number"
          || typeof fileId !== "number" || typeof modificationTime !== "number") {
          throw new Error("Unverified HDFS file identity");
        }
        return { name: pathSuffix, length, fileId, modificationTime };
      });
    },
    async sha256(path: string) {
      const result = await request(path, "OPEN");
      if (!result.ok || !result.body) throw new Error("HDFS fixed view file unavailable");
      const hash = createHash("sha256");
      const reader = result.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) return hash.digest("hex");
        hash.update(value);
      }
    },
    async checkAccess(path: string, action: "read" | "write") {
      const result = await request(path, "CHECKACCESS", action === "read" ? "r--" : "-w-");
      if (result.ok) {
        await result.body?.cancel();
        return true;
      }
      if (result.status === 403 && asRecord(asRecord(await result.json()).RemoteException).exception === "AccessControlException") {
        return false;
      }
      throw new Error("HDFS view access could not be verified");
    }
  };
}
