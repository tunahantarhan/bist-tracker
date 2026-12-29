"""Turns a market overview into user notifications.

Three sources:
  * System alerts: every active user is told when a stock passes the primary (RSI) filter.
  * Failed signals: a stock that passed fails later in its window (`primary_failed`), told once.
  * Custom alerts: a user subscribed to (symbol, rule) and that rule is met for the symbol.

Duplicate suppression is handled by NotificationService cooldowns (per user/symbol/rule).
E-mails of one day go into a single conversation per user (`NotificationService`).
"""

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.market_hours import TR_TZ, now_tr_naive
from app.models.alert import UserCustomAlert
from app.models.rule import Rule
from app.models.user import User
from app.services.notification_service import NotificationService

logger = logging.getLogger(__name__)

TIMEFRAME_LONG_LABELS = {
    "5m": "5 dakikalık",
    "15m": "15 dakikalık",
    "1h": "1 saatlik",
    "4h": "4 saatlik",
    "1d": "günlük",
}


def _tf_label(tf: str | None) -> str:
    tf = (tf or "").lower()
    return TIMEFRAME_LONG_LABELS.get(tf, f"{tf.upper()} periyotluk")


def format_tl(value: float | None) -> str | None:
    """₺45,3 mn / ₺1,2 mr, Turkish style."""
    if not value:
        return None
    for unit, size in (("mr", 1e9), ("mn", 1e6), ("bin", 1e3)):
        if value >= size:
            return f"₺{value / size:.1f}".replace(".", ",") + f" {unit}"
    return f"₺{value:.0f}"


def turnover_note(item: dict[str, Any]) -> str:
    """Traded value as information (not a rule): "Günlük işlem hacmi ₺45,3 mn (3 aylık ort. ₺60,1 mn)"."""
    today, avg = format_tl(item.get("turnover_today")), format_tl(item.get("turnover_avg"))
    if not today and not avg:
        return ""
    if today and avg:
        return f". Günlük işlem hacmi {today} (3 aylık ort. {avg})"
    return f". Günlük işlem hacmi {today}" if today else f". 3 aylık ort. işlem hacmi {avg}"


def tr_num(value: float) -> str:
    """13,63 (two decimals, Turkish decimal comma)."""
    return f"{value:.2f}".replace(".", ",")


def tl_price(value: float | None) -> str:
    """₺1.309,50, Turkish style."""
    if value is None:
        return "—"
    return "₺" + f"{value:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")


TR_MONTHS = ("Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara")
BAR_MINUTES = {"5m": 5, "15m": 15, "1h": 60}


def _bar_range(iso: str | None, timeframe: str | None = "5m") -> str:
    """"12:55–13:00": the bar's start and end, so it is not read as the moment of the alert."""
    if not iso:
        return "—"
    try:
        start = datetime.fromisoformat(iso).astimezone(TR_TZ)
    except ValueError:
        return "—"
    minutes = BAR_MINUTES.get(timeframe or "5m", 5)
    return f"{start:%H:%M}–{start + timedelta(minutes=minutes):%H:%M}"


def _moment(ts: float | None) -> str:
    """Unix seconds → "09:55" today, "28 Ara 18:10" on another day (Istanbul time)."""
    if not ts:
        return ""
    at = datetime.fromtimestamp(float(ts), TR_TZ)
    if at.date() == now_tr_naive().date():
        return f"{at:%H:%M}"
    return f"{at.day} {TR_MONTHS[at.month - 1]} {at:%H:%M}"


def _labelled(label: str, when: str) -> str:
    return f"{label} · {when}" if when and when != "—" else label


def pass_facts(item: dict[str, Any]) -> list[tuple[str, str, str]]:
    """Value boxes of the "ana filtre geçti" e-mail: the three prices of the signal, each with its
    time, so the signal price is not taken for the price at the alert (CMENT 29.12.2026: signal
    ₺217,50 at 09:55, confirming bar ₺220,00 at 12:55–13:00, ₺223,80 when the e-mail went out).
    The traded value stays in the text."""
    c = item.get("primary_confirm") or {}
    facts = [(_labelled("Sinyal", _moment(c.get("signal_at"))), tl_price(c.get("rsi_price") or item.get("current_price")), "signal")]
    if c.get("confirm_close") is not None:
        facts.append((_labelled("Teyit mumu", _bar_range(c.get("confirm_bar"), c.get("timeframe"))), tl_price(c["confirm_close"]), "good"))
    facts.append((_labelled("Bildirim anı", _moment(item.get("price_time"))), tl_price(item.get("current_price")), "plain"))
    return facts


