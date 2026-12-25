import html
import logging
import time
from datetime import date
from email.utils import make_msgid
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.market_hours import now_tr
from app.models.notification import Notification
from app.services.cache_service import CacheService
from app.services.email_service import EmailService

logger = logging.getLogger(__name__)

# In-memory cooldown backup in case Redis is momentarily unavailable
_LOCAL_COOLDOWN: dict[str, float] = {}

TIMEFRAME_SHORT_LABELS = {"5m": "5Dk", "15m": "15Dk", "1h": "1S", "4h": "4S", "1d": "1G"}

# Badge colors of the alert card: (text, border) per kind of alert
EMAIL_TONES = {
    "passed": ("#6ee7b7", "#065f46"),
    "failed": ("#fca5a5", "#7f1d1d"),
    "alert": ("#fcd34d", "#78350f"),
}
# Value colors of the fact boxes
FACT_TONES = {"plain": "#e2e8f0", "good": "#6ee7b7", "bad": "#fca5a5", "signal": "#7dd3fc"}


def email_card_html(
    brand: str, badge: str, tone: str, headline: str, message: str, facts: list[tuple[str, str, str]],
    detail_url: str, disclaimer: str,
) -> str:
    """The alert card (tables and inline styles only: e-mail clients drop flex/grid and <style>).
    `facts` are (label, value, FACT_TONES key) boxes in one row."""
    e = html.escape
    badge_text, badge_border = EMAIL_TONES.get(tone, EMAIL_TONES["alert"])
    cells = "".join(
        f'''<td width="{100 // len(facts)}%" style="padding:0 4px;">
          <div style="border:1px solid #1e293b;border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:#94a3b8;">{e(label)}</div>
            <div style="font-family:Menlo,Consolas,monospace;font-size:15px;font-weight:700;margin-top:4px;color:{FACT_TONES.get(kind, FACT_TONES["plain"])};">{e(value)}</div>
          </div></td>'''
        for label, value, kind in facts
    )
    facts_row = (
        f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;"><tr>{cells}</tr></table>'''
        if facts else ""
    )
    return f'''
        <div style="display:none;max-height:0;overflow:hidden;">{e(headline)}: {e(message)}</div>
        <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:auto;padding:22px;background:#0b0e14;color:#e2e8f0;border-radius:12px;border:1px solid #1e293b;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;"><tr>
            <td><span style="background:#2563eb;color:#ffffff;font-weight:700;font-family:Menlo,Consolas,monospace;padding:6px 12px;border-radius:6px;font-size:13px;">{e(brand)}</span></td>
            <td align="right"><span style="color:{badge_text};border:1px solid {badge_border};font-family:Menlo,Consolas,monospace;padding:4px 10px;border-radius:6px;font-size:12px;">{e(badge)}</span></td>
          </tr></table>
          <h2 style="margin:0 0 10px;font-size:19px;color:#ffffff;">{e(headline)}</h2>
          <p style="margin:0;font-size:14px;line-height:1.6;color:#cbd5e1;">{e(message)}</p>
          {facts_row}
          <div style="margin-top:20px;padding-top:16px;border-top:1px solid #1e293b;">
            <a href="{e(detail_url, quote=True)}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:12px 18px;border-radius:8px;">Grafiği incele →</a>
          </div>
          <p style="font-size:12px;color:#94a3b8;margin:20px 0 0;line-height:1.5;">{e(disclaimer)}</p>
        </div>
        '''

MONTHS_TR = ("Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık")
# One e-mail conversation per user and day: the first alert of the day starts it, later ones are
# replies with the same subject, so the inbox shows a single row per day instead of one per signal.
THREAD_KEY = "mail_thread_v1:{email}:{day}"
THREAD_TTL_SECONDS = 36 * 3600
_LOCAL_THREADS: dict[str, str] = {}


def daily_thread_subject(day: date) -> str:
    return f"{settings.PROJECT_NAME} sinyalleri · {day.day} {MONTHS_TR[day.month - 1]} {day.year}"


