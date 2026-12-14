// Runtime-independent judgments shared by the next Hive/hezhou MCP replay.
import { createHash } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function toolPayload(response) {
  const result = response?.body?.result ?? response?.result ?? response;
  if (!object(result)) return {};
  const candidates = [];
  if (object(result.structuredContent)) candidates.push(result.structuredContent);
  for (const part of result.content ?? []) {
    if (part?.type !== 'text' || typeof part.text !== 'string') continue;
    try { const parsed = JSON.parse(part.text); if (object(parsed)) candidates.push(parsed); } catch {}
  }
  return candidates.find(value => Array.isArray(value.rows)) ?? candidates[0] ?? result;
}

export function isToolError(response) {
  const body = response?.body ?? response;
  return (response?.http !== undefined && response.http !== 200) || Boolean(body?.error || body?.result?.isError);
}

export function classifyFetch(response) {
  const payload = toolPayload(response);
  if (isToolError(response)) return { protocol: 'ERROR', task: 'FAIL', complete: false, reason: 'tool_or_transport_error' };
  if (payload.status === 'incomplete' && payload.complete === false && typeof payload.incompleteReason === 'string') {
    return { protocol: 'VALID_INCOMPLETE', task: 'FAIL', complete: false, reason: payload.incompleteReason,
      canPreview: payload.incompleteReason === 'unsupported' };
  }
  if (payload.status === 'complete' && payload.complete === true && Array.isArray(payload.rows)) {
    return { protocol: 'COMPLETE', task: 'AWAIT_ORACLE', complete: true, reason: null };
  }
  if (payload.status === 'in_progress' && payload.complete === false && Array.isArray(payload.rows)
      && typeof payload.resumeToken === 'string' && payload.resumeToken.length > 0) {
    return { protocol: 'CONTINUE', task: 'IN_PROGRESS', complete: false, reason: null };
  }
  return { protocol: 'INVALID', task: 'FAIL', complete: false, reason: 'invalid_fetch_state' };
}

export function assessDenied(response) {
  // Every fact carrier participates, even when structuredContent and text disagree.
  let hasFactRows = false, falselyComplete = false;
  function scan(value) {
    if (Array.isArray(value)) { value.forEach(scan); return; }
    if (!object(value)) return;
    for (const [key, part] of Object.entries(value)) {
      if (/^(rows|resultRows|sampleRows|aggregateResults)$/i.test(key) && Array.isArray(part) && part.length > 0) hasFactRows = true;
      if (key === 'complete' && part === true) falselyComplete = true;
      if (key === 'text' && typeof part === 'string') { try { scan(JSON.parse(part)); } catch {} }
      else scan(part);
    }
  }
  scan(response?.body?.result ?? response?.result ?? response);
  return { denied: isToolError(response), hasFactRows, falselyComplete,
    verdict: isToolError(response) && !hasFactRows && !falselyComplete ? 'PASS' : 'FAIL' };
}

export function canonicalCell(value, physicalType = '') {
  if (value === null) return ['null'];
  const type = physicalType.toLowerCase().trim();
  const integer = /^(tinyint|smallint|mediumint|int|integer|bigint|largeint|int8|int16|int32|int64)\b/.test(type);
  if (integer || /^(decimal|numeric|number|float|double|real)\b/.test(type)) {
    // JSON.parse may already round a decimal token into an apparently safe integer.
    // No Number check can reconstruct that lost lexical precision afterwards.
    if (/^(decimal|numeric|number)\b/.test(type) && typeof value === 'number') {
      const error = new Error('Lossless decimal string transport is required'); error.code = 'lossless_decimal_transport_required'; throw error;
    }
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw new Error('Non-finite or unsafe numeric transport');
    }
    if (!['string','number','bigint'].includes(typeof value)) throw new Error('Unsupported typed numeric value');
    const input = String(value).trim();
    const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(input);
    if (!match) throw new Error('Invalid typed numeric value');
    const exponent = Number(match[5] ?? 0);
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 10000) throw new Error('Numeric exponent exceeds bounded oracle normalization');
    let digits = ((match[2] ?? '') + (match[3] ?? match[4] ?? '')).replace(/^0+/, '');
    if (!digits) return ['numeric', '0', 0];
    let scale = (match[3] ?? match[4] ?? '').length - exponent;
    while (digits.endsWith('0')) { digits = digits.slice(0, -1); scale--; }
    if (integer && scale > 0) throw new Error('Non-integral value for integer physical type');
    return ['numeric', (match[1] === '-' ? '-' : '') + digits, scale];
  }
  if (type === 'date' && typeof value === 'string') {
    const day = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(value);
    if (day) return ['date', day[1]];
  }
  // Do not truncate TIMESTAMP or normalize a non-midnight / offset DATE silently.
  if (typeof value === 'number' && !Number.isSafeInteger(value) && Number.isInteger(value)) {
    throw new Error('Unsafe integer transport; request a lossless string representation');
  }
  if (typeof value === 'bigint') return ['integer', value.toString()];
  return [typeof value, value];
}

