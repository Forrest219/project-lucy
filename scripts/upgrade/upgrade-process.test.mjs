import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Writable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { runCommand, isHealthReady } from './upgrade-process.mjs';

const quiet = () => new Writable({ write(_chunk, _encoding, callback) { callback(); } });

test('mirror helper enforces explicit-source deadlines and checksum verification without network', () => {
  execFileSync('/bin/sh', [new URL('../runtime/docker-build-mirrors.test.sh', import.meta.url).pathname], { stdio: 'pipe' });
});

test('streams to the retained log before completion and preserves command exit', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lucy-process-'));
  try {
    const running = runCommand({ command: process.execPath,
      args: ['-e', 'console.log("build-progress");setTimeout(()=>process.exit(7),300)'],
      stage: 'build', logDir: dir, timeoutMs: 2000, heartbeatMs: 50, stdout: quiet(), stderr: quiet() });
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.match(readFileSync(path.join(dir, 'build.log'), 'utf8'), /build-progress/);
    assert.equal(await running, 7);
    const events = readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(events.at(-1).exitCode, 7);
    assert.equal(events.at(-1).timedOut, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('timeout cancels the command group including a descendant that ignores TERM', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lucy-cancel-'));
  const marker = path.join(dir, 'escaped');
  try {
    const descendant = `process.on('SIGTERM',()=>{});require('fs').writeFileSync(${JSON.stringify(marker + '.started')},'started');setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(marker)},'leaked'),700);`;
    const parent = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'inherit'});setInterval(()=>{},1000)`;
    const code = await runCommand({ command: process.execPath, args: ['-e', parent], stage: 'build', logDir: dir,
      timeoutMs: 200, graceMs: 50, heartbeatMs: 50, stdout: quiet(), stderr: quiet() });
    assert.equal(code, 124);
    assert.ok(existsSync(marker + '.started'), 'descendant must have started for cancellation to be meaningful');
    await new Promise(resolve => setTimeout(resolve, 750));
    assert.equal(existsSync(marker), false, 'descendant survived cancellation');
    assert.match(readFileSync(path.join(dir, 'build.log'), 'utf8'), /terminating this command process group/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an exhausted total budget does not start the next command', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lucy-expired-'));
  const marker = path.join(dir, 'started');
  try {
    const code = await runCommand({ command: process.execPath,
      args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'bad')`],
      stage: 'recreate', logDir: dir, timeoutMs: 1000, deadlineMs: Date.now() - 1,
      stdout: quiet(), stderr: quiet() });
    assert.equal(code, 124);
    assert.equal(existsSync(marker), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unwritable retained logs fail closed before starting a command', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lucy-no-log-'));
  const marker = path.join(dir, 'started');
  mkdirSync(path.join(dir, 'build.log'));
  try {
    const code = await runCommand({ command: process.execPath,
      args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'bad')`],
      stage: 'build', logDir: dir, timeoutMs: 1000, stdout: quiet(), stderr: quiet() });
    assert.equal(code, 74);
    assert.equal(existsSync(marker), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('HTTP envelope success cannot bypass degraded runtime or Docker starting', () => {
  const body = { ok: true, data: { status: 'ok', ktxRuntime: { ready: true } } };
  assert.equal(isHealthReady(body, 'healthy'), true);
  assert.equal(isHealthReady(body, 'starting'), false);
  assert.equal(isHealthReady({ ok: true, data: { status: 'degraded', ktxRuntime: { ready: false } } }, 'healthy'), false);
  assert.equal(isHealthReady({ ok: true }, 'healthy'), false);
});

test('a command terminated by a signal retains the conventional signal exit code', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lucy-signal-'));
  try {
    const code = await runCommand({ command: process.execPath,
      args: ['-e', 'process.kill(process.pid,"SIGTERM")'], stage: 'build', logDir: dir,
      timeoutMs: 1000, stdout: quiet(), stderr: quiet() });
    assert.equal(code, 143);
    assert.match(readFileSync(path.join(dir, 'events.jsonl'), 'utf8'), /"signal":"SIGTERM"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
