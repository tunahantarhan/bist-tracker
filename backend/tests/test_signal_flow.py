"""Two-step signal flow and the data it may use (regressions found in the 30.11.2026 audit)."""

import asyncio
from datetime import datetime
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from app.core.market_hours import TR_TZ
from app.providers.quotes import Quote
from app.providers.yfinance_provider import bar_is_final, session_four_hour_bars, sync_is_current
from app.services import market_service as ms
from app.services.rule_engine import RuleEngine

TZ = "Europe/Istanbul"
SETTINGS = ms.ConfirmSettings(length=3, timeframe="5m", window=1, margin_pct=0.2)


def ts(text: str) -> float:
    return pd.Timestamp(text, tz=TZ).timestamp()


def frame(start: str, closes: list[float], freq: str = "5min") -> pd.DataFrame:
    c = np.array(closes, dtype=float)
    return pd.DataFrame({"Open": c, "High": c, "Low": c, "Close": c, "Volume": 1.0},
                        index=pd.date_range(start, periods=len(c), freq=freq, tz=TZ))


def day_5m(day: str, marks: dict[str, float], base: float = 10.0, end: str = "17:55") -> pd.DataFrame:
    idx = pd.date_range(f"{day} 10:00", f"{day} {end}", freq="5min", tz=TZ)
    df = frame(f"{day} 10:00", [base] * len(idx))
    for t, v in marks.items():
        df.loc[pd.Timestamp(f"{day} {t}", tz=TZ), ["Open", "High", "Low", "Close"]] = v
    return df


def daily(closes: dict[str, float]) -> pd.DataFrame:
    df = frame("2026-01-01", list(closes.values()), "1D")
    df.index = pd.DatetimeIndex([pd.Timestamp(d, tz=TZ) for d in closes])
    return df


def quote(when: str, price: float) -> Quote:
    return Quote("T.IS", price, 10.0, None, None, None, None, int(ts(when)), "REGULAR", 15)


# -- 4h bars ------------------------------------------------------------------

def test_4h_bars_are_cut_at_14_00_and_18_00_with_the_auction_as_its_own_bar():
    fine = pd.concat([
        day_5m("2026-11-16", {}),  # first (possibly partial) 5m day: left to the hourly bars
        day_5m("2026-11-17", {"13:30": 10.4, "13:55": 10.2, "17:30": 9.0, "17:55": 10.1}),
    ])
    hourly = frame("2026-11-16 09:30", [10.0] * 9, "1h")
    out = session_four_hour_bars(hourly, fine, daily({"2026-11-16": 10.0, "2026-11-17": 10.5}), None,
                                 pd.Timestamp("2026-11-18 09:00", tz=TZ))
    day = out.loc["2026-11-17"]
    assert list(day.index.strftime("%H:%M")) == ["10:00", "14:00", "18:00"]
    assert day.Close.tolist() == [10.2, 10.1, 10.5]  # 13:55 | 17:55, not the auction | official close
    assert day.High.iloc[0] == 10.4 and day.Low.iloc[1] == 9.0  # 17:30-18:00 is part of the 14:00 bar
    assert len(out.loc["2026-11-16"]) == 3


def test_4h_bars_today_follow_the_quote_and_get_the_auction_bar_only_after_18_00():
    fine = pd.concat([day_5m("2026-11-16", {}), day_5m("2026-11-17", {}, end="17:40")])
    hourly, days = frame("2026-11-16 09:30", [10.0] * 9, "1h"), daily({"2026-11-16": 10.0})
    today = pd.Timestamp("2026-11-17 18:20", tz=TZ)
    live = session_four_hour_bars(hourly, fine, days, quote("2026-11-17 17:50", 10.3), today).loc["2026-11-17"]
    assert live.Close.tolist() == [10.0, 10.3]
    closed = session_four_hour_bars(hourly, fine, days, quote("2026-11-17 18:08", 10.6), today).loc["2026-11-17"]
    assert closed.Close.tolist() == [10.0, 10.0, 10.6]


