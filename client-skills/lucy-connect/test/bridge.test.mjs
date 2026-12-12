import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once, EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { BridgeError, createHttpTransport, runBridge, validateEndpoint } from '../scripts/lib/bridge.mjs';

const TOKEN = 'synthetic-test-credential-for-bridge';
const init = (id = 0) => ({
  jsonrpc: '2.0', id, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bridge-test', version: '1' } },
});
const request = (id, method = 'tools/list', params = {}) => ({ jsonrpc: '2.0', id, method, params });
const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const initialization = (id) => reply(id, { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test', version: '1' }, instructions: '当前指导来自服务端。' });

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

function outputCapture() {
  const events = new EventEmitter();
  const messages = [];
  const output = new Writable({ write(chunk, encoding, callback) {
    try {
      for (const line of chunk.toString().trim().split('\n')) {
        const message = JSON.parse(line);
        messages.push(message);
        events.emit('message', message);
      }
      callback();
    } catch (error) { callback(error); }
  } });
  async function waitFor(predicate) {
    const existing = messages.find(predicate);
    if (existing) return existing;
    for (;;) {
      const [message] = await once(events, 'message', { signal: AbortSignal.timeout(2500) });
      if (predicate(message)) return message;
    }
  }
  return { output, messages, waitFor };
}

test('validates an explicit main endpoint and blocks credentials, remote HTTP and legacy paths', () => {
  assert.equal(validateEndpoint('http://127.0.0.2:7879/mcp/'), 'http://127.0.0.2:7879/mcp');
  assert.equal(validateEndpoint('http://[::1]:7879/mcp'), 'http://[::1]:7879/mcp');
  assert.equal(validateEndpoint('https://lucy.example/team/mcp'), 'https://lucy.example/team/mcp');
  for (const endpoint of ['http://lucy.example/mcp', 'https://user:secret@lucy.example/mcp', 'https://lucy.example/mcp?token=x', 'https://lucy.example/mcp/skills', 'https://lucy.example/mcp#token', 'file:///mcp']) {
    assert.throws(() => validateEndpoint(endpoint), (err) => err instanceof BridgeError && err.kind === 'endpoint');
  }
});

test('preserves server instructions, zero request ID, session and negotiated protocol', async (t) => {
  const observed = [];
  const endpoint = await serve(t, (req, res, message) => {
    observed.push({ method: req.method, headers: req.headers, message });
    if (req.method === 'DELETE' || !Object.hasOwn(message, 'id')) { res.writeHead(204); res.end(); return; }
    if (message.method === 'initialize') json(res, initialization(message.id), { 'mcp-session-id': 'session-one' });
    else json(res, reply(message.id, { tools: [{ name: 'lucy_query', inputSchema: { type: 'object' } }] }));
  });
  const transport = createHttpTransport({ profile: { endpoint, token: TOKEN } });
  const [initialized] = await transport.send(init());
  assert.equal(initialized.id, 0);
  assert.equal(initialized.result.instructions, '当前指导来自服务端。');
  assert.deepEqual(await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' }), []);
  const [tools] = await transport.send(request('tools'));
  assert.equal(tools.result.tools[0].name, 'lucy_query');
  await transport.close();
  assert.equal(observed[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(observed[0].headers['mcp-session-id'], undefined);
  for (const item of observed.slice(1)) {
    assert.equal(item.headers['mcp-session-id'], 'session-one');
    assert.equal(item.headers['mcp-protocol-version'], '2025-03-26');
  }
  assert.equal(observed.at(-1).method, 'DELETE');
});

test('reads split SSE frames, forwards notifications and stops at the matching reply', async (t) => {
  const endpoint = await serve(t, (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'sse-session' });
    const notice = { jsonrpc: '2.0', method: 'notifications/tools/list_changed' };
    res.write(': keepalive\r\ndata: ' + JSON.stringify(notice).slice(0, 20));
    res.write(JSON.stringify(notice).slice(20) + '\r\n\r\n');
    res.write('event: message\ndata: ' + JSON.stringify(initialization(message.id)) + '\n\n');
    // Leave the stream open to catch parsers that wait for EOF after a reply.
  });
  const transport = createHttpTransport({ profile: { endpoint, token: TOKEN }, requestTimeoutMs: 1000 });
  const streamed = [];
  const messages = await transport.send(init(), { onMessage: (message) => streamed.push(message) });
  assert.equal(messages.length, 2);
  assert.equal(streamed[0].method, 'notifications/tools/list_changed');
  assert.equal(streamed[1].id, 0);
  await transport.close();
});

test('SSE accepts CR delimiters and split CRLF without dispatching partial multiline JSON', async () => {
  for (const chunks of [
    ['data: ' + JSON.stringify(initialization(0)) + '\r\r'],
    ['data: {"jsonrpc":"2.0",\r', '\ndata: "id":0,"result":' + JSON.stringify(initialization(0).result) + '}\r', '\n\r', '\n'],
  ]) {
    const transport = createHttpTransport({
      profile: { endpoint: 'https://lucy.example/mcp', token: TOKEN },
      fetchImpl: async () => new Response(new ReadableStream({ start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      } }), { headers: { 'content-type': 'text/event-stream' } }),
    });
    const messages = await transport.send(init());
    assert.equal(messages.length, 1);
    assert.equal(messages[0].result.protocolVersion, '2025-03-26');
    await transport.close();
  }
});

test('isolates concurrent HTTP responses and independent client sessions', async (t) => {
  let seq = 0;
  const seen = [];
  const endpoint = await serve(t, async (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    if (message.method === 'initialize') { json(res, initialization(message.id), { 'mcp-session-id': `session-${++seq}` }); return; }
    seen.push(req.headers['mcp-session-id']);
    await new Promise((resolve) => setTimeout(resolve, message.id === 'slow' ? 25 : 1));
    json(res, reply(message.id, { session: req.headers['mcp-session-id'], id: message.id }));
  });
  const first = createHttpTransport({ profile: { endpoint, token: TOKEN } });
  const second = createHttpTransport({ profile: { endpoint, token: TOKEN } });
  await first.send(init());
  await second.send(init());
  const values = await Promise.all([first.send(request('slow')), first.send(request('fast')), second.send(request('other'))]);
  assert.deepEqual(values.map(([value]) => value.id), ['slow', 'fast', 'other']);
  assert.equal(values[0][0].result.session, 'session-1');
  assert.equal(values[2][0].result.session, 'session-2');
  assert.equal(new Set(seen).size, 2);
  await Promise.all([first.close(), second.close()]);
});

test('never follows redirects or reflects upstream authentication errors', async (t) => {
  let destinationRequests = 0;
  const destination = await serve(t, (req, res) => { destinationRequests++; res.end(); });
  let status = 307;
  const endpoint = await serve(t, (req, res) => {
    res.writeHead(status, { location: destination });
    res.end(`upstream leaked ${TOKEN}`);
  });
  const transport = createHttpTransport({ profile: { endpoint, token: TOKEN } });
  await assert.rejects(transport.send(init()), (err) => err.kind === 'redirect' && !String(err).includes(TOKEN));
  assert.equal(destinationRequests, 0);
  status = 401;
  await assert.rejects(transport.send(init()), (err) => err.kind === 'authentication' && !String(err).includes(TOKEN));
  await transport.close();
});

test('TLS/network failures remain fixed, safe errors', async () => {
  const transport = createHttpTransport({ profile: { endpoint: 'https://lucy.example/mcp', token: TOKEN }, fetchImpl: async () => { throw new Error(`certificate ${TOKEN}`); } });
  await assert.rejects(transport.send(init()), (err) => err.kind === 'network' && !String(err).includes(TOKEN));
  await transport.close();
});

test('known TLS certificate cause is distinguished without echoing the native error', async()=>{
  const transport=createHttpTransport({profile:{endpoint:'https://lucy.example/mcp',token:TOKEN},fetchImpl:async()=>{throw new TypeError(TOKEN,{cause:{code:'DEPTH_ZERO_SELF_SIGNED_CERT',message:TOKEN}});}});
  await assert.rejects(transport.send(init()),error=>error.kind==='tls'&&error.code===-32004&&!error.message.includes(TOKEN));
  await transport.close();
});

test('404 distinguishes a wrong initialize target from a lost established session',async t=>{
  let badTarget=true;
  const endpoint=await serve(t,(req,res,message)=>{if(!badTarget&&message?.method==='initialize'){json(res,initialization(message.id),{'mcp-session-id':'expiring'});return;}res.writeHead(404);res.end(TOKEN);});
  const transport=createHttpTransport({profile:{endpoint,token:TOKEN}});
  await assert.rejects(transport.send(init()),error=>error.kind==='target'&&!error.message.includes(TOKEN));
  badTarget=false;await transport.send(init());
  await assert.rejects(transport.send(request(2)),error=>error.kind==='session'&&!error.message.includes(TOKEN));
  await transport.close();
});

test('rejects mismatched IDs and overlarge or malformed bodies without echoing them', async (t) => {
  let mode = 'id';
  const endpoint = await serve(t, (req, res, message) => {
    if (mode === 'id') json(res, initialization('wrong'));
    if (mode === 'large') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('x'.repeat(512) + TOKEN); }
    if (mode === 'json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(`not json ${TOKEN}`); }
  });
  const transport = createHttpTransport({ profile: { endpoint, token: TOKEN }, maxResponseBytes: 256 });
  for (mode of ['id', 'large', 'json']) await assert.rejects(transport.send(init()), (err) => err.kind === 'response' && !String(err).includes(TOKEN));
  await transport.close();
});

test('forwards a valid initialize error once and allows a later successful initialization', async (t) => {
  let first = true;
  const endpoint = await serve(t, (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    if (first) { first = false; json(res, { jsonrpc: '2.0', id: message.id, error: { code: -32602, message: `reject ${TOKEN}` } }); }
    else json(res, initialization(message.id));
  });
  const transport = createHttpTransport({ profile: { endpoint, token: TOKEN } });
  const values = await transport.send(init());
  assert.equal(values.length, 1);
  assert.equal(values[0].error.message, 'reject [REDACTED]');
  await assert.rejects(transport.send(request(1)), (err) => err.kind === 'session');
  assert.equal((await transport.send(init(2)))[0].result.protocolVersion, '2025-03-26');
  await transport.close();
});

test('stdio handles malformed input, cancellation and EOF cleanup without human stdout', async (t) => {
  const events = new EventEmitter();
  let cancelSeen = false;
  let deleteSeen = false;
  const endpoint = await serve(t, (req, res, message) => {
    if (req.method === 'DELETE') { deleteSeen = true; res.writeHead(204); res.end(); return; }
    if (message.method === 'initialize') { json(res, initialization(message.id), { 'mcp-session-id': 'stdio-session' }); return; }
    if (message.method === 'notifications/cancelled') { cancelSeen = true; res.writeHead(204); res.end(); return; }
    if (!Object.hasOwn(message, 'id')) { res.writeHead(204); res.end(); return; }
    if (message.id === 'cancel-me') { events.emit('query'); return; }
    json(res, reply(message.id, { tools: [] }));
  });
  const input = new PassThrough();
  const capture = outputCapture();
  let errors = '';
  const running = runBridge({ profile: { endpoint, token: TOKEN }, input, output: capture.output, error: { write: (text) => { errors += text; } }, requestTimeoutMs: 1000 });
  input.write('broken json\n' + JSON.stringify(init()) + '\n');
  assert.equal((await capture.waitFor((m) => m.id === null)).error.code, -32700);
  await capture.waitFor((m) => m.id === 0);
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const queryStarted = once(events, 'query', { signal: AbortSignal.timeout(1500) });
  input.write(JSON.stringify(request('cancel-me', 'tools/call', { name: 'lucy_query', arguments: {} })) + '\n');
  await queryStarted;
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'cancel-me' } }) + '\n');
  input.write(JSON.stringify(request('still-alive')) + '\n');
  await capture.waitFor((m) => m.id === 'still-alive');
  input.end();
  await running;
  assert.equal(cancelSeen, true);
  assert.equal(deleteSeen, true);
  assert.equal(capture.messages.some((m) => m.id === 'cancel-me'), false);
  assert.equal(errors, '');
  assert.equal(JSON.stringify(capture.messages).includes(TOKEN), false);
});