def failure_facts(item: dict[str, Any]) -> list[tuple[str, str, str]]:
    """Value boxes of the "sinyal bozuldu" e-mail: signal price, current price, change."""
    c = item.get("primary_confirm") or {}
    signal, now = c.get("rsi_price"), item.get("current_price")
    facts = [("Sinyal fiyatı", tl_price(signal), "signal"), ("Güncel fiyat", tl_price(now), "bad")]
    if signal and now:
        change = (now / signal - 1) * 100
        sign = "−" if change < 0 else "+"
        facts.append(("Değişim", f"{sign}%{abs(change):.2f}".replace(".", ","), "bad" if change < 0 else "good"))
    return facts


def failure_message(item: dict[str, Any]) -> str:
    """Why a stock that passed the primary filter dropped out again."""
    c = item.get("primary_confirm") or {}
    if c.get("fail_reason") == "price" and c.get("fail_drop") is not None:
        reason = f"fiyat sinyal fiyatının %{tr_num(c['fail_drop'])} altına indi"
    elif c.get("fail_rsi") is not None and c.get("fail_line") is not None:
        reason = f"RSI ({tr_num(c['fail_rsi'])}) trend çizgisinin ({tr_num(c['fail_line'])}) altına döndü"
    else:
        reason = "RSI trend çizgisinin altına döndü"
    signal = f"Sinyal fiyatı: {tl_price(c['rsi_price'])}, " if c.get("rsi_price") else ""
    return (f"{item['symbol']} hissesinde ana filtre sinyali bozuldu: {reason}. "
            f"{signal}güncel fiyat: {tl_price(item['current_price'])}. Hisse ana filtre listesinden çıktı.")


@dataclass(frozen=True)
class _RuleInfo:
    id: int
    name: str
    timeframe: str
    is_primary_filter: bool


