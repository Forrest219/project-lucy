import test from "node:test";
import assert from "node:assert/strict";
import { checkKtxRlsVersionLock, LOCKED_KTX_VERSION } from "./ktx-rls-version-lock.mjs";

test("passes when Dockerfile ARG KTX_VERSION matches locked version", () => {
  const res = checkKtxRlsVersionLock(`FROM node:22\nARG KTX_VERSION=${LOCKED_KTX_VERSION}\n`);
  assert.equal(res.ok, true);
  assert.equal(res.actual, LOCKED_KTX_VERSION);
});

test("fails when Dockerfile ARG KTX_VERSION drifts", () => {
  const res = checkKtxRlsVersionLock("FROM node:22\nARG KTX_VERSION=0.17.0\n");
  assert.equal(res.ok, false);
  assert.equal(res.reason, "ktx_version_drift");
});

test("fails when Dockerfile is missing ARG KTX_VERSION", () => {
  const res = checkKtxRlsVersionLock("FROM node:22\n");
  assert.equal(res.ok, false);
  assert.equal(res.reason, "missing_arg_ktx_version");
});
