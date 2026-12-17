import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPackage, verifyPackage } from '../scripts/package.mjs';

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'lucy-connect-package-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const source = path.join(base, 'source');
  await fs.mkdir(path.join(source, 'scripts/lib'), { recursive: true });
  await fs.mkdir(path.join(source, 'references'));
  const metadata = { schemaVersion: 1, name: 'lucy-connect', packageKind: 'mcp-client-connect-skill', version: '0.1.0', minimumNodeMajor: 22, lucyCompatibility: '>=0.42.0 <0.43.0', dependencies: [], clientTargets: [{ client: 'codex', platforms: ['darwin'], status: 'development-target' }] };
  await fs.writeFile(path.join(source, 'release.json'), JSON.stringify(metadata));
  for (const file of ['SKILL.md', 'README.md', 'references/clients.md', 'references/recovery.md', 'scripts/lucy-connect.mjs', 'scripts/package.mjs', 'scripts/lib/bridge.mjs', 'scripts/lib/store.mjs', 'scripts/lib/native.mjs']) await fs.writeFile(path.join(source, file), `payload ${file}\n`);
  return { base, source, out: path.join(base, 'built') };
}

test('build produces an independent verified payload and excludes tests and private state', async (t) => {
  const { source, out } = await fixture(t);
  for (const folder of ['test', 'private', 'state', 'node_modules', 'scripts/secrets']) {
    await fs.mkdir(path.join(source, folder), { recursive: true });
    await fs.writeFile(path.join(source, folder, 'credential.json'), 'not-for-release');
  }
  await fs.writeFile(path.join(source, 'scripts/hidden.test.mjs'), 'not-for-release');
  const result = await buildPackage({ sourceDir: source, outDir: out });
  assert.equal(result.version, '0.1.0');
  assert.equal(result.trusted, true);
  assert.equal(result.fileCount, 9);
  assert.equal((await verifyPackage({ dir: out })).trusted, false);
  assert.deepEqual(await verifyPackage({ dir: out, expectedManifestSha256: result.manifestSha256 }), result);
  for (const folder of ['test', 'private', 'state', 'node_modules']) await assert.rejects(fs.stat(path.join(out, folder)), { code: 'ENOENT' });
});

test('verification rejects tampered, missing and undeclared payload files', async (t) => {
  const { source, out } = await fixture(t);
  await buildPackage({ sourceDir: source, outDir: out });
  const original = await fs.readFile(path.join(out, 'SKILL.md'));
  await fs.writeFile(path.join(out, 'SKILL.md'), 'modified');
  await assert.rejects(verifyPackage({ dir: out }), { code: 'PACKAGE_FILE_DIGEST_MISMATCH' });
  await fs.writeFile(path.join(out, 'SKILL.md'), original);
  await fs.writeFile(path.join(out, 'extra.mjs'), 'surprise');
  await assert.rejects(verifyPackage({ dir: out }), { code: 'PACKAGE_FILE_LIST_MISMATCH' });
  await fs.unlink(path.join(out, 'extra.mjs'));
  await fs.unlink(path.join(out, 'README.md'));
  await assert.rejects(verifyPackage({ dir: out }), { code: 'PACKAGE_FILE_LIST_MISMATCH' });
});

test('trusted external digest detects rewritten manifest and version metadata', async (t) => {
  const { source, out } = await fixture(t);
  const result = await buildPackage({ sourceDir: source, outDir: out });
  const manifest = JSON.parse(await fs.readFile(path.join(out, 'release.json'), 'utf8'));
  manifest.version = '0.1.1';
  await fs.writeFile(path.join(out, 'release.json'), JSON.stringify(manifest));
  await assert.rejects(verifyPackage({ dir: out, expectedManifestSha256: result.manifestSha256 }), { code: 'PACKAGE_TRUST_DIGEST_MISMATCH' });
  manifest.version = 'malformed-version';
  await fs.writeFile(path.join(out, 'release.json'), JSON.stringify(manifest));
  await assert.rejects(verifyPackage({ dir: out }), { code: 'PACKAGE_METADATA_INVALID' });
});

test('build rejects symlinks, source-contained output and existing output without replacing it', async (t) => {
  const { source, out, base } = await fixture(t);
  const outside = path.join(base, 'outside');
  await fs.writeFile(outside, 'outside-sentinel');
  await fs.symlink(outside, path.join(source, 'scripts/leak.mjs'));
  await assert.rejects(buildPackage({ sourceDir: source, outDir: out }), { code: 'PACKAGE_SYMLINK_REJECTED' });
  await fs.unlink(path.join(source, 'scripts/leak.mjs'));
  await assert.rejects(buildPackage({ sourceDir: source, outDir: path.join(source, 'dist') }), { code: 'PACKAGE_OUTPUT_INSIDE_SOURCE' });
  await fs.mkdir(out);
  await fs.writeFile(path.join(out, 'keep.txt'), 'keep');
  await assert.rejects(buildPackage({ sourceDir: source, outDir: out }), { code: 'EEXIST' });
  assert.equal(await fs.readFile(path.join(out, 'keep.txt'), 'utf8'), 'keep');
});

test('manifest traversal, self-hash and symlink payload are rejected', async (t) => {
  const { source, out, base } = await fixture(t);
  await buildPackage({ sourceDir: source, outDir: out });
  const file = path.join(out, 'release.json');
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  for (const bad of ['../outside', '/outside', 'scripts/../outside', 'release.json', 'scripts/private/key.mjs']) {
    const changed = structuredClone(manifest);
    changed.files[bad] = { sha256: '0'.repeat(64), bytes: 0 };
    await fs.writeFile(file, JSON.stringify(changed));
    await assert.rejects(verifyPackage({ dir: out }), { code: 'PACKAGE_PATH_INVALID' });
  }
  await fs.writeFile(file, JSON.stringify(manifest));
  await fs.writeFile(path.join(base, 'outside'), 'outside');
  await fs.unlink(path.join(out, 'scripts/lib/bridge.mjs'));
  await fs.symlink(path.join(base, 'outside'), path.join(out, 'scripts/lib/bridge.mjs'));
  await assert.rejects(verifyPackage({ dir: out }), { code: 'PACKAGE_SYMLINK_REJECTED' });
});