def test_4h_half_day_auction_belongs_to_the_first_bar_and_a_missing_close_stays_flat():
    fine = pd.concat([day_5m("2026-10-27", {}), day_5m("2026-10-28", {}, end="12:25"), day_5m("2026-10-30", {"17:55": 10.2})])
    hourly = frame("2026-10-27 09:30", [10.0] * 9, "1h")
    out = session_four_hour_bars(hourly, fine, daily({"2026-10-27": 10.0, "2026-10-28": 10.4}), None,
                                 pd.Timestamp("2026-11-02 09:00", tz=TZ))
    assert out.loc["2026-10-28"].Close.tolist() == [10.4]
    assert out.loc["2026-10-30"].Close.tolist() == [10.0, 10.2, 10.2]  # no official close in the daily frame


# -- which data may start, confirm or end a signal ------------------------------

def test_stale_candles_are_not_current():
    open_at = datetime(2026, 11, 27, 14, 31, tzinfo=TR_TZ)
    assert sync_is_current(ts("2026-11-27 14:20"), open_at)
    assert not sync_is_current(ts("2026-11-27 12:25"), open_at)  # machine asleep since 12:25
    night = datetime(2026, 11, 27, 21, 24, tzinfo=TR_TZ)
    assert not sync_is_current(ts("2026-11-27 16:15"), night)
    assert sync_is_current(ts("2026-11-27 18:40"), night)


def test_newest_bar_is_final_only_if_synced_after_the_session():
    bar = pd.Timestamp("2026-11-27 15:55", tz=TZ)
    assert not bar_is_final(bar, ts("2026-11-27 16:15"))  # HATEK: 6.39 recorded, 5.86 final
    assert bar_is_final(bar, ts("2026-11-27 18:40"))
    assert not bar_is_final(bar, ts("2026-11-27 16:15"), "5m")  # still inside the publishing lag


def test_newest_bar_of_an_illiquid_stock_is_final_once_the_lag_has_passed():
    # CMENT 29.12.2026: no trade after the 12:55 bar for an hour
    bar = pd.Timestamp("2026-12-29 12:55", tz=TZ)
    assert not bar_is_final(bar, ts("2026-12-29 13:15"), "5m")
    assert bar_is_final(bar, ts("2026-12-29 13:20"), "5m")
    assert not bar_is_final(bar, ts("2026-12-29 13:20"))  # without the bar length: session rule only


# -- arming -------------------------------------------------------------------

def item(when: str, rsi_on: bool = True, current: bool = True, rsi: float = 28.0, line: float = 25.0) -> dict:
    return {
        "symbol": "T", "current_price": 10.0, "price_time": int(ts(when)), "data_current": current,
        "primary_filter_passed": rsi_on,
        "rules_breakdown": [{"is_primary_filter": True, "is_met": rsi_on, "current_value": rsi,
                             "target_value": line, "break_bars_ago": None, "stage": "break"}],
    }


def test_window_is_anchored_to_the_signal_not_to_a_weekend_scan():
    saturday = ts("2026-11-28 12:03")
    arm = ms.new_arm(item("2026-11-27 18:08"), SETTINGS, "k", saturday)
    assert arm["deadline"] == ts("2026-11-30 18:10")  # FORMT got Tuesday's close
    assert ms.new_arm(item("2026-11-20 18:08"), SETTINGS, "k", saturday) is None  # halted: window long over


def test_a_breakout_that_outlives_its_window_does_not_start_again():
    first = ms.new_arm(item("2026-11-26 15:00"), SETTINGS, "k", ts("2026-11-26 15:15"))
    evening = ts("2026-11-27 21:17")
    again = ms.new_arm(item("2026-11-27 18:08"), SETTINGS, "k", evening)
    assert ms.next_arm(first, True, evening, again) is first  # HATEK, BIMAS, MGROS: second alert on 30.11
    assert ms.next_arm(first, False, evening + 3600, None) is first  # one scan off is a flicker
    assert ms.next_arm(first, True, evening + 7200, again) is first
    assert ms.next_arm(first, False, evening + 7200 + ms.REARM_QUIET_SECONDS, None) is None


