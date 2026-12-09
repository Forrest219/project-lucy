#!/usr/bin/env node
// Bootstrap the first admin if needed, then log in and store the session cookie (0600).
// Usage: node admin-session.mjs <cookie-out-file>
// Secrets are read from files and never printed.
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";

const [cookieOut] = process.argv.slice(2);
const B = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const adminId = "uat-owner";
const password = readFileSync(`${os.homedir()}/.lucy-uat/w1a/admin-password`, "utf8").trim();
const bootstrapToken = readFileSync(new URL("../../deploy/compose/secrets/webui-bootstrap-token", import.meta.url), "utf8").trim();

const boot = await fetch(`${B}/api/auth/bootstrap`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-lucy-bootstrap-token": bootstrapToken },
  body: JSON.stringify({ adminId, displayName: "UAT Owner", password })
});
const bootBody = await boot.json().catch(() => ({}));
console.log(JSON.stringify({ step: "bootstrap", status: boot.status, code: bootBody.error?.code ?? null }));

const login = await fetch(`${B}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ adminId, password })
});
const setCookie = login.headers.getSetCookie?.() ?? [];
const session = setCookie.map((c) => c.split(";")[0]).find((c) => c.includes("="));
console.log(JSON.stringify({ step: "login", status: login.status, cookie: Boolean(session) }));
if (login.status !== 200 || !session) process.exit(1);
writeFileSync(cookieOut, session, { mode: 0o600 });
