"""Measures how long after a bar ends Yahoo can still change it (the basis of `FINAL_BAR_LAG_SECONDS`).

Every intraday sync returns the last five days of 5m bars. The tracker follows each continuous-
session bar from the first sync that contains it until it is `horizon` old, and remembers the
age (sync time minus bar end) of every observation whose close later changed. One observation
only says the bar had *not yet* changed; a change is seen at the next sync, so the moment of the
last change is interval censored: it lies between the last observation that turned out not final
(`lo`) and the one that showed the new value (`hi`). Both ages are counted, and the analysis
(`app/scripts/measure_bar_revisions.py`) gives the risk of a lag L as a range:

    P(a bar read L minutes after its end changes later) in [#bars with lo >= L, #bars with hi > L] / #bars

Symbols that the fast check refreshes every minute narrow that range to about a minute.

Counts go to Redis per bar day (`bar_revisions_v1:{day}`, hash) plus a short list of late
revisions (`bar_revisions_samples_v1`) for inspection.
"""

import json
import logging
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

import pandas as pd

from app.core.market_hours import SESSION_OPEN, continuous_close_on

logger = logging.getLogger(__name__)

REVISIONS_KEY = "bar_revisions_v1:{day}"
SAMPLES_KEY = "bar_revisions_samples_v1"
REVISIONS_TTL_SECONDS = 90 * 86400
MAX_SAMPLES = 300
HORIZON_SECONDS = 60 * 60  # a bar is followed until it is this old
SAMPLE_FROM_SECONDS = 15 * 60  # revisions seen after the feed delay are kept as samples
MIN_BUCKET, MAX_BUCKET = -15, HORIZON_SECONDS // 60 + 1  # minutes; the last bucket means "later"
PRICE_TOLERANCE = 1e-9  # relative
TR_TZ_NAME = "Europe/Istanbul"


def _epoch(ts: pd.Timestamp) -> float:
    return (ts if ts.tzinfo else ts.tz_localize(TR_TZ_NAME)).timestamp()


def bucket(age_seconds: float) -> int:
    return int(min(max(age_seconds // 60, MIN_BUCKET), MAX_BUCKET))


def _differs(a: float, b: float) -> bool:
    if pd.isna(a) or pd.isna(b):
        return pd.isna(a) != pd.isna(b)
    return abs(a - b) > PRICE_TOLERANCE * max(abs(a), abs(b), 1e-12)


@dataclass
class _Watch:
    first: float | None  # age at the first observation (None: already there at the first sync after a start)
    last: float  # age at the latest observation
    values: tuple[float, ...]  # OHLCV at the latest observation
    close_lo: float | None = None  # latest observation whose close later changed
    close_hi: float | None = None  # observation that showed that change
    any_lo: float | None = None  # same for any of OHLCV
    any_hi: float | None = None


@dataclass
class BarRevisionTracker:
    interval: str = "5m"
    bar_seconds: int = 300
    horizon: float = HORIZON_SECONDS
    bars: dict[str, dict[pd.Timestamp, _Watch]] = field(default_factory=dict)
    counts: Counter = field(default_factory=Counter)  # (day, field) -> n, waiting to be flushed
    samples: list[dict[str, Any]] = field(default_factory=list)

    def _continuous(self, ts: pd.Timestamp) -> bool:
        """Continuous-session bars only: the opening print (09:55) and the closing auction are
        settled by their own rules (they never confirm / `AFTER_CLOSE_GRACE`)."""
        return SESSION_OPEN <= ts.time() < continuous_close_on(ts.date())

    def observe(self, symbol: str, df: pd.DataFrame, synced_at: float) -> None:
        """One sync of `symbol` (raw 5m bars, as Yahoo returned them) at `synced_at`."""
        if df is None or df.empty:
            return
        known = symbol in self.bars  # a bar in the first sync after a (re)start may have appeared much earlier
        watched = self.bars.setdefault(symbol, {})
        index = df.index if df.index.tz is not None else df.index.tz_localize(TR_TZ_NAME)
        ends = index.as_unit("s").asi8 + self.bar_seconds
        cols = [c for c in ("Open", "High", "Low", "Close", "Volume") if c in df.columns]
        rows = df[cols].to_numpy(dtype=float)
        position = {ts: i for i, ts in enumerate(df.index)}

        for ts, w in list(watched.items()):
            i = position.get(ts)
            age = synced_at - (_epoch(ts) + self.bar_seconds)
            if i is not None:
                values = tuple(rows[i])
                close_changed = _differs(values[cols.index("Close")], w.values[cols.index("Close")])
                any_changed = close_changed or any(_differs(a, b) for a, b in zip(values, w.values))
                if close_changed:
                    w.close_lo, w.close_hi = w.last, age
                    if w.last >= SAMPLE_FROM_SECONDS:
                        self.samples.append({
                            "symbol": symbol, "bar": ts.isoformat(), "seen_min": round(w.last / 60, 1),
                            "found_min": round(age / 60, 1), "old": w.values[cols.index("Close")],
                            "new": values[cols.index("Close")],
                        })
                if any_changed:
                    w.any_lo, w.any_hi = w.last, age
                w.values, w.last = values, age
            if age > self.horizon:
                self._finish(ts, w)
                del watched[ts]

        for i, ts in enumerate(df.index):
            age = synced_at - float(ends[i])
            if ts in watched or age > self.horizon or not self._continuous(ts):
                continue
            watched[ts] = _Watch(first=age if known else None, last=age, values=tuple(rows[i]))

    def _finish(self, ts: pd.Timestamp, w: _Watch) -> None:
        day = ts.date().isoformat()
        self.counts[(day, "bars")] += 1
        if w.first is not None:
            self.counts[(day, f"first:{bucket(w.first)}")] += 1
        for name in ("close", "any"):
            lo, hi = getattr(w, f"{name}_lo"), getattr(w, f"{name}_hi")
            if lo is not None:
                self.counts[(day, f"{name}_lo:{bucket(lo)}")] += 1
                self.counts[(day, f"{name}_hi:{bucket(hi)}")] += 1

    def drain(self) -> tuple[Counter, list[dict[str, Any]]]:
        counts, samples = self.counts, self.samples
        self.counts, self.samples = Counter(), []
        return counts, samples


tracker = BarRevisionTracker()


async def flush(redis: Any) -> None:
    """Adds the finished bars to the Redis counters (a no-op when nothing finished)."""
    counts, samples = tracker.drain()
    if not counts and not samples:
        return
    try:
        pipe = redis.pipeline()
        days = set()
        for (day, name), n in counts.items():
            pipe.hincrby(REVISIONS_KEY.format(day=day), name, n)
            days.add(day)
        for day in days:
            pipe.expire(REVISIONS_KEY.format(day=day), REVISIONS_TTL_SECONDS)
        if samples:
            pipe.lpush(SAMPLES_KEY, *(json.dumps(s) for s in samples))
            pipe.ltrim(SAMPLES_KEY, 0, MAX_SAMPLES - 1)
        await pipe.execute()
    except Exception as e:
        logger.debug("Bar revision counters not saved: %s", e)