test('stdio waits for delayed initialized acknowledgement while normal queries remain concurrent', async (t) => {
  let ready = false;
  let active = 0;
  let maxConcurrent = 0;
  let releaseConcurrent;
  const concurrentRequests = new Promise((resolve) => { releaseConcurrent = resolve; });
  const endpoint = await serve(t, async (req, res, message) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
    if (message.method === 'initialize') { json(res, initialization(message.id), { 'mcp-session-id': 'ordered-session' }); return; }
    if (message.method === 'notifications/initialized') {
      await new Promise((resolve) => setTimeout(resolve, 30));
      ready = true;
      res.writeHead(204); res.end();
      return;
    }
    if (!ready) {
      json(res, { jsonrpc: '2.0', id: message.id, error: { code: -32002, message: 'not initialized' } });
      return;
    }
    active++;
    maxConcurrent = Math.max(active, maxConcurrent);
    if (active === 2) releaseConcurrent();
    let guard;
    try {
      await Promise.race([concurrentRequests, new Promise((_, reject) => {
        guard = setTimeout(() => reject(new Error('ordinary requests were serialized')), 1000);
      })]);
    } finally { clearTimeout(guard); }
    await new Promise((resolve) => setTimeout(resolve, message.id === 'slow' ? 10 : 1));
    active--;
    json(res, reply(message.id, { tools: [] }));
  });
  const input = new PassThrough();
  const capture = outputCapture();
  const running = runBridge({ profile: { endpoint, token: TOKEN }, input, output: capture.output });
  input.write(JSON.stringify(init()) + '\n');
  await capture.waitFor((message) => message.id === 0);
  // These three frames deliberately arrive without waiting between them.
  input.write([
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    request('slow'),
    request('fast'),
  ].map((message) => JSON.stringify(message)).join('\n') + '\n');
  const slow = await capture.waitFor((message) => message.id === 'slow');
  const fast = await capture.waitFor((message) => message.id === 'fast');
  input.end();
  await running;
  assert.equal(slow.error, undefined);
  assert.equal(fast.error, undefined);
  assert.equal(maxConcurrent, 2);
  assert.deepEqual(capture.messages.filter((message) => ['slow', 'fast'].includes(message.id)).map((message) => message.id), ['fast', 'slow']);
});

