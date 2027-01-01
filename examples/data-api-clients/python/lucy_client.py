"""
REQ-0198 v1.7 — Thin Python client for Lucy Governed Semantic Data API (<= 300 lines).

Guarantees:
- Uses `urllib.request` (zero mandatory heavy deps; drop-in compatible with `httpx` transport).
- Enforces B2 monotonic-clock conservative cursor deadline (`t0 + catalogCursorTtlMs`, bounded by job deadline).
- Retries ONLY HTTP 429 and 503 DATA_API_UNAVAILABLE, at most 2 additional attempts per request,
  strictly honoring `Retry-After` / `retryAfterMs` and never issuing a retry if wait >= remaining time.
- Validates exact monetary `DECIMAL(18,2)` strings via `Decimal` -> integer cents (never floats).
- Daily report helper checks net == gross - refund per channel against sealed control ledger.
"""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any, Callable, Dict, List, Optional, Tuple

EXACT_DECIMAL_RE = re.compile(r"^-?(0|[1-9][0-9]{0,15})\.[0-9]{2}$")
MAX_CENTS = 999_999_999_999_999_999
MIN_CENTS = -MAX_CENTS
MAX_RETRIES = 2


class DataApiError(RuntimeError):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        request_id: str = "",
        retry_after_ms: Optional[int] = None,
    ) -> None:
        super().__init__(f"HTTP {status} {code}: {message} (requestId={request_id})")
        self.status = status
        self.code = code
        self.message = message
        self.request_id = request_id
        self.retry_after_ms = retry_after_ms


def parse_exact_cny_cents(raw: Any) -> int:
    """Validate canonical DECIMAL(18,2) string and return exact integer cents. Never accepts floats."""
    if not isinstance(raw, str) or not EXACT_DECIMAL_RE.match(raw):
        raise ValueError(f"Invalid exact DECIMAL(18,2) string: {raw!r}")
    if raw == "-0.00":
        raise ValueError("Negative zero is forbidden")
    try:
        dec = Decimal(raw)
    except InvalidOperation as exc:
        raise ValueError(f"Unparseable decimal: {raw!r}") from exc
    cents = int(dec * 100)
    if cents > MAX_CENTS or cents < MIN_CENTS:
        raise ValueError(f"Decimal out of DECIMAL(18,2) range: {raw}")
    return cents


@dataclass
class CursorState:
    cursor: str
    deadline_mono: float