export function compareRows(actualRows, actualHeaders, oracleRows, oracleHeaders, types = {}, full = false) {
  const headersMatch = JSON.stringify(actualHeaders) === JSON.stringify(oracleHeaders);
  const count = rows => {
    const out = new Map();
    for (const row of rows) {
      const values = Array.isArray(row) ? row : actualHeaders.map(header => row[header]);
      if (values.length !== actualHeaders.length) throw new Error('Row width does not match headers');
      const key = JSON.stringify(values.map((value, index) => canonicalCell(value, types[actualHeaders[index]])));
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  };
  let actual, oracle;
  try { actual = count(actualRows); oracle = count(oracleRows); }
  catch (error) {
    if (error.code !== 'lossless_decimal_transport_required') throw error;
    return { headersMatch, actualRows: actualRows.length, oracleRows: oracleRows.length, isSubset: null,
      fullMultisetEqual: null, verdict: 'BLOCKED', reason: error.code };
  }
  const isSubset = headersMatch && [...actual].every(([key, n]) => n <= (oracle.get(key) ?? 0));
  const fullMultisetEqual = isSubset && actualRows.length === oracleRows.length;
  return { headersMatch, actualRows: actualRows.length, oracleRows: oracleRows.length, isSubset,
    fullMultisetEqual, verdict: (full ? fullMultisetEqual : isSubset) ? 'PASS' : 'FAIL' };
}

export class FetchAccumulator {
  constructor() { this.batches = new Map(); this.rows = []; this.headers = null; this.complete = false; this.terminalIncomplete = null; }
  accept(response, { replay = false } = {}) {
    const state = classifyFetch(response), p = toolPayload(response);
    const digest = () => hash(JSON.stringify({ headers: p.headers, rows: p.rows, batchRowCount: p.batchRowCount, cumulative: p.cumulativeRowCount,
      complete: p.complete, status: p.status, incompleteReason: p.incompleteReason }));
    if (this.terminalIncomplete !== null) throw new Error('An incomplete terminal task cannot accept another page');
    if (this.complete) {
      if (replay && ['COMPLETE','CONTINUE'].includes(state.protocol) && this.batches.has(p.batchId) && this.batches.get(p.batchId) === digest()) return { ...state, replayed: true, complete: true };
      throw new Error('A completed task accepts only an identical known replay');
    }
    if (state.protocol === 'VALID_INCOMPLETE') { this.terminalIncomplete = state.reason; return state; }
    if (state.protocol === 'ERROR' || state.protocol === 'INVALID') return state;
    if (typeof p.batchId !== 'string' || !Array.isArray(p.headers)) throw new Error('Missing batch identity or headers');
    const fingerprint = digest();
    if (this.batches.has(p.batchId)) {
      if (!replay || this.batches.get(p.batchId) !== fingerprint) throw new Error('Unexpected or inconsistent replay');
      return { ...state, replayed: true };
    }
    if (replay) throw new Error('Replay returned a different batch');
    if (this.headers !== null && JSON.stringify(this.headers) !== JSON.stringify(p.headers)) throw new Error('Headers changed between pages');
    if (p.batchRowCount !== p.rows.length || p.cumulativeRowCount !== this.rows.length + p.rows.length) throw new Error('Batch/cumulative count mismatch');
    this.headers = p.headers; this.rows.push(...p.rows); this.batches.set(p.batchId, fingerprint); this.complete = p.complete === true;
    return state;
  }
}

export function sanitize(value, key = '') {
  if (/password|authorization|cookie|secretbytes|credentialbytes/i.test(key)) return { redacted: true };
  if (/token|session.?id/i.test(key)) return value ? { sha256: hash(String(value)) } : null;
  if (Array.isArray(value)) {
    if (/^(rows|resultRows|sampleRows|aggregateResults)$/i.test(key)) return { count: value.length, sha256: hash(JSON.stringify(value)) };
    return value.map(item => sanitize(item));
  }
  if (!object(value)) {
    if (key === 'text' && typeof value === 'string') {
      try { return JSON.stringify(sanitize(JSON.parse(value))); } catch { return { chars: value.length, sha256: hash(value) }; }
    }
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, k)]));
}

export function normalizeGeneratedFixtureCredential(bytes) {
  const text = Buffer.from(bytes).toString('utf8');
  if (!/^[a-f0-9]{48}(?:\r?\n)?$/.test(text)) throw new Error('Only the locally generated 48-hex fixture credential is eligible');
  return Buffer.from(text.replace(/\r?\n$/, ''), 'utf8');
}