def test_a_failed_signal_starts_over_with_a_fresh_one():
    failed = {"armed_at": 0, "last_on": 0, "deadline": 100.0, "failed_at": 50.0}
    fresh = {"armed_at": 60}
    assert ms.next_arm(failed, False, 60, None) is failed
    assert ms.next_arm(failed, True, 60, fresh) is fresh


def test_a_price_failure_waits_for_rsi_to_turn_off_before_starting_over():
    failed = {"armed_at": 0, "last_on": 0, "deadline": 100.0, "failed_at": 50.0, "fail_reason": "price"}
    fresh = {"armed_at": 60}
    assert ms.next_arm(failed, True, 60, fresh) is failed  # same breakout: no second alert at the lower price
    assert ms.next_arm(failed, False, 70, None) is failed
    assert ms.next_arm(failed, True, 80, fresh) is fresh  # a new signal after RSI was off


# -- whole flow -----------------------------------------------------------------

@pytest.fixture
def flow(monkeypatch):
    """Runs scans at given times against a given raw 5m frame, with the state kept in memory."""
    store: dict = {}

    async def get_json(key):
        return store.get(key)

    async def set_json(key, value, expiration=None):
        store[key] = value

    monkeypatch.setattr(ms.CacheService, "get_json", staticmethod(get_json))
    monkeypatch.setattr(ms.CacheService, "set_json", staticmethod(set_json))
    primary = SimpleNamespace(id=1, timeframe="4h", condition=">", is_primary_filter=True, indicator_2_params={
        "near_gap": 5, "confirm_ma_length": 3, "confirm_window_sessions": 1, "confirm_ma_margin_pct": 0.2})

    def scan(now: str, it: dict, m5: pd.DataFrame, rule=primary) -> dict:
        async def fetch(**kw):
            assert kw["live"] is False  # never the live quote
            return m5

        monkeypatch.setattr(ms.provider, "fetch_historical_data", fetch)
        monkeypatch.setattr(ms.provider, "last_bar_is_final", lambda *a: False)
        monkeypatch.setattr(ms.time, "time", lambda: ts(now))
        asyncio.run(ms.apply_primary_confirmation([it], rule))
        return it

    scan.primary = primary
    scan.store = store
    return scan


def test_only_a_bar_that_closes_after_the_signal_confirms(flow):
    # 12:15 closed above its average, two hours before the signal (VAKFA, ESCAR, VBTYZ 27.11)
    before = frame("2026-11-27 11:50", [10, 10, 10, 10, 10, 10.5, 10])
    first = flow("2026-11-27 14:31", item("2026-11-27 14:16"), before)
    assert first["primary_rsi_passed"] and not first["primary_filter_passed"]
    assert first["primary_confirm"]["armed_at"] and first["primary_confirm"]["confirmed_at"] is None
    # 14:15 was in progress at the signal (14:16) and closes after it; 14:20 is still forming
    after = pd.concat([before, frame("2026-11-27 14:00", [10, 10, 10, 10.5, 10.5])])
    second = flow("2026-11-27 14:41", item("2026-11-27 14:26"), after)
    assert second["primary_filter_passed"]
    assert second["primary_confirm"]["confirm_bar"].startswith("2026-11-27T14:15")


def test_no_signal_starts_or_fails_on_stale_data(flow):
    m5 = frame("2026-11-27 14:00", [10, 10, 10, 10, 10, 10])
    assert "primary_confirm" not in flow("2026-11-27 14:31", item("2026-11-27 14:16", current=False), m5)
    flow("2026-11-27 14:36", item("2026-11-27 14:21"), m5)
    stale = flow("2026-11-27 16:00", item("2026-11-27 15:45", False, current=False, rsi=10.0, line=30.0), m5)
    assert stale["primary_confirm"]["failed_at"] is None
    real = flow("2026-11-27 16:05", item("2026-11-27 15:50", False, rsi=10.0, line=30.0), m5)
    assert real["primary_confirm"]["failed_at"]


