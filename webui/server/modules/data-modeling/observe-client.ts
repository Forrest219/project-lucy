import { createHash, createPrivateKey, randomUUID, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request } from "node:https";
import { SignJWT } from "jose";

export interface ObservationGrant {
  endpoint: string;
  issuer: string;
  audience: string;
  certFile: string;
  caFile: string;
  keyFile: string;
  signingKeyFile: string;
  subject: string;
  deploymentId: string;
  sessionRef: string;
  epoch: number;
  products: string[];
  actions: string[];
  fingerprint: string;
}

// No redirects, credential forwarding, environment proxies or fallback to the legacy SPI token.
export async function observeGet(ctx: ObservationGrant, path: string, signal: AbortSignal, search?: string) {
  const [cert, key, ca, signingKey] = await Promise.all(
    [ctx.certFile, ctx.keyFile, ctx.caFile, ctx.signingKeyFile].map((file) => readFile(file, { signal }))
  );
  const headers: Record<string, string> = { Accept: "application/json" };
  if (search) headers["X-Observe-Search"] = search;
  if (path !== "/spi/capabilities") {
    const digest = createHash("sha256").update(new X509Certificate(cert).raw).digest("base64url");
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      cnf: { "x5t#S256": digest },
      deployment_id: ctx.deploymentId,
      session_ref: ctx.sessionRef,
      host_epoch: ctx.epoch,
      products: ctx.products,
      actions: ctx.actions
    })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(ctx.issuer)
      .setAudience(ctx.audience)
      .setSubject(ctx.subject)
      .setIssuedAt(now)
      .setExpirationTime(now + 30)
      .setJti(randomUUID())
      .sign(createPrivateKey(signingKey));
    headers.Authorization = "Bearer " + token;
  }
  signal.throwIfAborted();
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const req = request(
      ctx.endpoint,
      { method: "GET", signal, path, cert, key, ca, rejectUnauthorized: true, headers },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) {
            resolve({ status: 502, body: null });
            res.destroy();
          } else chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(Buffer.concat(chunks)));
            resolve({ status: res.statusCode ?? 502, body });
          } catch {
            resolve({ status: 502, body: null });
          }
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}
