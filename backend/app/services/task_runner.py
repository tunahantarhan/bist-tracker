import asyncio
import logging
import time

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.market_hours import is_bist_open
from app.providers.yahoo_gateway import background_lane
from app.services.alert_dispatcher import dispatch_alerts
from app.services.market_service import confirmations_due, get_active_rules, get_overview, scan_stats

logger = logging.getLogger(__name__)

_last_scan: dict[str, float] = {"at": 0.0}
_fast_triggered: set[tuple[str, str]] = set()  # (symbol, bar) a fast scan already ran for
_scan_lock = asyncio.Lock()  # scheduled and fast-check scans run one after the other (alert de-duplication)


async def run_market_scan() -> None:
    async with _scan_lock:
        await _market_scan()


async def run_fast_confirm_check() -> None:
    """Scheduled every `FAST_CONFIRM_SECONDS` in session: when a stock waiting for its
    confirming bar has one now (`confirmations_due`), the scan runs at once instead of at its
    next turn, so the alert goes out within about a minute of the bar becoming final."""
    if not is_bist_open() or _scan_lock.locked():
        return
    background_lane.set(True)
    try:
        async with AsyncSessionLocal() as db:
            due = await confirmations_due(db)
    except Exception:
        logger.exception("Fast confirmation check failed")
        return
    new = [d for d in due if d not in _fast_triggered]
    if new:
        # once per bar: a stock the scan does not confirm (left the universe) must not rescan every minute
        _fast_triggered.intersection_update(due)
        _fast_triggered.update(new)
        logger.info("Fast check: %s may confirm, scanning now", ", ".join(sym for sym, _ in new))
        await run_market_scan()


async def _market_scan() -> None:
    """Scheduled job: refreshes the universe snapshot and dispatches alerts.

    In session: full scan every `SCAN_INTERVAL_MINUTES`, then notifications.
    Off session: the snapshot is still refreshed every `OFF_HOURS_SCAN_INTERVAL_MINUTES`
    (cheap: candles are cached until the next open, only quotes move), so visitors at
    night see final closes without waiting; no notifications are produced unless
    `NOTIFY_ONLY_WHEN_MARKET_OPEN` is disabled.
    """
    market_open = is_bist_open()
    notify = market_open or not settings.NOTIFY_ONLY_WHEN_MARKET_OPEN
    if not market_open and time.time() - _last_scan["at"] < settings.OFF_HOURS_SCAN_INTERVAL_MINUTES * 60:
        return

    try:
        overview = await get_overview(force_refresh=True)
        _last_scan["at"] = time.time()
    except Exception:
        logger.exception("Market scan failed")
        return

    sent = 0
    if notify:
        async with AsyncSessionLocal() as db:
            try:
                rules = await get_active_rules(db)
                sent = await dispatch_alerts(db, overview, rules)
            except Exception:
                logger.exception("Alert dispatch failed")

    logger.info(
        "Market scan done in %ss: %d symbols, %d passed primary filter, %d notifications",
        scan_stats()["last_scan_seconds"],
        len(overview.get("items", [])),
        len(overview.get("rsi_passed", [])),
        sent,
    )