async def dispatch_alerts(db: AsyncSession, overview: dict[str, Any], rules: list[Rule]) -> int:
    """Creates notifications for the given overview. Returns the number of notifications sent.

    ORM rows are copied into plain values up front: a rollback after a failed send would
    otherwise expire them and make later attribute access hit the database lazily.
    """
    service = NotificationService(db)
    sent = 0

    rule_infos = [_RuleInfo(r.id, r.name, r.timeframe or "1d", bool(r.is_primary_filter)) for r in rules]
    rules_by_id = {r.id: r for r in rule_infos}
    primary = next((r for r in rule_infos if r.is_primary_filter), None)

    # unverified addresses never receive mail (anyone can register with someone else's address)
    users_res = await db.execute(
        select(User.id, User.email).where(User.is_active.is_(True), User.is_verified.is_(True))
    )
    active_users = [(uid, email) for uid, email in users_res.all()]

    alerts_res = await db.execute(
        select(UserCustomAlert.id, UserCustomAlert.user_id, UserCustomAlert.symbol,
               UserCustomAlert.rule_id, UserCustomAlert.timeframe, User.email)
        .join(User, UserCustomAlert.user_id == User.id)
        .where(UserCustomAlert.is_active.is_(True), User.is_active.is_(True), User.is_verified.is_(True))
    )
    custom_alerts = alerts_res.all()

    # 1) System alerts for stocks passing the primary filter
    if primary:
        market_wide = overview.get("market_wide") or {}
        for item in overview.get("rsi_passed", []):
            confirm = item.get("primary_confirm")
            msg = (
                f"{item['symbol']} hissesi {_tf_label(primary.timeframe)} grafikte "
                f"'{primary.name}' koşulunu sağladı"
                + (f"; ardından {_bar_range(confirm.get('confirm_bar'), confirm.get('timeframe'))} arasındaki 5 dk mum "
                   f"{tl_price(confirm['confirm_close'])} ile {confirm['label']} ortalamasının "
                   f"({tl_price(confirm['confirm_average'])}) üstünde kapandı"
                   if confirm and confirm.get("confirm_close") is not None and confirm.get("confirm_average") is not None
                   else "")
                + f". Güncel fiyat: {tl_price(item['current_price'])}"
                + turnover_note(item)
                + (f". Not: piyasa geneli kırılım, aynı anda {market_wide['rsi_signals']} hisse sinyal verdi"
                   + (f"; hisse son {market_wide['sessions']} seansta BIST 100'e göre "
                      f"{item['rel_strength']:+.2f} puan" if item.get("rel_strength") is not None else "")
                   if market_wide.get("active") else "")
            )
            for user_id, email in active_users:
                try:
                    if await service.trigger_notification(
                        user_id=user_id,
                        symbol=item["symbol"],
                        message=msg,
                        rule_id=primary.id,
                        user_email=email,
                        timeframe=primary.timeframe,
                        # with the second step one signal per arming window, not one per candle
                        cooldown_seconds=item.get("signal_ttl"),
                        email_title=f"{item['symbol']} · ana filtre geçti",
                        email_badge="ana filtre geçti",
                        email_tone="passed",
                        email_facts=pass_facts(item),
                    ):
                        sent += 1
                except Exception as e:
                    await db.rollback()
                    logger.warning("System alert %s -> user %s failed: %s", item["symbol"], user_id, e)

        # 1b) A signal that was alerted and then failed: told once per armed signal
        for item in overview.get("primary_failed", []):
            confirm = item.get("primary_confirm") or {}
            if not confirm.get("confirmed_at") or not confirm.get("failed_at"):
                continue  # failed while still waiting: no pass alert went out, nothing to take back
            msg = failure_message(item)
            for user_id, email in active_users:
                try:
                    if await service.trigger_notification(
                        user_id=user_id,
                        symbol=item["symbol"],
                        message=msg,
                        rule_id=primary.id,
                        user_email=email,
                        timeframe=primary.timeframe,
                        cooldown_seconds=item.get("signal_ttl"),
                        cooldown_tag=f"failed:{int(confirm.get('armed_at') or 0)}",
                        email_title=f"{item['symbol']} · sinyal bozuldu",
                        email_badge="sinyal bozuldu",
                        email_tone="failed",
                        email_facts=failure_facts(item),
                    ):
                        sent += 1
                except Exception as e:
                    await db.rollback()
                    logger.warning("Failure alert %s -> user %s failed: %s", item["symbol"], user_id, e)

    # 2) User custom alerts
    items_by_symbol = {i["symbol"]: i for i in overview.get("items", [])}

    for alert_id, user_id, symbol, rule_id, alert_tf, email in custom_alerts:
        item = items_by_symbol.get(symbol)
        if not item:
            continue

        rule = rules_by_id.get(rule_id) if rule_id else primary
        if rule is None:
            continue  # rule was deactivated or deleted

        if rule.is_primary_filter:
            passed = bool(item.get("primary_filter_passed"))
        else:
            passed = any(rb.get("id") == rule.id and rb.get("is_met") for rb in item.get("rules_breakdown", []))
        if not passed:
            continue

        msg = (
            f"Takip ettiğiniz {symbol} hissesinde '{rule.name}' kuralı sağlandı. "
            f"Güncel fiyat: {tl_price(item['current_price'])}"
        )
        try:
            notification = await service.trigger_notification(
                user_id=user_id,
                symbol=symbol,
                message=msg,
                rule_id=rule.id,
                user_email=email,
                timeframe=alert_tf or rule.timeframe,
                email_title=f"{symbol} · alarm: {rule.name}",
                email_badge="alarm",
                email_facts=[("Güncel fiyat", tl_price(item.get("current_price")), "plain"),
                             ("Güven skoru", f"{float(item.get('score') or 0):.1f}", "signal")],
            )
            if notification:
                await db.execute(
                    update(UserCustomAlert)
                    .where(UserCustomAlert.id == alert_id)
                    .values(last_triggered_at=now_tr_naive())
                )
                await db.commit()
                sent += 1
        except Exception as e:
            await db.rollback()
            logger.warning("Custom alert %s (user %s) failed: %s", symbol, user_id, e)

    return sent