test('timeout sends one bounded protocol error and closes without retries', async (t) => {
  let requests = 0;
  const endpoint = await serve(t, () => { requests++; });
  const input = new PassThrough();
  const capture = outputCapture();
  const running = runBridge({ profile: { endpoint, token: TOKEN }, input, output: capture.output, requestTimeoutMs: 30 });
  input.end(JSON.stringify(init()) + '\n');
  await running;
  assert.equal(requests, 1);
  assert.equal(capture.messages.length, 1);
  assert.equal(capture.messages[0].id, 0);
  assert.equal(capture.messages[0].error.data.kind, 'timeout');
});

test('input limit and output closure stop safely without printing raw input', async () => {
  const input = new PassThrough();
  const capture = outputCapture();
  const running = runBridge({ profile: { endpoint: 'https://lucy.example/mcp', token: TOKEN }, input, output: capture.output, maxLineBytes: 64 });
  input.end(TOKEN.repeat(4) + '\n');
  await running;
  assert.equal(capture.messages.length, 1);
  assert.equal(capture.messages[0].error.data.kind, 'message');
  assert.equal(JSON.stringify(capture.messages).includes(TOKEN), false);

  const brokenInput = new PassThrough();
  const brokenOutput = new Writable({ write(chunk, encoding, callback) { callback(new Error('closed')); } });
  const brokenRunning = runBridge({ profile: { endpoint: 'https://lucy.example/mcp', token: TOKEN }, input: brokenInput, output: brokenOutput });
  brokenInput.write('broken input\n');
  await brokenRunning;
});

test('an abort signal closes an idle stdin without leaving the bridge pending', async () => {
  const controller = new AbortController();
  const input = new PassThrough();
  const capture = outputCapture();
  const running = runBridge({ profile: { endpoint: 'https://lucy.example/mcp', token: TOKEN }, input, output: capture.output, signal: controller.signal });
  controller.abort();
  await running;
  assert.deepEqual(capture.messages, []);
});
