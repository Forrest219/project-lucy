#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SOURCE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST = 'release.json';
const REQUIRED = ['SKILL.md', 'README.md', 'references/clients.md', 'references/recovery.md', 'scripts/lucy-connect.mjs', 'scripts/package.mjs', 'scripts/lib/bridge.mjs', 'scripts/lib/store.mjs', 'scripts/lib/native.mjs'];
const MAX_FILES = 256;
const MAX_BYTES = 20 * 1024 * 1024;
const FORBIDDEN = /^(?:test|tests|private|state|secrets?|node_modules|\.git)$/i;

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function safeRelative(relative) {
  return typeof relative === 'string' && /^[A-Za-z0-9_.\/-]+$/.test(relative)
    && !relative.startsWith('/') && !relative.includes('\\')
    && relative.split('/').every((part) => part && part !== '.' && part !== '..' && !FORBIDDEN.test(part));
}

async function checkedDirectory(dir) {
  const absolute = path.resolve(dir);
  const stat = await fs.lstat(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('PACKAGE_DIRECTORY_INVALID');
  // Canonicalize system aliases such as macOS /var -> /private/var. A symlink
  // used as the package root itself remains forbidden by lstat above.
  return await fs.realpath(absolute);
}

async function canonicalProspective(dir) {
  try { return await fs.realpath(dir); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(dir);
    if (parent === dir) throw error;
    return path.join(await canonicalProspective(parent), path.basename(dir));
  }
}

export const PACKAGE_KIND = 'mcp-client-connect-skill';

function validateMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || metadata.schemaVersion !== 1 || metadata.name !== 'lucy-connect'
      || metadata.packageKind !== PACKAGE_KIND
      || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(metadata.version ?? '')
      || metadata.minimumNodeMajor !== 22
      || metadata.lucyCompatibility !== '>=0.42.0 <0.43.0'
      || !Array.isArray(metadata.dependencies) || metadata.dependencies.length !== 0
      || !Array.isArray(metadata.clientTargets) || metadata.clientTargets.length === 0) fail('PACKAGE_METADATA_INVALID');
}

async function readManifest(root) {
  const file = path.join(root, MANIFEST);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) fail('PACKAGE_MANIFEST_INVALID');
  const bytes = await fs.readFile(file);
  let metadata;
  try { metadata = JSON.parse(bytes.toString('utf8')); } catch { fail('PACKAGE_MANIFEST_INVALID'); }
  validateMetadata(metadata);
  return { metadata, bytes };
}

async function walk(root, relative = '', { source = false } = {}) {
  const files = [];
  for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (source && (FORBIDDEN.test(entry.name) || entry.name.startsWith('.') || /\.test\.[cm]?js$/.test(entry.name))) continue;
    if (!safeRelative(rel)) fail('PACKAGE_PATH_INVALID');
    const stat = await fs.lstat(path.join(root, rel));
    if (stat.isSymbolicLink()) fail('PACKAGE_SYMLINK_REJECTED');
    if (stat.isDirectory()) files.push(...await walk(root, rel, { source }));
    else if (stat.isFile()) files.push(rel);
    else fail('PACKAGE_NONREGULAR_FILE');
    if (files.length > MAX_FILES) fail('PACKAGE_TOO_MANY_FILES');
  }
  return files.sort();
}

function payloadAllowed(relative) {
  if (['SKILL.md', 'README.md'].includes(relative)) return true;
  if (relative.startsWith('references/')) return /\.md$/.test(relative);
  return relative.startsWith('scripts/') && /\.mjs$/.test(relative) && !/\.test\.mjs$/.test(relative);
}

