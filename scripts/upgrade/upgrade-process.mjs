#!/usr/bin/env node
// Bounded process groups for the Bash 3.2 upgrade entrypoint. Never log argv:
// snapshot arguments and caller-supplied commands may contain private data.
import { spawn, execFile } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { constants as osConstants } from 'node:os';

const execFileAsync = promisify(execFile);

export async function runCommand({
  command, args = [], stage, logDir, timeoutMs, deadlineMs = Infinity,
  heartbeatMs = 30_000, graceMs = 1000, env = process.env,
  stdout = process.stdout, stderr = process.stderr
}) {
  const started = Date.now();
  const limit = Math.min(timeoutMs, deadlineMs - started);
  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  const logFile = path.join(logDir, `${stage.replace(/[^a-zA-Z0-9_-]/g, '_')}.log`);
  let logFailed = false;
  let cancelForLogFailure = () => {};
  const persist = (file, data) => {
    if (logFailed) return;
    try { appendFileSync(file, data, { mode: 0o600 }); }
    catch (error) {
      logFailed = true;
      stderr.write(`[lucy-upgrade] stage=${stage} logging failed (${error.code}); refusing to continue without retained logs\n`);
      cancelForLogFailure();
    }
  };
  const log = data => persist(logFile, data);
  const event = data => persist(path.join(logDir, 'events.jsonl'),
    `${JSON.stringify({ stage, at: new Date().toISOString(), ...data })}\n`);
  const diagnostic = message => {
    const line = `[lucy-upgrade] stage=${stage} ${message}\n`;
    log(line);
    stderr.write(line);
  };
  event({ phase: 'start' });
  diagnostic(`start log=${logFile} budget_ms=${Math.max(0, Math.floor(limit))}`);
  if (logFailed) return 74;
  if (!(limit > 0)) {
    diagnostic('timeout (upgrade budget exhausted before command started)');
    event({ phase: 'end', exitCode: 124, timedOut: true, elapsedMs: 0 });
    return 124;
  }
  return await new Promise(resolve => {
    let cancelled = 0;
    let timedOut = false;
    let killTimer;
    let lastOutput = Date.now();
    const child = spawn(command, args, {
      env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']
    });
    const kill = signal => {
      if (!child.pid) return;
      try {
        if (process.platform === 'win32') child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch (error) { if (error.code !== 'ESRCH') diagnostic(`cancel failed: ${error.code}`); }
    };
    const cancel = code => {
      if (cancelled) return;
      cancelled = code;
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), graceMs);
    };
    cancelForLogFailure = () => cancel(74);
    const onInt = () => cancel(130);
    const onTerm = () => cancel(143);
    process.once('SIGINT', onInt);
    process.once('SIGTERM', onTerm);
    const timer = setTimeout(() => {
      timedOut = true;
      diagnostic('timeout; terminating this command process group');
      cancel(124);
    }, limit);
    const heartbeat = setInterval(() => {
      if (Date.now() - lastOutput >= heartbeatMs) diagnostic(`running elapsed_ms=${Date.now() - started}`);
    }, heartbeatMs);
    child.stdout.on('data', chunk => { lastOutput = Date.now(); log(chunk); stdout.write(chunk); });
    child.stderr.on('data', chunk => { lastOutput = Date.now(); log(chunk); stderr.write(chunk); });
    child.on('error', error => diagnostic(`could not start command: ${error.code}`));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      clearInterval(heartbeat);
      if (cancelled) kill('SIGKILL'); // A parent may exit while its descendants ignore TERM.
      process.removeListener('SIGINT', onInt);
      process.removeListener('SIGTERM', onTerm);
      cancelForLogFailure = () => {};
      const signalExit = signal ? 128 + (osConstants.signals[signal] ?? 0) : 127;
      let exitCode = cancelled || (Number.isInteger(code) && code >= 0 ? code : signalExit);
      const elapsedMs = Date.now() - started;
      diagnostic(`end exit=${exitCode} elapsed_ms=${elapsedMs}`);
      event({ phase: 'end', exitCode, timedOut, signal, elapsedMs });
      if (logFailed) exitCode = 74;
      resolve(exitCode);
    });
  });
}

export function isHealthReady(body, dockerHealth) {
  return body?.ok === true && body.data?.status === 'ok' &&
    body.data?.ktxRuntime?.ready === true && dockerHealth === 'healthy';
}

export async function waitForHealth({ url, container, expectedImage, timeoutMs, deadlineMs = Infinity }) {
  const started = Date.now();
  const deadline = Math.min(started + timeoutMs, deadlineMs);
  let last = 'not checked';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1, Math.min(5000, deadline - Date.now()))) });
      const body = await response.json();
      const { stdout } = await execFileAsync('docker', ['inspect', container, '--format',
        '{{.Image}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'],
      { encoding: 'utf8', timeout: Math.max(1, Math.min(5000, deadline - Date.now())) });
      const [image, health] = stdout.trim().split(/\s+/);
      if (image !== expectedImage) throw new Error('running container image does not match the built image');
      last = `http=${response.status} status=${body?.data?.status ?? 'unknown'} docker=${health}`;
      if (response.ok && isHealthReady(body, health)) {
        console.log(JSON.stringify({ status: 'ok', container, image, ktxRuntimeReady: true, elapsedMs: Date.now() - started }));
        return;
      }
    } catch (error) {
      if (error.message === 'running container image does not match the built image') throw error;
      last = error.name === 'TimeoutError' ? 'health request timed out' : 'health endpoint/inspect unavailable';
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, Math.max(0, deadline - Date.now()))));
  }
  throw new Error(`health timeout: ${last}; degraded is not ready`);
}

async function main() {
  const [mode, ...argv] = process.argv.slice(2);
  const flags = {};
  let command = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') { command = argv.slice(i + 1); break; }
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error('invalid upgrade-process arguments');
    flags[argv[i].slice(2)] = argv[++i];
  }
  const timeoutMs = Number(flags['timeout-seconds']) * 1000;
  if (!(timeoutMs > 0 && Number.isFinite(timeoutMs))) throw new Error('timeout-seconds must be positive');
  const deadlineMs = process.env.LUCY_UPGRADE_DEADLINE_MS ? Number(process.env.LUCY_UPGRADE_DEADLINE_MS) : Infinity;
  if (mode === 'run' && command.length && flags.stage && flags['log-dir']) {
    process.exitCode = await runCommand({ command: command[0], args: command.slice(1), stage: flags.stage,
      logDir: flags['log-dir'], timeoutMs, deadlineMs });
  } else if (mode === 'health' && flags.url && flags.container && flags['expected-image']) {
    await waitForHealth({ url: flags.url, container: flags.container, expectedImage: flags['expected-image'], timeoutMs, deadlineMs });
  } else throw new Error('invalid upgrade-process mode or missing arguments');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // A downstream log viewer closing must not discard the on-disk build log.
  for (const stream of [process.stdout, process.stderr]) stream.on('error', error => {
    if (error.code !== 'EPIPE') throw error;
  });
  main().catch(error => { console.error(`[lucy-upgrade] ${error.message}`); process.exitCode = 1; });
}
