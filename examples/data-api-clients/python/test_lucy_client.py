import unittest
from unittest.mock import patch
import urllib.error
import io
import json

from lucy_client import (
    CursorState,
    DataApiError,
    LucyDataApiClient,
    parse_exact_cny_cents,
    verify_daily_net_against_control,
)


class FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = start
        self.sleeps = []

    def monotonic(self) -> float:
        return self.now

    def sleep(self, sec: float) -> None:
        self.sleeps.append(sec)
        self.now += sec


class TestLucyDataApiClient(unittest.TestCase):
    def test_exact_cny_decimal_validation(self) -> None:
        self.assertEqual(parse_exact_cny_cents("0.00"), 0)
        self.assertEqual(parse_exact_cny_cents("90071992547409.91"), 9007199254740991)
        self.assertEqual(parse_exact_cny_cents("-0.10"), -10)
        for bad in [12.34, "-0.00", "0.001", "1e2", "10000000000000000.00", None]:
            with self.assertRaises(ValueError):
                parse_exact_cny_cents(bad)

    def test_daily_net_reconciliation_and_cent_mismatch(self) -> None:
        control = {
            "online": ("450.00", "200.00", "250.00"),
            "store": ("650.00", "30.00", "620.00"),
        }
        rows = [
            ["online", "450.00", "200.00", "250.00"],
            ["store", "650.00", "30.00", "620.00"],
        ]
        ok, total, reason = verify_daily_net_against_control(rows, control)
        self.assertTrue(ok)
        self.assertEqual(total, 87000)
        self.assertEqual(reason, "ok")

        # +0.01 / -0.01 opposite channel drift keeping total unchanged MUST halt
        drifted = [
            ["online", "450.01", "200.00", "250.01"],
            ["store", "649.99", "30.00", "619.99"],
        ]
        ok2, _, reason2 = verify_daily_net_against_control(drifted, control)
        self.assertFalse(ok2)
        self.assertIn("control_mismatch", reason2)

    def test_f_ttl_backoff_boundaries_3s_5s_30s(self) -> None:
        """Spec F-TTL: 5s backoff with 3s / 5s / 30s remaining => 0 / 0 / 1 additional retry."""
        for remaining, expected_retries in [(3.0, 0), (5.0, 0), (30.0, 1)]:
            clock = FakeClock(1000.0)
            client = LucyDataApiClient("http://127.0.0.1:7879/api/v1/data", "tok", monotonic=clock.monotonic, sleep=clock.sleep)
            calls = {"n": 0}

            def fake_urlopen(req, timeout=15.0):
                calls["n"] += 1
                if calls["n"] == 1:
                    body = json.dumps({"error": {"code": "DATA_API_RATE_LIMITED", "message": "slow", "requestId": "r1", "retryAfterMs": 5000}}).encode()
                    raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", {"Retry-After": "5"}, io.BytesIO(body))

                class Resp:
                    status = 200
                    def read(self):
                        return json.dumps({"data": {"connections": [], "sources": [], "nextCatalogCursor": None}, "meta": {}}).encode()
                    def __enter__(self): return self
                    def __exit__(self, *a): return False
                return Resp()

            cursor = CursorState(cursor="cur-1", deadline_mono=clock.now + remaining)
            with patch("urllib.request.urlopen", side_effect=fake_urlopen):
                if expected_retries == 0:
                    with self.assertRaises(DataApiError):
                        client.list_catalog(cursor_state=cursor)
                    self.assertEqual(calls["n"], 1)
                else:
                    payload, next_cur = client.list_catalog(cursor_state=cursor)
                    self.assertIsNone(next_cur)
                    self.assertEqual(calls["n"], 2)
                    self.assertEqual(clock.sleeps, [5.0])


if __name__ == "__main__":
    unittest.main()