export async function buildPackage({ sourceDir = SOURCE_ROOT, outDir } = {}) {
  if (!outDir) fail('PACKAGE_OUTPUT_REQUIRED');
  const source = await checkedDirectory(sourceDir);
  const requestedOutput = path.resolve(outDir);
  const output = path.join(await canonicalProspective(path.dirname(requestedOutput)), path.basename(requestedOutput));
  if (output === source || output.startsWith(`${source}${path.sep}`)) fail('PACKAGE_OUTPUT_INSIDE_SOURCE');
  const { metadata } = await readManifest(source);
  const payload = (await walk(source, '', { source: true })).filter(payloadAllowed);
  if (REQUIRED.some((file) => !payload.includes(file))) fail('PACKAGE_REQUIRED_FILE_MISSING');
  const files = {};
  let totalBytes = 0;
  for (const relative of payload) {
    const bytes = await fs.readFile(path.join(source, relative));
    totalBytes += bytes.length;
    if (totalBytes > MAX_BYTES) fail('PACKAGE_TOO_LARGE');
    files[relative] = { sha256: digest(bytes), bytes: bytes.length };
  }
  const { files: _oldFiles, ...base } = metadata;
  const manifestBytes = Buffer.from(`${JSON.stringify({ ...base, files }, null, 2)}\n`);
  await fs.mkdir(path.dirname(output), { recursive: true });
  // Exclusive creation prevents replacing an existing user directory.
  await fs.mkdir(output, { mode: 0o755 });
  const written = [];
  try {
    for (const relative of payload) {
      const target = path.join(output, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const bytes = await fs.readFile(path.join(source, relative));
      if (digest(bytes) !== files[relative].sha256) fail('PACKAGE_SOURCE_CHANGED');
      await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o644 });
      written.push(target);
    }
    // A partial output has no manifest and cannot pass verification.
    await fs.writeFile(path.join(output, MANIFEST), manifestBytes, { flag: 'wx', mode: 0o644 });
    written.push(path.join(output, MANIFEST));
    return await verifyPackage({ dir: output, expectedManifestSha256: digest(manifestBytes) });
  } catch (error) {
    for (const target of written.reverse()) await fs.unlink(target).catch(() => {});
    const dirs = [...new Set(payload.map((file) => path.dirname(path.join(output, file))))].sort((a, b) => b.length - a.length);
    for (const dir of dirs) await fs.rmdir(dir).catch(() => {});
    await fs.rmdir(path.join(output, 'scripts')).catch(() => {});
    await fs.rmdir(output).catch(() => {});
    throw error;
  }
}

export async function verifyPackage({ dir, expectedManifestSha256 } = {}) {
  if (!dir) fail('PACKAGE_DIRECTORY_REQUIRED');
  if (expectedManifestSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedManifestSha256)) fail('PACKAGE_TRUST_DIGEST_INVALID');
  const root = await checkedDirectory(dir);
  const { metadata, bytes } = await readManifest(root);
  const manifestSha256 = digest(bytes);
  if (expectedManifestSha256 && expectedManifestSha256 !== manifestSha256) fail('PACKAGE_TRUST_DIGEST_MISMATCH');
  if (!metadata.files || typeof metadata.files !== 'object' || Array.isArray(metadata.files)) fail('PACKAGE_FILE_LIST_MISSING');
  const names = Object.keys(metadata.files).sort();
  if (names.length > MAX_FILES || REQUIRED.some((name) => !names.includes(name))) fail('PACKAGE_REQUIRED_FILE_MISSING');
  if (names.some((name) => !safeRelative(name) || name === MANIFEST || !payloadAllowed(name))) fail('PACKAGE_PATH_INVALID');
  const actual = (await walk(root)).filter((name) => name !== MANIFEST);
  if (JSON.stringify(names) !== JSON.stringify(actual)) fail('PACKAGE_FILE_LIST_MISMATCH');
  let totalBytes = 0;
  for (const relative of names) {
    const expected = metadata.files[relative];
    if (!expected || !/^[a-f0-9]{64}$/.test(expected.sha256 ?? '') || !Number.isSafeInteger(expected.bytes) || expected.bytes < 0) fail('PACKAGE_FILE_METADATA_INVALID');
    const stat = await fs.lstat(path.join(root, relative));
    totalBytes += stat.size;
    if (totalBytes > MAX_BYTES) fail('PACKAGE_TOO_LARGE');
    if (stat.size !== expected.bytes || digest(await fs.readFile(path.join(root, relative))) !== expected.sha256) fail('PACKAGE_FILE_DIGEST_MISMATCH');
  }
  return { dir: root, version: metadata.version, manifestSha256, fileCount: names.length, trusted: Boolean(expectedManifestSha256) };
}

async function main(args) {
  const [command, ...rest] = args;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--out', '--dir', '--sha256'].includes(rest[i]) || !rest[i + 1] || rest[i + 1].startsWith('--')) fail('PACKAGE_ARGUMENTS_INVALID');
    if (options[rest[i]] !== undefined) fail('PACKAGE_ARGUMENTS_INVALID');
    options[rest[i]] = rest[i + 1];
  }
  let result;
  if (command === 'build' && options['--out'] && Object.keys(options).length === 1) result = await buildPackage({ outDir: options['--out'] });
  else if (command === 'verify' && options['--dir'] && !options['--out']) result = await verifyPackage({ dir: options['--dir'], expectedManifestSha256: options['--sha256'] });
  else fail('PACKAGE_ARGUMENTS_INVALID');
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`Package operation failed: ${/^PACKAGE_[A-Z_]+$/.test(error.code ?? '') ? error.code : 'PACKAGE_IO_FAILED'}\n`);
    process.exitCode = 1;
  });
}