def test_changed_rule_settings_drop_signals_armed_under_the_old_ones(flow):
    m5 = frame("2026-11-27 14:00", [10, 10, 10, 10, 10, 10])
    flow("2026-11-27 14:31", item("2026-11-27 14:16"), m5)
    edited = SimpleNamespace(**{**vars(flow.primary), "indicator_2_params": {
        **flow.primary.indicator_2_params, "min_peak": 70}})
    assert "primary_confirm" not in flow("2026-11-27 14:36", item("2026-11-27 14:21", False), m5, edited)


def test_a_listed_signal_keeps_the_rsi_points_until_it_fails(flow):
    # LIDER 24.12.2026: listed, but the RSI rule 0/25 three bars after the breakout
    m5 = frame("2026-11-27 14:00", [10, 10, 10, 10, 10, 10])
    flow("2026-11-27 14:31", item("2026-11-27 14:16"), m5)
    later = item("2026-11-27 15:45", False, rsi=35.0, line=30.0)
    row = later["rules_breakdown"][0]
    row.update(score_impact=25.0, earned_score=0.0, break_bars_ago=3)
    later["score"] = 20.0
    held = flow("2026-11-27 16:00", later, m5)
    assert held["score"] == 45.0
    assert held["rules_breakdown"][0]["is_met"] and held["rules_breakdown"][0]["earned_score"] == 25.0
    assert held["rules_breakdown"][0]["held_since"] == ts("2026-11-27 14:16")
    assert not row["is_met"]  # the evaluation memo's row is not touched
    failed = item("2026-11-27 16:05", False, rsi=10.0, line=30.0)
    failed["rules_breakdown"][0].update(score_impact=25.0, earned_score=0.0)
    failed["score"] = 20.0
    out = flow("2026-11-27 16:20", failed, m5)
    assert out["primary_confirm"]["failed_at"] and out["score"] == 20.0


def test_the_daily_feed_logs_signal_confirmation_and_failure_once(flow):
    before = frame("2026-11-27 11:50", [10, 10, 10, 10, 10, 10.5, 10])
    flow("2026-11-27 14:31", item("2026-11-27 14:16"), before)
    after = pd.concat([before, frame("2026-11-27 14:00", [10, 10, 10, 10.5, 10.5])])
    flow("2026-11-27 14:41", item("2026-11-27 14:26"), after)
    flow("2026-11-27 14:46", item("2026-11-27 14:31"), after)  # nothing new
    flow("2026-11-27 16:05", item("2026-11-27 15:50", False, rsi=10.0, line=30.0), after)
    log = flow.store[ms.SIGNAL_EVENTS_KEY.format(day="2026-11-27")]
    assert [e["kind"] for e in log] == ["signal", "confirmed", "failed"]
    assert log[0]["at"] == ts("2026-11-27 14:16") and log[0]["signal_price"] == 10.0
    assert log[1]["at"] == ts("2026-11-27 14:20")  # end of the 14:15 bar, not the scan
    assert log[2]["reason"] == "rsi"


def _after(deadline: float, minutes: int) -> str:
    when = pd.Timestamp(deadline + minutes * 60, unit="s", tz="UTC").tz_convert("Europe/Istanbul")
    return when.strftime("%Y-%m-%d %H:%M")


