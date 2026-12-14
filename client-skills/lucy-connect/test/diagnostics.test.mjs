import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { BridgeError, createHttpTransport } from '../scripts/lib/bridge.mjs';
import { diagnoseConnection } from '../scripts/lib/diagnostics.mjs';

/**
 * These are unit tests of the diagnostic contract. The fake transport below
 * exercises controlled failure shapes, and the loopback server exercises the
 * real HTTP transport. Neither is a host UAT: nothing here proves that a
 * client application loads the connection or answers a real question.
 */
const TOKEN = 'synthetic-diagnostic-credential-9f2b';
const SECRET = 'upstream-secret-2f9c-do-not-echo';
const ENDPOINT = 'https://lucy.example/mcp';

const initializeReply = (id = 1) => ({
  jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test', version: '1' } },
});
const toolsReply = (id = 2, names = ['lucy_query']) => ({
  jsonrpc: '2.0', id, result: { tools: names.map((name) => ({ name, inputSchema: { type: 'object' } })) },
});

/** A scripted transport: each step answers one method by name. */
function fakeTransport(plan, options = {}) {
  const sent = [];
  let closed = 0;
  const transport = {
    async send(message) {
      sent.push(message);
      const step = plan.find((entry) => entry.method === message.method);
      if (!step) throw new Error(`unexpected method ${message.method}`);
      if (step.error) throw step.error;
      return step.messages ? [...step.messages] : [];
    },
    async close() {
      closed += 1;
      options.onClose?.();
      if (options.closeError) throw options.closeError;
    },
  };
  return { transport, sent, closedCount: () => closed };
}

function handshakePlan() {
  return [
    { method: 'initialize', messages: [initializeReply()] },
    { method: 'notifications/initialized', messages: [] },
    { method: 'tools/list', messages: [toolsReply()] },
  ];
}

