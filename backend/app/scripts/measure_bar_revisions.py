"""How long after a 5m bar ends can Yahoo still change it? Chooses `FINAL_BAR_LAG_SECONDS` from data.

The API process records every continuous-session 5m bar it syncs (`app/providers/bar_revisions.py`):
the age of the first observation and, if the close changed later, the ages between which the
last change happened (interval censored: `lo` = last observation that was not final, `hi` = the
one that showed the change). This script reads those counters from Redis, no Yahoo calls:

    python -m app.scripts.measure_bar_revisions                 # every recorded day
    python -m app.scripts.measure_bar_revisions --days 5 --target 0.005

For a lag L (minutes after the bar's end), a bar is taken as final at its first observation
at least L old; it was taken too early if its close changed after that. The share of such bars
lies between k_lo/N (changes seen after an observation >= L old) and k_hi/N (changes that may
have happened after L). The upper end is bounded with a one-sided exact binomial (Clopper-
Pearson) limit; with no such change in N bars this is the "rule of three", about 3/N at 95 %.
The recommendation is the smallest L whose bound on k_hi stays under `--target`.

It also reports the alert latency of confirmations: the end of the confirming bar to the scan
that confirmed it (`seen_at` of the `confirmed` events in the daily signal feed).
"""

import argparse
import asyncio
import json
import math
from collections import Counter

import numpy as np
import redis.asyncio as redis

from app.core.config import settings
from app.providers.bar_revisions import HORIZON_SECONDS, MAX_BUCKET, MIN_BUCKET, REVISIONS_KEY, SAMPLES_KEY
from app.providers.yfinance_provider import FINAL_BAR_LAG_SECONDS

EVENTS_PATTERN = "primary_events_v1:*"  # market_service.SIGNAL_EVENTS_KEY
FEED_DELAY_MINUTES = 15


def binom_cdf(k: int, n: int, p: float) -> float:
    """P(X <= k) for X ~ Binomial(n, p), in log space (n can be tens of thousands)."""
    if p <= 0:
        return 1.0
    if p >= 1:
        return 1.0 if k >= n else 0.0
    lp, lq = math.log(p), math.log1p(-p)
    terms = [math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * lp + (n - i) * lq
             for i in range(k + 1)]
    top = max(terms)
    return min(1.0, math.exp(top) * sum(math.exp(t - top) for t in terms))


def upper_bound(k: int, n: int, confidence: float = 0.95) -> float:
    """One-sided exact (Clopper-Pearson) upper limit of a binomial proportion: the largest p
    under which seeing k or fewer in n is still at least 1 - confidence likely.
    k = 0 gives 1 - (1 - confidence)^(1/n), about 3/n at 95 % (rule of three)."""
    if n <= 0:
        return 1.0
    if k >= n:
        return 1.0
    alpha = 1 - confidence
    lo, hi = k / n, 1.0
    for _ in range(100):
        mid = (lo + hi) / 2
        if binom_cdf(k, n, mid) > alpha:
            lo = mid
        else:
            hi = mid
    return hi


def tail(counts: Counter, name: str, lag: int) -> int:
    """Bars whose `name` age bucket is at least `lag` minutes."""
    return sum(counts.get(f"{name}:{b}", 0) for b in range(lag, MAX_BUCKET + 1))


def risk_table(counts: Counter, lags: range, confidence: float = 0.95, name: str = "close") -> list[dict]:
    n = counts.get("bars", 0)
    rows = []
    for lag in lags:
        k_lo, k_hi = tail(counts, f"{name}_lo", lag), tail(counts, f"{name}_hi", lag)
        rows.append({
            "lag": lag, "n": n, "k_lo": k_lo, "k_hi": k_hi,
            "rate_lo": k_lo / n if n else 0.0, "rate_hi": k_hi / n if n else 0.0,
            "upper": upper_bound(k_hi, n, confidence),
        })
    return rows


def recommend(rows: list[dict], target: float) -> int | None:
    """Smallest lag from which every longer lag also keeps the bound under `target`."""
    best = None
    for row in reversed(rows):
        if row["upper"] > target:
            break
        best = row["lag"]
    return best


def distribution(counts: Counter, name: str) -> list[tuple[int, int]]:
    return [(b, counts[f"{name}:{b}"]) for b in range(MIN_BUCKET, MAX_BUCKET + 1) if counts.get(f"{name}:{b}")]