class LucyDataApiClient:
    def __init__(
        self,
        base_url: str,
        token: str,
        timeout_sec: float = 15.0,
        monotonic: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout_sec = timeout_sec
        self._monotonic = monotonic
        self._sleep = sleep

    def _request(
        self,
        method: str,
        path: str,
        body: Optional[Dict[str, Any]] = None,
        extra_headers: Optional[Dict[str, str]] = None,
        deadline_mono: Optional[float] = None,
    ) -> Tuple[int, Dict[str, Any], float]:
        url = f"{self.base_url}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/json",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        if extra_headers:
            headers.update(extra_headers)

        attempt = 0
        while True:
            t0 = self._monotonic()
            if deadline_mono is not None and t0 >= deadline_mono:
                raise DataApiError(410, "CLIENT_DEADLINE_EXCEEDED", "Cursor or job deadline reached before dispatch")

            req = urllib.request.Request(url, data=data, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                    raw = resp.read().decode("utf-8")
                    return resp.status, json.loads(raw), t0
            except urllib.error.HTTPError as err:
                raw = err.read().decode("utf-8", errors="replace")
                payload: Dict[str, Any] = {}
                try:
                    payload = json.loads(raw)
                except Exception:
                    pass
                err_obj = payload.get("error") if isinstance(payload, dict) else {}
                if not isinstance(err_obj, dict):
                    err_obj = {}
                code = str(err_obj.get("code") or f"HTTP_{err.code}")
                msg = str(err_obj.get("message") or err.reason)
                req_id = str(err_obj.get("requestId") or "")
                retry_header = err.headers.get("Retry-After")
                retry_ms = err_obj.get("retryAfterMs")
                if retry_ms is None and retry_header and retry_header.isdigit():
                    retry_ms = int(retry_header) * 1000

                retryable = err.code == 429 or (err.code == 503 and code == "DATA_API_UNAVAILABLE")
                if retryable and attempt < MAX_RETRIES and isinstance(retry_ms, int) and retry_ms > 0:
                    wait_sec = retry_ms / 1000.0
                    now_after = self._monotonic()
                    if deadline_mono is None or (now_after + wait_sec) < deadline_mono:
                        self._sleep(wait_sec)
                        attempt += 1
                        continue
                raise DataApiError(err.code, code, msg, req_id, retry_ms) from err

    def get_openapi(self) -> Dict[str, Any]:
        _, payload, _ = self._request("GET", "/openapi.json")
        return payload

    def list_catalog(
        self,
        scope: str = "all",
        connection_id: Optional[str] = None,
        query: Optional[str] = None,
        limit: Optional[int] = None,
        cursor_state: Optional[CursorState] = None,
        job_deadline_mono: Optional[float] = None,
    ) -> Tuple[Dict[str, Any], Optional[CursorState]]:
        params: Dict[str, str] = {"scope": scope}
        if connection_id:
            params["connectionId"] = connection_id
        if query:
            params["query"] = query
        if limit is not None:
            params["limit"] = str(limit)
        qs = urllib.parse.urlencode(params)
        extra = {"Lucy-Catalog-Cursor": cursor_state.cursor} if cursor_state else None
        effective_deadline = job_deadline_mono
        if cursor_state is not None:
            effective_deadline = (
                min(cursor_state.deadline_mono, job_deadline_mono)
                if job_deadline_mono is not None
                else cursor_state.deadline_mono
            )
        _, payload, t0 = self._request("GET", f"/catalog?{qs}", extra_headers=extra, deadline_mono=effective_deadline)
        data = payload.get("data", {})
        next_cursor = data.get("nextCatalogCursor")
        ttl_ms = data.get("catalogCursorTtlMs")
        if next_cursor is not None:
            if not isinstance(ttl_ms, int) or ttl_ms <= 0:
                raise DataApiError(503, "DATA_API_UNAVAILABLE", "Missing positive catalogCursorTtlMs for non-null cursor")
            next_deadline = t0 + (ttl_ms / 1000.0)
            if job_deadline_mono is not None:
                next_deadline = min(next_deadline, job_deadline_mono)
            return payload, CursorState(cursor=next_cursor, deadline_mono=next_deadline)
        return payload, None

    def get_source_definition(self, connection_id: str, source: str) -> Dict[str, Any]:
        qs = urllib.parse.urlencode({"connectionId": connection_id, "source": source})
        _, payload, _ = self._request("GET", f"/catalog?{qs}")
        return payload

    def query_metrics(self, request_body: Dict[str, Any], job_deadline_mono: Optional[float] = None) -> Dict[str, Any]:
        _, payload, _ = self._request("POST", "/query", body=request_body, deadline_mono=job_deadline_mono)
        return payload


def verify_daily_net_against_control(
    rows: List[List[Any]],
    control_by_channel: Dict[str, Tuple[str, str, str]],
) -> Tuple[bool, int, str]:
    """
    Verify per-channel (gross, refund, net) exact DECIMAL(18,2) rows against sealed control totals.
    Returns `(ok, total_net_cents, reason)`.
    """
    seen_channels: Dict[str, Tuple[int, int, int]] = {}
    total_net = 0
    for row in rows:
        if len(row) != 4:
            return False, 0, "unexpected_row_width"
        channel, gross_raw, refund_raw, net_raw = row
        if not isinstance(channel, str) or channel in seen_channels:
            return False, 0, f"duplicate_or_invalid_channel:{channel!r}"
        try:
            gross_c = parse_exact_cny_cents(gross_raw)
            refund_c = parse_exact_cny_cents(refund_raw)
            net_c = parse_exact_cny_cents(net_raw)
        except ValueError as exc:
            return False, 0, str(exc)
        if gross_c - refund_c != net_c:
            return False, 0, f"channel_arithmetic_mismatch:{channel}"
        total_net += net_c
        if total_net > MAX_CENTS or total_net < MIN_CENTS:
            return False, 0, "total_net_out_of_range"
        seen_channels[channel] = (gross_c, refund_c, net_c)

    if set(seen_channels.keys()) != set(control_by_channel.keys()):
        return False, 0, "channel_set_mismatch"

    for ch, (ctrl_g, ctrl_r, ctrl_n) in control_by_channel.items():
        expected = (parse_exact_cny_cents(ctrl_g), parse_exact_cny_cents(ctrl_r), parse_exact_cny_cents(ctrl_n))
        if seen_channels[ch] != expected:
            return False, 0, f"control_mismatch:{ch}"

    return True, total_net, "ok"