async function serve(t, handler) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = body ? JSON.parse(body) : undefined;
    try { await handler(req, res, message); }
    catch { res.writeHead(500); res.end('test failure'); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}/mcp`;
}

function json(res, value, headers = {}) {
  res.writeHead(200, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(value));
}

const failureKeys = ['diagnostic', 'phase', 'category', 'code', 'message', 'next', 'nextAction', 'hostVerified'];
const successKeys = [...failureKeys, 'toolCount'];

test('completes the handshake in order and reports the tool count', async () => {
  const { transport, sent } = fakeTransport(handshakePlan());
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.deepEqual(sent.map((message) => message.method), ['initialize', 'notifications/initialized', 'tools/list']);
  assert.deepEqual(sent.map((message) => message.id), [1, undefined, 2]);
  assert.equal(result.diagnostic, 'reachable');
  assert.equal(result.phase, 'discovery');
  assert.equal(result.category, 'none');
  assert.equal(result.code, 'DIAG_REACHABLE');
  assert.equal(result.toolCount, 1);
  assert.equal(result.hostVerified, false);
  assert.deepEqual(Object.keys(result), successKeys);
});

test('never asks for business data and never claims the host is connected', async () => {
  const { transport, sent } = fakeTransport(handshakePlan());
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(sent.some((message) => /^(tools\/call|resources\/|prompts\/)/u.test(message.method ?? '')), false);
  assert.equal(result.hostVerified, false);
  assert.match(result.next, /不代表宿主已接通/u);
});

test('classifies transport failures by kind without echoing upstream text', async () => {
  const cases = [
    { kind: 'authentication', code: -32001, category: 'authentication', diag: 'DIAG_AUTHENTICATION_FAILED' },
    { kind: 'permission', code: -32003, category: 'permission', diag: 'DIAG_PERMISSION_DENIED' },
    { kind: 'session', code: -32002, category: 'session', diag: 'DIAG_SESSION_UNAVAILABLE' },
    { kind: 'network', code: -32000, category: 'network', diag: 'DIAG_NETWORK_UNREACHABLE' },
    { kind: 'timeout', code: -32000, category: 'timeout', diag: 'DIAG_TIMEOUT' },
    { kind: 'cancelled', code: -32800, category: 'cancelled', diag: 'DIAG_CANCELLED' },
  ];
  for (const entry of cases) {
    const { transport } = fakeTransport([{ method: 'initialize', error: new BridgeError(entry.code, `upstream ${SECRET}`, entry.kind) }]);
    const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
    assert.equal(result.diagnostic, 'failed');
    assert.equal(result.phase, 'initialize');
    assert.equal(result.category, entry.category);
    assert.equal(result.code, entry.diag);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
    assert.deepEqual(Object.keys(result), failureKeys);
  }
});

test('reports network problems as unverified network or certificate causes', async () => {
  const { transport } = fakeTransport([{ method: 'initialize', error: new BridgeError(-32000, `certificate for ${SECRET}`, 'network') }]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.category, 'network');
  assert.match(result.message, /网络/u);
  assert.match(result.message, /证书/u);
  assert.match(result.message, /待核查/u);
  assert.equal(/证书已/u.test(result.message), false);
  assert.equal(result.nextAction, 'check-network-and-certificate');
});

test('reports a cancelled request without treating it as a service fault', async () => {
  const { transport, closedCount } = fakeTransport([{ method: 'initialize', error: new BridgeError(-32800, 'cancelled', 'cancelled') }]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.category, 'cancelled');
  assert.equal(result.nextAction, 'retry-on-request');
  assert.equal(closedCount(), 1);
});

test('classifies protocol error responses of initialize and tools/list', async () => {
  const initializeError = fakeTransport([{ method: 'initialize', messages: [{ jsonrpc: '2.0', id: 1, error: { code: -32601, message: `method not found ${SECRET}` } }] }]);
  const failedInitialize = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => initializeError.transport });
  assert.equal(failedInitialize.diagnostic, 'failed');
  assert.equal(failedInitialize.phase, 'initialize');
  assert.equal(failedInitialize.category, 'protocol');
  assert.equal(failedInitialize.code, 'DIAG_PROTOCOL_ERROR');
  assert.equal(JSON.stringify(failedInitialize).includes(SECRET), false);

  const listError = fakeTransport([
    { method: 'initialize', messages: [initializeReply()] },
    { method: 'notifications/initialized', messages: [] },
    { method: 'tools/list', messages: [{ jsonrpc: '2.0', id: 2, error: { code: -32003, message: `denied ${SECRET}` } }] },
  ]);
  const failedList = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => listError.transport });
  assert.equal(failedList.phase, 'discovery');
  assert.equal(failedList.category, 'permission');
  assert.equal(JSON.stringify(failedList).includes(SECRET), false);
});

test('treats an unknown error object as a protocol failure', async () => {
  const { transport } = fakeTransport([{ method: 'initialize', messages: [{ jsonrpc: '2.0', id: 1, error: { code: -31337, message: `weird ${SECRET}` } }] }]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.category, 'protocol');
  assert.equal(result.code, 'DIAG_PROTOCOL_ERROR');
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('rejects a discovery result without a tool list', async () => {
  const { transport } = fakeTransport([
    { method: 'initialize', messages: [initializeReply()] },
    { method: 'notifications/initialized', messages: [] },
    { method: 'tools/list', messages: [{ jsonrpc: '2.0', id: 2, result: { detail: `no tools ${SECRET}` } }] },
  ]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.diagnostic, 'failed');
  assert.equal(result.phase, 'discovery');
  assert.equal(result.category, 'protocol');
  assert.equal('toolCount' in result, false);
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('rejects an initialization result without a protocol version', async () => {
  const { transport } = fakeTransport([{ method: 'initialize', messages: [{ jsonrpc: '2.0', id: 1, result: {} }] }]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.phase, 'initialize');
  assert.equal(result.category, 'protocol');
});

test('reports a failed initialized notification in the initialize phase', async () => {
  const { transport, closedCount } = fakeTransport([
    { method: 'initialize', messages: [initializeReply()] },
    { method: 'notifications/initialized', error: new BridgeError(-32002, 'session gone', 'session') },
  ]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.phase, 'initialize');
  assert.equal(result.category, 'session');
  assert.equal(closedCount(), 1);
});

test('keeps the main result when closing the session fails', async () => {
  const { transport, closedCount } = fakeTransport(handshakePlan(), { closeError: new Error(`close failed ${SECRET}`) });
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.diagnostic, 'reachable');
  assert.equal(result.toolCount, 1);
  assert.equal(closedCount(), 1);
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('closes the session after a failed handshake', async () => {
  const { transport, closedCount } = fakeTransport([{ method: 'initialize', error: new BridgeError(-32001, 'no', 'authentication') }]);
  await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(closedCount(), 1);
});

test('reports a local transport failure before any request is sent', async () => {
  const result = await diagnoseConnection({
    profile: { endpoint: ENDPOINT, token: TOKEN },
    transportFactory: () => { throw new BridgeError(-32602, `bad endpoint ${SECRET}`, 'endpoint'); },
  });
  assert.equal(result.diagnostic, 'failed');
  assert.equal(result.phase, 'connect');
  assert.equal(result.code, 'DIAG_ENDPOINT_INVALID');
  assert.equal(result.nextAction, 'review-endpoint');
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('reports an unknown failure without inventing a cause', async () => {
  const { transport } = fakeTransport([{ method: 'initialize', error: new Error(`boom ${SECRET}`) }]);
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  assert.equal(result.diagnostic, 'failed');
  assert.equal(result.category, 'unknown');
  assert.equal(result.code, 'DIAG_UNKNOWN_FAILURE');
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('never returns the endpoint, the token or any part of them', async () => {
  const { transport } = fakeTransport(handshakePlan());
  const result = await diagnoseConnection({ profile: { endpoint: ENDPOINT, token: TOKEN }, transportFactory: () => transport });
  const text = JSON.stringify(result);
  assert.equal(text.includes(ENDPOINT), false);
  assert.equal(text.includes(TOKEN), false);
  assert.equal(text.includes('lucy.example'), false);
  assert.equal(text.includes(TOKEN.slice(0, 8)), false);
});

test('real transport: completes the handshake against a loopback endpoint', async (t) => {
  const endpoint = await serve(t, (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    if (message.method === 'initialize') { json(res, initializeReply(message.id), { 'mcp-session-id': 'diag-session' }); return; }
    if (message.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    json(res, toolsReply(message.id, ['lucy_query', 'lucy_sources']));
  });
  const result = await diagnoseConnection({ profile: { endpoint, token: TOKEN } });
  assert.equal(result.diagnostic, 'reachable');
  assert.equal(result.phase, 'discovery');
  assert.equal(result.toolCount, 2);
  assert.equal(result.hostVerified, false);
});

test('real transport: 401 is authentication and 403 is permission', async (t) => {
  let status = 401;
  const endpoint = await serve(t, (req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `rejected ${SECRET}` }));
  });
  const unauthorized = await diagnoseConnection({ profile: { endpoint, token: TOKEN } });
  assert.equal(unauthorized.category, 'authentication');
  assert.equal(unauthorized.phase, 'initialize');
  assert.equal(JSON.stringify(unauthorized).includes(SECRET), false);
  status = 403;
  const forbidden = await diagnoseConnection({ profile: { endpoint, token: TOKEN } });
  assert.equal(forbidden.category, 'permission');
  assert.equal(forbidden.phase, 'initialize');
});

test('real transport: a protocol error body is reported without its text', async (t) => {
  const endpoint = await serve(t, (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    json(res, { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `unknown method ${SECRET}` } });
  });
  const result = await diagnoseConnection({ profile: { endpoint, token: TOKEN } });
  assert.equal(result.diagnostic, 'failed');
  assert.equal(result.phase, 'initialize');
  assert.equal(result.category, 'protocol');
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('real transport: an unreachable endpoint is a network failure', async () => {
  const closed = http.createServer();
  closed.listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const port = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  const result = await diagnoseConnection({ profile: { endpoint: `http://127.0.0.1:${port}/mcp`, token: TOKEN } });
  assert.equal(result.diagnostic, 'failed');
  assert.equal(result.category, 'network');
  assert.match(result.message, /待核查/u);
});

test('real transport: a silent endpoint times out', async (t) => {
  const endpoint = await serve(t, () => { /* never answers */ });
  const result = await diagnoseConnection({
    profile: { endpoint, token: TOKEN },
    transportFactory: (options) => createHttpTransport({ ...options, requestTimeoutMs: 60 }),
  });
  assert.equal(result.diagnostic, 'failed');
  assert.equal(result.category, 'timeout');
  assert.equal(result.phase, 'initialize');
});

test('real transport: a missing tool list is a discovery protocol failure', async (t) => {
  const endpoint = await serve(t, (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    if (message.method === 'initialize') { json(res, initializeReply(message.id)); return; }
    if (message.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    json(res, { jsonrpc: '2.0', id: message.id, result: {} });
  });
  const result = await diagnoseConnection({ profile: { endpoint, token: TOKEN } });
  assert.equal(result.phase, 'discovery');
  assert.equal(result.category, 'protocol');
  assert.equal('toolCount' in result, false);
});