class NotificationService:
    # Cooldown per timeframe (seconds): one alert per symbol/rule roughly per candle
    TIMEFRAME_COOLDOWNS = {
        "5m": 30 * 60,
        "15m": 60 * 60,
        "1h": 90 * 60,
        "4h": 4 * 3600,
        "1d": 24 * 3600,
    }
    DEFAULT_COOLDOWN = 3600

    def __init__(self, db: AsyncSession, email_service: Optional[EmailService] = None):
        self.db = db
        self.email_service = email_service or EmailService()

    def get_cooldown_seconds(self, timeframe: Optional[str]) -> int:
        if not timeframe:
            return self.DEFAULT_COOLDOWN
        return int(self.TIMEFRAME_COOLDOWNS.get(timeframe.lower(), self.DEFAULT_COOLDOWN))

    @staticmethod
    def _cooldown_key(user_id: int, symbol: str, rule_id: Optional[int], tag: Optional[str] = None) -> str:
        base = f"bist_cooldown:{user_id}:{symbol.upper()}:{rule_id or 0}"
        return f"{base}:{tag}" if tag else base

    async def is_on_cooldown(
        self, user_id: int, symbol: str, timeframe: Optional[str] = None, rule_id: Optional[int] = None,
        tag: Optional[str] = None,
    ) -> bool:
        """Cooldown lives in Redis (+ memory fallback), so clearing the inbox does not re-arm alerts.
        `tag` separates other events of the same rule (a failed signal after its pass alert)."""
        key = self._cooldown_key(user_id, symbol, rule_id, tag)
        if await CacheService.get_json(key):
            return True
        last = _LOCAL_COOLDOWN.get(key)
        return last is not None and (time.time() - last) < self.get_cooldown_seconds(timeframe)

    async def set_cooldown(
        self, user_id: int, symbol: str, timeframe: Optional[str] = None, rule_id: Optional[int] = None,
        seconds: Optional[int] = None, tag: Optional[str] = None,
    ) -> None:
        key = self._cooldown_key(user_id, symbol, rule_id, tag)
        _LOCAL_COOLDOWN[key] = time.time()
        await CacheService.set_json(key, {"locked": True}, expiration=seconds or self.get_cooldown_seconds(timeframe))

    async def trigger_notification(
        self,
        user_id: int,
        symbol: str,
        message: str,
        rule_id: Optional[int] = None,
        user_email: Optional[str] = None,
        force: bool = False,
        timeframe: Optional[str] = None,
        cooldown_seconds: Optional[int] = None,
        cooldown_tag: Optional[str] = None,
        email_title: Optional[str] = None,
        email_badge: Optional[str] = None,
        email_tone: str = "alert",
        email_facts: Optional[list[tuple[str, str, str]]] = None,
    ) -> Optional[Notification]:
        """`email_badge`/`email_tone`/`email_facts` shape the e-mail card only (badge text after
        the timeframe, its color, and the value boxes); the stored notification is `message`."""
        clean_sym = symbol.upper()

        if not force and await self.is_on_cooldown(user_id, clean_sym, timeframe, rule_id, cooldown_tag):
            return None
        await self.set_cooldown(user_id, clean_sym, timeframe, rule_id, cooldown_seconds, cooldown_tag)

        notification = Notification(
            user_id=user_id,
            rule_id=rule_id,
            symbol=clean_sym,
            message=message,
            is_read=False,
        )
        self.db.add(notification)
        await self.db.commit()
        await self.db.refresh(notification)

        if user_email:
            try:
                await self._send_email(user_email, clean_sym, message, timeframe, email_title,
                                       email_badge, email_tone, email_facts)
            except Exception as e:
                logger.warning("Email alert to %s failed: %s", user_email, e)

        return notification

    async def _send_email(
        self, to_email: str, symbol: str, message: str, timeframe: Optional[str], title: Optional[str] = None,
        badge: Optional[str] = None, tone: str = "alert", facts: Optional[list[tuple[str, str, str]]] = None,
    ) -> None:
        tf = (timeframe or "4h").lower()
        tf_badge = TIMEFRAME_SHORT_LABELS.get(tf, tf.upper())
        detail_url = f"{settings.FRONTEND_URL.rstrip('/')}/detay/{symbol}"
        headline = title or symbol
        disclaimer = "Bu bildirim yatırım tavsiyesi değildir; yalnızca tanımlı matematiksel koşulların gerçekleştiğini bildirir."
        facts = facts or []

        fact_lines = "".join(f"{label}: {value}\n" for label, value, _ in facts)
        text_body = f"{headline}\n\n{message}\n\n{fact_lines}{chr(10) if facts else ''}Grafik: {detail_url}\n\n{disclaimer}"
        # the hidden first line is what the inbox shows as the preview of the latest reply
        html_body = email_card_html(
            settings.PROJECT_NAME, f"{tf_badge} · {badge}" if badge else f"{tf_badge} Periyot", tone,
            headline, message, facts, detail_url, disclaimer,
        )
        await self._send_in_daily_thread(to_email, text_body, html_body)

    async def _send_in_daily_thread(self, to_email: str, text_body: str, html_body: str) -> None:
        """The day's first message for this address starts the conversation; the rest reply to it.
        The root is remembered only once the server accepted it. If Redis loses it, a new
        conversation starts (never a duplicate Message-ID, which Gmail would drop)."""
        day = now_tr().date()
        key = THREAD_KEY.format(email=to_email.strip().lower(), day=day.isoformat())
        root = ((await CacheService.get_json(key)) or {}).get("root") or _LOCAL_THREADS.get(key)
        message_id = make_msgid(domain=self.email_service.sender_domain)
        accepted = await self.email_service.send_alert_email(
            to_email=to_email, subject=daily_thread_subject(day), body=html_body, text=text_body,
            message_id=message_id, in_reply_to=root,
        )
        if accepted and not root:
            for old in [k for k in _LOCAL_THREADS if not k.endswith(day.isoformat())]:
                del _LOCAL_THREADS[old]
            _LOCAL_THREADS[key] = message_id
            await CacheService.set_json(key, {"root": message_id}, expiration=THREAD_TTL_SECONDS)