def quantile(pairs: list[tuple[int, int]], q: float) -> int | None:
    total = sum(n for _, n in pairs)
    if not total:
        return None
    seen = 0
    for value, n in pairs:
        seen += n
        if seen >= q * total:
            return value
    return pairs[-1][0]


async def load(client: redis.Redis, days: int | None) -> tuple[Counter, list[str]]:
    keys = sorted([k async for k in client.scan_iter(REVISIONS_KEY.format(day="*"))])
    if days:
        keys = keys[-days:]
    counts: Counter = Counter()
    for key in keys:
        for field, value in (await client.hgetall(key)).items():
            counts[field] += int(value)
    return counts, [k.split(":", 1)[1] for k in keys]


async def confirmation_latency(client: redis.Redis) -> list[float]:
    minutes = []
    async for key in client.scan_iter(EVENTS_PATTERN):
        for e in json.loads(await client.get(key) or "[]"):
            if e.get("kind") == "confirmed" and e.get("seen_at") and e.get("at"):
                minutes.append((float(e["seen_at"]) - float(e["at"])) / 60)
    return minutes


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--days", type=int, default=None, help="only the most recent N recorded days")
    parser.add_argument("--target", type=float, default=0.01, help="acceptable share of bars taken as final too early")
    parser.add_argument("--confidence", type=float, default=0.95)
    parser.add_argument("--samples", type=int, default=10, help="late revisions to list")
    args = parser.parse_args()

    client = redis.from_url(settings.redis_url, decode_responses=True)
    counts, days = await load(client, args.days)
    n = counts.get("bars", 0)
    current = FINAL_BAR_LAG_SECONDS // 60
    print(f"Days: {', '.join(days) or '-'}   bars followed: {n}   horizon: {HORIZON_SECONDS // 60} min")
    if not n:
        print("No data yet: the API records bars while BIST is open (a bar is counted once it is an hour old).")
        await client.aclose()
        return

    first = distribution(counts, "first")
    print(f"\nFirst seen (minutes after the bar's end): p10 {quantile(first, 0.1)}, "
          f"median {quantile(first, 0.5)}, p90 {quantile(first, 0.9)}  "
          f"(Yahoo's feed delay is ~{FEED_DELAY_MINUTES}; each symbol is synced every ~{settings.INTRADAY_REFRESH_MINUTES})")
    changed = sum(k for _, k in distribution(counts, "close_lo"))
    print(f"Bars whose close changed after their first observation: {changed} ({changed / n:.1%})")

    rows = risk_table(counts, range(10, 41), args.confidence)
    pct = f"{args.confidence:.0%}"
    print(f"\n lag  taken too early (close)   {pct} upper   ")
    print(" min   lower    upper            bound")
    for r in rows:
        mark = "  <- current" if r["lag"] == current else ""
        print(f" {r['lag']:>3}  {r['rate_lo']:>6.2%}  {r['rate_hi']:>6.2%} ({r['k_hi']:>4})  {r['upper']:>8.3%}{mark}")

    lag = recommend(rows, args.target)
    print()
    if lag is None:
        print(f"No lag up to {rows[-1]['lag']} min keeps the {pct} bound under {args.target:.1%}: keep "
              f"{current} min and collect more days.")
    else:
        verdict = "lower than" if lag < current else "same as" if lag == current else "HIGHER than"
        print(f"Recommended FINAL_BAR_LAG: {lag} min ({FEED_DELAY_MINUTES} feed delay + {lag - FEED_DELAY_MINUTES} margin), "
              f"{verdict} the current {current} min; {pct} bound {next(r['upper'] for r in rows if r['lag'] == lag):.3%} "
              f"<= target {args.target:.1%} on {n} bars.")

    latency = await confirmation_latency(client)
    if latency:
        arr = np.array(latency)
        print(f"\nConfirmation alerts: {len(arr)}, bar end -> confirmed: median {np.median(arr):.1f} min, "
              f"p90 {np.percentile(arr, 90):.1f}, max {arr.max():.1f}")

    samples = [json.loads(s) for s in await client.lrange(SAMPLES_KEY, 0, args.samples - 1)]
    if samples:
        print(f"\nLatest revisions seen {FEED_DELAY_MINUTES}+ min after the bar's end:")
        for s in samples:
            print(f"  {s['symbol']:<10} {s['bar'][:16]}  seen {s['seen_min']:>5} -> changed by {s['found_min']:>5} min"
                  f"  {s['old']} -> {s['new']}")
    await client.aclose()


if __name__ == "__main__":
    asyncio.run(main())
