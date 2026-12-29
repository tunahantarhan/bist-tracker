import asyncio
from collections import Counter

import pandas as pd
import pytest

from app.providers.bar_revisions import BarRevisionTracker
from app.scripts.measure_bar_revisions import binom_cdf, recommend, risk_table, upper_bound
from app.services.market_service import awaiting_confirmation

TZ = "Europe/Istanbul"


def ts(text: str) -> pd.Timestamp:
    return pd.Timestamp(text, tz=TZ)


def frame(bars: dict[str, float]) -> pd.DataFrame:
    index = pd.DatetimeIndex([ts(t) for t in bars])
    closes = list(bars.values())
    return pd.DataFrame({"Open": closes, "High": closes, "Low": closes, "Close": closes, "Volume": 100.0}, index=index)


def at(text: str) -> float:
    return ts(text).timestamp()


def test_a_bar_revised_after_its_first_observation_is_counted_with_both_ages():
    tracker = BarRevisionTracker()
    bar = "2026-12-29 12:55"  # ends 13:00
    tracker.observe("CMENT.IS", frame({"2026-12-29 12:45": 9.9}), at("2026-12-29 13:05"))  # first sync since start
    tracker.observe("CMENT.IS", frame({bar: 10.0}), at("2026-12-29 13:10"))  # 10 min old, still forming
    tracker.observe("CMENT.IS", frame({bar: 10.5}), at("2026-12-29 13:14"))  # changed: last change in (10, 14]
    tracker.observe("CMENT.IS", frame({bar: 10.5}), at("2026-12-29 13:22"))
    assert not tracker.counts  # followed until it is an hour old
    tracker.observe("CMENT.IS", frame({bar: 10.5}), at("2026-12-29 14:02"))
    counts, _ = tracker.drain()
    assert counts == Counter({  # 12:45 was already there at the start: its first age is unknown
        ("2026-12-29", "bars"): 2, ("2026-12-29", "first:10"): 1,
        ("2026-12-29", "close_lo:10"): 1, ("2026-12-29", "close_hi:14"): 1,
        ("2026-12-29", "any_lo:10"): 1, ("2026-12-29", "any_hi:14"): 1,
    })


def test_a_late_revision_is_kept_as_a_sample():
    tracker = BarRevisionTracker()
    bar = "2026-11-27 15:55"  # HATEK: 6.39 at 16:15, 5.86 later
    tracker.observe("HATEK.IS", frame({bar: 6.39}), at("2026-11-27 16:15"))
    tracker.observe("HATEK.IS", frame({bar: 5.86}), at("2026-11-27 16:25"))
    _, samples = tracker.drain()
    assert samples == [{"symbol": "HATEK.IS", "bar": ts(bar).isoformat(), "seen_min": 15.0, "found_min": 25.0,
                        "old": 6.39, "new": 5.86}]


def test_auction_bars_and_old_bars_are_not_followed():
    tracker = BarRevisionTracker()
    tracker.observe("X.IS", frame({
        "2026-12-28 15:00": 1.0,  # a day old: not followed
        "2026-12-29 09:55": 1.0,  # opening print
        "2026-12-29 18:00": 1.0,  # closing auction
        "2026-12-29 17:55": 1.0,
    }), at("2026-12-29 18:15"))
    assert list(tracker.bars["X.IS"]) == [ts("2026-12-29 17:55")]


def test_upper_bound_is_the_exact_binomial_limit_and_the_rule_of_three_at_zero():
    n = 3000
    assert upper_bound(0, n) == pytest.approx(1 - 0.05 ** (1 / n), rel=1e-6)
    assert upper_bound(0, n) == pytest.approx(3 / n, rel=0.01)
    for k in (1, 5, 40):  # at the limit, seeing k or fewer is exactly 5 % likely
        assert binom_cdf(k, n, upper_bound(k, n)) == pytest.approx(0.05, rel=1e-6)
    assert upper_bound(1, n) * n == pytest.approx(4.74, abs=0.01)  # Poisson limit for one event


def test_recommended_lag_is_the_first_from_which_the_bound_stays_under_the_target():
    counts = Counter({"bars": 3000, "close_lo:10": 900, "close_hi:14": 880, "close_hi:16": 20, "close_hi:18": 1})
    rows = risk_table(counts, range(10, 25))
    by_lag = {r["lag"]: r for r in rows}
    assert by_lag[15]["k_hi"] == 21 and by_lag[15]["k_lo"] == 0
    assert by_lag[19]["k_hi"] == 0
    assert recommend(rows, 0.002) == 17  # 1 change in 3000: bound 0.16 %
    assert recommend(rows, 0.001) == 19  # needs no change at all: 3/3000
    assert recommend(rows, 0.0001) is None  # 3000 bars cannot prove 0.01 %


def test_fast_check_follows_only_signals_still_waiting_for_their_bar():
    now = at("2026-12-29 14:00")
    later = now + 86400
    state = {
        "OLD": {"signal_at": now - 7200, "deadline": later},
        "NEW": {"signal_at": now - 600, "deadline": later},
        "DONE": {"signal_at": now - 600, "deadline": later, "confirmed_at": now - 60},
        "FAILED": {"signal_at": now - 600, "deadline": later, "failed_at": now - 60},
        "ENDED": {"signal_at": now - 3 * 86400, "deadline": now - 1},
    }
    assert awaiting_confirmation(state, now) == ["NEW", "OLD"]


def test_fast_check_scans_once_per_confirming_bar(monkeypatch):
    from contextlib import asynccontextmanager

    from app.services import task_runner

    due = [("CMENT", "2026-12-29T12:55:00+03:00")]
    scans = []

    async def fake_due(db):
        return list(due)

    async def fake_scan():
        scans.append(1)

    @asynccontextmanager
    async def fake_session():
        yield None

    monkeypatch.setattr(task_runner, "is_bist_open", lambda: True)
    monkeypatch.setattr(task_runner, "confirmations_due", fake_due)
    monkeypatch.setattr(task_runner, "run_market_scan", fake_scan)
    monkeypatch.setattr(task_runner, "AsyncSessionLocal", fake_session)
    monkeypatch.setattr(task_runner, "_fast_triggered", set())

    asyncio.run(task_runner.run_fast_confirm_check())
    asyncio.run(task_runner.run_fast_confirm_check())  # the scan did not confirm it: no rescan every minute
    assert len(scans) == 1
    due.append(("OSTIM", "2026-12-29T13:05:00+03:00"))
    asyncio.run(task_runner.run_fast_confirm_check())
    assert len(scans) == 2