def test_a_window_that_ends_without_a_failure_is_logged_once_at_its_close(flow):
    # MAKTK, OSTIM 25.12.2026: confirmed, window over at the close, gone from the list unseen
    m5 = frame("2026-11-27 14:00", [10, 10, 10, 10, 10, 10])
    flow("2026-11-27 14:31", item("2026-11-27 14:16"), m5)
    deadline = flow.store[ms.ARMED_STATE_KEY]["T"]["deadline"]
    flow(_after(deadline, 20), item(_after(deadline, 5), False), m5)
    flow(_after(deadline, 30), item(_after(deadline, 5), False), m5)  # logged once
    day = _after(deadline, 0)[:10]
    expired = [e for e in flow.store[ms.SIGNAL_EVENTS_KEY.format(day=day)] if e["kind"] == "expired"]
    assert len(expired) == 1
    assert expired[0]["at"] == deadline and expired[0]["confirmed"] is False


def test_a_failed_signal_gets_no_expiry_event(flow):
    m5 = frame("2026-11-27 14:00", [10, 10, 10, 10, 10, 10])
    flow("2026-11-27 14:31", item("2026-11-27 14:16"), m5)
    flow("2026-11-27 16:05", item("2026-11-27 15:50", False, rsi=10.0, line=30.0), m5)
    deadline = flow.store[ms.ARMED_STATE_KEY]["T"]["deadline"]
    flow(_after(deadline, 20), item(_after(deadline, 5), False), m5)
    kinds = [e["kind"] for k, log in flow.store.items() if k.startswith("primary_events") for e in log]
    assert "failed" in kinds and "expired" not in kinds


def test_a_missing_daily_feed_is_rebuilt_from_the_armed_signals():
    settings = ms.ConfirmSettings(length=3, timeframe="5m")
    state = {"A": {"signal_at": ts("2026-11-27 14:16"), "rsi_price": 5.0, "confirmed_at": ts("2026-11-27 14:41"),
                   "confirm_bar": "2026-11-27T14:35:00+03:00", "confirm_close": 5.1},
             "B": {"signal_at": ts("2026-11-26 17:00"), "failed_at": ts("2026-11-27 11:00"), "fail_reason": "price"}}
    events = ms.events_from_state(state, settings, "2026-11-27")
    assert sorted((e["symbol"], e["kind"]) for e in events) == [("A", "confirmed"), ("A", "signal"), ("B", "failed")]
    assert next(e for e in events if e["kind"] == "confirmed")["at"] == ts("2026-11-27 14:40")


def test_without_a_primary_filter_nothing_passes_and_no_market_wide_flag():
    rule = SimpleNamespace(
        id=1, name="x", description="", timeframe="5m", is_primary_filter=False, indicator_1="PRICE",
        indicator_1_params={}, condition=">", target_type="static", indicator_2=None, indicator_2_params={},
        static_value=1, score_impact=10)
    result = RuleEngine.evaluate_symbol(frame("2026-11-27 10:00", [10] * 10), [rule], {})
    assert result["rules_breakdown"][0]["is_met"] and result["primary_filter_passed"] is False
    items = [{"symbol": s, "ret_5d": 1.0, "score": 1, "primary_filter_passed": True} for s in "AB"]
    asyncio.run(ms.apply_primary_confirmation(items, None))
    assert ms.market_wide_state(items, 0.0)["active"] is False


def test_breakdown_tells_an_early_signal_from_a_breakout(monkeypatch):
    meta = {"peak_qualifies": True, "stage": "near", "near_gap": 2.3, "rsi_dip": 22.0}
    monkeypatch.setattr(RuleEngine, "evaluate_single_rule", classmethod(lambda cls, df, rule: (True, 26.5, 28.8, meta)))
    rule = SimpleNamespace(
        id=1, name="p", description="", timeframe="4h", is_primary_filter=True, indicator_1="RSI",
        indicator_1_params={}, condition=">", target_type="indicator", indicator_2="RSI_TRENDLINE",
        indicator_2_params={}, static_value=None, score_impact=25)
    row = RuleEngine.evaluate_symbol(frame("2026-11-27 10:00", [10] * 10), [rule], {})["rules_breakdown"][0]
    assert (row["stage"], row["near_gap"], row["rsi_dip"]) == ("near", 2.3, 22.0)
